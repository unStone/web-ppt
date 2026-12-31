/**
 * 确定性动画静态检查（lintAnimations）：
 * 检出：
 * 1) orphan-exit：孤立退场（未配对入场即退场，或在已隐藏态重复退场）
 * 2) overlap-without-exit：同位置未退场重叠遮挡
 * 3) connector-before-node：连线早于源/目标节点出现
 * 4) missing-target / hidden-target / missing-trigger / hidden-trigger：目标或触发器缺失/隐藏
 * 5) too-many-steps：单页点击批次或步数超限
 * 6) unsupported-animation-preset：浏览器回退预设提示（附原生替代建议）
 */
import { groupSteps } from '@web-ppt/core';
import type { AnimStep, ShapeElement } from '@web-ppt/core';
import { MAX_ANIMATION_STEPS, toSlide } from '@web-ppt/edit-core';
import type { EditDoc, ElementId, SlideId } from '@web-ppt/edit-core';
import type { GalleryEffect, GalleryStep } from '@web-ppt/edit-core/animations';
import {
  elementBelongsToSlide,
  indexSlideElements,
  matchGalleryPreset,
  rawExtensionTimeline,
  resolveSlideRef,
  UNSUPPORTED_PLAYBACK_PRESETS,
} from './read';
import type { SlideElementIndexItem } from './read';
import { computeSlideStepState } from './step-render';

export const ANIMATION_LINT_REASONS = [
  'orphan-exit',
  'overlap-without-exit',
  'connector-before-node',
  'missing-target',
  'hidden-target',
  'missing-trigger',
  'hidden-trigger',
  'too-many-steps',
  'unsupported-animation-preset',
] as const;

export type AnimationLintReason = (typeof ANIMATION_LINT_REASONS)[number];

export interface AnimationLintIssue {
  readonly reason: AnimationLintReason;
  readonly severity: 'error' | 'warning' | 'info';
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly stepIndex?: number;
  readonly clickGroup?: number;
  readonly elementId?: ElementId | null;
  readonly relatedElementIds?: readonly ElementId[];
  readonly preset?: string;
  readonly message: string;
  readonly suggestion?: string;
}

export interface ExplicitConnectorHint {
  readonly slideNumber?: number;
  readonly slideId?: SlideId;
  readonly connectorId: ElementId;
  readonly fromId: ElementId;
  readonly toId: ElementId;
}

export interface AnimationLintOptions {
  readonly slideNumbers?: readonly number[];
  /** 单页最大推荐点击批次数，默认 12 */
  readonly maxClickGroups?: number;
  /** 单页最大推荐动画总步数，默认 40 */
  readonly maxSteps?: number;
  /** 重叠面积占较小元素面积的比例阈值，默认 0.35 */
  readonly overlapRatio?: number;
  /** 连接线端点邻接探测容差（px），默认 48 */
  readonly connectorTolerancePx?: number;
  /** 可选显式连线拓扑提示 */
  readonly connectors?: readonly ExplicitConnectorHint[];
}

