import { assertEditIdentityWatermark, MAX_COLLABORATION_VERSION, MAX_PATCHES_PER_TRANSACTION } from '@web-ppt/edit-core';
import type { EditIdentity, Patch } from '@web-ppt/edit-core';

export const LIVE_PROTOCOL_VERSION = 1 as const;
export const MAX_REPLICA_SLOTS = 4096;

export type PeerRole = 'human' | 'agent';

export interface PeerInfo {
  readonly id: string;
  readonly name: string;
  readonly role: PeerRole;
  readonly slideId?: string;
  readonly elementIds?: readonly string[];
  readonly animationStep?: number;
  readonly updatedAt: number;
}

/** 与 @web-ppt/collab 同构的逻辑时钟戳；agent-mcp 不直接依赖 collab 包，靠结构兼容互通。 */
export interface CollabStamp {
  readonly clock: number;
  readonly replicaId: string;
}

/** 与 @web-ppt/collab 的 CollabMessage 逐字段对齐的线上消息结构。 */
export interface CollabMessage {
  readonly version: 1;
  readonly documentId: string;
  readonly replicaId: string;
  readonly sequence: number;
  readonly stamp: CollabStamp;
  readonly patches: readonly Patch[];
  readonly identity: EditIdentity;
  readonly label: string;
  readonly time: number;
}

export interface WelcomeMessage {
  readonly type: 'welcome';
  readonly version: 1;
  readonly roomId: string;
  readonly peerId: string;
  readonly peers: readonly PeerInfo[];
  readonly snapshotBase64: string;
  readonly revision: number;
  readonly history: readonly CollabMessage[];
  /** 服务端下发的文档逻辑 ID 前缀与无冲突副本槽位；旧客户端忽略时可按默认公式回退。 */
  readonly docIdPrefix?: string;
  readonly replicaSlot?: number;
}

export interface ServerCollabMessage {
  readonly type: 'collab';
  readonly version: 1;
  readonly roomId: string;
  readonly from: PeerInfo;
  readonly message: CollabMessage;
  readonly revision: number;
}

export interface PresenceMessage {
  readonly type: 'presence';
  readonly version: 1;
  readonly roomId: string;
  readonly peers: readonly PeerInfo[];
}

export interface ServerAiActivityMessage {
  readonly type: 'ai-activity';
  readonly version: 1;
  readonly roomId: string;
  readonly from: PeerInfo;
  readonly summary: string;
  readonly affectedSlides: readonly string[];
  readonly affectedElements: readonly string[];
  readonly animationStep?: number;
  readonly revision: number;
}

export interface SnapshotReplacedMessage {
  readonly type: 'snapshot-replaced';
  readonly version: 1;
  readonly roomId: string;
  readonly from: PeerInfo;
  readonly snapshotBase64: string;
  readonly revision: number;
  readonly summary?: string;
}

export interface ServerErrorMessage {
  readonly type: 'error';
  readonly version: 1;
  readonly code: string;
  readonly message: string;
}

export type ServerMessage =
  WelcomeMessage | ServerCollabMessage | PresenceMessage | ServerAiActivityMessage | SnapshotReplacedMessage | ServerErrorMessage;

export interface ClientCollabMessage {
  readonly type: 'collab';
  readonly version: 1;
  readonly message: CollabMessage;
}

export interface PresenceUpdateMessage {
  readonly type: 'presence-update';
  readonly version: 1;
  readonly slideId?: string;
  readonly elementIds?: readonly string[];
  readonly animationStep?: number;
}

export interface ClientAiActivityMessage {
  readonly type: 'ai-activity';
  readonly version: 1;
  readonly summary: string;
  readonly affectedSlides: readonly string[];
  readonly affectedElements: readonly string[];
  readonly animationStep?: number;
}

export interface ReplaceSnapshotMessage {
  readonly type: 'replace-snapshot';
  readonly version: 1;
  readonly snapshotBase64: string;
  readonly summary?: string;
}

export type ClientMessage = ClientCollabMessage | PresenceUpdateMessage | ClientAiActivityMessage | ReplaceSnapshotMessage;

export interface HealthResponse {
  readonly ok: true;
  readonly rooms: number;
}

