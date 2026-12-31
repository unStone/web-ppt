/**
 * 动画预设封装与 5 种高层教学流程编排原语编译器：
 * 1) sequence-focus：多步骤依次出现/高亮 + 上一步自动变暗(dim) + 可选解说框交替显隐
 * 2) flow-build：节点→连接线→节点拓扑级联构建（自动重算序号与连线擦除方向）
 * 3) trigger-reveal：点击触发元素展开解析/卡片序列（interactiveSequences）
 * 4) morph-evolve：克隆当前页并应用变化 + 自动配置 morph 平滑切换生成演进页
 * 5) timeline-patch：按步号增删改/调速/重排/动画刷
 *
 * 所有动画编排输出合法 GalleryStep[] 并经 createAnimationEditor 写入 EditDoc，
 * 保证保存产物原生兼容 PowerPoint / LibreOffice。
 */
import type { AnimStep, Transition } from '@web-ppt/core';
import { effectiveElement, querySlideTransition } from '@web-ppt/edit-core';
import type { Command, EditDoc, Editor, ElementId, SlideId } from '@web-ppt/edit-core';
import { animationPresets, createAnimationEditor, motionPresets, reversePath } from '@web-ppt/edit-core/animations';
import type { GalleryEffect, GalleryStep, Segment } from '@web-ppt/edit-core/animations';
import {
  indexSlideElements,
  rawExtensionTimeline,
  readSlideAnimations,
  resolveSlideRef,
  safeQueryGallerySteps,
  UNSUPPORTED_PLAYBACK_PRESETS,
} from './read';
import type { SlideAnimationSummary, SlideElementIndexItem } from './read';

// ---------------- 95 预设与运动路径封装 ----------------

export interface AnimationPresetInfo {
  readonly name: GalleryEffect;
  readonly presetClass: 'entr' | 'exit' | 'emph';
  readonly presetId: number;
  readonly subtype: number;
  readonly durationMs: number;
  readonly timed: boolean;
  readonly options: readonly string[];
  readonly playbackSupported: boolean;
  readonly fallbackReason?: 'unsupported-animation-preset';
}

export interface AnimationPresetFilter {
  readonly presetClass?: 'entr' | 'exit' | 'emph';
  readonly playbackSupportedOnly?: boolean;
  readonly query?: string;
}

const PRESET_MAP: ReadonlyMap<GalleryEffect, AnimationPresetInfo> = new Map(
  animationPresets.map((preset) => {
    const unsupported = UNSUPPORTED_PLAYBACK_PRESETS.has(preset.name);
    const info: AnimationPresetInfo = {
      name: preset.name,
      presetClass: preset.presetClass,
      presetId: preset.presetId,
      subtype: preset.subtype,
      durationMs: preset.durationMs,
      timed: preset.timed,
      options: preset.options.map((opt) => opt.value),
      playbackSupported: !unsupported,
      ...(unsupported ? { fallbackReason: 'unsupported-animation-preset' as const } : {}),
    };
    return [preset.name, info] as const;
  }),
);

/** 列出全部 95 项动画预设（支持按类别、浏览器原生支持、关键字筛选）。 */
export function listAnimationPresets(filter: AnimationPresetFilter = {}): readonly AnimationPresetInfo[] {
  const keyword = filter.query?.trim().toLowerCase();
  const list: AnimationPresetInfo[] = [];
  for (const info of PRESET_MAP.values()) {
    if (filter.presetClass && info.presetClass !== filter.presetClass) continue;
    if (filter.playbackSupportedOnly && !info.playbackSupported) continue;
    if (keyword && !info.name.toLowerCase().includes(keyword)) continue;
    list.push(info);
  }
  return list;
}

/** 查询单个动画预设的元数据与可选方向/变体。 */
export function getAnimationPreset(name: string): AnimationPresetInfo | undefined {
  return PRESET_MAP.get(name as GalleryEffect);
}

/** 返回全部内置贝塞尔/折线运动路径预设（深拷贝防止外部篡改）。 */
export function listMotionPathPresets(): Readonly<Record<keyof typeof motionPresets, readonly Segment[]>> {
  const entries = Object.entries(motionPresets).map(([key, segments]) => [key, segments.map((seg) => ({ ...seg }))]);
  return Object.fromEntries(entries) as Record<keyof typeof motionPresets, readonly Segment[]>;
}

/** 反转一段运动路径（包含折线与三次贝塞尔段）。 */
export function reverseMotionPath(path: readonly Segment[]): Segment[] {
  return reversePath(path);
}

// ---------------- 与 assets-story 共享的数据契约 ----------------

/** 元素引用：支持稳定 elementId、元素名称 elementName，或纯字符串（优先按 ID 再按页内名称匹配）。 */
export type ElementRef = string | { readonly elementId: string } | { readonly elementName: string };

/** 原始动画步输入（支持全部 95 预设 + 贝塞尔运动路径 + 触发器 + after/iterate/paragraphLevel/repeat）。 */
export type RecipeRawStep = {
  readonly target: ElementRef;
  readonly trigger?: AnimStep['trigger'];
  readonly durationMs?: number;
  readonly delayMs?: number;
  readonly triggerTarget?: ElementRef;
  readonly restart?: 'always' | 'never' | 'whenNotActive';
  readonly repeat?: number;
  readonly after?: 'hide' | 'dim';
  readonly iterate?: 'word' | 'letter';
  readonly paragraphLevel?: number;
} & (
  | { readonly preset: GalleryEffect; readonly option?: string }
  | { readonly preset: 'motion'; readonly path: readonly Segment[]; readonly locked?: boolean }
  | { readonly preset: 'motion'; readonly motionPreset: keyof typeof motionPresets; readonly reverse?: boolean; readonly locked?: boolean }
);

/** 1) sequence-focus：多步骤依次出现/高亮 + 上一步自动变暗(dim) + 可选解说框交替显隐 */
export interface SequenceFocusStep {
  readonly targets: readonly ElementRef[];
  readonly callout?: ElementRef | readonly ElementRef[];
  readonly entrancePreset?: GalleryEffect;
  readonly entranceOption?: string;
  readonly emphasisPreset?: GalleryEffect;
  readonly dimPrevious?: boolean;
  readonly durationMs?: number;
  readonly delayMs?: number;
  readonly iterate?: 'word' | 'letter';
  readonly paragraphLevel?: number;
}

export interface SequenceFocusRecipe {
  readonly kind: 'sequence-focus';
  readonly steps: readonly SequenceFocusStep[];
  /** 'reveal-and-dim'（默认：逐个入场并变暗上一步）或 'highlight-existing'（元素常驻，逐个强调+变暗） */
  readonly mode?: 'reveal-and-dim' | 'highlight-existing';
  readonly defaultEntrance?: GalleryEffect;
  readonly calloutExitPreset?: GalleryEffect;
  /** 是否替换当前页主序列（默认 true）；交互序列保持不动 */
  readonly replace?: boolean;
}

