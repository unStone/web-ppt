/**
 * Agent 侧动画只读摘要层：读取每页切换效果、主动画序列与交互触发序列，
 * 把易失的数值 spid 映射回 EditDoc 的稳定 ElementId，产出确定性结构化摘要。
 */
import { autoStartGroups, groupSteps } from '@web-ppt/core';
import type { AnimStep, InteractiveSequence, SlideElement, Transition, TransitionType } from '@web-ppt/core';
import {
  effectiveElement,
  elementWorldBounds,
  querySelectionPane,
  querySlideAnimations,
  querySlideTransition,
  toSlide,
} from '@web-ppt/edit-core';
import type { EditDoc, ElementId, SlideId } from '@web-ppt/edit-core';
import { animationPresets, createAnimationEditor } from '@web-ppt/edit-core/animations';
import type { GalleryEffect, GalleryStep, Segment } from '@web-ppt/edit-core/animations';

/** 浏览器播放层会按 unsupported-animation-preset 回退的 51 个预设（见 docs/api/expanded-capabilities.md）。 */
export const UNSUPPORTED_PLAYBACK_PRESETS: ReadonlySet<GalleryEffect> = new Set<GalleryEffect>([
  // 进入 14
  'boomerangIn',
  'centerRevolveIn',
  'creditsIn',
  'curveUpIn',
  'dropIn',
  'expandIn',
  'flipIn',
  'peekIn',
  'pinwheelIn',
  'riseUpIn',
  'spinnerIn',
  'spiralIn',
  'wedgeIn',
  'whipIn',
  // 退出 15
  'boomerangOut',
  'centerRevolveOut',
  'contractOut',
  'creditsOut',
  'curveDownOut',
  'dropOut',
  'flipOut',
  'peekOut',
  'pinwheelOut',
  'sinkDownOut',
  'spinnerOut',
  'spiralOut',
  'stretchyOut',
  'wedgeOut',
  'whipOut',
  // 强调 22
  'blink',
  'boldFlash',
  'boldReveal',
  'brushColor',
  'colorPulse',
  'complementaryColor',
  'complementaryColor2',
  'contrastingColor',
  'darken',
  'desaturate',
  'fillColor',
  'fontColor',
  'growWithColor',
  'lighten',
  'lineColor',
  'objectColor',
  'pulse',
  'shimmer',
  'teeter',
  'transparency',
  'underline',
  'wave',
]);

export interface SlideTransitionSummary {
  readonly type: TransitionType;
  readonly durationMs: number;
  readonly dir?: string;
  readonly advanceAfterMs?: number;
  readonly morphBy?: Transition['morphBy'];
  readonly direct: boolean;
}

export interface AnimationStepSummary {
  readonly index: number;
  readonly clickGroup: number;
  readonly targetId: ElementId | null;
  readonly targetSpid: number;
  readonly targetName: string | null;
  readonly targetMissing: boolean;
  readonly targetHidden: boolean;
  readonly kind: AnimStep['kind'];
  readonly effect: AnimStep['effect'];
  readonly preset: GalleryEffect | 'motion' | null;
  readonly option?: string;
  readonly dir?: string;
  readonly trigger: AnimStep['trigger'];
  readonly delayMs: number;
  readonly durationMs: number;
  readonly repeat?: number;
  readonly after?: 'hide' | 'dim';
  readonly iterate?: 'word' | 'letter';
  readonly paragraphLevel?: number;
  readonly paragraphRange?: { readonly start: number; readonly end: number };
  readonly motionPath?: readonly (readonly [number, number])[];
  readonly motionSegments?: readonly Segment[];
  readonly motionLocked?: boolean;
  readonly fallbackReason?: 'unsupported-animation-preset';
}

export interface InteractiveSequenceSummary {
  readonly index: number;
  readonly triggerId: ElementId | null;
  readonly triggerSpid: number;
  readonly triggerName: string | null;
  readonly triggerMissing: boolean;
  readonly triggerHidden: boolean;
  readonly restart: InteractiveSequence['restart'];
  readonly totalClickGroups: number;
  readonly steps: readonly AnimationStepSummary[];
}

