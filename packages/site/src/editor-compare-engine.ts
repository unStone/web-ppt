/**
 * 015 演示文稿比较引擎（纯函数，无 DOM 依赖，基于 `@web-ppt/edit-core/describe`）。
 *
 * 负责两份文稿的确定性页面配对、元素配对、字符级文本差异、几何/备注变更计算，
 * 并输出可直接通过 `EditDoc` 命令执行且进入统一撤销栈的补丁描述。
 */
import { effectiveElement, textBodyEditText, textPositionAtIndex } from '@web-ppt/edit-core';
import type { EditDoc, Editor, TextEditOp } from '@web-ppt/edit-core';
import { describePresentation } from '@web-ppt/edit-core/describe';
import type { DescriptionElement, DescriptionSlide, PresentationDescription } from '@web-ppt/edit-core/describe';

export type SlideDiffStatus = 'unchanged' | 'modified' | 'added' | 'removed';
export type ElementDiffStatus = 'added' | 'removed' | 'modified';

export interface TextDiffSegment {
  readonly op: 'equal' | 'delete' | 'insert';
  readonly text: string;
}

export interface ComparePatchAction {
  readonly kind: 'replace-text' | 'set-xfrm' | 'set-notes' | 'remove-element' | 'remove-slide';
  readonly slideId?: string;
  readonly elementId?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface ElementDiffItem {
  readonly id: string;
  readonly status: ElementDiffStatus;
  readonly baseElementId: string | null;
  readonly targetElementId: string | null;
  readonly kind: DescriptionElement['kind'];
  readonly name: string;
  readonly textChanged: boolean;
  readonly baseText: string;
  readonly targetText: string;
  readonly textDiff: readonly TextDiffSegment[];
  readonly geometryChanged: boolean;
  readonly baseBounds: DescriptionElement['bounds'] | null;
  readonly targetBounds: DescriptionElement['bounds'] | null;
  /** 主建议补丁（如删除元素、修改文本或几何）；多项变更时亦可单独应用 textPatch / geometryPatch。 */
  readonly patch: ComparePatchAction | null;
  readonly textPatch: ComparePatchAction | null;
  readonly geometryPatch: ComparePatchAction | null;
}

export interface SlideDiffItem {
  readonly id: string;
  readonly status: SlideDiffStatus;
  readonly baseSlideNumber: number | null;
  readonly targetSlideNumber: number | null;
  readonly baseSlideId: string | null;
  readonly targetSlideId: string | null;
  readonly moved: boolean;
  readonly notesChanged: boolean;
  readonly baseNotes: string;
  readonly targetNotes: string;
  readonly notesPatch: ComparePatchAction | null;
  readonly slidePatch: ComparePatchAction | null;
  readonly elements: readonly ElementDiffItem[];
}

export interface PresentationDiffReport {
  readonly version: 1;
  readonly summary: {
    readonly baseSlides: number;
    readonly targetSlides: number;
    readonly unchangedSlides: number;
    readonly modifiedSlides: number;
    readonly addedSlides: number;
    readonly removedSlides: number;
    readonly totalChanges: number;
  };
  readonly slides: readonly SlideDiffItem[];
}

export interface CompareOptions {
  /** 包围盒差异容差（px），默认 0.5。 */
  readonly geometryTolerancePx?: number;
}

const TITLE_TYPES = new Set(['title', 'ctrTitle']);

function isDescription(input: EditDoc | PresentationDescription): input is PresentationDescription {
  return (
    typeof input === 'object'
    && input !== null
    && 'version' in input
    && (input as PresentationDescription).version === 1
    && 'totalSlides' in input
  );
}

function toDescription(input: EditDoc | PresentationDescription): PresentationDescription {
  return isDescription(input) ? input : describePresentation(input);
}

function elementText(el: DescriptionElement): string {
  return el.paragraphs.map((p) => p.text).join('\n');
}

function slideTitle(slide: DescriptionSlide): string {
  const titleEl = slide.elements.find((el) => el.placeholder && TITLE_TYPES.has(el.placeholder.type));
  return titleEl ? elementText(titleEl).trim() : '';
}

function slideAllText(slide: DescriptionSlide): string {
  return slide.elements.map(elementText).filter(Boolean).join('\n');
}

function slideSignature(slide: DescriptionSlide): string {
  return JSON.stringify({
    notes: slide.notes,
    layout: slide.layout?.name ?? '',
    elements: slide.elements.map((el) => ({
      kind: el.kind,
      name: el.name,
      ph: el.placeholder ? `${el.placeholder.type}:${el.placeholder.index ?? ''}` : '',
      text: elementText(el),
      x: Math.round(el.bounds.x),
      y: Math.round(el.bounds.y),
      w: Math.round(el.bounds.width),
      h: Math.round(el.bounds.height),
    })),
  });
}

function bigrams(text: string): Map<string, number> {
  const clean = text.replace(/\s+/g, ' ').trim().toLowerCase();
  const map = new Map<string, number>();
  if (clean.length === 1) {
    map.set(clean, 1);
    return map;
  }
  for (let i = 0; i < clean.length - 1; i++) {
    const gram = clean.slice(i, i + 2);
    map.set(gram, (map.get(gram) ?? 0) + 1);
  }
  return map;
}

function diceSimilarity(a: string, b: string): number {
  const ca = a.trim();
  const cb = b.trim();
  if (!ca && !cb) return 1;
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;
  const ga = bigrams(ca);
  const gb = bigrams(cb);
  let overlap = 0;
  let totalA = 0;
  let totalB = 0;
  for (const v of ga.values()) totalA += v;
  for (const v of gb.values()) totalB += v;
  for (const [k, va] of ga) {
    const vb = gb.get(k);
    if (vb) overlap += Math.min(va, vb);
  }
  return totalA + totalB === 0 ? 0 : (2 * overlap) / (totalA + totalB);
}

function setOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size && !b.size) return 1;
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const item of a) {
    if (b.has(item)) hit++;
  }
  return (2 * hit) / (a.size + b.size);
}