/** 2) flow-build：节点→连接线→节点拓扑级联构建 */
export interface FlowBuildNode {
  readonly id?: string;
  readonly targets: readonly ElementRef[];
  readonly preset?: GalleryEffect;
  readonly option?: string;
  readonly durationMs?: number;
}

export interface FlowBuildEdge {
  readonly from: string;
  readonly to: string;
  readonly connector: ElementRef | readonly ElementRef[];
  readonly preset?: GalleryEffect;
  readonly option?: string;
  readonly durationMs?: number;
}

export interface FlowBuildRecipe {
  readonly kind: 'flow-build';
  readonly nodes: readonly FlowBuildNode[];
  readonly edges?: readonly FlowBuildEdge[];
  /**
   * 级联节奏：
   * - 'edge-with-target'（默认）：首节点第 1 击；后续每击「连线擦除 -> 目标节点 afterPrev 入场」
   * - 'nodes-then-edges'：先按拓扑序逐个呈现所有节点，再呈现连线
   */
  readonly pacing?: 'edge-with-target' | 'nodes-then-edges';
  readonly defaultNodePreset?: GalleryEffect;
  readonly defaultEdgePreset?: GalleryEffect;
  readonly durationMs?: number;
  readonly replace?: boolean;
}

/** 3) trigger-reveal：点击触发元素展开解析/卡片序列 */
export interface TriggerRevealBinding {
  readonly trigger: ElementRef;
  readonly targets: readonly ElementRef[];
  readonly preset?: GalleryEffect;
  readonly option?: string;
  readonly durationMs?: number;
  readonly revealMode?: 'together' | 'per-click';
  readonly restart?: 'always' | 'never' | 'whenNotActive';
  readonly hideAfter?: boolean;
}

export interface TriggerRevealRecipe {
  readonly kind: 'trigger-reveal';
  readonly bindings: readonly TriggerRevealBinding[];
  /** 是否保留页面已有主序列与未冲突的其他触发器（默认 true） */
  readonly preserveMainSequence?: boolean;
}

/** 4) morph-evolve：克隆当前页并应用变化 + 自动配置 morph 切换 */
export interface MorphElementChange {
  readonly target: ElementRef;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly rot?: number;
  readonly dx?: number;
  readonly dy?: number;
  readonly scale?: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly hidden?: boolean;
  readonly remove?: boolean;
  readonly fillColor?: string;
}

export interface MorphEvolveRecipe {
  readonly kind: 'morph-evolve';
  readonly changes: readonly MorphElementChange[];
  readonly durationMs?: number;
  readonly morphBy?: Transition['morphBy'];
  /** 克隆演进页是否清空继承的旧元素动画（默认 true，避免演进页重复播放） */
  readonly clearClonedAnimations?: boolean;
  readonly notes?: string;
}

/** 5) timeline-patch：按步号增删改/调速/重排/动画刷 */
export type TimelinePatchOp =
  | { readonly op: 'insert'; readonly index?: number; readonly step: RecipeRawStep }
  | { readonly op: 'remove'; readonly index: number }
  | {
      readonly op: 'update';
      readonly index: number;
      readonly fields: {
        readonly target?: ElementRef;
        readonly triggerTarget?: ElementRef | null;
        readonly trigger?: AnimStep['trigger'];
        readonly durationMs?: number;
        readonly delayMs?: number;
        readonly restart?: 'always' | 'never' | 'whenNotActive';
        readonly repeat?: number | null;
        readonly after?: 'hide' | 'dim' | null;
        readonly iterate?: 'word' | 'letter' | null;
        readonly paragraphLevel?: number | null;
        readonly preset?: GalleryEffect | 'motion';
        readonly option?: string | null;
        readonly path?: readonly Segment[];
        readonly locked?: boolean;
      };
    }
  | { readonly op: 'move'; readonly from: number; readonly to: number }
  | {
      readonly op: 'retime';
      readonly scale?: number;
      readonly durationMs?: number;
      readonly delayMs?: number;
      readonly indices?: readonly number[];
    }
  | { readonly op: 'paint'; readonly source: ElementRef; readonly destination: ElementRef }
  | { readonly op: 'clear' };

export interface TimelinePatchRecipe {
  readonly kind: 'timeline-patch';
  readonly operations: readonly TimelinePatchOp[];
}

export type FlowRecipe = SequenceFocusRecipe | FlowBuildRecipe | TriggerRevealRecipe | MorphEvolveRecipe | TimelinePatchRecipe;

export interface AnimationPlanItem {
  readonly slideNumber?: number;
  readonly slideId?: SlideId;
  readonly recipe: FlowRecipe;
  readonly summary?: string;
}

export interface AnimationPlan {
  readonly version: 1;
  readonly items: readonly AnimationPlanItem[];
}

// ---------------- 元素引用解析与通用构建工具 ----------------

/** 将 ElementRef 解析为当前页内唯一存在的 ElementId。 */
export function resolveElementRef(doc: EditDoc, slideId: SlideId, ref: ElementRef): ElementId {
  const { items, byId } = indexSlideElements(doc, slideId);
  if (typeof ref === 'string') {
    if (!ref) throw new Error('元素引用不能为空字符串');
    if (byId.has(ref)) return ref;
    const named = items.filter((item) => item.name === ref);
    if (named.length === 1) return named[0].id;
    if (named.length > 1) {
      throw new Error(`页面 ${slideId} 存在多个名为 "${ref}" 的元素（${named.map((i) => i.id).join(', ')}），请改用 elementId 精确指定`);
    }
    throw new Error(`页面 ${slideId} 中找不到元素：${ref}`);
  }
  if ('elementId' in ref) {
    if (!byId.has(ref.elementId)) throw new Error(`页面 ${slideId} 中找不到元素 ID：${ref.elementId}`);
    return ref.elementId;
  }
  const named = items.filter((item) => item.name === ref.elementName);
  if (named.length === 1) return named[0].id;
  if (named.length > 1) {
    throw new Error(
      `页面 ${slideId} 存在多个名为 "${ref.elementName}" 的元素（${named.map((i) => i.id).join(', ')}），请改用 elementId 精确指定`,
    );
  }
  throw new Error(`页面 ${slideId} 中找不到名为 "${ref.elementName}" 的元素`);
}

function asArray<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}

function clampDuration(durationMs: number): number {
  return Math.max(1, Math.min(300_000, Math.round(durationMs)));
}

function clampDelay(delayMs: number): number {
  return Math.max(0, Math.min(300_000, Math.round(delayMs)));
}