export interface SlideAnimationSummary {
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly transition: SlideTransitionSummary | null;
  readonly editable: boolean;
  readonly sourceReadonly: boolean;
  readonly readonlyReason?: string;
  readonly totalSteps: number;
  readonly totalClickGroups: number;
  readonly autoStartGroups: 0 | 1;
  readonly mainSequence: readonly AnimationStepSummary[];
  readonly interactiveSequences: readonly InteractiveSequenceSummary[];
}

export interface PresentationAnimationSummary {
  readonly version: 1;
  readonly totalSlides: number;
  readonly animatedSlides: number;
  readonly totalSteps: number;
  readonly slides: readonly SlideAnimationSummary[];
}

/** 内部元素索引项：供 read / recipes / step-render / lint 共享，避免重复遍历。 */
export interface SlideElementIndexItem {
  readonly id: ElementId;
  readonly parentId: ElementId | null;
  readonly spid: number | undefined;
  readonly name: string;
  readonly kind: SlideElement['kind'];
  readonly hidden: boolean;
  readonly ownHidden: boolean;
  readonly editable: EditDoc['elements'][string]['meta']['editable'];
  readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly element: SlideElement;
}

/** 按 1-based 页码或稳定 SlideId 解析目标页。 */
export function resolveSlideRef(doc: EditDoc, slideRef: number | string): { readonly slideId: SlideId; readonly slideNumber: number } {
  if (typeof slideRef === 'number') {
    if (!Number.isInteger(slideRef) || slideRef < 1 || slideRef > doc.slideOrder.length) {
      throw new RangeError(`页码超出范围：${slideRef}（总页数 ${doc.slideOrder.length}）`);
    }
    return { slideId: doc.slideOrder[slideRef - 1], slideNumber: slideRef };
  }
  const index = doc.slideOrder.indexOf(slideRef);
  if (index < 0 || !doc.slides[slideRef]) {
    throw new Error(`找不到幻灯片：${String(slideRef)}`);
  }
  return { slideId: slideRef, slideNumber: index + 1 };
}

/** 读取元素在当前文档里对应的投影数值 spid。 */
export function elementSpid(doc: EditDoc, id: ElementId): number | undefined {
  const record = doc.elements[id];
  if (!record) return undefined;
  return record.meta.origin?.spid ?? record.src.id;
}

/** 检查元素（含任意祖先）是否属于指定页面。 */
export function elementBelongsToSlide(doc: EditDoc, slideId: SlideId, id: ElementId): boolean {
  const record = doc.elements[id];
  if (!record) return false;
  let current: string = record.parent;
  const seen = new Set<string>([id]);
  while (!doc.slides[current]) {
    if (seen.has(current) || !doc.elements[current]) return false;
    seen.add(current);
    current = doc.elements[current].parent;
  }
  return current === slideId;
}

/** 构造当前页的完整元素索引（含嵌套组合子元素与 spid 双向映射）。 */
export function indexSlideElements(
  doc: EditDoc,
  slideId: SlideId,
): {
  readonly items: readonly SlideElementIndexItem[];
  readonly byId: ReadonlyMap<ElementId, SlideElementIndexItem>;
  readonly bySpid: ReadonlyMap<number, SlideElementIndexItem>;
} {
  const slide = doc.slides[slideId];
  if (!slide) throw new Error(`找不到幻灯片：${slideId}`);
  const pane = querySelectionPane(doc, slideId);
  const paneById = new Map(pane.map((item) => [item.id, item]));
  const items: SlideElementIndexItem[] = [];
  const byId = new Map<ElementId, SlideElementIndexItem>();
  const bySpid = new Map<number, SlideElementIndexItem>();

  const visit = (id: ElementId, parentId: ElementId | null, ancestorHidden: boolean): void => {
    const record = doc.elements[id];
    if (!record) return;
    const paneItem = paneById.get(id);
    const ownHidden = paneItem?.ownHidden === true || record.meta.hiddenByUser === true;
    const hidden = ancestorHidden || ownHidden || paneItem?.hidden === true;
    const element = effectiveElement(doc, id);
    const rawBounds = elementWorldBounds(doc, id);
    const bounds = {
      x: rawBounds.left,
      y: rawBounds.top,
      width: Math.max(0, rawBounds.right - rawBounds.left),
      height: Math.max(0, rawBounds.bottom - rawBounds.top),
    };
    const spid = elementSpid(doc, id);
    const item: SlideElementIndexItem = {
      id,
      parentId,
      spid,
      name: paneItem?.name ?? record.ovr.name ?? record.src.name ?? '',
      kind: element.kind,
      hidden,
      ownHidden,
      editable: record.meta.editable,
      bounds,
      element,
    };
    items.push(item);
    byId.set(id, item);
    if (spid !== undefined && !bySpid.has(spid)) bySpid.set(spid, item);
    for (const childId of record.children ?? []) visit(childId, id, hidden);
  };

  for (const childId of slide.children) visit(childId, null, false);
  return { items, byId, bySpid };
}