export interface RoomStateResponse {
  readonly roomId: string;
  readonly docIdPrefix: string;
  readonly peers: readonly PeerInfo[];
  readonly revision: number;
  readonly historyCount: number;
  readonly hasSnapshot: boolean;
  readonly snapshotBytes: number;
  readonly snapshotBase64: string;
  readonly updatedAt: number;
}

export interface WsConnectParams {
  readonly roomId: string;
  readonly peerId?: string;
  readonly name?: string;
  readonly role: PeerRole;
  readonly token?: string;
}

export type PinStatus = 'open' | 'resolved';

export interface PinCommentInput {
  readonly elementId?: string | null;
  readonly animationStep?: number | null;
  readonly status?: PinStatus;
  readonly body: string;
}

export interface DecodedPinComment {
  readonly isPin: boolean;
  readonly version: 1;
  readonly elementId: string | null;
  readonly animationStep: number | null;
  readonly status: PinStatus;
  readonly body: string;
  readonly rawText: string;
}

/** 协议解析或校验失败时抛出，携带稳定的 reason code 供服务端返回 error 帧。 */
export class ProtocolValidationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ProtocolValidationError';
  }
}

const CONTROL_CHAR = /[\0-\x1f\x7f]/;
const ROOM_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const PIN_ELEMENT_INVALID = /[\s\0-\x1f\x7f\]]/;
const PIN_HEADER_PATTERN = /^\[web-ppt-pin v=1 el=([^\s\]]+) step=(none|\d+) status=(open|resolved)\](?:\r?\n([\s\S]*))?$/;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isPositiveSafeInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isNonNegativeSafeInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function isValidProtocolId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128 && !CONTROL_CHAR.test(value);
}

export function isValidRoomId(value: unknown): value is string {
  return typeof value === 'string' && ROOM_ID_PATTERN.test(value);
}

/** 房间内所有端必须用相同 idPrefix 建 EditDoc，否则 collab 会因身份前缀不一致拒收补丁。 */
export function defaultDocIdPrefix(roomId: string): string {
  if (!isValidRoomId(roomId)) {
    throw new ProtocolValidationError('invalid-room', `房间 ID 无效：${roomId}`);
  }
  return `live-${roomId}-`;
}

/** 确定性 FNV-1a 32 位哈希（按 UTF-8 字节），跨浏览器与 Node 结果完全一致。 */
export function fnv1a32(input: string): number {
  const bytes = new TextEncoder().encode(input);
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 约定 agent 优先槽位 0，其余副本映射到 1..4095，尽量避免未读取服务端分配时的冲突。 */
export function defaultReplicaSlot(peerId: string, role: PeerRole): number {
  if (role === 'agent') return 0;
  return 1 + (fnv1a32(peerId) % (MAX_REPLICA_SLOTS - 1));
}

function assertStringArray(value: unknown, label: string, maxItems = 10_000): readonly string[] {
  if (!Array.isArray(value) || value.length > maxItems || value.some((item) => typeof item !== 'string')) {
    throw new ProtocolValidationError('invalid-message', `${label} 必须是字符串数组`);
  }
  return value;
}

export function assertPeerInfo(value: unknown, label = 'PeerInfo'): asserts value is PeerInfo {
  if (!isPlainObject(value)) {
    throw new ProtocolValidationError('invalid-message', `${label} 必须是对象`);
  }
  if (!isValidProtocolId(value.id)) {
    throw new ProtocolValidationError('invalid-message', `${label}.id 无效`);
  }
  if (typeof value.name !== 'string' || !value.name || value.name.length > 128 || CONTROL_CHAR.test(value.name)) {
    throw new ProtocolValidationError('invalid-message', `${label}.name 无效`);
  }
  if (value.role !== 'human' && value.role !== 'agent') {
    throw new ProtocolValidationError('invalid-message', `${label}.role 必须是 human 或 agent`);
  }
  if (value.slideId !== undefined && !isValidProtocolId(value.slideId)) {
    throw new ProtocolValidationError('invalid-message', `${label}.slideId 无效`);
  }
  if (value.elementIds !== undefined) {
    const ids = assertStringArray(value.elementIds, `${label}.elementIds`, 2048);
    if (ids.some((id) => !isValidProtocolId(id))) {
      throw new ProtocolValidationError('invalid-message', `${label}.elementIds 包含非法元素 ID`);
    }
  }
  if (value.animationStep !== undefined && !isNonNegativeSafeInt(value.animationStep)) {
    throw new ProtocolValidationError('invalid-message', `${label}.animationStep 必须是非负整数`);
  }
  if (typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt)) {
    throw new ProtocolValidationError('invalid-message', `${label}.updatedAt 必须是有限时间戳`);
  }
}