export interface AnimationLintReport {
  readonly version: 1;
  readonly ok: boolean;
  readonly totalSlides: number;
  readonly checkedSlides: number;
  readonly issueCount: number;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly infoCount: number;
  readonly countsByReason: Readonly<Partial<Record<AnimationLintReason, number>>>;
  readonly issues: readonly AnimationLintIssue[];
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function intersectionArea(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

function elementTextLength(item: SlideElementIndexItem): number {
  if (item.element.kind !== 'shape' || !item.element.text) return 0;
  let total = 0;
  for (const p of item.element.text.paragraphs) {
    for (const r of p.runs) total += r.text.trim().length;
  }
  return total;
}

function isAncestorOf(byId: ReadonlyMap<ElementId, SlideElementIndexItem>, ancestor: ElementId, candidate: ElementId): boolean {
  let cursor = byId.get(candidate)?.parentId ?? null;
  const seen = new Set<ElementId>();
  while (cursor !== null) {
    if (cursor === ancestor) return true;
    if (seen.has(cursor)) break;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

const CONNECTOR_PRESET_RE = /(?:line|connector|arrow|chevron)/i;
const CONNECTOR_NAME_RE = /(?:^(?:arrow|connector|edge|line|连线|箭头)|[-_](?:arrow|connector|edge|line)\b)/i;

function isConnectorElement(doc: EditDoc, item: SlideElementIndexItem): boolean {
  if (item.element.kind !== 'shape') return false;
  if (elementTextLength(item) > 20) return false;
  const shape = item.element as ShapeElement;
  if (shape.openGeom) return true;
  const preset = doc.elements[item.id]?.meta.geom?.preset ?? '';
  if (CONNECTOR_PRESET_RE.test(preset)) return true;
  if (CONNECTOR_NAME_RE.test(item.name)) return true;
  return false;
}

/** 启发式推导连接线方向（是否反向，即从右到左或从下到上）。 */
function isConnectorReversed(doc: EditDoc, item: SlideElementIndexItem, horizontal: boolean): boolean {
  const shape = item.element as ShapeElement;
  const preset = (doc.elements[item.id]?.meta.geom?.preset ?? '').toLowerCase();
  if (horizontal) {
    if (preset.includes('left')) return !shape.flipH;
    if (preset.includes('right')) return shape.flipH === true;
    if (shape.stroke?.head && shape.stroke.head.type !== 'none' && (!shape.stroke.tail || shape.stroke.tail.type === 'none')) {
      return !shape.flipH;
    }
    return shape.flipH === true;
  }
  if (preset.includes('up')) return !shape.flipV;
  if (preset.includes('down')) return shape.flipV === true;
  if (shape.stroke?.head && shape.stroke.head.type !== 'none' && (!shape.stroke.tail || shape.stroke.tail.type === 'none')) {
    return !shape.flipV;
  }
  return shape.flipV === true;
}

/** 依据几何邻接自动发现连接线对应的源/目标节点。 */
function inferConnectorEndpoints(
  doc: EditDoc,
  connector: SlideElementIndexItem,
  nodes: readonly SlideElementIndexItem[],
  tolerancePx: number,
): { readonly fromId: ElementId; readonly toId: ElementId } | null {
  const cb = connector.bounds;
  const horizontal = cb.width >= cb.height;
  const cMidCross = horizontal ? cb.y + cb.height / 2 : cb.x + cb.width / 2;

  let startBest: { id: ElementId; dist: number } | null = null;
  let endBest: { id: ElementId; dist: number } | null = null;

  for (const node of nodes) {
    if (node.id === connector.id) continue;
    const nb = node.bounds;
    if (nb.width <= 2 || nb.height <= 2) continue;

    if (horizontal) {
      // 副轴（垂直方向）必须与连线中线有交叠或在容差内
      if (cMidCross < nb.y - tolerancePx || cMidCross > nb.y + nb.height + tolerancePx) continue;
      const distToLeft = Math.abs(cb.x - (nb.x + nb.width));
      const distToRight = Math.abs(nb.x - (cb.x + cb.width));
      if (distToLeft <= tolerancePx && nb.x + nb.width <= cb.x + cb.width * 0.5) {
        if (!startBest || distToLeft < startBest.dist) startBest = { id: node.id, dist: distToLeft };
      }
      if (distToRight <= tolerancePx && nb.x >= cb.x + cb.width * 0.5) {
        if (!endBest || distToRight < endBest.dist) endBest = { id: node.id, dist: distToRight };
      }
    } else {
      if (cMidCross < nb.x - tolerancePx || cMidCross > nb.x + nb.width + tolerancePx) continue;
      const distToTop = Math.abs(cb.y - (nb.y + nb.height));
      const distToBottom = Math.abs(nb.y - (cb.y + cb.height));
      if (distToTop <= tolerancePx && nb.y + nb.height <= cb.y + cb.height * 0.5) {
        if (!startBest || distToTop < startBest.dist) startBest = { id: node.id, dist: distToTop };
      }
      if (distToBottom <= tolerancePx && nb.y >= cb.y + cb.height * 0.5) {
        if (!endBest || distToBottom < endBest.dist) endBest = { id: node.id, dist: distToBottom };
      }
    }
  }

  if (!startBest || !endBest || startBest.id === endBest.id) return null;
  const reversed = isConnectorReversed(doc, connector, horizontal);
  return reversed ? { fromId: endBest.id, toId: startBest.id } : { fromId: startBest.id, toId: endBest.id };
}

function suggestNativePreset(kind: AnimStep['kind']): string {
  if (kind === 'exit') return '推荐替换为原生支持的 fadeOut / flyOut / wipeOut / zoomOut';
  if (kind === 'emphasis') return '推荐替换为原生支持的 growShrink / spin，或结合 sequence-focus 的 after:"dim"';
  return '推荐替换为原生支持的 fadeIn / flyIn / wipeIn / zoomIn / bounceIn';
}

function checkSequenceOrphanExits(
  steps: readonly AnimStep[],
  slideId: SlideId,
  slideNumber: number,
  bySpid: ReadonlyMap<number, SlideElementIndexItem>,
  issues: AnimationLintIssue[],
  labelPrefix: string,
): void {
  const groups = groupSteps([...steps]);
  const entered = new Set<number>();
  const hidden = new Set<number>();
  for (const [spid, item] of bySpid) {
    if (item.hidden) hidden.add(spid);
  }

  let flatIndex = 0;
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    for (const step of groups[groupIndex]) {
      const targetItem = bySpid.get(step.target);
      if (step.kind === 'entrance') {
        entered.add(step.target);
        if (step.after === 'hide') hidden.add(step.target);
        else hidden.delete(step.target);
      } else if (step.kind === 'exit') {
        const neverEntered = !entered.has(step.target);
        const alreadyHidden = hidden.has(step.target);
        if (neverEntered || alreadyHidden) {
          issues.push({
            reason: 'orphan-exit',
            severity: 'warning',
            slideId,
            slideNumber,
            stepIndex: flatIndex,
            clickGroup: groupIndex,
            elementId: targetItem?.id ?? null,
            message: alreadyHidden
              ? `${labelPrefix}第 ${flatIndex + 1} 步对已处于隐藏状态的元素执行退场动画`
              : `${labelPrefix}第 ${flatIndex + 1} 步对未配对入场的元素执行孤立退场动画`,
            suggestion: alreadyHidden
              ? '移除重复退场步骤，或先为其安排入场动画'
              : '若为交替展示内容，请先安排配对入场动画或确认是否应由 morph 切换承载',
          });
        }
        hidden.add(step.target);
      } else if (step.after === 'hide') {
        hidden.add(step.target);
      }
      flatIndex++;
    }
  }
}

const SEVERITY_ORDER: Readonly<Record<AnimationLintIssue['severity'], number>> = {
  error: 0,
  warning: 1,
  info: 2,
};

/** 对文稿（或指定页码）执行确定性动画检查，返回带稳定 reason code 的结构化报告。 */
export function lintAnimations(doc: EditDoc, options: AnimationLintOptions = {}): AnimationLintReport {
  const maxClickGroups = options.maxClickGroups ?? 12;
  const maxSteps = options.maxSteps ?? 40;
  const overlapRatio = options.overlapRatio ?? 0.35;
  const connectorTolerancePx = options.connectorTolerancePx ?? 48;

  const targetSlides =
    options.slideNumbers !== undefined
      ? options.slideNumbers.map((num) => resolveSlideRef(doc, num))
      : doc.slideOrder.map((slideId, idx) => ({ slideId, slideNumber: idx + 1 }));

  const issues: AnimationLintIssue[] = [];

  for (const { slideId, slideNumber } of targetSlides) {
    const { items, byId, bySpid } = indexSlideElements(doc, slideId);
    const slide = toSlide(doc, slideId);
    const mainSteps = slide.animations ?? [];
    const interactiveSeqs = slide.interactiveSequences ?? [];
    const mainGroups = groupSteps(mainSteps);

    // 1) 检查扩展时间线原始存储中的悬空 target / triggerTarget（query 会静默过滤已删元素，因此直接检查原始存储）
    const reportedMissingTargets = new Set<string>();
    const reportedMissingTriggers = new Set<string>();
    const rawTimeline = rawExtensionTimeline(doc, slideId);
    let storedGallery: GalleryStep[] = [];
    if (rawTimeline) {
      try {
        const parsed = JSON.parse(rawTimeline);
        if (Array.isArray(parsed)) storedGallery = parsed as GalleryStep[];
      } catch {
        /* 非法 JSON 留给 validatePatch 处理 */
      }
    }
    storedGallery.forEach((step, idx) => {
      if (!doc.elements[step.target] || !elementBelongsToSlide(doc, slideId, step.target)) {
        const key = `${idx}:${step.target}`;
        if (!reportedMissingTargets.has(key)) {
          reportedMissingTargets.add(key);
          issues.push({
            reason: 'missing-target',
            severity: 'error',
            slideId,
            slideNumber,
            stepIndex: idx,
            elementId: step.target,
            message: `页面 ${slideNumber} 动画第 ${idx + 1} 步引用了不存在或不在当前页的目标元素：${step.target}`,
            suggestion: '删除该悬空步骤，或将 target 更新为当前页有效元素 ID',
          });
        }
      }
      if (step.triggerTarget && (!doc.elements[step.triggerTarget] || !elementBelongsToSlide(doc, slideId, step.triggerTarget))) {
        const key = `${idx}:${step.triggerTarget}`;
        if (!reportedMissingTriggers.has(key)) {
          reportedMissingTriggers.add(key);
          issues.push({
            reason: 'missing-trigger',
            severity: 'error',
            slideId,
            slideNumber,
            stepIndex: idx,
            elementId: step.triggerTarget,
            message: `页面 ${slideNumber} 动画第 ${idx + 1} 步引用了不存在或不在当前页的触发器元素：${step.triggerTarget}`,
            suggestion: '删除该触发序列，或将 triggerTarget 重绑到当前页可见元素',
          });
        }
      }
    });

    // 2) 检查投影层主序列与交互序列中的目标缺失/隐藏、触发器缺失/隐藏与回退预设
    const mainEnteredSpids = new Set<number>();
    const mainFirstEntranceGroup = new Map<ElementId, number>();
    const reportedHiddenTargets = new Set<string>();
    const reportedUnsupported = new Set<string>();

    let mainFlatIndex = 0;
    for (let groupIndex = 0; groupIndex < mainGroups.length; groupIndex++) {
      for (const step of mainGroups[groupIndex]) {
        const targetItem = bySpid.get(step.target);
        if (!targetItem) {
          issues.push({
            reason: 'missing-target',
            severity: 'error',
            slideId,
            slideNumber,
            stepIndex: mainFlatIndex,
            clickGroup: groupIndex,
            elementId: null,
            message: `页面 ${slideNumber} 主序列第 ${mainFlatIndex + 1} 步的 spid=${step.target} 对应元素已缺失`,
            suggestion: '清理指向已删除形状的时间线条目',
          });
        } else {
          if (step.kind === 'entrance') {
            mainEnteredSpids.add(step.target);
            if (!mainFirstEntranceGroup.has(targetItem.id)) mainFirstEntranceGroup.set(targetItem.id, groupIndex);
          }
          if (targetItem.hidden && !reportedHiddenTargets.has(`main:${targetItem.id}`)) {
            reportedHiddenTargets.add(`main:${targetItem.id}`);
            issues.push({
              reason: 'hidden-target',
              severity: 'error',
              slideId,
              slideNumber,
              stepIndex: mainFlatIndex,
              clickGroup: groupIndex,
              elementId: targetItem.id,
              message: `页面 ${slideNumber} 动画目标元素 "${targetItem.name || targetItem.id}" 当前被隐藏，动画将不可见`,
              suggestion: '取消该元素（或其祖先组）的隐藏状态，或移除其动画步骤',
            });
          }
        }

        const matched = matchGalleryPreset(step);
        const presetName = matched.preset ?? undefined;
        const isFallback =
          step.fallbackReason === 'unsupported-animation-preset'
          || (presetName !== undefined && presetName !== 'motion' && UNSUPPORTED_PLAYBACK_PRESETS.has(presetName as GalleryEffect));
        if (isFallback) {
          const dedupKey = `main:${mainFlatIndex}:${presetName ?? step.effect}`;
          if (!reportedUnsupported.has(dedupKey)) {
            reportedUnsupported.add(dedupKey);
            issues.push({
              reason: 'unsupported-animation-preset',
              severity: 'info',
              slideId,
              slideNumber,
              stepIndex: mainFlatIndex,
              clickGroup: groupIndex,
              elementId: targetItem?.id ?? null,
              preset: presetName ?? step.effect,
              message: `页面 ${slideNumber} 第 ${mainFlatIndex + 1} 步使用的预设 "${presetName ?? step.effect}" 在浏览器中会按 unsupported-animation-preset 回退显示（PowerPoint 原生时间树仍保留）`,
              suggestion: suggestNativePreset(step.kind),
            });
          }
        }
        mainFlatIndex++;
      }
    }

    // 收集所有在交互序列里入场（因此初始隐藏）的 spid，以便检查不可达触发器
    const interactiveInitiallyHiddenSpids = new Set<number>();
    for (const seq of interactiveSeqs) {
      for (const s of seq.steps) {
        if (s.kind === 'entrance' && !mainEnteredSpids.has(s.target)) {
          interactiveInitiallyHiddenSpids.add(s.target);
        }
      }
    }

    for (let seqIndex = 0; seqIndex < interactiveSeqs.length; seqIndex++) {
      const seq = interactiveSeqs[seqIndex];
      const triggerItem = bySpid.get(seq.trigger);
      if (!triggerItem) {
        issues.push({
          reason: 'missing-trigger',
          severity: 'error',
          slideId,
          slideNumber,
          elementId: null,
          message: `页面 ${slideNumber} 第 ${seqIndex + 1} 组交互序列的触发器 spid=${seq.trigger} 不存在`,
          suggestion: '将触发器重新绑定到当前页的有效按钮或形状',
        });
      } else if (triggerItem.hidden || interactiveInitiallyHiddenSpids.has(seq.trigger)) {
        issues.push({
          reason: 'hidden-trigger',
          severity: 'error',
          slideId,
          slideNumber,
          elementId: triggerItem.id,
          message: triggerItem.hidden
            ? `页面 ${slideNumber} 交互序列触发器 "${triggerItem.name || triggerItem.id}" 被隐藏，观众无法点击触发`
            : `页面 ${slideNumber} 交互序列触发器 "${triggerItem.name || triggerItem.id}" 初始不可见且未在主序列入场，可能无法点击触发`,
          suggestion: '确保触发元素在主视图下可见',
        });
      }

      const seqGroups = groupSteps(seq.steps);
      let seqFlat = 0;
      for (let g = 0; g < seqGroups.length; g++) {
        for (const step of seqGroups[g]) {
          const targetItem = bySpid.get(step.target);
          if (!targetItem) {
            issues.push({
              reason: 'missing-target',
              severity: 'error',
              slideId,
              slideNumber,
              stepIndex: seqFlat,
              clickGroup: g,
              elementId: null,
              message: `页面 ${slideNumber} 交互序列 #${seqIndex + 1} 第 ${seqFlat + 1} 步的目标元素 spid=${step.target} 缺失`,
              suggestion: '移除失效的交互序列步骤',
            });
          } else if (targetItem.hidden && !reportedHiddenTargets.has(`seq${seqIndex}:${targetItem.id}`)) {
            reportedHiddenTargets.add(`seq${seqIndex}:${targetItem.id}`);
            issues.push({
              reason: 'hidden-target',
              severity: 'error',
              slideId,
              slideNumber,
              stepIndex: seqFlat,
              clickGroup: g,
              elementId: targetItem.id,
              message: `页面 ${slideNumber} 交互序列目标 "${targetItem.name || targetItem.id}" 被隐藏，点击触发后仍不可见`,
              suggestion: '取消该元素的隐藏状态',
            });
          }
          const matched = matchGalleryPreset(step);
          const presetName = matched.preset ?? undefined;
          if (
            step.fallbackReason === 'unsupported-animation-preset'
            || (presetName !== undefined && presetName !== 'motion' && UNSUPPORTED_PLAYBACK_PRESETS.has(presetName as GalleryEffect))
          ) {
            issues.push({
              reason: 'unsupported-animation-preset',
              severity: 'info',
              slideId,
              slideNumber,
              stepIndex: seqFlat,
              clickGroup: g,
              elementId: targetItem?.id ?? null,
              preset: presetName ?? step.effect,
              message: `页面 ${slideNumber} 交互序列 #${seqIndex + 1} 第 ${seqFlat + 1} 步的预设 "${presetName ?? step.effect}" 会在浏览器中回退`,
              suggestion: suggestNativePreset(step.kind),
            });
          }
          seqFlat++;
        }
      }

      checkSequenceOrphanExits(seq.steps, slideId, slideNumber, bySpid, issues, `页面 ${slideNumber} 交互序列 #${seqIndex + 1} `);
    }

    // 3) 孤立退场检查（主序列）
    checkSequenceOrphanExits(mainSteps, slideId, slideNumber, bySpid, issues, `页面 ${slideNumber} 主序列`);

    // 4) 同位置未退场重叠遮挡检查（逐点击步模拟可见性与 motion 终态位置）
    if (mainGroups.length > 0) {
      const slideArea = doc.meta.width * doc.meta.height;
      const reportedPairs = new Set<string>();

      for (let k = 1; k <= mainGroups.length; k++) {
        const state = computeSlideStepState(doc, slideId, k);
        const visibleItems: { item: SlideElementIndexItem; box: Box; area: number; enterGroup: number; hasText: boolean }[] = [];
        for (const id of state.visibleElementIds) {
          const item = byId.get(id);
          if (!item) continue;
          const settled = state.settledByElementId[id];
          const w = item.bounds.width * (settled?.scaleX ?? 1);
          const h = item.bounds.height * (settled?.scaleY ?? 1);
          const x = item.bounds.x - (w - item.bounds.width) / 2 + (settled?.dx ?? 0);
          const y = item.bounds.y - (h - item.bounds.height) / 2 + (settled?.dy ?? 0);
          if (w <= 2 || h <= 2) continue;
          const area = w * h;
          // 跳过全页装饰背景块（面积 >= 80% 画布）
          if (slideArea > 0 && area / slideArea >= 0.8) continue;
          visibleItems.push({
            item,
            box: { x, y, w, h },
            area,
            enterGroup: mainFirstEntranceGroup.get(id) ?? -1,
            hasText: elementTextLength(item) > 0,
          });
        }

        const currentGroup = k - 1;
        for (let i = 0; i < visibleItems.length; i++) {
          for (let j = i + 1; j < visibleItems.length; j++) {
            const a = visibleItems[i];
            const b = visibleItems[j];
            if (isAncestorOf(byId, a.item.id, b.item.id) || isAncestorOf(byId, b.item.id, a.item.id)) continue;
            // 仅检查涉及当前步新入场元素与更早步（或同尺寸静态内容）的重叠；同一步 withPrev 组合组件不误报
            const aIsNew = a.enterGroup === currentGroup;
            const bIsNew = b.enterGroup === currentGroup;
            if (!aIsNew && !bIsNew) continue;
            if (a.enterGroup === b.enterGroup) continue;

            const inter = intersectionArea(a.box, b.box);
            if (inter <= 0) continue;
            const minArea = Math.min(a.area, b.area);
            const maxArea = Math.max(a.area, b.area);
            const ratio = inter / minArea;
            if (ratio < overlapRatio) continue;

            // 排除「大卡片背景框在早期步静态存在，后续步往卡片内放小标签/小图标」的场景：
            // 当一侧是静态元素（enterGroup === -1）且无文字、面积远大于新入场元素时，视为容器而非遮挡
            const staticOther = aIsNew ? b : a;
            if (staticOther.enterGroup === -1 && !staticOther.hasText && minArea / maxArea < 0.4) continue;

            const pairKey = a.item.id < b.item.id ? `${a.item.id}|${b.item.id}` : `${b.item.id}|${a.item.id}`;
            if (reportedPairs.has(pairKey)) continue;
            reportedPairs.add(pairKey);

            const newcomer = aIsNew ? a : b;
            const existing = aIsNew ? b : a;
            issues.push({
              reason: 'overlap-without-exit',
              severity: 'warning',
              slideId,
              slideNumber,
              clickGroup: currentGroup,
              elementId: newcomer.item.id,
              relatedElementIds: [existing.item.id],
              message: `页面 ${slideNumber} 第 ${k} 步中 "${newcomer.item.name || newcomer.item.id}" 入场后与未退场的 "${existing.item.name || existing.item.id}" 重叠（重叠率 ${Math.round(ratio * 100)}%）`,
              suggestion: '在当前步为前序重叠元素添加同步退场动画（或使用 sequence-focus 的 callout 交替显隐），或错开摆放位置',
            });
          }
        }
      }
    }

    // 5) 连线早于源/目标节点出现检查
    const explicitForSlide = (options.connectors ?? []).filter(
      (hint) =>
        (hint.slideId !== undefined && hint.slideId === slideId)
        || (hint.slideNumber !== undefined && hint.slideNumber === slideNumber)
        || (hint.slideId === undefined && hint.slideNumber === undefined && byId.has(hint.connectorId)),
    );
    const checkedConnectorIds = new Set<ElementId>();
    const connectorRelations: { connectorId: ElementId; fromId: ElementId; toId: ElementId }[] = [];
    for (const hint of explicitForSlide) {
      if (byId.has(hint.connectorId) && byId.has(hint.fromId) && byId.has(hint.toId)) {
        checkedConnectorIds.add(hint.connectorId);
        connectorRelations.push({ connectorId: hint.connectorId, fromId: hint.fromId, toId: hint.toId });
      }
    }

    const nonConnectorNodes = items.filter((item) => !isConnectorElement(doc, item));
    for (const item of items) {
      if (checkedConnectorIds.has(item.id) || !isConnectorElement(doc, item)) continue;
      const inferred = inferConnectorEndpoints(doc, item, nonConnectorNodes, connectorTolerancePx);
      if (inferred) {
        connectorRelations.push({ connectorId: item.id, fromId: inferred.fromId, toId: inferred.toId });
      }
    }

    for (const rel of connectorRelations) {
      const connGroup = mainFirstEntranceGroup.get(rel.connectorId);
      if (connGroup === undefined) continue;
      const fromGroup = mainFirstEntranceGroup.get(rel.fromId) ?? -1;
      const toGroup = mainFirstEntranceGroup.get(rel.toId) ?? -1;
      if (connGroup < fromGroup || connGroup < toGroup) {
        const connName = byId.get(rel.connectorId)?.name || rel.connectorId;
        const fromName = byId.get(rel.fromId)?.name || rel.fromId;
        const toName = byId.get(rel.toId)?.name || rel.toId;
        const reasonDetail =
          connGroup < fromGroup && connGroup < toGroup
            ? `早于源节点 "${fromName}"（步 ${fromGroup + 1}）与目标节点 "${toName}"（步 ${toGroup + 1}）`
            : connGroup < fromGroup
              ? `早于源节点 "${fromName}"（步 ${fromGroup + 1}）`
              : `早于目标节点 "${toName}"（步 ${toGroup + 1}）且未与目标节点同批级联`;
        issues.push({
          reason: 'connector-before-node',
          severity: 'error',
          slideId,
          slideNumber,
          clickGroup: connGroup,
          elementId: rel.connectorId,
          relatedElementIds: [rel.fromId, rel.toId],
          message: `页面 ${slideNumber} 连接线 "${connName}"（步 ${connGroup + 1}）${reasonDetail}出现`,
          suggestion: '使用 flow-build 重新编译流程顺序，使连接线在源节点之后出现并与目标节点同批级联（或在两端节点之后出现）',
        });
      }
    }

    // 6) 步数超限检查
    const totalStepCount = mainSteps.length + interactiveSeqs.reduce((sum, seq) => sum + seq.steps.length, 0);
    if (totalStepCount > MAX_ANIMATION_STEPS) {
      issues.push({
        reason: 'too-many-steps',
        severity: 'error',
        slideId,
        slideNumber,
        message: `页面 ${slideNumber} 动画总步数 ${totalStepCount} 超过引擎上限 ${MAX_ANIMATION_STEPS}`,
        suggestion: '请拆分为多页（可使用 morph-evolve）或合并同期动画',
      });
    } else if (mainGroups.length > maxClickGroups || totalStepCount > maxSteps) {
      issues.push({
        reason: 'too-many-steps',
        severity: 'warning',
        slideId,
        slideNumber,
        message: `页面 ${slideNumber} 动画过密（${mainGroups.length} 个点击批次，共 ${totalStepCount} 步；建议不超过 ${maxClickGroups} 批次 / ${maxSteps} 步）`,
        suggestion: '合并相关联元素为同批 withPrev，或通过 morph-evolve 拆分为多页演进',
      });
    }
  }

  // 确定性排序，保证跨进程输出逐字一致
  issues.sort((a, b) => {
    if (a.slideNumber !== b.slideNumber) return a.slideNumber - b.slideNumber;
    if (SEVERITY_ORDER[a.severity] !== SEVERITY_ORDER[b.severity]) return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    const ga = a.clickGroup ?? -1;
    const gb = b.clickGroup ?? -1;
    if (ga !== gb) return ga - gb;
    const sa = a.stepIndex ?? -1;
    const sb = b.stepIndex ?? -1;
    if (sa !== sb) return sa - sb;
    if (a.reason !== b.reason) return a.reason.localeCompare(b.reason);
    return (a.elementId ?? '').localeCompare(b.elementId ?? '');
  });

  const countsByReason: Partial<Record<AnimationLintReason, number>> = {};
  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (const issue of issues) {
    countsByReason[issue.reason] = (countsByReason[issue.reason] ?? 0) + 1;
    if (issue.severity === 'error') errorCount++;
    else if (issue.severity === 'warning') warningCount++;
    else infoCount++;
  }

  return {
    version: 1,
    ok: errorCount === 0,
    totalSlides: doc.slideOrder.length,
    checkedSlides: targetSlides.length,
    issueCount: issues.length,
    errorCount,
    warningCount,
    infoCount,
    countsByReason,
    issues,
  };
}