/** 读取扩展时间线上原始存储的 JSON 字符串（若未通过扩展编辑则为 undefined）。 */
export function rawExtensionTimeline(doc: EditDoc, slideId: SlideId): string | undefined {
  const ext = doc.slides[slideId]?.ovr.extensions?.animations as { timeline?: unknown } | undefined;
  return typeof ext?.timeline === 'string' ? ext.timeline : undefined;
}

/** 尝试通过 animationPresets 反查原生 AnimStep 对应的 95 预设名与选项。 */
export function matchGalleryPreset(step: AnimStep): { readonly preset: GalleryEffect | 'motion' | null; readonly option?: string } {
  if (step.kind === 'motion') return { preset: 'motion' };
  if (step.presetId === undefined) return { preset: null };
  const presetClass = step.kind === 'entrance' ? 'entr' : step.kind === 'emphasis' ? 'emph' : 'exit';
  const normalizedId = step.presetId === 61 ? 8 : step.presetId === 59 ? 6 : step.presetId;
  const preset = animationPresets.find(
    (candidate) =>
      candidate.presetClass === presetClass
      && (candidate.presetId === normalizedId || candidate.options.some((opt) => opt.presetId === normalizedId)),
  );
  if (!preset) return { preset: null };
  const option = preset.options.find((opt) => opt.presetId === normalizedId && opt.subtype === (step.presetSubtype ?? 0));
  return { preset: preset.name, ...(option ? { option: option.value } : {}) };
}