function buildPresetStep(
  target: ElementId,
  preset: GalleryEffect,
  fields: {
    trigger: AnimStep['trigger'];
    durationMs?: number;
    delayMs?: number;
    option?: string;
    triggerTarget?: ElementId;
    restart?: 'always' | 'never' | 'whenNotActive';
    repeat?: number;
    after?: 'hide' | 'dim';
    iterate?: 'word' | 'letter';
    paragraphLevel?: number;
  },
): GalleryStep {
  const info = PRESET_MAP.get(preset);
  if (!info) throw new Error(`未知动画预设：${String(preset)}`);
  if (fields.option !== undefined && !info.options.includes(fields.option)) {
    throw new RangeError(`动画预设 ${preset} 不支持选项 ${fields.option}（可选：${info.options.join(', ') || '无'}）`);
  }
  // 非 timed 瞬时/持续效果（如 appear / disappear）要求 durationMs 精确等于预设默认值
  const durationMs = info.timed ? clampDuration(fields.durationMs ?? info.durationMs) : info.durationMs;
  const delayMs = clampDelay(fields.delayMs ?? 0);
  return {
    target,
    preset,
    trigger: fields.trigger,
    durationMs,
    delayMs,
    ...(fields.option !== undefined ? { option: fields.option } : {}),
    ...(fields.triggerTarget !== undefined ? { triggerTarget: fields.triggerTarget, restart: fields.restart ?? 'always' } : {}),
    ...(fields.repeat !== undefined ? { repeat: fields.repeat } : {}),
    ...(fields.after !== undefined ? { after: fields.after } : {}),
    ...(fields.iterate !== undefined ? { iterate: fields.iterate } : {}),
    ...(fields.paragraphLevel !== undefined ? { paragraphLevel: fields.paragraphLevel } : {}),
  };
}

/** 将 RecipeRawStep（支持 ElementRef 与 motionPreset）规范化为合法 GalleryStep。 */
export function normalizeRecipeStep(doc: EditDoc, slideId: SlideId, raw: RecipeRawStep): GalleryStep {
  const target = resolveElementRef(doc, slideId, raw.target);
  const triggerTarget = raw.triggerTarget !== undefined ? resolveElementRef(doc, slideId, raw.triggerTarget) : undefined;
  const trigger = raw.trigger ?? 'click';
  const delayMs = clampDelay(raw.delayMs ?? 0);
  if (raw.preset === 'motion') {
    const rawPath =
      'motionPreset' in raw
        ? raw.reverse
          ? reversePath(motionPresets[raw.motionPreset])
          : motionPresets[raw.motionPreset].map((seg) => ({ ...seg }))
        : raw.path.map((seg) => ({ ...seg }));
    return {
      target,
      preset: 'motion',
      path: rawPath,
      ...(raw.locked !== undefined ? { locked: raw.locked } : {}),
      trigger,
      durationMs: clampDuration(raw.durationMs ?? 1000),
      delayMs,
      ...(triggerTarget !== undefined ? { triggerTarget, restart: raw.restart ?? 'always' } : {}),
      ...(raw.repeat !== undefined ? { repeat: raw.repeat } : {}),
      ...(raw.after !== undefined ? { after: raw.after } : {}),
      ...(raw.iterate !== undefined ? { iterate: raw.iterate } : {}),
      ...(raw.paragraphLevel !== undefined ? { paragraphLevel: raw.paragraphLevel } : {}),
    };
  }
  return buildPresetStep(target, raw.preset, {
    trigger,
    durationMs: raw.durationMs,
    delayMs,
    option: raw.option,
    triggerTarget,
    restart: raw.restart,
    repeat: raw.repeat,
    after: raw.after,
    iterate: raw.iterate,
    paragraphLevel: raw.paragraphLevel,
  });
}

// ---------------- 几何方向与拓扑辅助 ----------------

function unionBounds(items: readonly SlideElementIndexItem[]): { cx: number; cy: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    minX = Math.min(minX, item.bounds.x);
    minY = Math.min(minY, item.bounds.y);
    maxX = Math.max(maxX, item.bounds.x + item.bounds.width);
    maxY = Math.max(maxY, item.bounds.y + item.bounds.height);
  }
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/**
 * 根据源节点与目标节点的中心向量推导 wipeIn 擦除起始边：
 * 从左到右 -> 'left'（自左侧擦出）；从右到左 -> 'right'；从上到下 -> 'top'；从下到上 -> 'bottom'。
 */
export function inferConnectorWipeOption(
  fromCenter: { readonly cx: number; readonly cy: number },
  toCenter: { readonly cx: number; readonly cy: number },
): 'left' | 'right' | 'top' | 'bottom' {
  const dx = toCenter.cx - fromCenter.cx;
  const dy = toCenter.cy - fromCenter.cy;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'left' : 'right';
  return dy >= 0 ? 'top' : 'bottom';
}

/** 插入新节点到 FlowBuildRecipe（可选拆分某条既有边 from -> to 为 from -> newNode -> to），便于重编排演示。 */
export function insertFlowBuildNode(
  recipe: FlowBuildRecipe,
  node: FlowBuildNode,
  options: {
    readonly atIndex?: number;
    readonly splitEdge?: {
      readonly from: string;
      readonly to: string;
      readonly incomingConnector: ElementRef | readonly ElementRef[];
      readonly outgoingConnector: ElementRef | readonly ElementRef[];
    };
  } = {},
): FlowBuildRecipe {
  const nextNodes = [...recipe.nodes];
  const insertAt = options.atIndex === undefined ? nextNodes.length : Math.max(0, Math.min(nextNodes.length, options.atIndex));
  nextNodes.splice(insertAt, 0, node);
  let nextEdges = [...(recipe.edges ?? [])];
  if (options.splitEdge) {
    const { from, to, incomingConnector, outgoingConnector } = options.splitEdge;
    const nodeId =
      node.id
      ?? (typeof node.targets[0] === 'string'
        ? node.targets[0]
        : 'elementId' in node.targets[0]
          ? node.targets[0].elementId
          : node.targets[0].elementName);
    const edgeIndex = nextEdges.findIndex((edge) => edge.from === from && edge.to === to);
    const inherited = edgeIndex >= 0 ? nextEdges[edgeIndex] : undefined;
    const replacement: FlowBuildEdge[] = [
      {
        from,
        to: nodeId,
        connector: incomingConnector,
        ...(inherited?.preset ? { preset: inherited.preset } : {}),
        ...(inherited?.durationMs !== undefined ? { durationMs: inherited.durationMs } : {}),
      },
      {
        from: nodeId,
        to,
        connector: outgoingConnector,
        ...(inherited?.preset ? { preset: inherited.preset } : {}),
        ...(inherited?.durationMs !== undefined ? { durationMs: inherited.durationMs } : {}),
      },
    ];
    if (edgeIndex >= 0) nextEdges.splice(edgeIndex, 1, ...replacement);
    else nextEdges.push(...replacement);
  }
  return { ...recipe, nodes: nextNodes, edges: nextEdges };
}

