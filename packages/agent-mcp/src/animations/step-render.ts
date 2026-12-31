/**
 * 分步静态渲染与按动画步骤展开讲义：
 * - renderSlideAtStep(doc, slideNumber, stepIndex, options)：基于 @web-ppt/core 的
 *   groupSteps / hiddenBefore 与终态样式计算，渲染任意点击步 k=0..total 的 SVG 或 PNG。
 * - expandSlideAnimationSteps(doc, slideNumbers?, options?)：把含动画页的各点击步确定性
 *   展开为独立静帧页，输出原生合法的新 .pptx 字节与页步映射描述，供 PDF 与讲义导出。
 */
import { autoStartGroups, groupSteps, hiddenBefore, parse, scalePathData } from '@web-ppt/core';
import type { AnimStep, Presentation, ShapeElement, Slide, SlideElement, TextMeasure } from '@web-ppt/core';
import { NodeRenderError, renderSlideSvgInNode } from '@web-ppt/core/node';
import type { NodeRasterizer } from '@web-ppt/core/node';
import { createDoc, disposeDoc, Editor, effectiveElement, toSlide } from '@web-ppt/edit-core';
import type { EditDoc, ElementId, SlideId } from '@web-ppt/edit-core';
import { createAnimationEditor } from '@web-ppt/edit-core/animations';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import { indexSlideElements, rawExtensionTimeline, resolveSlideRef } from './read';
import { removeElementCompletely } from './recipes';

export class StepRenderError extends Error {
  constructor(
    readonly reason: 'invalid-step-index' | 'invalid-slide' | 'expand-failed',
    message: string,
  ) {
    super(message);
    this.name = 'StepRenderError';
  }
}

export interface SettledElementStyle {
  readonly dx: number;
  readonly dy: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotateDeg: number;
  readonly opacity?: number;
  readonly dimmed: boolean;
}

export interface SlideStepState {
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly autoStartGroups: 0 | 1;
  readonly hiddenSpids: ReadonlySet<number>;
  readonly visibleElementIds: readonly ElementId[];
  readonly hiddenElementIds: readonly ElementId[];
  readonly dimmedElementIds: readonly ElementId[];
  readonly activeStepElementIds: readonly ElementId[];
  readonly settledBySpid: ReadonlyMap<number, SettledElementStyle>;
  readonly settledByElementId: Readonly<Record<ElementId, SettledElementStyle>>;
}

export interface StepStateOptions {
  /** 可选：指定各交互序列已点击的步数（key 为触发器 ElementId 或数值 spid 字符串）。 */
  readonly interactiveSteps?: Readonly<Record<string, number>>;
}

interface MutableSettled {
  dx: number;
  dy: number;
  scaleX: number;
  scaleY: number;
  rotateDeg: number;
  opacity?: number;
  dimmed: boolean;
}

function getOrCreateSettled(map: Map<number, MutableSettled>, spid: number): MutableSettled {
  let state = map.get(spid);
  if (!state) {
    state = { dx: 0, dy: 0, scaleX: 1, scaleY: 1, rotateDeg: 0, dimmed: false };
    map.set(spid, state);
  }
  return state;
}

/** 对齐 viewer-core/src/settled.ts 语义，按顺序结算单个动画步留下的终态变换与透明度。 */
function applySettledStep(map: Map<number, MutableSettled>, step: AnimStep): void {
  if (step.mediaCommand) return;
  const state = getOrCreateSettled(map, step.target);
  if (step.kind === 'entrance') {
    // 重新入场时恢复满不透明度，避免前序 dim 状态残留
    state.opacity = undefined;
    state.dimmed = false;
    if (step.effect === 'grow' && step.rotation) {
      state.rotateDeg = (state.rotateDeg + step.rotation.to) % 360;
    }
  } else if (step.kind === 'exit') {
    state.dimmed = false;
  } else if (step.kind === 'motion') {
    const path = step.motionPath;
    if (path && path.length > 0) {
      const [dx, dy] = path[path.length - 1];
      state.dx += dx;
      state.dy += dy;
    }
  } else if (step.kind === 'emphasis') {
    if (step.effect === 'grow') {
      state.scaleX *= step.scale?.toX ?? 1.25;
      state.scaleY *= step.scale?.toY ?? 1.25;
    } else if (step.effect === 'spin') {
      state.rotateDeg = (state.rotateDeg + (step.rotation?.to ?? 360)) % 360;
    } else if (!step.fallbackReason) {
      state.opacity = 0.5;
    }
  }
  if (step.after === 'dim') {
    state.opacity = 0.4;
    state.dimmed = true;
  } else if (step.after === 'hide') {
    state.dimmed = false;
  }
}