function boundsIoU(a: DescriptionElement['bounds'], b: DescriptionElement['bounds']): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const areaA = Math.max(0, a.width) * Math.max(0, a.height);
  const areaB = Math.max(0, b.width) * Math.max(0, b.height);
  const union = areaA + areaB - inter;
  if (union <= 0) return 0;
  return inter / union;
}

function boundsClose(a: DescriptionElement['bounds'], b: DescriptionElement['bounds'], tolerance: number): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance
    && Math.abs(a.y - b.y) <= tolerance
    && Math.abs(a.width - b.width) <= tolerance
    && Math.abs(a.height - b.height) <= tolerance
  );
}

/** 确定性 LCS 差异；文本较长时按词块切分以保持毫秒级开销。 */
export function diffTextSegments(base: string, target: string): TextDiffSegment[] {
  if (base === target) return base ? [{ op: 'equal', text: base }] : [];
  if (!base) return [{ op: 'insert', text: target }];
  if (!target) return [{ op: 'delete', text: base }];

  const tokenize = (s: string): string[] =>
    base.length * target.length <= 40_000 ? Array.from(s) : s.split(/(\s+|[，。！？、；：,.!?;:])/).filter(Boolean);
  const a = tokenize(base);
  const b = tokenize(target);
  const m = a.length;
  const n = b.length;

  // 极端大文本降级为首尾公共前后缀切分，防止内存爆炸。
  if (m * n > 250_000) {
    let prefix = 0;
    const minLen = Math.min(m, n);
    while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
    let suffix = 0;
    while (suffix < minLen - prefix && a[m - 1 - suffix] === b[n - 1 - suffix]) suffix++;
    const out: TextDiffSegment[] = [];
    if (prefix > 0) out.push({ op: 'equal', text: a.slice(0, prefix).join('') });
    if (m - suffix > prefix) out.push({ op: 'delete', text: a.slice(prefix, m - suffix).join('') });
    if (n - suffix > prefix) out.push({ op: 'insert', text: b.slice(prefix, n - suffix).join('') });
    if (suffix > 0) out.push({ op: 'equal', text: a.slice(m - suffix).join('') });
    return out;
  }

  const dp = new Int32Array((m + 1) * (n + 1));
  const cols = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * cols + j] = a[i] === b[j] ? dp[(i + 1) * cols + (j + 1)] + 1 : Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
    }
  }

  const raw: TextDiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ op: 'equal', text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      raw.push({ op: 'delete', text: a[i] });
      i++;
    } else {
      raw.push({ op: 'insert', text: b[j] });
      j++;
    }
  }
  while (i < m) raw.push({ op: 'delete', text: a[i++] });
  while (j < n) raw.push({ op: 'insert', text: b[j++] });

  const merged: TextDiffSegment[] = [];
  for (const seg of raw) {
    const last = merged[merged.length - 1];
    if (last && last.op === seg.op) {
      merged[merged.length - 1] = { op: last.op, text: last.text + seg.text };
    } else {
      merged.push(seg);
    }
  }
  return merged;
}