/** 按指定逻辑节点 ID 顺序重排 FlowBuildRecipe 节点（并按新序自动重建线性连接或保留边定义）。 */
export function reorderFlowBuildNodes(recipe: FlowBuildRecipe, orderedNodeIds: readonly string[]): FlowBuildRecipe {
  const byKey = new Map<string, FlowBuildNode>();
  for (const node of recipe.nodes) {
    const key =
      node.id
      ?? (typeof node.targets[0] === 'string'
        ? node.targets[0]
        : 'elementId' in node.targets[0]
          ? node.targets[0].elementId
          : node.targets[0].elementName);
    byKey.set(key, node);
  }
  const reordered: FlowBuildNode[] = [];
  const used = new Set<string>();
  for (const id of orderedNodeIds) {
    const found = byKey.get(id);
    if (!found) throw new Error(`重排流程节点失败：找不到节点 ${id}`);
    if (used.has(id)) throw new Error(`重排流程节点失败：节点重复 ${id}`);
    used.add(id);
    reordered.push(found);
  }
  for (const [id, node] of byKey) {
    if (!used.has(id)) reordered.push(node);
  }
  return { ...recipe, nodes: reordered };
}

// ---------------- 纯编译器：FlowRecipe -> GalleryStep[] ----------------

export interface CompiledFlowMetadata {
  readonly orderedNodeIds?: readonly string[];
  readonly edgeDirections?: Readonly<Record<string, 'left' | 'right' | 'top' | 'bottom'>>;
}

export interface CompiledFlowSteps {
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly kind: Exclude<FlowRecipe['kind'], 'morph-evolve'>;
  readonly steps: readonly GalleryStep[];
  readonly metadata: CompiledFlowMetadata;
}

function compileSequenceFocus(
  doc: EditDoc,
  slideId: SlideId,
  recipe: SequenceFocusRecipe,
  existing: readonly GalleryStep[],
): { steps: GalleryStep[]; metadata: CompiledFlowMetadata } {
  if (!recipe.steps.length) throw new Error('sequence-focus 至少需要 1 个步骤');
  const mode = recipe.mode ?? 'reveal-and-dim';
  const defaultEntrance: GalleryEffect = recipe.defaultEntrance ?? 'fadeIn';
  const calloutExitPreset: GalleryEffect = recipe.calloutExitPreset ?? 'fadeOut';

  const compiled: GalleryStep[] = [];
  let prevTargets: ElementId[] = [];
  let prevCallouts: ElementId[] = [];

  for (let i = 0; i < recipe.steps.length; i++) {
    const step = recipe.steps[i];
    if (!step.targets.length) throw new Error(`sequence-focus 第 ${i + 1} 步缺少目标元素`);
    const targetIds = step.targets.map((ref) => resolveElementRef(doc, slideId, ref));
    const calloutIds = asArray(step.callout).map((ref) => resolveElementRef(doc, slideId, ref));
    const shouldDimPrev = (step.dimPrevious ?? true) && prevTargets.length > 0;

    // 当前步主焦点：第 1 个目标以 click 启动本批次，其余元素同批 withPrev
    targetIds.forEach((targetId, idx) => {
      const trigger: AnimStep['trigger'] = idx === 0 ? 'click' : 'withPrev';
      if (mode === 'highlight-existing') {
        const preset = step.emphasisPreset ?? 'growShrink';
        compiled.push(
          buildPresetStep(targetId, preset, {
            trigger,
            durationMs: step.durationMs ?? 500,
            delayMs: step.delayMs,
            iterate: step.iterate,
            paragraphLevel: step.paragraphLevel,
          }),
        );
      } else {
        const preset = step.entrancePreset ?? defaultEntrance;
        compiled.push(
          buildPresetStep(targetId, preset, {
            trigger,
            option: step.entranceOption,
            durationMs: step.durationMs,
            delayMs: step.delayMs,
            iterate: step.iterate,
            paragraphLevel: step.paragraphLevel,
          }),
        );
      }
    });

    // 上一步主焦点在本步点击时自动变暗(dim)：使用无 fallbackReason 且零几何副作用的原生载体配合 after:'dim'
    if (shouldDimPrev) {
      for (const prevId of prevTargets) {
        if (targetIds.includes(prevId)) continue;
        if (mode === 'highlight-existing') {
          // 零终态位移折返路径：通过 nonzero 校验、不进 hiddenBefore、不产生缩放副作用、不触发回退警告
          compiled.push({
            target: prevId,
            preset: 'motion',
            path: [
              { kind: 'line', x: 0.01, y: 0 },
              { kind: 'line', x: 0, y: 0 },
            ],
            trigger: 'withPrev',
            durationMs: 1,
            delayMs: 0,
            after: 'dim',
          });
        } else {
          compiled.push(
            buildPresetStep(prevId, 'appear', {
              trigger: 'withPrev',
              after: 'dim',
            }),
          );
        }
      }
    }

    // 上一步解说框在本步点击时同步退场隐藏，防止同位置重叠遮挡
    for (const prevCallout of prevCallouts) {
      if (calloutIds.includes(prevCallout)) continue;
      compiled.push(
        buildPresetStep(prevCallout, calloutExitPreset, {
          trigger: 'withPrev',
          durationMs: 300,
        }),
      );
    }

    // 本步解说框与本步焦点同步入场
    for (const calloutId of calloutIds) {
      const preset = step.entrancePreset ?? defaultEntrance;
      compiled.push(
        buildPresetStep(calloutId, preset, {
          trigger: 'withPrev',
          option: step.entranceOption,
          durationMs: step.durationMs,
          delayMs: step.delayMs,
        }),
      );
    }

    prevTargets = targetIds;
    prevCallouts = calloutIds;
  }

  const interactive = existing.filter((step) => step.triggerTarget !== undefined);
  const previousMain = recipe.replace === false ? existing.filter((step) => step.triggerTarget === undefined) : [];
  return { steps: [...previousMain, ...compiled, ...interactive], metadata: {} };
}