/** 计算指定页在第 stepIndex（0..totalSteps）个点击步后的可见性、变暗集与终态变换。 */
export function computeSlideStepState(
  doc: EditDoc,
  slideRef: number | string,
  stepIndex: number,
  options: StepStateOptions = {},
): SlideStepState {
  let resolved: { readonly slideId: SlideId; readonly slideNumber: number };
  try {
    resolved = resolveSlideRef(doc, slideRef);
  } catch (error) {
    throw new StepRenderError('invalid-slide', error instanceof Error ? error.message : String(error));
  }
  const { slideId, slideNumber } = resolved;
  const slide = toSlide(doc, slideId);
  const { items, byId, bySpid } = indexSlideElements(doc, slideId);
  const groups = groupSteps(slide.animations);
  const totalSteps = groups.length;
  const autoStart = autoStartGroups(groups);

  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex > totalSteps) {
    throw new StepRenderError('invalid-step-index', `动画步号越界：${stepIndex}（页面 ${slideNumber} 允许 0–${totalSteps}）`);
  }

  const hiddenSpids = groups.length ? hiddenBefore(groups, stepIndex) : new Set<number>();
  const settledMutable = new Map<number, MutableSettled>();

  for (let i = 0; i < stepIndex; i++) {
    for (const step of groups[i]) applySettledStep(settledMutable, step);
  }

  // 合并交互触发序列：默认未触发（0 步），若调用方显式指定了 interactiveSteps 则按步推进
  for (const sequence of slide.interactiveSequences ?? []) {
    const seqGroups = groupSteps(sequence.steps);
    const triggerItem = bySpid.get(sequence.trigger);
    const requested =
      (triggerItem ? options.interactiveSteps?.[triggerItem.id] : undefined) ?? options.interactiveSteps?.[String(sequence.trigger)] ?? 0;
    const clampedSeqStep = Math.max(0, Math.min(seqGroups.length, Math.trunc(requested)));
    const seqHidden = hiddenBefore(seqGroups, clampedSeqStep);
    for (const spid of seqHidden) hiddenSpids.add(spid);
    if (clampedSeqStep > 0) {
      for (let i = 0; i < clampedSeqStep; i++) {
        for (const step of seqGroups[i]) {
          if (step.after === 'hide' || step.kind === 'exit') hiddenSpids.add(step.target);
          else if (step.kind === 'entrance') hiddenSpids.delete(step.target);
          applySettledStep(settledMutable, step);
        }
      }
    }
  }

  // 用户手动隐藏的元素在所有步骤下均保持隐藏
  for (const item of items) {
    if (item.hidden && item.spid !== undefined) hiddenSpids.add(item.spid);
  }

  // 沿父链传播组隐藏：避免祖先组隐藏时后代被误判为可见
  const isEffectivelyHidden = (id: ElementId): boolean => {
    let cursor: ElementId | null = id;
    const visited = new Set<ElementId>();
    while (cursor !== null) {
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const item = byId.get(cursor);
      if (!item) break;
      if (item.hidden || (item.spid !== undefined && hiddenSpids.has(item.spid))) return true;
      cursor = item.parentId;
    }
    return false;
  };

  const visibleElementIds: ElementId[] = [];
  const hiddenElementIds: ElementId[] = [];
  const dimmedElementIds: ElementId[] = [];
  const settledBySpid = new Map<number, SettledElementStyle>();
  const settledByElementId: Record<ElementId, SettledElementStyle> = {};

  for (const [spid, raw] of settledMutable) {
    const frozen: SettledElementStyle = {
      dx: raw.dx,
      dy: raw.dy,
      scaleX: raw.scaleX,
      scaleY: raw.scaleY,
      rotateDeg: raw.rotateDeg,
      ...(raw.opacity !== undefined ? { opacity: raw.opacity } : {}),
      dimmed: raw.dimmed,
    };
    settledBySpid.set(spid, frozen);
  }

  for (const item of items) {
    const hidden = isEffectivelyHidden(item.id);
    if (hidden) hiddenElementIds.push(item.id);
    else visibleElementIds.push(item.id);
    const settled = item.spid !== undefined ? settledBySpid.get(item.spid) : undefined;
    if (settled) {
      settledByElementId[item.id] = settled;
      if (!hidden && settled.dimmed) dimmedElementIds.push(item.id);
    }
  }

  const activeSet = new Set<ElementId>();
  if (stepIndex > 0) {
    for (const step of groups[stepIndex - 1]) {
      const targetItem = bySpid.get(step.target);
      if (targetItem) activeSet.add(targetItem.id);
    }
  }

  return {
    slideId,
    slideNumber,
    stepIndex,
    totalSteps,
    autoStartGroups: autoStart,
    hiddenSpids,
    visibleElementIds,
    hiddenElementIds,
    dimmedElementIds,
    activeStepElementIds: [...activeSet],
    settledBySpid,
    settledByElementId,
  };
}