/** 安全查询扩展动画列表；若来源包含只读复杂时间树，返回 readonlyReason 而不抛错。 */
export function safeQueryGallerySteps(
  doc: EditDoc,
  slideId: SlideId,
): { readonly ok: true; readonly steps: readonly GalleryStep[] } | { readonly ok: false; readonly reason: string } {
  try {
    const api = createAnimationEditor({
      doc,
      exec() {
        throw new Error('只读查询不应触发命令执行');
      },
    });
    return { ok: true, steps: api.query(slideId) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

const PRESET_KIND_MAP: ReadonlyMap<GalleryEffect, AnimStep['kind']> = new Map(
  animationPresets.map((preset) => [
    preset.name,
    preset.presetClass === 'entr' ? 'entrance' : preset.presetClass === 'emph' ? 'emphasis' : 'exit',
  ]),
);

function galleryStepKind(step: GalleryStep): AnimStep['kind'] {
  return step.preset === 'motion' ? 'motion' : (PRESET_KIND_MAP.get(step.preset) ?? 'entrance');
}

/**
 * 将 GalleryStep 提示与投影展开后的 AnimStep 精确对齐：
 * - paragraphLevel 展开会使同一 GalleryStep 对应多个共享 buildGroup 的 AnimStep；
 * - 匹配时必须同时核对 target spid、kind 以及原生反查出的 preset，避免同元素多步（如 fadeIn + fadeOut）串位。
 */
function resolveGalleryHints(
  doc: EditDoc,
  groups: readonly (readonly AnimStep[])[],
  hints: readonly GalleryStep[],
): (GalleryStep | undefined)[] {
  const flatSteps = groups.flat();
  if (!hints.length) return flatSteps.map(() => undefined);

  const hintMeta = hints.map((step) => ({
    step,
    spid: elementSpid(doc, step.target),
    kind: galleryStepKind(step),
  }));
  const used = new Set<number>();
  const byBuildGroup = new Map<number, GalleryStep>();

  return flatSteps.map((step) => {
    if (step.buildGroup !== undefined && step.paragraphLevel !== undefined) {
      const shared = byBuildGroup.get(step.buildGroup);
      if (shared && elementSpid(doc, shared.target) === step.target && galleryStepKind(shared) === step.kind) {
        return shared;
      }
    }
    const native = matchGalleryPreset(step);
    const pick = (allowUsed: boolean): number => {
      // 优先严格匹配 spid + kind + preset
      const exact = hintMeta.findIndex(
        (candidate, idx) =>
          (allowUsed || !used.has(idx))
          && candidate.spid === step.target
          && candidate.kind === step.kind
          && (native.preset === null || candidate.step.preset === native.preset),
      );
      if (exact >= 0) return exact;
      // 原生无法反查 preset 时退化为匹配 spid + kind
      if (native.preset === null) {
        return hintMeta.findIndex(
          (candidate, idx) => (allowUsed || !used.has(idx)) && candidate.spid === step.target && candidate.kind === step.kind,
        );
      }
      return -1;
    };
    const index = pick(false);
    const resolvedIndex = index >= 0 ? index : pick(true);
    if (resolvedIndex < 0) return undefined;
    used.add(resolvedIndex);
    const matchedHint = hintMeta[resolvedIndex].step;
    if (step.buildGroup !== undefined && step.paragraphLevel !== undefined) {
      byBuildGroup.set(step.buildGroup, matchedHint);
    }
    return matchedHint;
  });
}

function summarizeStep(
  step: AnimStep,
  index: number,
  clickGroup: number,
  bySpid: ReadonlyMap<number, SlideElementIndexItem>,
  galleryHint?: GalleryStep,
): AnimationStepSummary {
  const item = bySpid.get(step.target);
  const native = matchGalleryPreset(step);
  const hintCompatible =
    galleryHint !== undefined
    && galleryStepKind(galleryHint) === step.kind
    && (native.preset === null || galleryHint.preset === native.preset);
  const matched = hintCompatible
    ? {
        preset: galleryHint.preset,
        ...(galleryHint.preset !== 'motion' && galleryHint.option !== undefined
          ? { option: galleryHint.option }
          : native.option !== undefined
            ? { option: native.option }
            : {}),
      }
    : native;
  return {
    index,
    clickGroup,
    targetId: item?.id ?? null,
    targetSpid: step.target,
    targetName: item ? item.name : null,
    targetMissing: !item,
    targetHidden: item?.hidden === true,
    kind: step.kind,
    effect: step.effect,
    preset: matched.preset,
    ...(matched.option !== undefined ? { option: matched.option } : {}),
    ...(step.dir !== undefined ? { dir: step.dir } : {}),
    trigger: step.trigger,
    delayMs: step.delayMs,
    durationMs: step.durationMs,
    ...(step.repeat !== undefined ? { repeat: step.repeat } : {}),
    ...(step.after !== undefined ? { after: step.after } : {}),
    ...(step.iterate !== undefined ? { iterate: step.iterate } : {}),
    ...(step.paragraphLevel !== undefined ? { paragraphLevel: step.paragraphLevel } : {}),
    ...(step.paragraphRange !== undefined ? { paragraphRange: { start: step.paragraphRange.start, end: step.paragraphRange.end } } : {}),
    ...(step.motionPath !== undefined ? { motionPath: step.motionPath.map(([x, y]) => [x, y] as const) } : {}),
    ...(step.motionSegments !== undefined ? { motionSegments: step.motionSegments.map((seg) => ({ ...seg })) } : {}),
    ...(step.motionLocked !== undefined ? { motionLocked: step.motionLocked } : {}),
    ...(step.fallbackReason !== undefined ? { fallbackReason: step.fallbackReason } : {}),
  };
}

/** 读取单页的切换效果、主动画序列与交互触发序列结构化摘要。 */
export function readSlideAnimations(doc: EditDoc, slideRef: number | string): SlideAnimationSummary {
  const { slideId, slideNumber } = resolveSlideRef(doc, slideRef);
  const { bySpid } = indexSlideElements(doc, slideId);
  const transitionState = querySlideTransition(doc, [slideId]);
  const legacyState = querySlideAnimations(doc, [slideId]);
  const galleryQuery = safeQueryGallerySteps(doc, slideId);
  const slide = toSlide(doc, slideId);

  const transition: SlideTransitionSummary | null = transitionState.value
    ? {
        type: transitionState.value.type,
        durationMs: transitionState.value.durationMs,
        ...(transitionState.value.dir !== undefined ? { dir: transitionState.value.dir } : {}),
        ...(transitionState.value.advanceAfterMs !== undefined ? { advanceAfterMs: transitionState.value.advanceAfterMs } : {}),
        ...(transitionState.value.morphBy !== undefined ? { morphBy: transitionState.value.morphBy } : {}),
        direct: transitionState.direct,
      }
    : null;

  const mainGalleryHints = galleryQuery.ok ? galleryQuery.steps.filter((step) => !step.triggerTarget) : [];
  const mainSteps = slide.animations ?? [];
  const mainGroups = groupSteps(mainSteps);
  const autoStart = autoStartGroups(mainGroups);
  const resolvedMainHints = resolveGalleryHints(doc, mainGroups, mainGalleryHints);

  const mainSequence: AnimationStepSummary[] = [];
  let mainFlatIndex = 0;
  for (let groupIndex = 0; groupIndex < mainGroups.length; groupIndex++) {
    for (const step of mainGroups[groupIndex]) {
      mainSequence.push(summarizeStep(step, mainFlatIndex, groupIndex, bySpid, resolvedMainHints[mainFlatIndex]));
      mainFlatIndex++;
    }
  }

  const interactiveSequences: InteractiveSequenceSummary[] = (slide.interactiveSequences ?? []).map((sequence, seqIndex) => {
    const triggerItem = bySpid.get(sequence.trigger);
    const seqGroups = groupSteps(sequence.steps);
    const seqHints = galleryQuery.ok
      ? galleryQuery.steps.filter((step) => step.triggerTarget && elementSpid(doc, step.triggerTarget) === sequence.trigger)
      : [];
    const resolvedSeqHints = resolveGalleryHints(doc, seqGroups, seqHints);
    const summarized: AnimationStepSummary[] = [];
    let flatIndex = 0;
    for (let groupIndex = 0; groupIndex < seqGroups.length; groupIndex++) {
      for (const step of seqGroups[groupIndex]) {
        summarized.push(summarizeStep(step, flatIndex, groupIndex, bySpid, resolvedSeqHints[flatIndex]));
        flatIndex++;
      }
    }
    return {
      index: seqIndex,
      triggerId: triggerItem?.id ?? null,
      triggerSpid: sequence.trigger,
      triggerName: triggerItem ? triggerItem.name : null,
      triggerMissing: !triggerItem,
      triggerHidden: triggerItem?.hidden === true,
      restart: sequence.restart,
      totalClickGroups: seqGroups.length,
      steps: summarized,
    };
  });

  const interactiveStepCount = interactiveSequences.reduce((sum, seq) => sum + seq.steps.length, 0);
  const sourceReadonly = !galleryQuery.ok || (legacyState.sourceReadonly && !rawExtensionTimeline(doc, slideId));
  return {
    slideId,
    slideNumber,
    transition,
    editable: !doc.meta.readonly && galleryQuery.ok,
    sourceReadonly,
    ...(!galleryQuery.ok ? { readonlyReason: galleryQuery.reason } : {}),
    totalSteps: mainSequence.length + interactiveStepCount,
    totalClickGroups: mainGroups.length,
    autoStartGroups: autoStart,
    mainSequence,
    interactiveSequences,
  };
}

/** 读取整份文稿（或指定 1-based 页码列表）的动画摘要。 */
export function readPresentationAnimations(doc: EditDoc, slideNumbers?: readonly number[]): PresentationAnimationSummary {
  const targets = slideNumbers !== undefined ? slideNumbers.map((num) => resolveSlideRef(doc, num).slideId) : doc.slideOrder;
  const slides = targets.map((slideId) => readSlideAnimations(doc, slideId));
  return {
    version: 1,
    totalSlides: doc.slideOrder.length,
    animatedSlides: slides.filter((slide) => slide.totalSteps > 0 || (slide.transition !== null && slide.transition.type !== 'none'))
      .length,
    totalSteps: slides.reduce((sum, slide) => sum + slide.totalSteps, 0),
    slides,
  };
}
