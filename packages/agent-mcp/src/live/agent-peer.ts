import { parse } from '@web-ppt/core';
import {
  canonicalExtensionPatch,
  configureCollaborationIdentity,
  createDoc,
  disposeDoc,
  Editor,
  extensionMigrationPatches,
  isExtensionAddressPatch,
  isExtensionMigrationPatch,
  stageExternalPatches,
} from '@web-ppt/edit-core';
import type {
  Command,
  EditDoc,
  EditorChange,
  EditorPatchEvent,
  ElementHierarchyPatch,
  ElementId,
  ElementRecord,
  ElementTreePatch,
  Patch,
  SectionStatePatch,
  SlideId,
  SlideRecord,
  SlideTreePatch,
  TransactionResult,
} from '@web-ppt/edit-core';
import { animationPresets } from '@web-ppt/edit-core/animations';
import { registerCommentEditing } from '@web-ppt/edit-core/comments';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import { assertWireCollabMessage, defaultDocIdPrefix, defaultReplicaSlot, LIVE_PROTOCOL_VERSION, parseServerMessage } from './protocol';
import type {
  ClientMessage,
  CollabMessage,
  CollabStamp,
  PeerInfo,
  PeerRole,
  ServerAiActivityMessage,
  ServerCollabMessage,
  ServerErrorMessage,
  ServerMessage,
  SnapshotReplacedMessage,
  WelcomeMessage,
} from './protocol';
import { addPinComment, listOpenReviewComments, listReviewComments, replyReviewComment, resolveReviewComment } from './review-comments';
import type {
  AddPinCommentInput,
  ReplyReviewCommentInput,
  ResolveReviewCommentInput,
  ResolveReviewCommentResult,
  ReviewCommentFilter,
  ReviewCommentItem,
  ReviewCommentReply,
} from './review-comments';
import { connectWebSocket } from './ws-codec';
import type { WsCloseEvent, WsConnection } from './ws-codec';

/* ── 轻量协同补丁同步器（与 @web-ppt/collab 线上协议 100% 互通，不额外依赖 collab 包） ── */

const MAX_DEFERRED_PATCHES = 10_000;
const MAX_SEEN_REPLICAS = 4096;
const MAX_SEEN_GAPS = 10_000;
const XFRM_FIELDS = ['x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV'] as const;

interface SeenState {
  contiguous: number;
  readonly sparse: Set<number>;
}

interface RegisterEntry {
  readonly stamp: CollabStamp;
  readonly kind: 'field' | 'hierarchy';
}

interface LifecycleEntry {
  readonly stamp: CollabStamp;
  readonly state: 'present' | 'removed';
}

interface MoveEntry {
  readonly stamp: CollabStamp;
  readonly after: string | null;
  readonly ordinal: number;
}

interface DeferredEntry {
  readonly message: CollabMessage;
  readonly ordinal: number;
}

export interface LiveCollabSyncOptions {
  readonly documentId: string;
  readonly replicaId: string;
  readonly replicaSlot: number;
  readonly onOutgoing?: (message: CollabMessage) => void;
  readonly onError?: (error: unknown) => void;
}

export interface LiveCollabSyncHandle {
  acceptRemote(raw: CollabMessage): boolean;
  dispose(): void;
}

const unsafeKey = (key: string): boolean => key === '__proto__' || key === 'prototype' || key === 'constructor';

function compareStamp(left: CollabStamp, right: CollabStamp): number {
  if (left.clock !== right.clock) return left.clock < right.clock ? -1 : 1;
  if (left.replicaId === right.replicaId) return 0;
  // 与 @web-ppt/collab 一致：仅按 UTF-16 码元序裁决，杜绝 locale 差异导致副本分叉。
  return left.replicaId < right.replicaId ? -1 : 1;
}

const newerStamp = (stamp: CollabStamp, current?: { readonly stamp: CollabStamp }): boolean =>
  !current || compareStamp(stamp, current.stamp) > 0;

const patchPathKey = (patch: Patch): string => JSON.stringify(patch.path);
const hierarchyKey = (id: string): string => `hierarchy:${JSON.stringify(id)}`;

const elementLifecycle = (patch: Patch): { id: string; state: 'present' | 'removed' } | null =>
  patch.path.length === 2 && patch.path[0] === 'elements' && (patch.op === 'insert' || patch.op === 'remove')
    ? { id: patch.path[1], state: patch.op === 'insert' ? 'present' : 'removed' }
    : null;

const slideLifecycle = (patch: Patch): { id: string; state: 'present' | 'removed' } | null =>
  patch.path.length === 2 && patch.path[0] === 'slides' && (patch.op === 'insert' || patch.op === 'remove')
    ? { id: patch.path[1], state: patch.op === 'insert' ? 'present' : 'removed' }
    : null;

const slideMoveOf = (patch: Patch): { id: string; after: string | null } | null => {
  if (patch.op !== 'move' || patch.path.length !== 2 || patch.path[0] !== 'slideOrder') return null;
  const after = (patch as { value?: { after?: unknown } }).value?.after;
  return after === null || (typeof after === 'string' && after.length > 0) ? { id: patch.path[1], after } : null;
};

const isElementHierarchyPatch = (patch: Patch): patch is ElementHierarchyPatch =>
  patch.op === 'set' && patch.path.length === 3 && patch.path[0] === 'elements' && patch.path[2] === 'hierarchy';

const isSectionStatePatch = (patch: Patch): patch is SectionStatePatch =>
  patch.op === 'set'
  && patch.path.length === 4
  && patch.path[0] === 'document'
  && patch.path[1] === 'sections'
  && typeof patch.path[2] === 'string'
  && ['state', 'name', 'order'].includes(patch.path[3]);

function hasSeenMessage(seen: Map<string, SeenState>, message: CollabMessage): boolean {
  const state = seen.get(message.replicaId);
  return Boolean(state && (message.sequence <= state.contiguous || state.sparse.has(message.sequence)));
}