function applySettledGeometry(elements: readonly SlideElement[], settledBySpid: ReadonlyMap<number, SettledElementStyle>): SlideElement[] {
  return elements.map((original) => {
    const el = structuredClone(original);
    const settled = el.id !== undefined ? settledBySpid.get(el.id) : undefined;
    if (settled) {
      if (settled.scaleX !== 1 || settled.scaleY !== 1) {
        const nextW = Math.max(1, el.w * settled.scaleX);
        const nextH = Math.max(1, el.h * settled.scaleY);
        el.x -= (nextW - el.w) / 2;
        el.y -= (nextH - el.h) / 2;
        el.w = nextW;
        el.h = nextH;
        if (el.kind === 'shape') {
          if (el.path) el.path = scalePathData(el.path, settled.scaleX, settled.scaleY);
          if (el.subPaths) {
            el.subPaths = el.subPaths.map((sp) => ({ ...sp, d: scalePathData(sp.d, settled.scaleX, settled.scaleY) }));
          }
          if (el.textRect) {
            el.textRect = {
              x: el.textRect.x * settled.scaleX,
              y: el.textRect.y * settled.scaleY,
              w: el.textRect.w * settled.scaleX,
              h: el.textRect.h * settled.scaleY,
            };
          }
        }
      }
      if (settled.dx !== 0 || settled.dy !== 0) {
        el.x += settled.dx;
        el.y += settled.dy;
      }
      if (settled.rotateDeg !== 0) {
        el.rot = ((el.rot ?? 0) + settled.rotateDeg) % 360;
      }
    }
    if (el.kind === 'group') {
      el.children = applySettledGeometry(el.children, settledBySpid);
    }
    return el;
  });
}

/**
 * 给 renderSlideSvgInNode 产出的 <g data-el="spid" ...> 精准注入终态 opacity 与原生 SVG visibility 属性：
 * - 隐藏元素附加 visibility="hidden" 属性（兼容不解析 CSS style.visibility 的 SVG 光栅化器如 resvg）；
 * - 绝不对可见后代写 visibility="visible"，严格规避祖先组隐藏被后代覆盖的陷阱；
 * - 变暗或透明强调元素附加 opacity="..." 属性。
 */
function postProcessStepSvg(
  svg: string,
  hiddenSpids: ReadonlySet<number>,
  settledBySpid: ReadonlyMap<number, SettledElementStyle>,
): string {
  if (!hiddenSpids.size && !settledBySpid.size) return svg;
  return svg.replace(/<g data-el="(\d+)" style="([^"]*)">/g, (match, rawId: string, style: string) => {
    const spid = Number(rawId);
    const hidden = hiddenSpids.has(spid);
    const opacity = !hidden ? settledBySpid.get(spid)?.opacity : undefined;
    if (!hidden && (opacity === undefined || opacity >= 1)) return match;
    const attrs: string[] = [`data-el="${rawId}"`];
    if (hidden) attrs.push('visibility="hidden"');
    if (opacity !== undefined && opacity < 1) attrs.push(`opacity="${opacity}"`);
    attrs.push(`style="${style}"`);
    return `<g ${attrs.join(' ')}>`;
  });
}

export interface StepRenderOptions extends StepStateOptions {
  readonly format?: 'svg' | 'png';
  readonly measureText: TextMeasure;
  readonly rasterize?: NodeRasterizer;
  readonly scale?: number;
  readonly idPrefix?: string;
  readonly includeNotes?: boolean;
  readonly showComments?: boolean;
  readonly presentation?: Presentation;
}