function compileFlowBuild(
  doc: EditDoc,
  slideId: SlideId,
  recipe: FlowBuildRecipe,
  existing: readonly GalleryStep[],
): { steps: GalleryStep[]; metadata: CompiledFlowMetadata } {
  if (!recipe.nodes.length) throw new Error('flow-build 至少需要 1 个节点');
  const { byId } = indexSlideElements(doc, slideId);
  const defaultNodePreset: GalleryEffect = recipe.defaultNodePreset ?? 'fadeIn';
  const defaultEdgePreset: GalleryEffect = recipe.defaultEdgePreset ?? 'wipeIn';
  const pacing = recipe.pacing ?? 'edge-with-target';

  interface ResolvedNode {
    readonly key: string;
    readonly index: number;
    readonly targetIds: readonly ElementId[];
    readonly center: { readonly cx: number; readonly cy: number };
    readonly preset: GalleryEffect;
    readonly option?: string;
    readonly durationMs?: number;
  }

  const resolvedNodes: ResolvedNode[] = [];
  const nodeAlias = new Map<string, string>();

  recipe.nodes.forEach((node, index) => {
    if (!node.targets.length) throw new Error(`flow-build 第 ${index + 1} 个节点缺少目标元素`);
    const targetIds = node.targets.map((ref) => resolveElementRef(doc, slideId, ref));
    const key = node.id ?? targetIds[0];
    if (resolvedNodes.some((n) => n.key === key)) {
      throw new Error(`flow-build 节点标识重复：${key}`);
    }
    const items = targetIds.map((id) => byId.get(id)!);
    resolvedNodes.push({
      key,
      index,
      targetIds,
      center: unionBounds(items),
      preset: node.preset ?? defaultNodePreset,
      option: node.option,
      durationMs: node.durationMs ?? recipe.durationMs,
    });
    nodeAlias.set(key, key);
    nodeAlias.set(targetIds[0], key);
    if (items[0].name) nodeAlias.set(items[0].name, key);
  });

  const nodeByKey = new Map(resolvedNodes.map((node) => [node.key, node]));

  interface ResolvedEdge {
    readonly id: string;
    readonly from: string;
    readonly to: string;
    readonly connectorIds: readonly ElementId[];
    readonly preset: GalleryEffect;
    readonly option?: string;
    readonly inferredDirection: 'left' | 'right' | 'top' | 'bottom';
    readonly durationMs?: number;
  }

  const edgeDirections: Record<string, 'left' | 'right' | 'top' | 'bottom'> = {};
  const resolvedEdges: ResolvedEdge[] = (recipe.edges ?? []).map((edge, idx) => {
    const fromKey = nodeAlias.get(edge.from);
    const toKey = nodeAlias.get(edge.to);
    if (!fromKey || !nodeByKey.has(fromKey)) throw new Error(`flow-build 连线起点节点不存在：${edge.from}`);
    if (!toKey || !nodeByKey.has(toKey)) throw new Error(`flow-build 连线终点节点不存在：${edge.to}`);
    const connectorIds = asArray(edge.connector).map((ref) => resolveElementRef(doc, slideId, ref));
    if (!connectorIds.length) throw new Error(`flow-build 第 ${idx + 1} 条连线缺少连接线元素`);
    const inferredDirection = inferConnectorWipeOption(nodeByKey.get(fromKey)!.center, nodeByKey.get(toKey)!.center);
    const preset = edge.preset ?? defaultEdgePreset;
    const presetInfo = PRESET_MAP.get(preset);
    const option = edge.option ?? (presetInfo?.options.includes(inferredDirection) ? inferredDirection : undefined);
    const edgeId = `${fromKey}->${toKey}`;
    edgeDirections[edgeId] = inferredDirection;
    return {
      id: edgeId,
      from: fromKey,
      to: toKey,
      connectorIds,
      preset,
      option,
      inferredDirection,
      durationMs: edge.durationMs ?? recipe.durationMs,
    };
  });

  // 确定性 Kahn 拓扑排序：入度为 0 的节点按输入声明顺序弹出，保证跨进程确定性
  const inDegree = new Map<string, number>(resolvedNodes.map((n) => [n.key, 0]));
  const outgoing = new Map<string, string[]>(resolvedNodes.map((n) => [n.key, []]));
  for (const edge of resolvedEdges) {
    if (edge.from === edge.to) continue;
    outgoing.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }
  const ready: ResolvedNode[] = resolvedNodes.filter((n) => (inDegree.get(n.key) ?? 0) === 0);
  const ordered: ResolvedNode[] = [];
  const visited = new Set<string>();
  while (ready.length > 0) {
    ready.sort((a, b) => a.index - b.index);
    const current = ready.shift()!;
    if (visited.has(current.key)) continue;
    visited.add(current.key);
    ordered.push(current);
    for (const nextKey of outgoing.get(current.key) ?? []) {
      const nextDeg = (inDegree.get(nextKey) ?? 1) - 1;
      inDegree.set(nextKey, nextDeg);
      if (nextDeg === 0 && !visited.has(nextKey)) ready.push(nodeByKey.get(nextKey)!);
    }
  }
  // 若存在环路，剩余节点按原声明序兜底追加，绝不丢失节点
  for (const node of resolvedNodes) {
    if (!visited.has(node.key)) ordered.push(node);
  }

  const compiled: GalleryStep[] = [];
  if (pacing === 'nodes-then-edges') {
    for (const node of ordered) {
      node.targetIds.forEach((targetId, idx) => {
        compiled.push(
          buildPresetStep(targetId, node.preset, {
            trigger: idx === 0 ? 'click' : 'withPrev',
            option: node.option,
            durationMs: node.durationMs,
          }),
        );
      });
    }
    for (const edge of resolvedEdges) {
      edge.connectorIds.forEach((connectorId, idx) => {
        compiled.push(
          buildPresetStep(connectorId, edge.preset, {
            trigger: idx === 0 ? 'click' : 'withPrev',
            option: edge.option,
            durationMs: edge.durationMs,
          }),
        );
      });
    }
  } else {
    // 默认 edge-with-target：首节点 1 击；后续每个节点的已就绪入边与目标节点在同一击内级联（连线 click -> 节点 afterPrev）
    const placedNodes = new Set<string>();
    const emittedEdges = new Set<number>();
    for (const node of ordered) {
      const readyIncoming: { edge: ResolvedEdge; edgeIndex: number }[] = [];
      resolvedEdges.forEach((edge, edgeIndex) => {
        if (!emittedEdges.has(edgeIndex) && edge.to === node.key && placedNodes.has(edge.from)) {
          readyIncoming.push({ edge, edgeIndex });
        }
      });

      if (readyIncoming.length > 0) {
        let firstConnector = true;
        for (const { edge, edgeIndex } of readyIncoming) {
          emittedEdges.add(edgeIndex);
          for (const connectorId of edge.connectorIds) {
            compiled.push(
              buildPresetStep(connectorId, edge.preset, {
                trigger: firstConnector ? 'click' : 'withPrev',
                option: edge.option,
                durationMs: edge.durationMs,
              }),
            );
            firstConnector = false;
          }
        }
        node.targetIds.forEach((targetId, idx) => {
          compiled.push(
            buildPresetStep(targetId, node.preset, {
              trigger: idx === 0 ? 'afterPrev' : 'withPrev',
              option: node.option,
              durationMs: node.durationMs,
            }),
          );
        });
      } else {
        node.targetIds.forEach((targetId, idx) => {
          compiled.push(
            buildPresetStep(targetId, node.preset, {
              trigger: idx === 0 ? 'click' : 'withPrev',
              option: node.option,
              durationMs: node.durationMs,
            }),
          );
        });
      }
      placedNodes.add(node.key);
    }

    // 剩余边（如环回边或后向交叉边）在全部节点就绪后依次补齐
    resolvedEdges.forEach((edge, edgeIndex) => {
      if (emittedEdges.has(edgeIndex)) return;
      edge.connectorIds.forEach((connectorId, idx) => {
        compiled.push(
          buildPresetStep(connectorId, edge.preset, {
            trigger: idx === 0 ? 'click' : 'withPrev',
            option: edge.option,
            durationMs: edge.durationMs,
          }),
        );
      });
    });
  }

  const interactive = existing.filter((step) => step.triggerTarget !== undefined);
  const previousMain = recipe.replace === false ? existing.filter((step) => step.triggerTarget === undefined) : [];
  return {
    steps: [...previousMain, ...compiled, ...interactive],
    metadata: {
      orderedNodeIds: ordered.map((n) => n.key),
      edgeDirections,
    },
  };
}