/** 校验口径与 packages/collab/src/message.ts 保持一致，避免服务端放行坏补丁污染房间历史。 */
export function assertWireCollabMessage(value: unknown): asserts value is CollabMessage {
  if (!isPlainObject(value)) {
    throw new ProtocolValidationError('invalid-collab-message', '协同消息必须是对象');
  }
  const stamp = value.stamp;
  if (
    value.version !== LIVE_PROTOCOL_VERSION
    || !isValidProtocolId(value.documentId)
    || !isValidProtocolId(value.replicaId)
    || !isPositiveSafeInt(value.sequence)
    || value.sequence > MAX_COLLABORATION_VERSION
    || !isPlainObject(stamp)
    || !isPositiveSafeInt(stamp.clock)
    || stamp.clock > MAX_COLLABORATION_VERSION
    || stamp.replicaId !== value.replicaId
    || !Array.isArray(value.patches)
    || !value.patches.length
    || value.patches.length > MAX_PATCHES_PER_TRANSACTION
    || value.patches.some(
      (patch) =>
        !isPlainObject(patch)
        || !Array.isArray(patch.path)
        || !patch.path.length
        || typeof patch.op !== 'string'
        || typeof patch.origin !== 'string',
    )
    || typeof value.label !== 'string'
    || typeof value.time !== 'number'
    || !Number.isFinite(value.time)
  ) {
    throw new ProtocolValidationError('invalid-collab-message', '协同消息结构无效');
  }
  try {
    assertEditIdentityWatermark(value.identity);
  } catch {
    throw new ProtocolValidationError('invalid-collab-message', '协同消息的身份水位或身份分配命名空间无效');
  }
  const allocation = (value.identity as EditIdentity).allocation;
  if (
    !allocation
    || allocation.replicaId !== value.replicaId
    || allocation.clock !== stamp.clock
    || allocation.sequence !== value.sequence
  ) {
    throw new ProtocolValidationError('invalid-collab-message', '协同消息的身份版本与消息头不一致');
  }
}

export function parseClientMessage(raw: string): ClientMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProtocolValidationError('invalid-json', '消息不是合法 JSON');
  }
  if (!isPlainObject(parsed)) {
    throw new ProtocolValidationError('invalid-message', '消息根节点必须是 JSON 对象');
  }
  if (parsed.version !== LIVE_PROTOCOL_VERSION) {
    throw new ProtocolValidationError('unsupported-version', `不支持的协议版本：${String(parsed.version)}`);
  }
  switch (parsed.type) {
    case 'collab': {
      assertWireCollabMessage(parsed.message);
      return { type: 'collab', version: 1, message: parsed.message };
    }
    case 'presence-update': {
      if (parsed.slideId !== undefined && !isValidProtocolId(parsed.slideId)) {
        throw new ProtocolValidationError('invalid-message', 'presence-update.slideId 无效');
      }
      let elementIds: readonly string[] | undefined;
      if (parsed.elementIds !== undefined) {
        elementIds = assertStringArray(parsed.elementIds, 'presence-update.elementIds', 2048);
        if (elementIds.some((id) => !isValidProtocolId(id))) {
          throw new ProtocolValidationError('invalid-message', 'presence-update.elementIds 包含非法元素 ID');
        }
      }
      if (parsed.animationStep !== undefined && !isNonNegativeSafeInt(parsed.animationStep)) {
        throw new ProtocolValidationError('invalid-message', 'presence-update.animationStep 必须是非负整数');
      }
      return {
        type: 'presence-update',
        version: 1,
        ...(parsed.slideId !== undefined ? { slideId: parsed.slideId } : {}),
        ...(elementIds !== undefined ? { elementIds } : {}),
        ...(parsed.animationStep !== undefined ? { animationStep: parsed.animationStep } : {}),
      };
    }
    case 'ai-activity': {
      if (typeof parsed.summary !== 'string' || !parsed.summary.trim() || parsed.summary.length > 2000) {
        throw new ProtocolValidationError('invalid-message', 'ai-activity.summary 必须是非空字符串（<=2000 字）');
      }
      const affectedSlides = assertStringArray(parsed.affectedSlides, 'ai-activity.affectedSlides', 2048);
      const affectedElements = assertStringArray(parsed.affectedElements, 'ai-activity.affectedElements', 4096);
      if (parsed.animationStep !== undefined && !isNonNegativeSafeInt(parsed.animationStep)) {
        throw new ProtocolValidationError('invalid-message', 'ai-activity.animationStep 必须是非负整数');
      }
      return {
        type: 'ai-activity',
        version: 1,
        summary: parsed.summary,
        affectedSlides,
        affectedElements,
        ...(parsed.animationStep !== undefined ? { animationStep: parsed.animationStep } : {}),
      };
    }
    case 'replace-snapshot': {
      if (typeof parsed.snapshotBase64 !== 'string' || !parsed.snapshotBase64.length) {
        throw new ProtocolValidationError('invalid-message', 'replace-snapshot.snapshotBase64 必须是非空 base64 字符串');
      }
      if (parsed.summary !== undefined && (typeof parsed.summary !== 'string' || parsed.summary.length > 2000)) {
        throw new ProtocolValidationError('invalid-message', 'replace-snapshot.summary 无效');
      }
      return {
        type: 'replace-snapshot',
        version: 1,
        snapshotBase64: parsed.snapshotBase64,
        ...(parsed.summary !== undefined ? { summary: parsed.summary } : {}),
      };
    }
    default:
      throw new ProtocolValidationError('unknown-message-type', `未知客户端消息类型：${String(parsed.type)}`);
  }
}