export interface StepRenderResult {
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly autoStartGroups: 0 | 1;
  readonly format: 'svg' | 'png';
  /** SVG 源码字符串或 PNG 的 base64 字符串 */
  readonly data: string;
  readonly visibleElementIds: readonly ElementId[];
  readonly hiddenElementIds: readonly ElementId[];
  readonly dimmedElementIds: readonly ElementId[];
  readonly activeStepElementIds: readonly ElementId[];
  readonly settledTransforms: Readonly<Record<ElementId, SettledElementStyle>>;
}

/** 渲染指定页在第 stepIndex（0..totalSteps）个动画点击步的静态 SVG 或 PNG。 */
export async function renderSlideAtStep(
  doc: EditDoc,
  slideNumber: number,
  stepIndex: number,
  options: StepRenderOptions,
): Promise<StepRenderResult> {
  const format = options.format ?? 'svg';
  const stepState = computeSlideStepState(doc, slideNumber, stepIndex, options);
  const slides = doc.slideOrder.map((id) => toSlide(doc, id));
  const baseSlide = slides[stepState.slideNumber - 1];
  const settledSlide: Slide = {
    ...baseSlide,
    elements: applySettledGeometry(baseSlide.elements, stepState.settledBySpid),
  };
  const presentation: Presentation = {
    ...options.presentation,
    width: doc.meta.width,
    height: doc.meta.height,
    source: doc.meta.source,
    slides: slides.map((s, idx) => (idx === stepState.slideNumber - 1 ? settledSlide : s)),
  };

  const rawSvg = renderSlideSvgInNode(presentation, settledSlide, {
    measureText: options.measureText,
    hiddenElements: [...stepState.hiddenSpids],
    idPrefix: options.idPrefix ?? `step-s${stepState.slideNumber}-k${stepIndex}-`,
    includeNotes: options.includeNotes,
    showComments: options.showComments,
  });
  const svg = postProcessStepSvg(rawSvg, stepState.hiddenSpids, stepState.settledBySpid);

  let data = svg;
  if (format === 'png') {
    if (typeof options.rasterize !== 'function') {
      throw new NodeRenderError('node-rasterizer-required', '渲染分步 PNG 需要显式注入 rasterize 光栅化函数');
    }
    const scale = options.scale ?? 2;
    const width = Math.max(1, Math.round(presentation.width * scale));
    const height = Math.max(1, Math.round(presentation.height * scale));
    const pngBytes = await options.rasterize(svg, { width, height });
    if (!(pngBytes instanceof Uint8Array) || pngBytes.length === 0) {
      throw new NodeRenderError('node-rasterizer-required', 'rasterize 必须返回非空 PNG 字节（Uint8Array）');
    }
    data = Buffer.from(pngBytes).toString('base64');
  }

  return {
    slideId: stepState.slideId,
    slideNumber: stepState.slideNumber,
    stepIndex: stepState.stepIndex,
    totalSteps: stepState.totalSteps,
    autoStartGroups: stepState.autoStartGroups,
    format,
    data,
    visibleElementIds: stepState.visibleElementIds,
    hiddenElementIds: stepState.hiddenElementIds,
    dimmedElementIds: stepState.dimmedElementIds,
    activeStepElementIds: stepState.activeStepElementIds,
    settledTransforms: stepState.settledByElementId,
  };
}

// ---------------- 按动画步骤展开讲义：expandSlideAnimationSteps ----------------

export interface ExpandAnimationStepsOptions {
  /** 是否保留点击动画初始帧（k=0，点击前状态）；默认 true（自动开始页自动从 1 起） */
  readonly includeInitialStep?: boolean;
  /** 当 k=0 时所有页面内容元素均被隐藏，是否跳过空白初始帧；默认 false */
  readonly skipEmptyInitialStep?: boolean;
  /** 是否在静帧页对 after:'dim' 元素写出 0.4 透明外观；默认 true */
  readonly applyDimStyle?: boolean;
  /** 是否为展开页标注或提取 [step:k] 分步讲稿备注：'auto'（默认，仅原页含备注时写入）| true | false */
  readonly annotateStepNotes?: boolean | 'auto';
}

export interface ExpandedSlideEntry {
  readonly outputSlideNumber: number;
  readonly sourceSlideNumber: number;
  readonly sourceSlideId: SlideId;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly visibleCount: number;
  readonly hiddenCount: number;
  readonly dimmedCount: number;
}