function hasSequenceGap(seen: Map<string, SeenState>, message: CollabMessage): boolean {
  return message.sequence > (seen.get(message.replicaId)?.contiguous ?? 0) + 1;
}

function markSeenMessage(seen: Map<string, SeenState>, message: CollabMessage): void {
  let state = seen.get(message.replicaId);
  if (!state) {
    if (seen.size >= MAX_SEEN_REPLICAS) throw new Error('协同消息副本数超过安全上限');
    state = { contiguous: 0, sparse: new Set() };
    seen.set(message.replicaId, state);
  }
  if (message.sequence <= state.contiguous || state.sparse.has(message.sequence)) return;
  if (message.sequence === state.contiguous + 1) {
    state.contiguous++;
    while (state.sparse.delete(state.contiguous + 1)) state.contiguous++;
    return;
  }
  const gaps = [...seen.values()].reduce((sum, item) => sum + item.sparse.size, 0);
  if (gaps >= MAX_SEEN_GAPS) throw new Error('协同消息乱序缺口超过安全上限');
  state.sparse.add(message.sequence);
}

/** 将紧随结构插入之后的同目标覆盖折回记录快照，满足 Editor.applyExternalPatches 的原子性约束。 */
function foldInsertedOverrides(patches: readonly Patch[]): Patch[] {
  const insertedElements = new Map<string, { index: number; record: ElementRecord }>();
  const insertedSlides = new Map<string, { index: number; record: SlideRecord }>();
  const result = patches.map((patch) => structuredClone(patch));
  patches.forEach((patch, index) => {
    if (patch.op === 'insert' && patch.path.length === 2 && patch.path[0] === 'elements') {
      for (const [id, record] of Object.entries((result[index] as ElementTreePatch).value.records)) {
        if (record) insertedElements.set(id, { index, record });
      }
    } else if (isElementHierarchyPatch(patch)) {
      for (const [id, record] of Object.entries((result[index] as ElementHierarchyPatch).value.records)) {
        if (record) insertedElements.set(id, { index, record });
      }
    } else if (patch.op === 'insert' && patch.path.length === 2 && patch.path[0] === 'slides') {
      const tree = result[index] as SlideTreePatch;
      insertedSlides.set(tree.path[1], { index, record: tree.value.slide });
      for (const [id, record] of Object.entries(tree.value.records)) {
        insertedElements.set(id, { index, record });
      }
    }
  });
  if (!insertedElements.size && !insertedSlides.size) return [...patches];
  const omitted = new Set<number>();
  for (let index = 0; index < patches.length; index++) {
    const patch = patches[index];
    if (patch.path.length >= 3 && patch.path[0] === 'slides' && (patch.op === 'set' || patch.op === 'del')) {
      const target = insertedSlides.get(patch.path[1]);
      if (!target || target.index >= index) continue;
      const keys = patch.path.slice(2);
      if (keys.some((key) => typeof key !== 'string' || unsafeKey(key))) continue;
      let owner: Record<string, unknown> = target.record as unknown as Record<string, unknown>;
      let valid = true;
      for (const key of keys.slice(0, -1) as string[]) {
        const child = owner[key];
        if (!child || typeof child !== 'object' || Array.isArray(child)) {
          valid = false;
          break;
        }
        owner = child as Record<string, unknown>;
      }
      if (!valid) continue;
      const lastKey = keys[keys.length - 1] as string;
      if (patch.op === 'set') owner[lastKey] = structuredClone(patch.value);
      else delete owner[lastKey];
      omitted.add(index);
      continue;
    }
    if (patch.path.length === 4 && patch.path[0] === 'elements' && patch.path[2] === 'ovr' && (patch.op === 'set' || patch.op === 'del')) {
      if (unsafeKey(patch.path[3])) continue;
      const target = insertedElements.get(patch.path[1]);
      if (!target || target.index >= index) continue;
      const ovr = target.record.ovr as Record<string, unknown>;
      if (patch.op === 'set') ovr[patch.path[3]] = structuredClone(patch.value);
      else delete ovr[patch.path[3]];
      omitted.add(index);
    }
  }
  return result.filter((_, index) => !omitted.has(index));
}

function desiredSlideOrder(baseOrder: readonly string[], members: ReadonlySet<string>, moves: ReadonlyMap<string, MoveEntry>): string[] {
  const desired = baseOrder.filter((id) => members.has(id));
  desired.push(...[...members].filter((id) => !desired.includes(id)).sort());
  const orderedMoves = [...moves.entries()].sort(
    (left, right) =>
      compareStamp(left[1].stamp, right[1].stamp)
      || left[1].ordinal - right[1].ordinal
      || (left[0] < right[0] ? -1 : left[0] === right[0] ? 0 : 1),
  );
  for (const [id, move] of orderedMoves) {
    const from = desired.indexOf(id);
    if (from < 0) continue;
    desired.splice(from, 1);
    const anchor = move.after === null ? -1 : desired.indexOf(move.after);
    desired.splice(anchor < 0 && move.after !== null ? desired.length : anchor + 1, 0, id);
  }
  return desired;
}