function compileTriggerReveal(
  doc: EditDoc,
  slideId: SlideId,
  recipe: TriggerRevealRecipe,
  existing: readonly GalleryStep[],
): { steps: GalleryStep[]; metadata: CompiledFlowMetadata } {
  if (!recipe.bindings.length) throw new Error('trigger-reveal 至少需要 1 组触发绑定');
  const replacedTriggers = new Set<ElementId>();
  const compiled: GalleryStep[] = [];

  for (let i = 0; i < recipe.bindings.length; i++) {
    const binding = recipe.bindings[i];
    if (!binding.targets.length) throw new Error(`trigger-reveal 第 ${i + 1} 组绑定缺少展开目标`);
    const triggerId = resolveElementRef(doc, slideId, binding.trigger);
    const targetIds = binding.targets.map((ref) => resolveElementRef(doc, slideId, ref));
    const preset: GalleryEffect = binding.preset ?? 'fadeIn';
    const mode = binding.revealMode ?? 'together';
    const restart = binding.restart ?? 'always';
    replacedTriggers.add(triggerId);

    targetIds.forEach((targetId, idx) => {
      compiled.push(
        buildPresetStep(targetId, preset, {
          trigger: mode === 'per-click' || idx === 0 ? 'click' : 'withPrev',
          option: binding.option,
          durationMs: binding.durationMs,
          triggerTarget: triggerId,
          restart,
          ...(binding.hideAfter ? { after: 'hide' as const } : {}),
        }),
      );
    });
  }

  const kept =
    recipe.preserveMainSequence === false
      ? []
      : existing.filter((step) => step.triggerTarget === undefined || !replacedTriggers.has(step.triggerTarget));
  return { steps: [...kept, ...compiled], metadata: {} };
}

function compileTimelinePatch(
  doc: EditDoc,
  slideId: SlideId,
  recipe: TimelinePatchRecipe,
  existing: readonly GalleryStep[],
): { steps: GalleryStep[]; metadata: CompiledFlowMetadata } {
  const list: GalleryStep[] = existing.map((step) => structuredClone(step));
  const assertIndex = (index: number, label: string): void => {
    if (!Number.isInteger(index) || index < 0 || index >= list.length) {
      throw new RangeError(`${label} 索引越界：${index}（当前共 ${list.length} 步）`);
    }
  };

  for (const op of recipe.operations) {
    switch (op.op) {
      case 'clear':
        list.length = 0;
        break;
      case 'insert': {
        const step = normalizeRecipeStep(doc, slideId, op.step);
        const index = op.index === undefined ? list.length : op.index;
        if (!Number.isInteger(index) || index < 0 || index > list.length) {
          throw new RangeError(`insert 索引越界：${index}（允许 0–${list.length}）`);
        }
        list.splice(index, 0, step);
        break;
      }
      case 'remove': {
        assertIndex(op.index, 'remove');
        list.splice(op.index, 1);
        break;
      }
      case 'move': {
        assertIndex(op.from, 'move.from');
        assertIndex(op.to, 'move.to');
        const [moved] = list.splice(op.from, 1);
        list.splice(op.to, 0, moved);
        break;
      }
      case 'update': {
        assertIndex(op.index, 'update');
        const current = list[op.index];
        const fields = op.fields;
        const target = fields.target !== undefined ? resolveElementRef(doc, slideId, fields.target) : current.target;
        const triggerTarget =
          fields.triggerTarget === null
            ? undefined
            : fields.triggerTarget !== undefined
              ? resolveElementRef(doc, slideId, fields.triggerTarget)
              : current.triggerTarget;
        const preset = fields.preset ?? current.preset;
        const common = {
          target,
          trigger: fields.trigger ?? current.trigger,
          delayMs: fields.delayMs !== undefined ? clampDelay(fields.delayMs) : current.delayMs,
          ...(triggerTarget !== undefined ? { triggerTarget, restart: fields.restart ?? current.restart ?? 'always' } : {}),
          ...(fields.repeat === null
            ? {}
            : fields.repeat !== undefined
              ? { repeat: fields.repeat }
              : current.repeat !== undefined
                ? { repeat: current.repeat }
                : {}),
          ...(fields.after === null
            ? {}
            : fields.after !== undefined
              ? { after: fields.after }
              : current.after !== undefined
                ? { after: current.after }
                : {}),
          ...(fields.iterate === null
            ? {}
            : fields.iterate !== undefined
              ? { iterate: fields.iterate }
              : current.iterate !== undefined
                ? { iterate: current.iterate }
                : {}),
          ...(fields.paragraphLevel === null
            ? {}
            : fields.paragraphLevel !== undefined
              ? { paragraphLevel: fields.paragraphLevel }
              : current.paragraphLevel !== undefined
                ? { paragraphLevel: current.paragraphLevel }
                : {}),
        };
        if (preset === 'motion') {
          const path = fields.path ?? (current.preset === 'motion' ? current.path : motionPresets.line);
          const locked = fields.locked ?? (current.preset === 'motion' ? current.locked : undefined);
          list[op.index] = {
            ...common,
            preset: 'motion',
            path: path.map((seg) => ({ ...seg })),
            ...(locked !== undefined ? { locked } : {}),
            durationMs: clampDuration(fields.durationMs ?? current.durationMs),
          };
        } else {
          const info = PRESET_MAP.get(preset);
          if (!info) throw new Error(`未知动画预设：${String(preset)}`);
          const prevOption = current.preset !== 'motion' && current.preset === preset ? current.option : undefined;
          const option = fields.option === null ? undefined : (fields.option ?? prevOption);
          list[op.index] = buildPresetStep(target, preset, {
            ...common,
            durationMs: fields.durationMs ?? (info.timed ? current.durationMs : info.durationMs),
            option,
          });
        }
        break;
      }
      case 'retime': {
        const targets = op.indices
          ? op.indices.map((idx) => {
              assertIndex(idx, 'retime');
              return idx;
            })
          : list.map((_, idx) => idx);
        if (op.scale !== undefined && (!Number.isFinite(op.scale) || op.scale <= 0)) {
          throw new RangeError(`retime.scale 必须为正数：${op.scale}`);
        }
        for (const idx of targets) {
          const step = list[idx];
          const isTimed = step.preset === 'motion' || PRESET_MAP.get(step.preset)?.timed === true;
          const nextDuration = !isTimed
            ? step.durationMs
            : op.durationMs !== undefined
              ? clampDuration(op.durationMs)
              : op.scale !== undefined
                ? clampDuration(step.durationMs * op.scale)
                : step.durationMs;
          const nextDelay = op.delayMs !== undefined ? clampDelay(op.delayMs) : step.delayMs;
          list[idx] = { ...step, durationMs: nextDuration, delayMs: nextDelay };
        }
        break;
      }
      case 'paint': {
        const sourceId = resolveElementRef(doc, slideId, op.source);
        const destId = resolveElementRef(doc, slideId, op.destination);
        if (sourceId === destId) throw new Error('动画刷要求来源与目标为不同元素');
        const copied = list.filter((step) => step.target === sourceId);
        if (!copied.length) throw new Error(`动画刷来源元素没有可复制的动画：${sourceId}`);
        const retained = list.filter((step) => step.target !== destId);
        const painted = copied.map((step) => ({ ...structuredClone(step), target: destId }));
        list.length = 0;
        list.push(...retained, ...painted);
        break;
      }
    }
  }
  return { steps: list, metadata: {} };
}