export interface ExpandAnimationStepsResult {
  readonly bytes: Uint8Array;
  readonly sourceSlideCount: number;
  readonly outputSlideCount: number;
  readonly expandedSlides: readonly ExpandedSlideEntry[];
}

function dimDrawingColor(color: string, factor = 0.4): string | null {
  const hex6 = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex6) {
    const r = Number.parseInt(hex6[1].slice(0, 2), 16);
    const g = Number.parseInt(hex6[1].slice(2, 4), 16);
    const b = Number.parseInt(hex6[1].slice(4, 6), 16);
    const alpha = Math.round(factor * 1000) / 1000;
    return `rgba(${r},${g},${b},${alpha})`;
  }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?\)$/i.exec(color);
  if (rgba) {
    const baseAlpha = rgba[4] === undefined ? 1 : Number(rgba[4]);
    const nextAlpha = Math.max(0.05, Math.min(1, Math.round(baseAlpha * factor * 1000) / 1000));
    return `rgba(${rgba[1]},${rgba[2]},${rgba[3]},${nextAlpha})`;
  }
  return null;
}

/** 将处于 dim 状态的保留形状在静帧 PPTX 中落盘为半透明外观（安全容错，不因特殊填充中断）。 */
function applyDimAppearanceToElement(editor: Editor, id: ElementId): void {
  const record = editor.doc.elements[id];
  if (!record || record.meta.editable === 'none') return;
  const el = effectiveElement(editor.doc, id);
  if (el.kind === 'group') {
    for (const childId of record.children ?? []) applyDimAppearanceToElement(editor, childId);
    return;
  }
  if (el.kind !== 'shape') return;
  const shape = el as ShapeElement;
  if (shape.fill?.type === 'solid') {
    const dimmed = dimDrawingColor(shape.fill.color);
    if (dimmed) {
      try {
        editor.exec({ type: 'SetFill', id, fill: { type: 'solid', color: dimmed } });
      } catch {
        /* 跳过不可写填充 */
      }
    }
  } else if (shape.fill?.type === 'gradient') {
    const stops = shape.fill.stops.map((stop) => ({
      ...stop,
      color: dimDrawingColor(stop.color) ?? stop.color,
    }));
    try {
      editor.exec({ type: 'SetFill', id, fill: { ...shape.fill, stops } });
    } catch {
      /* 跳过不可写渐变 */
    }
  }
  if (shape.stroke) {
    const dimmedStroke = dimDrawingColor(shape.stroke.color);
    if (dimmedStroke) {
      try {
        editor.exec({ type: 'SetStroke', id, stroke: { ...shape.stroke, color: dimmedStroke } });
      } catch {
        /* 跳过不可写描边 */
      }
    }
  }
  if (shape.text?.paragraphs.length) {
    for (let p = 0; p < shape.text.paragraphs.length; p++) {
      const paragraph = shape.text.paragraphs[p];
      for (let r = 0; r < paragraph.runs.length; r++) {
        const run = paragraph.runs[r];
        if (!run.text.length) continue;
        const dimmedText = dimDrawingColor(run.color);
        if (!dimmedText) continue;
        try {
          editor.exec({
            type: 'SetRunProps',
            id,
            range: { from: { p, r, off: 0 }, to: { p, r, off: run.text.length } },
            props: { color: dimmedText },
          });
        } catch {
          /* 跳过字段或只读 run */
        }
      }
    }
  }
}

/** 按 [step:k] 约定提取当前步骤讲稿；若原备注不含步标记则附加简洁页步注释。 */
function formatExpandedStepNotes(originalNotes: string, stepIndex: number, totalSteps: number): string {
  const stepTag = `[step:${stepIndex}]`;
  const lines = originalNotes.split(/\r?\n/);
  const hasStepTags = lines.some((line) => /^\s*\[step:\d+\]/i.test(line));
  if (hasStepTags) {
    const collected: string[] = [];
    let currentStep: number | null = null;
    for (const line of lines) {
      const match = /^\s*\[step:(\d+)\]\s*(.*)$/i.exec(line);
      if (match) {
        currentStep = Number(match[1]);
        if (currentStep === stepIndex && match[2]) collected.push(match[2]);
      } else if (currentStep === stepIndex) {
        collected.push(line);
      }
    }
    const matched = collected.join('\n').trim();
    if (matched) return `${stepTag} (${stepIndex}/${totalSteps})\n${matched}`;
  }
  const base = originalNotes.trim();
  const header = `[step:${stepIndex}/${totalSteps}]`;
  return base ? `${header}\n${base}` : header;
}