function materializeSlideOrder(currentOrder: readonly string[], desired: readonly string[], patches: readonly Patch[]): Patch[] {
  const insertions = new Map<string, SlideTreePatch>();
  const removals: SlideTreePatch[] = [];
  const other: Patch[] = [];
  for (const patch of patches) {
    if (slideMoveOf(patch)) continue;
    if (patch.path.length === 2 && patch.path[0] === 'slides' && (patch.op === 'insert' || patch.op === 'remove')) {
      const tree = structuredClone(patch) as SlideTreePatch;
      if (tree.op === 'insert') insertions.set(tree.path[1], tree);
      else removals.push(tree);
    } else {
      other.push(patch);
    }
  }
  const removed = new Set(removals.map((patch) => patch.path[1]));
  const current = currentOrder.filter((id) => !removed.has(id));
  const desiredExisting = desired.filter((id) => !insertions.has(id));
  const movePatches: Patch[] = [];
  for (let index = 0; index < desiredExisting.length; index++) {
    const id = desiredExisting[index];
    const after = desiredExisting[index - 1] ?? null;
    const at = current.indexOf(id);
    const previous = at > 0 ? current[at - 1] : null;
    if (previous === after) continue;
    current.splice(at, 1);
    const anchor = after === null ? -1 : current.indexOf(after);
    current.splice(anchor + 1, 0, id);
    movePatches.push({ op: 'move', path: ['slideOrder', id], value: { after }, origin: 'collab-order' });
  }
  const orderedInsertions: SlideTreePatch[] = [];
  for (let index = 0; index < desired.length; index++) {
    const id = desired[index];
    const insertion = insertions.get(id);
    if (!insertion) continue;
    orderedInsertions.push({
      ...insertion,
      value: { ...insertion.value, after: desired[index - 1] ?? null },
    });
  }
  return [...removals, ...movePatches, ...orderedInsertions, ...other];
}

function targetExistsInDoc(doc: EditDoc, patch: Patch, addedElements: ReadonlySet<string>, addedSlides: ReadonlySet<string>): boolean {
  const [root, id] = patch.path;
  if (root === 'elements' && typeof id === 'string') return Boolean(doc.elements[id] || addedElements.has(id));
  if ((root === 'slides' || root === 'slideOrder') && typeof id === 'string') return Boolean(doc.slides[id] || addedSlides.has(id));
  if (root === 'layouts' && typeof id === 'string') return Boolean(doc.layouts[id]);
  if (root === 'masters' && typeof id === 'string') return Boolean(doc.masters[id]);
  return true;
}

function parentExistsInDoc(doc: EditDoc, parent: string, addedElements: ReadonlySet<string>, addedSlides: ReadonlySet<string>): boolean {
  return Boolean(
    doc.elements[parent]
      || doc.slides[parent]
      || doc.layouts[parent]
      || doc.masters[parent]
      || addedElements.has(parent)
      || addedSlides.has(parent),
  );
}

function ensureLiveEditExtensions(): void {
  registerCommentEditing();
  // 引用导出符号避免 bundler 按 sideEffects:false 裁掉 @web-ppt/edit-core/animations 的顶层扩展注册。
  if (animationPresets.length < 0) throw new Error('动画扩展未就绪');
}

/**
 * 为 Node 侧 Editor 绑定轻量 LWW 协同同步器：
 * - 发送的 CollabMessage 严格遵守 @web-ppt/collab 契约；
 * - 接收的远端 CollabMessage 按时钟戳裁决冲突、处理因果乱序与页序物化并应用到 Editor。
 */