export function parseServerMessage(raw: string): ServerMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProtocolValidationError('invalid-json', '服务端消息不是合法 JSON');
  }
  if (!isPlainObject(parsed)) {
    throw new ProtocolValidationError('invalid-message', '服务端消息根节点必须是 JSON 对象');
  }
  if (parsed.version !== LIVE_PROTOCOL_VERSION) {
    throw new ProtocolValidationError('unsupported-version', `不支持的协议版本：${String(parsed.version)}`);
  }
  switch (parsed.type) {
    case 'welcome': {
      if (!isValidRoomId(parsed.roomId) || !isValidProtocolId(parsed.peerId)) {
        throw new ProtocolValidationError('invalid-message', 'welcome 缺少合法 roomId 或 peerId');
      }
      if (!Array.isArray(parsed.peers)) {
        throw new ProtocolValidationError('invalid-message', 'welcome.peers 必须是数组');
      }
      for (const peer of parsed.peers) assertPeerInfo(peer, 'welcome.peers[]');
      if (typeof parsed.snapshotBase64 !== 'string' || !isNonNegativeSafeInt(parsed.revision)) {
        throw new ProtocolValidationError('invalid-message', 'welcome.snapshotBase64 或 revision 无效');
      }
      if (!Array.isArray(parsed.history)) {
        throw new ProtocolValidationError('invalid-message', 'welcome.history 必须是数组');
      }
      for (const item of parsed.history) assertWireCollabMessage(item);
      if (parsed.docIdPrefix !== undefined && !isValidProtocolId(parsed.docIdPrefix)) {
        throw new ProtocolValidationError('invalid-message', 'welcome.docIdPrefix 无效');
      }
      if (parsed.replicaSlot !== undefined && (!isNonNegativeSafeInt(parsed.replicaSlot) || parsed.replicaSlot >= MAX_REPLICA_SLOTS)) {
        throw new ProtocolValidationError('invalid-message', 'welcome.replicaSlot 无效');
      }
      return {
        type: 'welcome',
        version: 1,
        roomId: parsed.roomId,
        peerId: parsed.peerId,
        peers: parsed.peers as PeerInfo[],
        snapshotBase64: parsed.snapshotBase64,
        revision: parsed.revision,
        history: parsed.history as CollabMessage[],
        ...(parsed.docIdPrefix !== undefined ? { docIdPrefix: parsed.docIdPrefix } : {}),
        ...(parsed.replicaSlot !== undefined ? { replicaSlot: parsed.replicaSlot } : {}),
      };
    }
    case 'collab': {
      if (!isValidRoomId(parsed.roomId) || !isNonNegativeSafeInt(parsed.revision)) {
        throw new ProtocolValidationError('invalid-message', 'collab 缺少合法 roomId 或 revision');
      }
      assertPeerInfo(parsed.from, 'collab.from');
      assertWireCollabMessage(parsed.message);
      return {
        type: 'collab',
        version: 1,
        roomId: parsed.roomId,
        from: parsed.from,
        message: parsed.message,
        revision: parsed.revision,
      };
    }
    case 'presence': {
      if (!isValidRoomId(parsed.roomId) || !Array.isArray(parsed.peers)) {
        throw new ProtocolValidationError('invalid-message', 'presence 字段无效');
      }
      for (const peer of parsed.peers) assertPeerInfo(peer, 'presence.peers[]');
      return {
        type: 'presence',
        version: 1,
        roomId: parsed.roomId,
        peers: parsed.peers as PeerInfo[],
      };
    }
    case 'ai-activity': {
      if (!isValidRoomId(parsed.roomId) || !isNonNegativeSafeInt(parsed.revision)) {
        throw new ProtocolValidationError('invalid-message', 'ai-activity 缺少合法 roomId 或 revision');
      }
      assertPeerInfo(parsed.from, 'ai-activity.from');
      if (typeof parsed.summary !== 'string') {
        throw new ProtocolValidationError('invalid-message', 'ai-activity.summary 必须是字符串');
      }
      const affectedSlides = assertStringArray(parsed.affectedSlides, 'ai-activity.affectedSlides', 2048);
      const affectedElements = assertStringArray(parsed.affectedElements, 'ai-activity.affectedElements', 4096);
      if (parsed.animationStep !== undefined && !isNonNegativeSafeInt(parsed.animationStep)) {
        throw new ProtocolValidationError('invalid-message', 'ai-activity.animationStep 必须是非负整数');
      }
      return {
        type: 'ai-activity',
        version: 1,
        roomId: parsed.roomId,
        from: parsed.from,
        summary: parsed.summary,
        affectedSlides,
        affectedElements,
        ...(parsed.animationStep !== undefined ? { animationStep: parsed.animationStep } : {}),
        revision: parsed.revision,
      };
    }
    case 'snapshot-replaced': {
      if (!isValidRoomId(parsed.roomId) || typeof parsed.snapshotBase64 !== 'string' || !isNonNegativeSafeInt(parsed.revision)) {
        throw new ProtocolValidationError('invalid-message', 'snapshot-replaced 字段无效');
      }
      assertPeerInfo(parsed.from, 'snapshot-replaced.from');
      if (parsed.summary !== undefined && typeof parsed.summary !== 'string') {
        throw new ProtocolValidationError('invalid-message', 'snapshot-replaced.summary 必须是字符串');
      }
      return {
        type: 'snapshot-replaced',
        version: 1,
        roomId: parsed.roomId,
        from: parsed.from,
        snapshotBase64: parsed.snapshotBase64,
        revision: parsed.revision,
        ...(parsed.summary !== undefined ? { summary: parsed.summary } : {}),
      };
    }
    case 'error': {
      if (typeof parsed.code !== 'string' || typeof parsed.message !== 'string') {
        throw new ProtocolValidationError('invalid-message', 'error 消息缺少 code 或 message');
      }
      return {
        type: 'error',
        version: 1,
        code: parsed.code,
        message: parsed.message,
      };
    }
    default:
      throw new ProtocolValidationError('unknown-message-type', `未知服务端消息类型：${String(parsed.type)}`);
  }
}