/**
 * 将文稿中指定页面（默认全部页面）的动画点击步确定性展开成独立静帧页，
 * 输出可直接交给 PowerPoint / LibreOffice / PDF / 讲义导出的原生 .pptx 字节。
 * 不修改调用方传入的 EditDoc。
 */
export async function expandSlideAnimationSteps(
  doc: EditDoc,
  slideNumbers?: readonly number[],
  options: ExpandAnimationStepsOptions = {},
): Promise<ExpandAnimationStepsResult> {
  const sourceSlideCount = doc.slideOrder.length;
  const selectedNumbers =
    slideNumbers !== undefined ? slideNumbers.map((num) => resolveSlideRef(doc, num).slideNumber) : doc.slideOrder.map((_, idx) => idx + 1);
  const selectedSet = new Set(selectedNumbers);

  // 先序列化当前 doc 到独立字节再重开成干净工作副本，确保零副作用且具备完整 OPC 克隆能力
  const serialized = await serializeEditDoc(doc);
  if (serialized.package !== doc.package) disposeOpcPackage(serialized.package);
  const pres = await parse(serialized.bytes, { edit: true, keepPackage: true, lazy: false });
  const tempDoc = createDoc(pres, { idPrefix: 'expand-' });
  const tempEditor = new Editor(tempDoc);

  try {
    const animEditor = createAnimationEditor(tempEditor);
    const initialSlideIds = [...tempDoc.slideOrder];
    const expandedSlides: ExpandedSlideEntry[] = [];

    for (let srcIdx = 0; srcIdx < initialSlideIds.length; srcIdx++) {
      const sourceSlideNumber = srcIdx + 1;
      const sourceSlideId = doc.slideOrder[srcIdx];
      const tempSlideId = initialSlideIds[srcIdx];
      const slideProjection = toSlide(tempDoc, tempSlideId);
      const groups = groupSteps(slideProjection.animations);
      const totalSteps = groups.length;
      const autoStart = autoStartGroups(groups);
      const originalNotes = slideProjection.notes ?? '';

      if (!selectedSet.has(sourceSlideNumber) || totalSteps === 0) {
        const state0 = computeSlideStepState(tempDoc, tempSlideId, 0);
        expandedSlides.push({
          outputSlideNumber: 0,
          sourceSlideNumber,
          sourceSlideId,
          stepIndex: totalSteps,
          totalSteps,
          visibleCount: state0.visibleElementIds.length,
          hiddenCount: state0.hiddenElementIds.length,
          dimmedCount: state0.dimmedElementIds.length,
        });
        continue;
      }

      const startStep = options.includeInitialStep === false ? Math.min(1, totalSteps) : autoStart === 1 ? 1 : 0;
      const stepList: number[] = [];
      for (let k = startStep; k <= totalSteps; k++) {
        if (k === 0 && options.skipEmptyInitialStep) {
          const previewState = computeSlideStepState(tempDoc, tempSlideId, 0);
          if (previewState.visibleElementIds.length === 0) continue;
        }
        stepList.push(k);
      }
      if (!stepList.length) stepList.push(totalSteps);

      // 预先计算每一步的隐藏 spid、变暗 spid 与终态几何，再克隆并逐帧静态化
      const stepPlans = stepList.map((k) => computeSlideStepState(tempDoc, tempSlideId, k));

      // 复制出 stepList.length - 1 个连续副本：DuplicateSlide 紧插在源页后，按序收集全部帧 SlideId
      const frameSlideIds: SlideId[] = [tempSlideId];
      let anchorSlideId = tempSlideId;
      for (let i = 1; i < stepList.length; i++) {
        tempEditor.exec({ type: 'DuplicateSlide', id: anchorSlideId });
        const insertedIndex = tempDoc.slideOrder.indexOf(anchorSlideId) + 1;
        anchorSlideId = tempDoc.slideOrder[insertedIndex];
        frameSlideIds.push(anchorSlideId);
      }

      for (let i = 0; i < frameSlideIds.length; i++) {
        const frameSlideId = frameSlideIds[i];
        const plan = stepPlans[i];

        // 1) 立即清掉所有动画（含 DuplicateSlide 复制过来的 extension timeline），把该页变成纯静帧
        if (
          rawExtensionTimeline(tempDoc, frameSlideId) !== undefined
          || tempDoc.slides[frameSlideId].src.animations?.length
          || tempDoc.slides[frameSlideId].src.interactiveSequences?.length
        ) {
          animEditor.set(frameSlideId, []);
        }
        if (tempDoc.slides[frameSlideId].ovr.animations?.length) {
          tempEditor.exec({ type: 'SetAnimations', slideId: frameSlideId, steps: [] });
        }

        // 2) 删除本步隐藏的元素（按父优先剪枝，避免重复删已随祖先移除的后代）
        const { items, byId } = indexSlideElements(tempDoc, frameSlideId);
        const toRemoveIds: ElementId[] = [];
        const hiddenIdSet = new Set<ElementId>();
        for (const item of items) {
          if (item.spid !== undefined && plan.hiddenSpids.has(item.spid)) {
            hiddenIdSet.add(item.id);
          }
        }
        for (const item of items) {
          if (!hiddenIdSet.has(item.id)) continue;
          // 祖先已在删除集里则无需单独删子元素
          let ancestor = item.parentId;
          let ancestorRemoved = false;
          while (ancestor !== null) {
            if (hiddenIdSet.has(ancestor)) {
              ancestorRemoved = true;
              break;
            }
            ancestor = byId.get(ancestor)?.parentId ?? null;
          }
          if (!ancestorRemoved) toRemoveIds.push(item.id);
        }
        for (const id of toRemoveIds) {
          removeElementCompletely(tempEditor, id);
        }

        // 3) 对保留下来的元素应用 motion/emphasis 终态变换与 dim 静态外观
        const surviving = indexSlideElements(tempDoc, frameSlideId);
        for (const item of surviving.items) {
          if (item.spid === undefined) continue;
          const settled = plan.settledBySpid.get(item.spid);
          if (!settled) continue;
          if (settled.dx !== 0 || settled.dy !== 0 || settled.scaleX !== 1 || settled.scaleY !== 1 || settled.rotateDeg !== 0) {
            const current = effectiveElement(tempDoc, item.id);
            const nextW = Math.max(1, current.w * settled.scaleX);
            const nextH = Math.max(1, current.h * settled.scaleY);
            const nextX = current.x - (nextW - current.w) / 2 + settled.dx;
            const nextY = current.y - (nextH - current.h) / 2 + settled.dy;
            const nextRot = ((current.rot ?? 0) + settled.rotateDeg) % 360;
            try {
              tempEditor.exec({ type: 'SetXfrm', id: item.id, x: nextX, y: nextY, w: nextW, h: nextH, rot: nextRot });
            } catch {
              /* 只读或受限框架跳过 */
            }
          }
          if (options.applyDimStyle !== false && settled.dimmed) {
            applyDimAppearanceToElement(tempEditor, item.id);
          }
        }

        // 4) 可选写入分步讲稿备注（默认 'auto'：仅当原页含备注时拆分或标注，避免给无备注页面凭空增加 notesMaster 闭包）
        const noteMode = options.annotateStepNotes ?? 'auto';
        if (noteMode === true || (noteMode === 'auto' && originalNotes.trim().length > 0)) {
          const noteText = formatExpandedStepNotes(originalNotes, plan.stepIndex, totalSteps);
          tempEditor.exec({ type: 'SetNotes', id: frameSlideId, text: noteText });
        }

        expandedSlides.push({
          outputSlideNumber: 0,
          sourceSlideNumber,
          sourceSlideId,
          stepIndex: plan.stepIndex,
          totalSteps,
          visibleCount: plan.visibleElementIds.length,
          hiddenCount: plan.hiddenElementIds.length,
          dimmedCount: plan.dimmedElementIds.length,
        });
      }
    }

    const finalOutput = await serializeEditDoc(tempDoc);
    if (finalOutput.package !== tempDoc.package) disposeOpcPackage(finalOutput.package);
    const numbered: ExpandedSlideEntry[] = expandedSlides.map((entry, idx) => ({
      ...entry,
      outputSlideNumber: idx + 1,
    }));
    return {
      bytes: finalOutput.bytes,
      sourceSlideCount,
      outputSlideCount: tempDoc.slideOrder.length,
      expandedSlides: numbered,
    };
  } finally {
    tempEditor.dispose();
    disposeDoc(tempDoc);
    pres.dispose?.();
  }
}