export function attachLiveCollabSync(editor: Editor, options: LiveCollabSyncOptions): LiveCollabSyncHandle {
  ensureLiveEditExtensions();
  configureCollaborationIdentity(editor.doc, options.replicaId, options.replicaSlot);
  const allocation = editor.doc.identity.allocation!;
  let clock = allocation.clock;
  let sequence = allocation.sequence;
  let active = true;
  const baseSlideOrder = [...editor.doc.slideOrder];
  const registers = new Map<string, RegisterEntry>();
  const elementLifecycles = new Map<string, LifecycleEntry>();
  const slideLifecycles = new Map<string, LifecycleEntry>();
  const slideMoves = new Map<string, MoveEntry>();
  const seen = new Map<string, SeenState>();
  const deferred: DeferredEntry[] = [];
  const pendingOutgoing = new Map<number, CollabMessage>();

  const reportError = (error: unknown): void => {
    try {
      options.onError?.(error);
    } catch {
      /* 错误观察者不得中断协同流。 */
    }
  };

  const recordAppliedPatches = (patches: readonly Patch[], stamp: CollabStamp): void => {
    for (let ordinal = 0; ordinal < patches.length; ordinal++) {
      const patch = patches[ordinal];
      if (isElementHierarchyPatch(patch)) {
        const root = patch.path[1];
        for (const id of patch.value.affected) {
          registers.set(hierarchyKey(id), { stamp, kind: 'hierarchy' });
        }
        for (const [id, record] of Object.entries(patch.value.records)) {
          elementLifecycles.set(id, { stamp, state: record === null ? 'removed' : 'present' });
          if (record !== null) registers.set(JSON.stringify(['elements', id, 'order']), { stamp, kind: 'hierarchy' });
        }
        if (patch.value.records[root] === null) {
          for (const [id, record] of Object.entries(patch.value.records)) {
            if (record === null) continue;
            for (const field of XFRM_FIELDS) {
              registers.set(JSON.stringify(['elements', id, 'ovr', field]), { stamp, kind: 'hierarchy' });
            }
          }
        }
        registers.set(patchPathKey(patch), { stamp, kind: 'hierarchy' });
        continue;
      }
      const el = elementLifecycle(patch);
      if (el) {
        const records = (patch as ElementTreePatch).value?.records;
        for (const id of Object.keys(records ?? { [el.id]: true })) {
          const current = elementLifecycles.get(id);
          if ((el.state === 'removed' && current?.stamp.replicaId !== stamp.replicaId) || newerStamp(stamp, current)) {
            elementLifecycles.set(id, { stamp, state: el.state });
          }
          registers.set(hierarchyKey(id), { stamp, kind: 'hierarchy' });
        }
        continue;
      }
      const sl = slideLifecycle(patch);
      if (sl) {
        if (newerStamp(stamp, slideLifecycles.get(sl.id))) {
          slideLifecycles.set(sl.id, { stamp, state: sl.state });
        }
        const records = (patch as SlideTreePatch).value?.records;
        for (const id of Object.keys(records ?? {})) {
          if (newerStamp(stamp, elementLifecycles.get(id))) {
            elementLifecycles.set(id, { stamp, state: sl.state });
          }
        }
        if (sl.state === 'present' && patch.op === 'insert') {
          const after = (patch as SlideTreePatch).value.after;
          if (newerStamp(stamp, slideMoves.get(sl.id))) {
            slideMoves.set(sl.id, { stamp, after, ordinal });
          }
        }
        continue;
      }
      const move = slideMoveOf(patch);
      if (move) {
        if (newerStamp(stamp, slideMoves.get(move.id))) {
          slideMoves.set(move.id, { stamp, after: move.after, ordinal });
        }
        continue;
      }
      if (!isExtensionMigrationPatch(patch)) {
        const key = patchPathKey(patch);
        const current = registers.get(key);
        if (!current || compareStamp(stamp, current.stamp) >= 0) {
          registers.set(key, { stamp, kind: 'field' });
        }
      }
    }
  };

  const evaluateMessage = (doc: EditDoc, raw: CollabMessage): { accepted: Patch[]; recorded: Patch[]; missingDependency: boolean } => {
    let workingDoc = doc;
    const addresses = raw.patches.filter(isExtensionAddressPatch);
    if (addresses.length) {
      workingDoc = stageExternalPatches(workingDoc, addresses);
    }
    const migrations = extensionMigrationPatches(workingDoc, raw.patches);
    if (migrations.length) {
      workingDoc = stageExternalPatches(workingDoc, migrations);
    }
    const accepted: Patch[] = [...migrations];
    const recorded: Patch[] = [];
    const addedElements = new Set<string>();
    const addedSlides = new Set<string>();
    let missingDependency = false;

    for (const input of raw.patches) {
      const patch = canonicalExtensionPatch(workingDoc, input);
      if (isExtensionMigrationPatch(patch)) throw new Error('迁移凭据须本地裁决');
      if (isExtensionAddressPatch(patch)) {
        accepted.push(patch);
        recorded.push(patch);
        continue;
      }
      const el = elementLifecycle(patch);
      if (el) {
        if (el.state === 'removed') {
          const current = elementLifecycles.get(el.id);
          if (current?.stamp.replicaId === raw.replicaId && !newerStamp(raw.stamp, current)) continue;
          if (workingDoc.elements[el.id]) accepted.push(patch);
          recorded.push(patch);
          continue;
        }
        if (!newerStamp(raw.stamp, elementLifecycles.get(el.id))) continue;
        const tree = patch as ElementTreePatch;
        if (slideLifecycles.get(tree.value.parent)?.state === 'removed' || elementLifecycles.get(tree.value.parent)?.state === 'removed') {
          recorded.push({ ...tree, op: 'remove' });
          continue;
        }
        if (!parentExistsInDoc(workingDoc, tree.value.parent, addedElements, addedSlides)) {
          missingDependency = true;
          continue;
        }
        if (!workingDoc.elements[el.id]) {
          accepted.push(tree);
          for (const id of Object.keys(tree.value.records)) addedElements.add(id);
        }
        recorded.push(tree);
        continue;
      }
      const sl = slideLifecycle(patch);
      if (sl) {
        if (!newerStamp(raw.stamp, slideLifecycles.get(sl.id))) continue;
        if (sl.state === 'removed') {
          if (workingDoc.slides[sl.id] && workingDoc.slideOrder.length > 1) accepted.push(patch);
          recorded.push(patch);
          continue;
        }
        const tree = patch as SlideTreePatch;
        if (!workingDoc.slides[sl.id]) {
          accepted.push(tree);
          addedSlides.add(sl.id);
          for (const id of Object.keys(tree.value.records)) addedElements.add(id);
        }
        recorded.push(tree);
        continue;
      }
      if (isElementHierarchyPatch(patch)) {
        if (!parentExistsInDoc(workingDoc, patch.value.parent, addedElements, addedSlides)) {
          missingDependency = true;
          continue;
        }
        accepted.push(patch);
        recorded.push(patch);
        for (const [id, record] of Object.entries(patch.value.records)) {
          if (record) addedElements.add(id);
        }
        continue;
      }
      const move = slideMoveOf(patch);
      if (move) {
        if (!newerStamp(raw.stamp, slideMoves.get(move.id))) continue;
        if (slideLifecycles.get(move.id)?.state === 'removed') {
          recorded.push(patch);
        } else if (!targetExistsInDoc(workingDoc, patch, addedElements, addedSlides)) {
          missingDependency = true;
        } else {
          accepted.push(patch);
          recorded.push(patch);
        }
        continue;
      }
      if (isSectionStatePatch(patch)) {
        if (!newerStamp(raw.stamp, registers.get(patchPathKey(patch)))) continue;
        accepted.push(patch);
        recorded.push(patch);
        continue;
      }
      if (!newerStamp(raw.stamp, registers.get(patchPathKey(patch)))) continue;
      const [root, targetId] = patch.path;
      const removed =
        (root === 'elements' && typeof targetId === 'string' && elementLifecycles.get(targetId)?.state === 'removed')
        || ((root === 'slides' || root === 'slideOrder')
          && typeof targetId === 'string'
          && slideLifecycles.get(targetId)?.state === 'removed');
      if (removed) {
        recorded.push(patch);
      } else if (!targetExistsInDoc(workingDoc, patch, addedElements, addedSlides)) {
        missingDependency = true;
      } else {
        accepted.push(patch);
        recorded.push(patch);
      }
    }
    return { accepted, recorded, missingDependency };
  };

  const materializeAccepted = (patches: readonly Patch[]): Patch[] => {
    const folded = foldInsertedOverrides(patches);
    const members = new Set(editor.doc.slideOrder);
    for (const patch of folded) {
      const sl = slideLifecycle(patch);
      if (!sl) continue;
      if (sl.state === 'present') members.add(sl.id);
      else members.delete(sl.id);
    }
    const desired = desiredSlideOrder(baseSlideOrder, members, slideMoves);
    return materializeSlideOrder(editor.doc.slideOrder, desired, folded);
  };

  const drainDeferred = (): void => {
    let progressed = true;
    while (progressed && deferred.length > 0) {
      progressed = false;
      deferred.sort((left, right) => compareStamp(left.message.stamp, right.message.stamp) || left.ordinal - right.ordinal);
      const blockedReplicas = new Set<string>();
      for (let i = 0; i < deferred.length; i++) {
        const entry = deferred[i];
        const msg = entry.message;
        if (blockedReplicas.has(msg.replicaId)) continue;
        if (hasSequenceGap(seen, msg)) {
          blockedReplicas.add(msg.replicaId);
          continue;
        }
        try {
          const evaluated = evaluateMessage(editor.doc, msg);
          if (evaluated.missingDependency) {
            blockedReplicas.add(msg.replicaId);
            continue;
          }
          recordAppliedPatches(evaluated.recorded, msg.stamp);
          const atomic = materializeAccepted(evaluated.accepted);
          editor.applyExternalPatches(atomic, {
            identity: msg.identity,
            origin: `collab:${msg.replicaId}`,
            label: msg.label,
            time: msg.time,
          });
          deferred.splice(i, 1);
          progressed = true;
          break;
        } catch (error) {
          deferred.splice(i, 1);
          reportError(error);
          progressed = true;
          break;
        }
      }
    }
  };

  const acceptRemote = (raw: CollabMessage): boolean => {
    if (!active) return false;
    try {
      assertWireCollabMessage(raw);
      if (raw.documentId !== options.documentId || raw.replicaId === options.replicaId) return false;
      if (raw.identity.prefix !== editor.doc.identity.prefix) {
        throw new Error(`协同消息的文档身份前缀不匹配：收到 ${raw.identity.prefix}，期望 ${editor.doc.identity.prefix}`);
      }
      if (hasSeenMessage(seen, raw)) return false;

      const causallyBlocked =
        hasSequenceGap(seen, raw)
        || deferred.some((entry) => entry.message.replicaId === raw.replicaId && entry.message.sequence < raw.sequence);
      const evaluated = causallyBlocked
        ? { accepted: [] as Patch[], recorded: [] as Patch[], missingDependency: true }
        : evaluateMessage(editor.doc, raw);

      const snapshotRegisters = new Map(registers);
      const snapshotElements = new Map(elementLifecycles);
      const snapshotSlides = new Map(slideLifecycles);
      const snapshotMoves = new Map(slideMoves);
      const snapshotSeen = new Map([...seen].map(([k, v]) => [k, { contiguous: v.contiguous, sparse: new Set(v.sparse) }]));
      const snapshotDeferred = [...deferred];
      const previousClock = clock;
      const previousAllocationClock = editor.doc.identity.allocation!.clock;

      try {
        const nextClock = Math.max(clock, raw.stamp.clock);
        clock = nextClock;
        editor.doc.identity.allocation!.clock = nextClock;
        markSeenMessage(seen, raw);

        if (causallyBlocked || evaluated.missingDependency) {
          if (deferred.length >= MAX_DEFERRED_PATCHES) {
            throw new Error('协同延迟补丁超过安全上限');
          }
          deferred.push({ message: structuredClone(raw), ordinal: deferred.length });
          editor.applyExternalPatches([], { identity: raw.identity, origin: `collab:${raw.replicaId}` });
          return false;
        }

        recordAppliedPatches(evaluated.recorded, raw.stamp);
        const atomic = materializeAccepted(evaluated.accepted);
        editor.applyExternalPatches(atomic, {
          identity: raw.identity,
          origin: `collab:${raw.replicaId}`,
          label: raw.label,
          time: raw.time,
        });
        drainDeferred();
        return atomic.length > 0;
      } catch (applyError) {
        // 远端补丁应用失败时完整回滚协同元数据与逻辑时钟，避免坏消息污染后续同步。
        registers.clear();
        for (const [k, v] of snapshotRegisters) registers.set(k, v);
        elementLifecycles.clear();
        for (const [k, v] of snapshotElements) elementLifecycles.set(k, v);
        slideLifecycles.clear();
        for (const [k, v] of snapshotSlides) slideLifecycles.set(k, v);
        slideMoves.clear();
        for (const [k, v] of snapshotMoves) slideMoves.set(k, v);
        seen.clear();
        for (const [k, v] of snapshotSeen) seen.set(k, v);
        deferred.length = 0;
        deferred.push(...snapshotDeferred);
        clock = previousClock;
        editor.doc.identity.allocation!.clock = previousAllocationClock;
        throw applyError;
      }
    } catch (error) {
      reportError(error);
      return false;
    }
  };

  const observeBeforeRecovery = (event: EditorPatchEvent): void => {
    if (!active || event.source === 'external' || !event.patches.length) return;
    const alloc = event.identity.allocation;
    if (!alloc || alloc.replicaId !== options.replicaId || alloc.slot !== options.replicaSlot) {
      reportError(new Error('本地补丁缺少匹配的协同身份版本'));
      return;
    }
    if (alloc.clock <= clock || alloc.sequence <= sequence) {
      reportError(new Error('协同逻辑时钟或消息序号未递增'));
      return;
    }
    clock = alloc.clock;
    sequence = alloc.sequence;
    const stamp: CollabStamp = { clock: alloc.clock, replicaId: options.replicaId };
    recordAppliedPatches(event.patches, stamp);
    const message: CollabMessage = {
      version: LIVE_PROTOCOL_VERSION,
      documentId: options.documentId,
      replicaId: options.replicaId,
      sequence: alloc.sequence,
      stamp,
      patches: event.patches,
      identity: event.identity,
      label: event.label,
      time: event.time,
    };
    markSeenMessage(seen, message);
    pendingOutgoing.set(message.sequence, message);
  };

  const emitAfterRecovery = (event: EditorPatchEvent): void => {
    if (!active || event.source === 'external' || !event.patches.length) return;
    const seq = event.identity.allocation?.sequence;
    const message = seq === undefined ? undefined : pendingOutgoing.get(seq);
    if (!message) return;
    pendingOutgoing.delete(message.sequence);
    try {
      options.onOutgoing?.(structuredClone(message));
    } catch (error) {
      reportError(error);
    }
  };

  const unsubBefore = editor.subscribePatches(observeBeforeRecovery, { phase: 'before-recovery' });
  const unsubAfter = editor.subscribePatches(emitAfterRecovery);

  return {
    acceptRemote,
    dispose() {
      if (!active) return;
      active = false;
      pendingOutgoing.clear();
      deferred.length = 0;
      unsubBefore();
      unsubAfter();
    },
  };
}