/** 纯数据编译：把非 morph 的 FlowRecipe 编译成合法 GalleryStep[]，不修改 EditDoc。 */
export function compileFlowRecipe(
  doc: EditDoc,
  slideRef: number | string,
  recipe: Exclude<FlowRecipe, MorphEvolveRecipe>,
  existingSteps?: readonly GalleryStep[],
): CompiledFlowSteps {
  const { slideId, slideNumber } = resolveSlideRef(doc, slideRef);
  let base: readonly GalleryStep[];
  if (existingSteps !== undefined) {
    base = existingSteps;
  } else {
    const queried = safeQueryGallerySteps(doc, slideId);
    if (!queried.ok) {
      throw new Error(`页面 ${slideNumber}（${slideId}）包含只读时间树，无法通过动画库编排：${queried.reason}`);
    }
    base = queried.steps;
  }

  let compiled: { steps: GalleryStep[]; metadata: CompiledFlowMetadata };
  switch (recipe.kind) {
    case 'sequence-focus':
      compiled = compileSequenceFocus(doc, slideId, recipe, base);
      break;
    case 'flow-build':
      compiled = compileFlowBuild(doc, slideId, recipe, base);
      break;
    case 'trigger-reveal':
      compiled = compileTriggerReveal(doc, slideId, recipe, base);
      break;
    case 'timeline-patch':
      compiled = compileTimelinePatch(doc, slideId, recipe, base);
      break;
  }

  return {
    slideId,
    slideNumber,
    kind: recipe.kind,
    steps: compiled.steps,
    metadata: compiled.metadata,
  };
}

// ---------------- 写入执行：applyFlowRecipe & morph-evolve ----------------

export interface FlowStepsApplyResult {
  readonly kind: Exclude<FlowRecipe['kind'], 'morph-evolve'>;
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly steps: readonly GalleryStep[];
  readonly metadata: CompiledFlowMetadata;
  readonly summary: SlideAnimationSummary;
}

export interface MorphEvolveApplyResult {
  readonly kind: 'morph-evolve';
  readonly sourceSlideId: SlideId;
  readonly sourceSlideNumber: number;
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly elementMap: Readonly<Record<ElementId, ElementId>>;
  readonly transition: Transition;
  readonly summary: SlideAnimationSummary;
}

export type FlowRecipeResult = FlowStepsApplyResult | MorphEvolveApplyResult;

function dfsSlideElements(doc: EditDoc, slideId: SlideId): ElementId[] {
  const out: ElementId[] = [];
  const visit = (id: ElementId): void => {
    out.push(id);
    for (const child of doc.elements[id]?.children ?? []) visit(child);
  };
  for (const id of doc.slides[slideId].children) visit(id);
  return out;
}

/** 彻底移除页面元素（处理带文字占位符需要两次 RemoveElement 的 edit-core 规则）。 */
export function removeElementCompletely(editor: Pick<Editor, 'doc' | 'exec'>, id: ElementId): boolean {
  const record = editor.doc.elements[id];
  if (!record || record.meta.editable === 'none') return false;
  if (record.meta.locked) editor.exec({ type: 'SetLocked', id, locked: false });
  editor.exec({ type: 'RemoveElement', id });
  if (editor.doc.elements[id]) editor.exec({ type: 'RemoveElement', id });
  return !editor.doc.elements[id];
}

/**
 * 安全清空页面上的全部动画：
 * - 若页面已走扩展时间线或来源可被动画库完整回读，走 createAnimationEditor.set(slideId, []) 并同步清空 legacy ovr.animations；
 * - 若来源含只读复杂时间树（如未知预设 / 媒体命令），改走原生 SetAnimations(steps: []) 直接清空 <p:timing>，避免 readSource() 抛错。
 */
export function clearSlideAnimations(editor: Pick<Editor, 'doc' | 'exec'>, slideId: SlideId): void {
  const record = editor.doc.slides[slideId];
  if (!record) return;
  const hasExt = rawExtensionTimeline(editor.doc, slideId) !== undefined;
  const hasAnySource =
    hasExt
    || Boolean(record.src.animations?.length)
    || Boolean(record.src.interactiveSequences?.length)
    || Boolean(record.ovr.animations?.length)
    || record.sourceAnimationsReadonly === true;
  if (!hasAnySource) return;

  if (hasExt || safeQueryGallerySteps(editor.doc, slideId).ok) {
    createAnimationEditor(editor).set(slideId, []);
    if (record.ovr.animations?.length) {
      editor.exec({ type: 'SetAnimations', slideId, steps: [] });
    }
  } else {
    editor.exec({ type: 'SetAnimations', slideId, steps: [] });
  }
}

function collectSubtreeIds(doc: EditDoc, rootId: ElementId, out: Set<ElementId>): void {
  if (out.has(rootId)) return;
  out.add(rootId);
  for (const childId of doc.elements[rootId]?.children ?? []) {
    collectSubtreeIds(doc, childId, out);
  }
}