function slideSimilarity(a: DescriptionSlide, b: DescriptionSlide): number {
  const titleA = slideTitle(a);
  const titleB = slideTitle(b);
  const textA = slideAllText(a);
  const textB = slideAllText(b);
  const textSim = textA || textB ? diceSimilarity(textA, textB) : 0;
  const titleSim = titleA || titleB ? diceSimilarity(titleA, titleB) : 0;

  // 两页各自有文本内容但标题与正文几乎零重叠且无共享元素 ID 时，视为独立增删页，避免同版式误配对。
  if (textA && textB && titleSim < 0.1 && textSim < 0.12) {
    const baseContentIds = new Set(a.elements.filter((e) => e.canvas.kind === 'slide').map((e) => e.id));
    const sharedIds = b.elements.filter((e) => e.canvas.kind === 'slide' && baseContentIds.has(e.id)).length;
    if (sharedIds === 0) return 0;
  }

  let weighted = 0;
  let weightSum = 0;
  if (titleA || titleB) {
    weighted += titleSim * 0.45;
    weightSum += 0.45;
  }
  if (textA || textB) {
    weighted += textSim * 0.4;
    weightSum += 0.4;
  }
  const namesA = new Set(
    a.elements.filter((e) => e.canvas.kind === 'slide').map((e) => `${e.kind}:${e.name || e.placeholder?.type || ''}`),
  );
  const namesB = new Set(
    b.elements.filter((e) => e.canvas.kind === 'slide').map((e) => `${e.kind}:${e.name || e.placeholder?.type || ''}`),
  );
  const elemSim = setOverlap(namesA, namesB);
  weighted += elemSim * 0.1;
  weightSum += 0.1;

  if (a.notes || b.notes) {
    weighted += diceSimilarity(a.notes, b.notes) * 0.05;
    weightSum += 0.05;
  }
  return weightSum > 0 ? weighted / weightSum : elemSim;
}