/* ── Node 侧 Agent 房间客户端 ─────────────────────────────────────────── */

export interface LiveAgentPeerOptions {
  /** 房间服务端地址，支持 http:// / ws:// 基址或完整 /ws URL。 */
  readonly serverUrl: string;
  readonly roomId: string;
  readonly peerId?: string;
  readonly name?: string;
  readonly role?: PeerRole;
  readonly token?: string;
  readonly maxPayloadBytes?: number;
  readonly timeoutMs?: number;
}

export interface AgentExecOptions {
  readonly summary?: string;
  readonly animationStep?: number;
  /** 默认在提供 summary 时自动广播 ai-activity。 */
  readonly broadcastActivity?: boolean;
  readonly label?: string;
}

export interface AgentExecResult {
  readonly transaction: TransactionResult;
  readonly affectedSlides: readonly SlideId[];
  readonly affectedElements: readonly ElementId[];
}

function buildWsUrl(options: LiveAgentPeerOptions): string {
  const base = new URL(options.serverUrl);
  if (base.protocol === 'http:') base.protocol = 'ws:';
  else if (base.protocol === 'https:') base.protocol = 'wss:';
  if (base.pathname === '/' || base.pathname === '') base.pathname = '/ws';
  base.searchParams.set('room', options.roomId);
  if (options.peerId) base.searchParams.set('peer', options.peerId);
  if (options.name) base.searchParams.set('name', options.name);
  base.searchParams.set('role', options.role ?? 'agent');
  if (options.token) base.searchParams.set('token', options.token);
  return base.toString();
}