function applyMorphEvolve(
  editor: Pick<Editor, 'doc' | 'exec'>,
  slideRef: number | string,
  recipe: MorphEvolveRecipe,
): MorphEvolveApplyResult {
  const { slideId: sourceSlideId, slideNumber: sourceSlideNumber } = resolveSlideRef(editor.doc, slideRef);
  // 克隆前先解析并校验全部目标，避免出错时留下半成品克隆页
  const resolvedChanges = recipe.changes.map((change) => ({
    ...change,
    sourceElementId: resolveElementRef(editor.doc, sourceSlideId, change.target),
  }));
  const removedSourceIds = new Set<ElementId>();
  for (const change of resolvedChanges) {
    if (change.remove) collectSubtreeIds(editor.doc, change.sourceElementId, removedSourceIds);
  }
  const sourceOrder = dfsSlideElements(editor.doc, sourceSlideId);
  const sourceExtTimeline = rawExtensionTimeline(editor.doc, sourceSlideId);

  editor.exec({ type: 'DuplicateSlide', id: sourceSlideId });
  const newSlideIndex = editor.doc.slideOrder.indexOf(sourceSlideId) + 1;
  const newSlideId = editor.doc.slideOrder[newSlideIndex];
  const clonedOrder = dfsSlideElements(editor.doc, newSlideId);
  if (sourceOrder.length !== clonedOrder.length) {
    throw new Error('克隆演进页元素树结构与源页不一致');
  }
  const elementMap: Record<ElementId, ElementId> = {};
  for (let i = 0; i < sourceOrder.length; i++) {
    elementMap[sourceOrder[i]] = clonedOrder[i];
  }

  // DuplicateSlide 会原样复制 ovr.extensions.animations（target 仍指源页）；必须在投影前立即清理或重映射
  if (recipe.clearClonedAnimations !== false) {
    clearSlideAnimations(editor, newSlideId);
  } else if (sourceExtTimeline !== undefined) {
    const parsed = JSON.parse(sourceExtTimeline) as GalleryStep[];
    const remapped = parsed
      .filter(
        (step) =>
          !removedSourceIds.has(step.target)
          && Boolean(elementMap[step.target])
          && (!step.triggerTarget || (!removedSourceIds.has(step.triggerTarget) && Boolean(elementMap[step.triggerTarget]))),
      )
      .map((step) => ({
        ...step,
        target: elementMap[step.target],
        ...(step.triggerTarget ? { triggerTarget: elementMap[step.triggerTarget] } : {}),
      }));
    createAnimationEditor(editor).set(newSlideId, remapped);
  }

  const commands: Command[] = [];
  const removals: ElementId[] = [];
  for (const change of resolvedChanges) {
    const clonedId = elementMap[change.sourceElementId];
    if (change.remove) {
      removals.push(clonedId);
      continue;
    }
    const current = effectiveElement(editor.doc, clonedId);
    let x = change.x ?? current.x;
    let y = change.y ?? current.y;
    let w = change.w ?? current.w;
    let h = change.h ?? current.h;
    const sx = change.scaleX ?? change.scale;
    const sy = change.scaleY ?? change.scale;
    if (sx !== undefined || sy !== undefined) {
      const nextW = Math.max(1, w * (sx ?? 1));
      const nextH = Math.max(1, h * (sy ?? 1));
      x = x - (nextW - w) / 2;
      y = y - (nextH - h) / 2;
      w = nextW;
      h = nextH;
    }
    if (change.dx !== undefined) x += change.dx;
    if (change.dy !== undefined) y += change.dy;
    const rot = change.rot ?? current.rot;
    if (x !== current.x || y !== current.y || w !== current.w || h !== current.h || rot !== current.rot) {
      commands.push({ type: 'SetXfrm', id: clonedId, x, y, w, h, rot });
    }
    if (change.fillColor !== undefined) {
      commands.push({ type: 'SetFill', id: clonedId, fill: { type: 'solid', color: change.fillColor } });
    }
    if (change.hidden !== undefined) {
      commands.push({ type: 'SetElementHidden', id: clonedId, hidden: change.hidden });
    }
  }

  commands.push({
    type: 'SetTransition',
    id: newSlideId,
    t: {
      type: 'morph',
      durationMs: recipe.durationMs ?? 800,
      morphBy: recipe.morphBy ?? 'byObject',
    },
  });
  if (recipe.notes !== undefined) {
    commands.push({ type: 'SetNotes', id: newSlideId, text: recipe.notes });
  }
  if (commands.length) editor.exec(...commands);
  for (const id of removals) removeElementCompletely(editor, id);

  const transition = querySlideTransition(editor.doc, [newSlideId]).value!;
  return {
    kind: 'morph-evolve',
    sourceSlideId,
    sourceSlideNumber,
    slideId: newSlideId,
    slideNumber: editor.doc.slideOrder.indexOf(newSlideId) + 1,
    elementMap,
    transition,
    summary: readSlideAnimations(editor.doc, newSlideId),
  };
}

/** 将单个 FlowRecipe 编译并写入 EditDoc。 */
export function applyFlowRecipe(editor: Pick<Editor, 'doc' | 'exec'>, slideRef: number | string, recipe: FlowRecipe): FlowRecipeResult {
  if (recipe.kind === 'morph-evolve') {
    return applyMorphEvolve(editor, slideRef, recipe);
  }
  const compiled = compileFlowRecipe(editor.doc, slideRef, recipe);
  const animEditor = createAnimationEditor(editor);
  animEditor.set(compiled.slideId, compiled.steps);
  return {
    kind: compiled.kind,
    slideId: compiled.slideId,
    slideNumber: compiled.slideNumber,
    steps: compiled.steps,
    metadata: compiled.metadata,
    summary: readSlideAnimations(editor.doc, compiled.slideId),
  };
}

export interface AnimationPlanResult {
  readonly version: 1;
  readonly applied: number;
  readonly results: readonly FlowRecipeResult[];
}

/** 批量应用 Storyboard 等外部模块产出的纯数据 AnimationPlan。 */
export function applyAnimationPlan(editor: Pick<Editor, 'doc' | 'exec'>, plan: AnimationPlan): AnimationPlanResult {
  if (plan.version !== 1) throw new Error(`不支持的 AnimationPlan 版本：${String(plan.version)}`);
  // 先把初始 slideNumber 快照成稳定 slideId，避免前面项的 morph-evolve 插入新页导致后续项错页
  const resolvedTargets = plan.items.map((item, idx) => {
    const ref = item.slideId ?? item.slideNumber;
    if (ref === undefined) throw new Error(`AnimationPlan 第 ${idx + 1} 项缺少 slideId 或 slideNumber`);
    return resolveSlideRef(editor.doc, ref).slideId;
  });

  const results: FlowRecipeResult[] = [];
  for (let i = 0; i < plan.items.length; i++) {
    results.push(applyFlowRecipe(editor, resolvedTargets[i], plan.items[i].recipe));
  }
  return { version: 1, applied: results.length, results };
}