function pairSlides(
  baseSlides: readonly DescriptionSlide[],
  targetSlides: readonly DescriptionSlide[],
): { pairs: Array<{ baseIndex: number; targetIndex: number }>; removed: number[]; added: number[] } {
  const matchedBase = new Set<number>();
  const matchedTarget = new Set<number>();
  const pairs: Array<{ baseIndex: number; targetIndex: number }> = [];

  // 1. 精确签名优先配对，距离最小优先
  const baseSigs = baseSlides.map(slideSignature);
  const targetSigs = targetSlides.map(slideSignature);
  for (let bi = 0; bi < baseSlides.length; bi++) {
    let bestTi = -1;
    let bestDist = Infinity;
    for (let ti = 0; ti < targetSlides.length; ti++) {
      if (matchedTarget.has(ti) || baseSigs[bi] !== targetSigs[ti]) continue;
      const dist = Math.abs(bi - ti);
      if (dist < bestDist) {
        bestDist = dist;
        bestTi = ti;
      }
    }
    if (bestTi >= 0) {
      matchedBase.add(bi);
      matchedTarget.add(bestTi);
      pairs.push({ baseIndex: bi, targetIndex: bestTi });
    }
  }

  // 2. 同源稳定 slideId 配对（仅当内容非零重叠时生效，防止不同文稿巧合重名 ID 误配对）
  for (let bi = 0; bi < baseSlides.length; bi++) {
    if (matchedBase.has(bi)) continue;
    for (let ti = 0; ti < targetSlides.length; ti++) {
      if (matchedTarget.has(ti)) continue;
      if (baseSlides[bi].id && baseSlides[bi].id === targetSlides[ti].id && slideSimilarity(baseSlides[bi], targetSlides[ti]) > 0) {
        matchedBase.add(bi);
        matchedTarget.add(ti);
        pairs.push({ baseIndex: bi, targetIndex: ti });
        break;
      }
    }
  }

  // 3. 相似度贪心匹配
  const candidates: Array<{ bi: number; ti: number; score: number }> = [];
  for (let bi = 0; bi < baseSlides.length; bi++) {
    if (matchedBase.has(bi)) continue;
    for (let ti = 0; ti < targetSlides.length; ti++) {
      if (matchedTarget.has(ti)) continue;
      const sim = slideSimilarity(baseSlides[bi], targetSlides[ti]);
      if (sim <= 0) continue;
      const posBonus = bi === ti ? 0.05 : Math.max(0, 0.03 - Math.abs(bi - ti) * 0.01);
      const score = sim + posBonus;
      if (score >= 0.35) candidates.push({ bi, ti, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.bi - b.bi || a.ti - b.ti);
  for (const c of candidates) {
    if (matchedBase.has(c.bi) || matchedTarget.has(c.ti)) continue;
    matchedBase.add(c.bi);
    matchedTarget.add(c.ti);
    pairs.push({ baseIndex: c.bi, targetIndex: c.ti });
  }

  const removed: number[] = [];
  const added: number[] = [];
  for (let bi = 0; bi < baseSlides.length; bi++) if (!matchedBase.has(bi)) removed.push(bi);
  for (let ti = 0; ti < targetSlides.length; ti++) if (!matchedTarget.has(ti)) added.push(ti);
  return { pairs, removed, added };
}

function pairElements(
  baseEls: readonly DescriptionElement[],
  targetEls: readonly DescriptionElement[],
): { pairs: Array<{ base: DescriptionElement; target: DescriptionElement }>; removed: DescriptionElement[]; added: DescriptionElement[] } {
  const matchedBase = new Set<number>();
  const matchedTarget = new Set<number>();
  const pairs: Array<{ base: DescriptionElement; target: DescriptionElement }> = [];

  const commit = (bi: number, ti: number) => {
    matchedBase.add(bi);
    matchedTarget.add(ti);
    pairs.push({ base: baseEls[bi], target: targetEls[ti] });
  };

  // 1. 稳定 ID 一致（同源编辑修改）
  for (let bi = 0; bi < baseEls.length; bi++) {
    for (let ti = 0; ti < targetEls.length; ti++) {
      if (matchedTarget.has(ti)) continue;
      if (baseEls[bi].id === targetEls[ti].id && baseEls[bi].kind === targetEls[ti].kind) {
        commit(bi, ti);
        break;
      }
    }
  }

  // 2. 占位符角色一致
  for (let bi = 0; bi < baseEls.length; bi++) {
    if (matchedBase.has(bi) || !baseEls[bi].placeholder) continue;
    const phA = baseEls[bi].placeholder!;
    for (let ti = 0; ti < targetEls.length; ti++) {
      if (matchedTarget.has(ti) || !targetEls[ti].placeholder) continue;
      const phB = targetEls[ti].placeholder!;
      if (baseEls[bi].kind === targetEls[ti].kind && phA.type === phB.type && phA.index === phB.index) {
        commit(bi, ti);
        break;
      }
    }
  }

  // 3. 名称一致（优先包围盒重叠或距离最近）
  for (let bi = 0; bi < baseEls.length; bi++) {
    if (matchedBase.has(bi) || !baseEls[bi].name) continue;
    let bestTi = -1;
    let bestScore = -1;
    for (let ti = 0; ti < targetEls.length; ti++) {
      if (matchedTarget.has(ti)) continue;
      if (baseEls[bi].kind !== targetEls[ti].kind || baseEls[bi].name !== targetEls[ti].name) continue;
      const score =
        boundsIoU(baseEls[bi].bounds, targetEls[ti].bounds) + diceSimilarity(elementText(baseEls[bi]), elementText(targetEls[ti]));
      if (score > bestScore) {
        bestScore = score;
        bestTi = ti;
      }
    }
    if (bestTi >= 0) commit(bi, bestTi);
  }

  // 4. 文本 + 几何相似度兜底配对
  const candidates: Array<{ bi: number; ti: number; score: number }> = [];
  for (let bi = 0; bi < baseEls.length; bi++) {
    if (matchedBase.has(bi)) continue;
    for (let ti = 0; ti < targetEls.length; ti++) {
      if (matchedTarget.has(ti) || baseEls[bi].kind !== targetEls[ti].kind) continue;
      const textA = elementText(baseEls[bi]);
      const textB = elementText(targetEls[ti]);
      const iou = boundsIoU(baseEls[bi].bounds, targetEls[ti].bounds);
      const score = textA || textB ? diceSimilarity(textA, textB) * 0.65 + iou * 0.35 : iou;
      if (score >= 0.45) candidates.push({ bi, ti, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.bi - b.bi || a.ti - b.ti);
  for (const c of candidates) {
    if (matchedBase.has(c.bi) || matchedTarget.has(c.ti)) continue;
    commit(c.bi, c.ti);
  }

  const removed = baseEls.filter((_, idx) => !matchedBase.has(idx));
  const added = targetEls.filter((_, idx) => !matchedTarget.has(idx));
  return { pairs, removed, added };
}

function compareSlideElements(baseSlide: DescriptionSlide, targetSlide: DescriptionSlide, geometryTolerancePx: number): ElementDiffItem[] {
  const baseEls = baseSlide.elements.filter((el) => el.canvas.kind === 'slide' && !el.hidden);
  const targetEls = targetSlide.elements.filter((el) => el.canvas.kind === 'slide' && !el.hidden);
  const { pairs, removed, added } = pairElements(baseEls, targetEls);
  const diffs: ElementDiffItem[] = [];

  for (const { base, target } of pairs) {
    const baseText = elementText(base);
    const targetText = elementText(target);
    const textChanged = baseText !== targetText;
    const geometryChanged = !boundsClose(base.bounds, target.bounds, geometryTolerancePx);
    if (!textChanged && !geometryChanged) continue;

    const canEditText = textChanged && base.kind === 'shape' && base.editable === 'full' && !base.locked;
    const textPatch: ComparePatchAction | null = canEditText
      ? {
          kind: 'replace-text',
          slideId: baseSlide.id,
          elementId: base.id,
          payload: { text: targetText },
        }
      : null;

    const canEditGeometry = geometryChanged && base.path.length === 1 && base.editable !== 'none' && !base.locked;
    const geometryPatch: ComparePatchAction | null = canEditGeometry
      ? {
          kind: 'set-xfrm',
          slideId: baseSlide.id,
          elementId: base.id,
          payload: {
            x: target.bounds.x,
            y: target.bounds.y,
            w: target.bounds.width,
            h: target.bounds.height,
          },
        }
      : null;

    diffs.push({
      id: `s${baseSlide.number}-mod-${base.id}`,
      status: 'modified',
      baseElementId: base.id,
      targetElementId: target.id,
      kind: base.kind,
      name: base.name || target.name || base.id,
      textChanged,
      baseText,
      targetText,
      textDiff: textChanged ? diffTextSegments(baseText, targetText) : [],
      geometryChanged,
      baseBounds: base.bounds,
      targetBounds: target.bounds,
      patch: textPatch ?? geometryPatch,
      textPatch,
      geometryPatch,
    });
  }

  for (const el of removed) {
    const baseText = elementText(el);
    const canRemove = el.editable !== 'none' && !el.locked;
    const patch: ComparePatchAction | null = canRemove
      ? {
          kind: 'remove-element',
          slideId: baseSlide.id,
          elementId: el.id,
          payload: {},
        }
      : null;
    diffs.push({
      id: `s${baseSlide.number}-rem-${el.id}`,
      status: 'removed',
      baseElementId: el.id,
      targetElementId: null,
      kind: el.kind,
      name: el.name || el.id,
      textChanged: baseText.length > 0,
      baseText,
      targetText: '',
      textDiff: baseText ? [{ op: 'delete', text: baseText }] : [],
      geometryChanged: false,
      baseBounds: el.bounds,
      targetBounds: null,
      patch,
      textPatch: null,
      geometryPatch: null,
    });
  }

  for (const el of added) {
    const targetText = elementText(el);
    diffs.push({
      id: `s${baseSlide.number}-add-${el.id}`,
      status: 'added',
      baseElementId: null,
      targetElementId: el.id,
      kind: el.kind,
      name: el.name || el.id,
      textChanged: targetText.length > 0,
      baseText: '',
      targetText,
      textDiff: targetText ? [{ op: 'insert', text: targetText }] : [],
      geometryChanged: false,
      baseBounds: null,
      targetBounds: el.bounds,
      patch: null,
      textPatch: null,
      geometryPatch: null,
    });
  }

  diffs.sort((a, b) => a.id.localeCompare(b.id));
  return diffs;
}

/**
 * 确定性比较两份演示文稿（基线 `basePres` 与目标修改版 `targetPres`）。
 * 接受 `EditDoc` 或已序列化的 `PresentationDescription`，不修改输入。
 */
export function comparePresentations(
  basePres: EditDoc | PresentationDescription,
  targetPres: EditDoc | PresentationDescription,
  options: CompareOptions = {},
): PresentationDiffReport {
  const tolerance = options.geometryTolerancePx ?? 0.5;
  const base = toDescription(basePres);
  const target = toDescription(targetPres);

  const { pairs, removed, added } = pairSlides(base.slides, target.slides);
  const slideEntries: Array<{ orderKey: number; item: SlideDiffItem }> = [];

  for (const { baseIndex, targetIndex } of pairs) {
    const baseSlide = base.slides[baseIndex];
    const targetSlide = target.slides[targetIndex];
    const notesChanged = baseSlide.notes !== targetSlide.notes;
    const elements = compareSlideElements(baseSlide, targetSlide, tolerance);
    const moved = baseIndex !== targetIndex;
    const status: SlideDiffStatus = notesChanged || elements.length > 0 || moved ? 'modified' : 'unchanged';
    const notesPatch: ComparePatchAction | null = notesChanged
      ? {
          kind: 'set-notes',
          slideId: baseSlide.id,
          payload: { text: targetSlide.notes },
        }
      : null;

    slideEntries.push({
      orderKey: baseIndex * 1000,
      item: {
        id: `slide-${baseSlide.number}-${targetSlide.number}`,
        status,
        baseSlideNumber: baseSlide.number,
        targetSlideNumber: targetSlide.number,
        baseSlideId: baseSlide.id,
        targetSlideId: targetSlide.id,
        moved,
        notesChanged,
        baseNotes: baseSlide.notes,
        targetNotes: targetSlide.notes,
        notesPatch,
        slidePatch: null,
        elements,
      },
    });
  }

  for (const bi of removed) {
    const baseSlide = base.slides[bi];
    slideEntries.push({
      orderKey: bi * 1000 + 1,
      item: {
        id: `slide-removed-${baseSlide.number}`,
        status: 'removed',
        baseSlideNumber: baseSlide.number,
        targetSlideNumber: null,
        baseSlideId: baseSlide.id,
        targetSlideId: null,
        moved: false,
        notesChanged: false,
        baseNotes: baseSlide.notes,
        targetNotes: '',
        notesPatch: null,
        slidePatch: {
          kind: 'remove-slide',
          slideId: baseSlide.id,
          payload: {},
        },
        elements: [],
      },
    });
  }

  for (const ti of added) {
    const targetSlide = target.slides[ti];
    slideEntries.push({
      orderKey: ti * 1000 + 2,
      item: {
        id: `slide-added-${targetSlide.number}`,
        status: 'added',
        baseSlideNumber: null,
        targetSlideNumber: targetSlide.number,
        baseSlideId: null,
        targetSlideId: targetSlide.id,
        moved: false,
        notesChanged: targetSlide.notes.length > 0,
        baseNotes: '',
        targetNotes: targetSlide.notes,
        notesPatch: null,
        slidePatch: null,
        elements: [],
      },
    });
  }

  slideEntries.sort((a, b) => a.orderKey - b.orderKey || a.item.id.localeCompare(b.item.id));
  const slides = slideEntries.map((entry) => entry.item);

  let unchangedSlides = 0;
  let modifiedSlides = 0;
  let addedSlides = 0;
  let removedSlides = 0;
  let totalChanges = 0;

  for (const slide of slides) {
    if (slide.status === 'unchanged') unchangedSlides++;
    else if (slide.status === 'modified') {
      modifiedSlides++;
      totalChanges += slide.elements.length + (slide.notesChanged ? 1 : 0);
    } else if (slide.status === 'added') {
      addedSlides++;
      totalChanges += 1;
    } else {
      removedSlides++;
      totalChanges += 1;
    }
  }

  return {
    version: 1,
    summary: {
      baseSlides: base.slides.length,
      targetSlides: target.slides.length,
      unchangedSlides,
      modifiedSlides,
      addedSlides,
      removedSlides,
      totalChanges,
    },
    slides,
  };
}

/**
 * 将比较引擎生成的 `ComparePatchAction` 通过标准 `EditDoc` 命令执行，
 * 所有变更自动进入统一撤销/重做栈与恢复记录。
 */
export function applyComparePatch(editor: Editor, patch: ComparePatchAction): boolean {
  if (editor.doc.meta.readonly) return false;

  if (patch.kind === 'replace-text') {
    const id = patch.elementId;
    const nextText = typeof patch.payload.text === 'string' ? patch.payload.text : null;
    if (!id || nextText === null || !editor.doc.elements[id]) return false;
    const el = effectiveElement(editor.doc, id);
    if (el.kind !== 'shape') return false;
    const body = el.text;
    const currentFull = body ? textBodyEditText(body) : '';
    const from = { p: 0, r: 0, off: 0 };
    const to = body ? textPositionAtIndex(body, currentFull.length) : from;
    const lines = nextText.replace(/\r\n?/g, '\n').split('\n');
    const ops: TextEditOp[] = [{ type: 'replace', from, to, text: lines[0] ?? '' }];
    for (let i = 1; i < lines.length; i++) {
      const prevLen = lines[i - 1].length;
      ops.push({ type: 'splitParagraph', at: { p: i - 1, r: 0, off: prevLen } });
      if (lines[i].length > 0) {
        ops.push({
          type: 'replace',
          from: { p: i, r: 0, off: 0 },
          to: { p: i, r: 0, off: 0 },
          text: lines[i],
        });
      }
    }
    editor.exec({ type: 'EditText', id, ops });
    return true;
  }

  if (patch.kind === 'set-xfrm') {
    const id = patch.elementId;
    if (!id || !editor.doc.elements[id]) return false;
    const { x, y, w, h } = patch.payload;
    if (
      typeof x !== 'number'
      || typeof y !== 'number'
      || typeof w !== 'number'
      || typeof h !== 'number'
      || ![x, y, w, h].every(Number.isFinite)
    ) {
      return false;
    }
    editor.exec({ type: 'SetXfrm', id, x, y, w, h });
    return true;
  }

  if (patch.kind === 'set-notes') {
    const slideId = patch.slideId;
    const text = typeof patch.payload.text === 'string' ? patch.payload.text : null;
    if (!slideId || text === null || !editor.doc.slides[slideId]) return false;
    editor.exec({ type: 'SetNotes', id: slideId, text });
    return true;
  }

  if (patch.kind === 'remove-element') {
    const id = patch.elementId;
    if (!id || !editor.doc.elements[id]) return false;
    editor.exec({ type: 'RemoveElement', id });
    return true;
  }

  if (patch.kind === 'remove-slide') {
    const slideId = patch.slideId;
    if (!slideId || !editor.doc.slides[slideId] || editor.doc.slideOrder.length <= 1) return false;
    editor.exec({ type: 'RemoveSlide', id: slideId });
    return true;
  }

  return false;
}