function collectAffected(
  doc: EditDoc,
  change: TransactionResult | EditorChange,
  forward: readonly Patch[] = [],
): {
  affectedSlides: SlideId[];
  affectedElements: ElementId[];
} {
  const elements = new Set<ElementId>(change.dirtyElements);
  for (const patch of forward) {
    if (patch.path[0] === 'elements' && typeof patch.path[1] === 'string') {
      elements.add(patch.path[1]);
    }
  }
  const slides = new Set<SlideId>([
    ...change.dirtySlides,
    ...change.createdSlides,
    ...change.removedSlides,
    ...change.movedSlides,
    ...change.notesSlides,
  ]);
  for (const patch of forward) {
    if (patch.path[0] === 'slides' && typeof patch.path[1] === 'string') {
      slides.add(patch.path[1]);
    }
  }
  const orderedSlides = [...doc.slideOrder.filter((id) => slides.has(id)), ...[...slides].filter((id) => !doc.slides[id])];
  return {
    affectedSlides: orderedSlides,
    affectedElements: [...elements].sort(),
  };
}

export class LiveAgentPeer {
  private readonly ws: WsConnection;
  private readonly role: PeerRole;
  private _roomId: string;
  private _peerId: string;
  private _docIdPrefix: string;
  private _replicaSlot: number;
  private _revision = 0;
  private _peers: PeerInfo[] = [];
  private _editor: Editor | null = null;
  private syncHandle: LiveCollabSyncHandle | null = null;
  private closed = false;

  /** 所有异步快照解析与消息处理串行排队，避免 welcome/snapshot-replaced 解析期间乱序吃补丁。 */
  private queue: Promise<void> = Promise.resolve();

  private readonly presenceListeners = new Set<(peers: readonly PeerInfo[]) => void>();
  private readonly collabListeners = new Set<(event: ServerCollabMessage) => void>();
  private readonly aiActivityListeners = new Set<(event: ServerAiActivityMessage) => void>();
  private readonly snapshotListeners = new Set<(event: SnapshotReplacedMessage) => void>();
  private readonly errorListeners = new Set<(error: Error | ServerErrorMessage) => void>();
  private readonly closeListeners = new Set<(event: WsCloseEvent) => void>();

  private constructor(ws: WsConnection, welcome: WelcomeMessage, role: PeerRole) {
    this.ws = ws;
    this.role = role;
    this._roomId = welcome.roomId;
    this._peerId = welcome.peerId;
    this._docIdPrefix = welcome.docIdPrefix ?? defaultDocIdPrefix(welcome.roomId);
    this._replicaSlot = welcome.replicaSlot ?? defaultReplicaSlot(welcome.peerId, role);
    this._revision = welcome.revision;
    this._peers = [...welcome.peers];
  }