export function parseWsConnectQuery(requestUrl: string): WsConnectParams {
  let url: URL;
  try {
    url = new URL(requestUrl, 'http://localhost');
  } catch {
    throw new ProtocolValidationError('invalid-url', 'WebSocket 请求地址无效');
  }
  if (url.pathname !== '/ws') {
    throw new ProtocolValidationError('not-found', `不支持的 WebSocket 路径：${url.pathname}`);
  }
  const roomId = url.searchParams.get('room') ?? '';
  if (!isValidRoomId(roomId)) {
    throw new ProtocolValidationError('invalid-room', 'room 参数必须是 1–64 个字母、数字或 ._- 字符');
  }
  const peerRaw = url.searchParams.get('peer');
  const peerId = peerRaw !== null && peerRaw.length > 0 ? peerRaw : undefined;
  if (peerId !== undefined && !isValidProtocolId(peerId)) {
    throw new ProtocolValidationError('invalid-peer', 'peer 参数无效');
  }
  const nameRaw = url.searchParams.get('name');
  const name = nameRaw !== null && nameRaw.trim().length > 0 ? nameRaw.trim() : undefined;
  if (name !== undefined && (name.length > 128 || CONTROL_CHAR.test(name))) {
    throw new ProtocolValidationError('invalid-name', 'name 参数无效');
  }
  const roleRaw = url.searchParams.get('role') ?? 'human';
  if (roleRaw !== 'human' && roleRaw !== 'agent') {
    throw new ProtocolValidationError('invalid-role', `role 必须是 human 或 agent，收到：${roleRaw}`);
  }
  const tokenRaw = url.searchParams.get('token');
  const token = tokenRaw !== null && tokenRaw.length > 0 ? tokenRaw : undefined;
  return {
    roomId,
    ...(peerId !== undefined ? { peerId } : {}),
    ...(name !== undefined ? { name } : {}),
    role: roleRaw,
    ...(token !== undefined ? { token } : {}),
  };
}