  static async connect(options: LiveAgentPeerOptions): Promise<LiveAgentPeer> {
    ensureLiveEditExtensions();
    const role: PeerRole = options.role ?? 'agent';
    const wsUrl = buildWsUrl(options);

    let resolveWelcome!: (welcome: WelcomeMessage) => void;
    let rejectWelcome!: (error: Error) => void;
    const welcomePromise = new Promise<WelcomeMessage>((resolve, reject) => {
      resolveWelcome = resolve;
      rejectWelcome = reject;
    });

    const bufferedAfterWelcome: ServerMessage[] = [];
    let peerInstance: LiveAgentPeer | null = null;
    let welcomeReceived = false;

    const ws = await connectWebSocket(wsUrl, {
      maxPayloadBytes: options.maxPayloadBytes,
      timeoutMs: options.timeoutMs,
      onMessage: (event) => {
        if (event.type !== 'text' || typeof event.data !== 'string') return;
        let parsed: ServerMessage;
        try {
          parsed = parseServerMessage(event.data);
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          if (!welcomeReceived) rejectWelcome(err);
          else peerInstance?.emitError(err);
          return;
        }
        if (!welcomeReceived) {
          if (parsed.type === 'welcome') {
            welcomeReceived = true;
            resolveWelcome(parsed);
            return;
          }
          if (parsed.type === 'error') {
            rejectWelcome(new Error(`房间拒绝连接（${parsed.code}）：${parsed.message}`));
            return;
          }
          bufferedAfterWelcome.push(parsed);
          return;
        }
        if (peerInstance) {
          peerInstance.enqueueServerMessage(parsed);
        } else {
          bufferedAfterWelcome.push(parsed);
        }
      },
      onClose: (event) => {
        if (!welcomeReceived) {
          rejectWelcome(new Error(`收到 welcome 前连接已关闭（code=${event.code}）`));
        } else {
          peerInstance?.handleClose(event);
        }
      },
      onError: (error) => {
        if (!welcomeReceived) rejectWelcome(error);
        else peerInstance?.emitError(error);
      },
    });

    let welcome: WelcomeMessage;
    try {
      welcome = await welcomePromise;
    } catch (error) {
      ws.terminate();
      throw error;
    }

    const peer = new LiveAgentPeer(ws, welcome, role);
    peerInstance = peer;

    if (welcome.snapshotBase64) {
      await peer.loadSnapshot(Buffer.from(welcome.snapshotBase64, 'base64'), welcome.history);
    }
    for (const msg of bufferedAfterWelcome) {
      peer.enqueueServerMessage(msg);
    }
    await peer.queue;
    return peer;
  }

  get roomId(): string {
    return this._roomId;
  }

  get peerId(): string {
    return this._peerId;
  }

  get docIdPrefix(): string {
    return this._docIdPrefix;
  }

  get replicaSlot(): number {
    return this._replicaSlot;
  }

  get revision(): number {
    return this._revision;
  }

  get peers(): readonly PeerInfo[] {
    return [...this._peers];
  }

  get editor(): Editor | null {
    return this._editor;
  }

  get doc(): EditDoc | null {
    return this._editor?.doc ?? null;
  }

  get isOpen(): boolean {
    return !this.closed && this.ws.readyState === 'open';
  }

  requireEditor(): Editor {
    if (!this._editor) throw new Error(`房间 ${this._roomId} 尚未加载演示文稿快照`);
    return this._editor;
  }

  requireDoc(): EditDoc {
    return this.requireEditor().doc;
  }

  getPeer(peerId: string): PeerInfo | undefined {
    return this._peers.find((peer) => peer.id === peerId);
  }

  getHumanPeers(): PeerInfo[] {
    return this._peers.filter((peer) => peer.role === 'human');
  }

  /** 等待当前已入队的远端消息处理完成，便于脚本与测试做确定性同步。 */
  async flush(): Promise<void> {
    await this.queue;
  }

  onPresence(listener: (peers: readonly PeerInfo[]) => void): () => void {
    this.presenceListeners.add(listener);
    return () => this.presenceListeners.delete(listener);
  }

  onCollab(listener: (event: ServerCollabMessage) => void): () => void {
    this.collabListeners.add(listener);
    return () => this.collabListeners.delete(listener);
  }

  onAiActivity(listener: (event: ServerAiActivityMessage) => void): () => void {
    this.aiActivityListeners.add(listener);
    return () => this.aiActivityListeners.delete(listener);
  }

  onSnapshotReplaced(listener: (event: SnapshotReplacedMessage) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  onError(listener: (error: Error | ServerErrorMessage) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  onClose(listener: (event: WsCloseEvent) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  updatePresence(update: { readonly slideId?: string; readonly elementIds?: readonly string[]; readonly animationStep?: number }): void {
    this.sendClientMessage({
      type: 'presence-update',
      version: LIVE_PROTOCOL_VERSION,
      ...(update.slideId !== undefined ? { slideId: update.slideId } : {}),
      ...(update.elementIds !== undefined ? { elementIds: [...update.elementIds] } : {}),
      ...(update.animationStep !== undefined ? { animationStep: update.animationStep } : {}),
    });
  }

  broadcastAiActivity(activity: {
    readonly summary: string;
    readonly affectedSlides: readonly string[];
    readonly affectedElements: readonly string[];
    readonly animationStep?: number;
  }): void {
    this.sendClientMessage({
      type: 'ai-activity',
      version: LIVE_PROTOCOL_VERSION,
      summary: activity.summary,
      affectedSlides: [...activity.affectedSlides],
      affectedElements: [...activity.affectedElements],
      ...(activity.animationStep !== undefined ? { animationStep: activity.animationStep } : {}),
    });
  }

  /** 提交一组编辑命令：自动通过协同补丁同步到房间，并按需附带 ai-activity 广播。 */
  exec(commands: readonly Command[], options: AgentExecOptions = {}): AgentExecResult {
    const editor = this.requireEditor();
    if (!commands.length) throw new Error('exec 至少需要一条命令');
    const transaction = options.label
      ? editor.transaction((tx) => {
          tx.exec(...commands);
        }, options.label)
      : editor.exec(...commands);
    const { affectedSlides, affectedElements } = collectAffected(editor.doc, transaction, transaction.forward);
    if (options.summary && options.broadcastActivity !== false) {
      this.broadcastAiActivity({
        summary: options.summary,
        affectedSlides,
        affectedElements,
        animationStep: options.animationStep,
      });
    }
    return { transaction, affectedSlides, affectedElements };
  }

  /** 用整份 PPTX 字节替换房间当前快照（常用于首次推稿或大结构重建），并重置本地协同状态。 */
  async pushSnapshot(pptxBytes: Uint8Array, summary?: string): Promise<void> {
    if (pptxBytes.length < 4 || pptxBytes[0] !== 0x50 || pptxBytes[1] !== 0x4b) {
      throw new Error('pushSnapshot 需要合法的 .pptx（ZIP）字节');
    }
    await this.queue;
    await this.loadSnapshot(pptxBytes, []);
    const snapshotBase64 = Buffer.from(pptxBytes.buffer, pptxBytes.byteOffset, pptxBytes.byteLength).toString('base64');
    this.sendClientMessage({
      type: 'replace-snapshot',
      version: LIVE_PROTOCOL_VERSION,
      snapshotBase64,
      ...(summary !== undefined ? { summary } : {}),
    });
  }

  async exportPptx(): Promise<Uint8Array> {
    await this.queue;
    const doc = this.requireDoc();
    const result = await serializeEditDoc(doc);
    if (result.package !== doc.package) disposeOpcPackage(result.package);
    return result.bytes;
  }

  listReviewComments(filter?: ReviewCommentFilter): ReviewCommentItem[] {
    return listReviewComments(this.requireDoc(), filter);
  }

  listOpenReviewComments(filter?: Omit<ReviewCommentFilter, 'status'>): ReviewCommentItem[] {
    return listOpenReviewComments(this.requireDoc(), filter);
  }

  addPinComment(input: AddPinCommentInput): ReviewCommentItem {
    return addPinComment(this.requireEditor(), input);
  }

  replyReviewComment(input: ReplyReviewCommentInput): ReviewCommentReply {
    return replyReviewComment(this.requireEditor(), input);
  }

  resolveReviewComment(input: ResolveReviewCommentInput, options?: { readonly summary?: string }): ResolveReviewCommentResult {
    const result = resolveReviewComment(this.requireEditor(), input);
    if (options?.summary) {
      this.broadcastAiActivity({
        summary: options.summary,
        affectedSlides: [result.comment.slideId],
        affectedElements: result.comment.elementId ? [result.comment.elementId] : [],
        ...(result.comment.animationStep !== null ? { animationStep: result.comment.animationStep } : {}),
      });
    }
    return result;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.ws.close(1000, 'agent-disconnect');
    await this.queue.catch(() => undefined);
    this.disposeCurrentEditor();
  }

  private sendClientMessage(message: ClientMessage): void {
    if (this.closed || this.ws.readyState !== 'open') {
      throw new Error(`房间 ${this._roomId} 连接已关闭，无法发送 ${message.type}`);
    }
    this.ws.sendText(JSON.stringify(message));
  }

  private enqueueServerMessage(message: ServerMessage): void {
    this.queue = this.queue
      .then(() => this.handleServerMessage(message))
      .catch((error) => {
        this.emitError(error instanceof Error ? error : new Error(String(error)));
      });
  }

  private async handleServerMessage(message: ServerMessage): Promise<void> {
    switch (message.type) {
      case 'welcome': {
        this._revision = message.revision;
        this._peers = [...message.peers];
        if (message.docIdPrefix) this._docIdPrefix = message.docIdPrefix;
        if (message.replicaSlot !== undefined) this._replicaSlot = message.replicaSlot;
        if (message.snapshotBase64) {
          await this.loadSnapshot(Buffer.from(message.snapshotBase64, 'base64'), message.history);
        }
        return;
      }
      case 'presence': {
        this._peers = [...message.peers];
        for (const listener of this.presenceListeners) listener(this.peers);
        return;
      }
      case 'collab': {
        this._revision = Math.max(this._revision, message.revision);
        this.syncHandle?.acceptRemote(message.message);
        for (const listener of this.collabListeners) listener(message);
        return;
      }
      case 'ai-activity': {
        this._revision = Math.max(this._revision, message.revision);
        for (const listener of this.aiActivityListeners) listener(message);
        return;
      }
      case 'snapshot-replaced': {
        this._revision = Math.max(this._revision, message.revision);
        if (message.snapshotBase64) {
          await this.loadSnapshot(Buffer.from(message.snapshotBase64, 'base64'), []);
        }
        for (const listener of this.snapshotListeners) listener(message);
        return;
      }
      case 'error': {
        this.emitError(message);
        return;
      }
    }
  }

  private async loadSnapshot(bytes: Uint8Array, history: readonly CollabMessage[]): Promise<void> {
    const pres = await parse(bytes, { edit: true, keepPackage: true, lazy: false });
    let nextDoc: EditDoc;
    try {
      nextDoc = createDoc(pres, { idPrefix: this._docIdPrefix });
    } catch (error) {
      pres.dispose?.();
      throw error;
    }
    const nextEditor = new Editor(nextDoc, { origin: `${this.role}:${this._peerId}` });
    const nextSync = attachLiveCollabSync(nextEditor, {
      documentId: this._roomId,
      replicaId: this._peerId,
      replicaSlot: this._replicaSlot,
      onOutgoing: (collabMessage) => {
        if (this.closed || this.ws.readyState !== 'open') return;
        this.sendClientMessage({
          type: 'collab',
          version: LIVE_PROTOCOL_VERSION,
          message: collabMessage,
        });
      },
      onError: (error) => {
        this.emitError(error instanceof Error ? error : new Error(String(error)));
      },
    });
    for (const item of history) {
      nextSync.acceptRemote(item);
    }
    this.disposeCurrentEditor();
    this._editor = nextEditor;
    this.syncHandle = nextSync;
  }

  private disposeCurrentEditor(): void {
    this.syncHandle?.dispose();
    this.syncHandle = null;
    if (this._editor) {
      const doc = this._editor.doc;
      this._editor.dispose();
      disposeDoc(doc);
      this._editor = null;
    }
  }

  private handleClose(event: WsCloseEvent): void {
    this.closed = true;
    for (const listener of this.closeListeners) listener(event);
  }

  private emitError(error: Error | ServerErrorMessage): void {
    for (const listener of this.errorListeners) listener(error);
  }
}

export function connectLiveAgentPeer(options: LiveAgentPeerOptions): Promise<LiveAgentPeer> {
  return LiveAgentPeer.connect(options);
}