/** 将锚点元数据编码进批注首行，不引入自定义 XML 节点，确保原生 PPTX 批注零破坏兼容。 */
export function encodePinComment(input: PinCommentInput): string {
  const status: PinStatus = input.status ?? 'open';
  if (status !== 'open' && status !== 'resolved') {
    throw new ProtocolValidationError('invalid-pin', `批注状态必须是 open 或 resolved，收到：${String(status)}`);
  }
  let el = 'none';
  if (input.elementId !== undefined && input.elementId !== null && input.elementId !== '') {
    if (typeof input.elementId !== 'string' || input.elementId === 'none' || PIN_ELEMENT_INVALID.test(input.elementId)) {
      throw new ProtocolValidationError('invalid-pin', `批注锚点 elementId 无效：${String(input.elementId)}`);
    }
    el = input.elementId;
  }
  let step = 'none';
  if (input.animationStep !== undefined && input.animationStep !== null) {
    if (!isNonNegativeSafeInt(input.animationStep)) {
      throw new ProtocolValidationError('invalid-pin', `批注锚点 animationStep 必须是非负整数：${String(input.animationStep)}`);
    }
    step = String(input.animationStep);
  }
  const body = typeof input.body === 'string' ? input.body : '';
  return `[web-ppt-pin v=1 el=${el} step=${step} status=${status}]\n${body}`;
}

/** 解码批注正文；没有结构化头部的原生 PPTX 批注安全回退为普通 open 批注。 */
export function decodePinComment(rawText: string): DecodedPinComment {
  const match = PIN_HEADER_PATTERN.exec(rawText);
  if (!match) {
    return {
      isPin: false,
      version: 1,
      elementId: null,
      animationStep: null,
      status: 'open',
      body: rawText,
      rawText,
    };
  }
  const [, rawEl, rawStep, rawStatus, rawBody] = match;
  let animationStep: number | null = null;
  if (rawStep !== 'none') {
    const parsedStep = Number(rawStep);
    if (!Number.isSafeInteger(parsedStep) || parsedStep < 0) {
      return {
        isPin: false,
        version: 1,
        elementId: null,
        animationStep: null,
        status: 'open',
        body: rawText,
        rawText,
      };
    }
    animationStep = parsedStep;
  }
  return {
    isPin: true,
    version: 1,
    elementId: rawEl === 'none' ? null : rawEl,
    animationStep,
    status: rawStatus as PinStatus,
    body: rawBody ?? '',
    rawText,
  };
}

/** 仅更新批注的解决状态，同时保留原锚点与正文；普通批注标记状态时自动补上标准头。 */
export function updatePinCommentStatus(
  rawText: string,
  status: PinStatus,
  fallback?: { readonly elementId?: string | null; readonly animationStep?: number | null },
): string {
  const decoded = decodePinComment(rawText);
  return encodePinComment({
    elementId: decoded.isPin ? decoded.elementId : (fallback?.elementId ?? null),
    animationStep: decoded.isPin ? decoded.animationStep : (fallback?.animationStep ?? null),
    status,
    body: decoded.body,
  });
}
