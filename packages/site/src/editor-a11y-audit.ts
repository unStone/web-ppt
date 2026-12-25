/**
 * 014 无障碍检查器核心引擎（纯函数，无 DOM 依赖，可供面板、WebMCP 与 CLI 复用）。
 *
 * 检查项覆盖 WCAG 2.2 与 PowerPoint 辅助功能检查器核心规则：
 * 缺替代文字、页面缺标题、跨页重复标题、阅读顺序与视觉顺序倒置、
 * 表格缺标题行、表格合并单元格、文字对比度不足。
 */
import type { Fill, Presentation, ShapeElement, Slide, SlideElement, TableElement, TextBody } from '@web-ppt/core';
import { effectiveElement, queryTableStyle, toSlide } from '@web-ppt/edit-core';
import type { EditDoc } from '@web-ppt/edit-core';
import { describePresentation } from '@web-ppt/edit-core/describe';
import type { DescriptionElement, DescriptionSlide } from '@web-ppt/edit-core/describe';
import type { LayoutIssue, LayoutLintReport } from '@web-ppt/edit-core/lint';

export type A11yIssueCode =
  | 'missing-alt-text'
  | 'missing-slide-title'
  | 'duplicate-slide-title'
  | 'reading-order-mismatch'
  | 'table-missing-header-row'
  | 'table-merged-cells'
  | 'low-contrast';

export type A11ySeverity = 'error' | 'warning';
export type A11yLang = 'zh' | 'en';

export interface A11yIssue {
  readonly code: A11yIssueCode;
  readonly severity: A11ySeverity;
  readonly slideNumber: number;
  readonly elementId?: string;
  readonly slideId?: string;
  readonly elementName?: string;
  readonly message: string;
  readonly fixable: boolean;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface A11yAuditReport {
  readonly version: 1;
  readonly slideCount: number;
  readonly issueCount: number;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly issues: readonly A11yIssue[];
}

export interface A11yAuditOptions {
  /** 输出文案语言，默认 zh。 */
  readonly lang?: A11yLang;
  /** 仅执行指定检查项；缺省执行全部 7 项。 */
  readonly checks?: readonly A11yIssueCode[];
  /** 是否包含隐藏幻灯片，默认 false。 */
  readonly includeHidden?: boolean;
  /** 视觉阅读顺序的同行垂直容差（px），默认 24。 */
  readonly readingOrderTolerancePx?: number;
  /** 并入来自 `@web-ppt/edit-core/lint` 的报告（提取 `low-contrast` 条目）。 */
  readonly lintReport?: LayoutLintReport;
  /** 并入来自 `@web-ppt/edit-core/lint` 的原始问题列表（提取 `low-contrast` 条目）。 */
  readonly lintIssues?: readonly LayoutIssue[];
  /** 未提供 lintReport 时是否启用纯色静态对比度检查，默认 true。 */
  readonly checkStaticContrast?: boolean;
  /** 画布底色（用于透明背景合成），默认 #ffffff。 */
  readonly canvasColor?: string;
}

export const A11Y_ISSUE_CODES: readonly A11yIssueCode[] = [
  'missing-alt-text',
  'missing-slide-title',
  'duplicate-slide-title',
  'reading-order-mismatch',
  'table-missing-header-row',
  'table-merged-cells',
  'low-contrast',
];

const CODE_ORDER = new Map<A11yIssueCode, number>(A11Y_ISSUE_CODES.map((code, index) => [code, index]));
const CHROME_PLACEHOLDERS = new Set(['hdr', 'ftr', 'dt', 'sldNum']);
const TITLE_PLACEHOLDERS = new Set(['title', 'ctrTitle']);

interface NormalizedBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface NormalizedElement {
  readonly id: string;
  readonly editElementId?: string;
  readonly name: string;
  readonly kind: SlideElement['kind'];
  readonly bounds: NormalizedBounds;
  readonly hidden: boolean;
  readonly editable: 'full' | 'frame' | 'none';
  readonly placeholderType: string | null;
  readonly altTitle: string;
  readonly altDescr: string;
  readonly text: string;
  readonly isRoot: boolean;
  readonly raw: SlideElement;
  readonly tableFirstRow: boolean | null;
}

interface NormalizedSlide {
  readonly slideNumber: number;
  readonly slideId?: string;
  readonly hidden: boolean;
  readonly background: Fill | null;
  readonly elements: readonly NormalizedElement[];
}

function isEditDoc(input: Presentation | EditDoc): input is EditDoc {
  return (
    typeof input === 'object'
    && input !== null
    && 'slideOrder' in input
    && Array.isArray((input as EditDoc).slideOrder)
    && 'elements' in input
  );
}

function plainTextOfBody(body: TextBody | null | undefined): string {
  if (!body) return '';
  return body.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(''))
    .join('\n')
    .trim();
}

function plainTextOfElement(element: SlideElement): string {
  if (element.kind === 'shape') return plainTextOfBody(element.text);
  if (element.kind === 'table') {
    return element.rows
      .flatMap((row) => row.cells.filter((cell) => !cell.merged).map((cell) => plainTextOfBody(cell.text)))
      .filter(Boolean)
      .join(' ');
  }
  if (element.kind === 'group') {
    return element.children.map(plainTextOfElement).filter(Boolean).join(' ');
  }
  return '';
}

function parseColorRgba(input: string): [number, number, number, number] | null {
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3 || raw.length === 4) {
      const r = Number.parseInt(raw[0] + raw[0], 16);
      const g = Number.parseInt(raw[1] + raw[1], 16);
      const b = Number.parseInt(raw[2] + raw[2], 16);
      const a = raw.length === 4 ? Number.parseInt(raw[3] + raw[3], 16) / 255 : 1;
      return [r, g, b, a];
    }
    const r = Number.parseInt(raw.slice(0, 2), 16);
    const g = Number.parseInt(raw.slice(2, 4), 16);
    const b = Number.parseInt(raw.slice(4, 6), 16);
    const a = raw.length === 8 ? Number.parseInt(raw.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a];
  }
  const rgba = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(s);
  if (rgba) {
    return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])];
  }
  return null;
}

function blendOver(
  fg: readonly [number, number, number, number],
  bg: readonly [number, number, number, number],
): [number, number, number, number] {
  const a = fg[3];
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
}

function relativeLuminance(rgb: readonly [number, number, number, number]): number {
  const linear = (channel: number): number => {
    const s = Math.max(0, Math.min(1, channel / 255));
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

function contrastRatio(fg: readonly [number, number, number, number], bg: readonly [number, number, number, number]): number {
  const composed = fg[3] < 1 ? blendOver(fg, bg) : fg;
  const l1 = relativeLuminance(composed);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function applySolidFill(
  fill: Fill | null | undefined,
  base: readonly [number, number, number, number],
): [number, number, number, number] | null {
  if (!fill || fill.type === 'none') return [base[0], base[1], base[2], 1];
  if (fill.type !== 'solid') return null;
  const parsed = parseColorRgba(fill.color);
  return parsed ? blendOver(parsed, base) : null;
}

function normalizeFromEditDoc(doc: EditDoc): { width: number; height: number; slides: NormalizedSlide[] } {
  const description = describePresentation(doc);
  const slides: NormalizedSlide[] = description.slides.map((descSlide: DescriptionSlide) => {
    const background = toSlide(doc, descSlide.id).background;

    const elements: NormalizedElement[] = descSlide.elements.map((item: DescriptionElement) => {
      const raw = effectiveElement(doc, item.id);
      let tableFirstRow: boolean | null = null;
      if (raw.kind === 'table') {
        try {
          const styleState = queryTableStyle(doc, item.id);
          tableFirstRow = styleState.value?.firstRow ?? raw.editInfo?.tableStyle?.firstRow ?? null;
        } catch {
          tableFirstRow = raw.editInfo?.tableStyle?.firstRow ?? null;
        }
      }
      return {
        id: item.id,
        editElementId: item.canvas.kind === 'slide' ? item.id : undefined,
        name: item.name,
        kind: item.kind,
        bounds: item.bounds,
        hidden: item.hidden,
        editable: item.editable,
        placeholderType: item.placeholder?.type ?? null,
        altTitle: item.altText.title,
        altDescr: item.altText.description,
        text: item.paragraphs
          .map((p) => p.text)
          .join('\n')
          .trim(),
        isRoot: item.path.length === 1 && item.canvas.kind === 'slide',
        raw,
        tableFirstRow,
      };
    });

    return {
      slideNumber: descSlide.number,
      slideId: descSlide.id,
      hidden: descSlide.hidden,
      background,
      elements,
    };
  });
  return { width: doc.meta.width, height: doc.meta.height, slides };
}

function normalizeFromPresentation(pres: Presentation): { width: number; height: number; slides: NormalizedSlide[] } {
  const slides: NormalizedSlide[] = pres.slides.map((slide: Slide, slideIdx: number) => {
    const slideNumber = slideIdx + 1;
    const elements: NormalizedElement[] = [];

    const visit = (
      el: SlideElement,
      indexPath: string,
      offsetX: number,
      offsetY: number,
      scaleX: number,
      scaleY: number,
      isRoot: boolean,
    ): void => {
      const x = offsetX + el.x * scaleX;
      const y = offsetY + el.y * scaleY;
      const width = el.w * scaleX;
      const height = el.h * scaleY;
      const frameGroup = el.kind === 'group' && el.editInfo?.editable === 'frame';
      const id = el.id !== undefined ? `el-${el.id}` : `s${slideNumber}-${indexPath}`;
      elements.push({
        id,
        name: el.name ?? '',
        kind: el.kind,
        bounds: { x, y, width, height },
        hidden: false,
        editable: el.editInfo?.editable ?? (el.kind === 'unsupported' ? 'frame' : 'full'),
        placeholderType: el.editInfo?.placeholder?.type ?? null,
        altTitle: el.editInfo?.altText?.title ?? '',
        altDescr: el.editInfo?.altText?.descr ?? '',
        text: plainTextOfElement(el),
        isRoot,
        raw: el,
        tableFirstRow: el.kind === 'table' ? (el.editInfo?.tableStyle?.firstRow ?? null) : null,
      });

      if (el.kind === 'group' && !frameGroup) {
        const nextScaleX = scaleX * el.scaleX;
        const nextScaleY = scaleY * el.scaleY;
        const nextOffsetX = x - el.childX * nextScaleX;
        const nextOffsetY = y - el.childY * nextScaleY;
        el.children.forEach((child, ci) => visit(child, `${indexPath}-${ci}`, nextOffsetX, nextOffsetY, nextScaleX, nextScaleY, false));
      }
    };

    slide.elements.forEach((el, index) => visit(el, String(index), 0, 0, 1, 1, true));
    return {
      slideNumber,
      hidden: slide.hidden === true,
      background: slide.background,
      elements,
    };
  });
  return { width: pres.width, height: pres.height, slides };
}

function isFullscreenBackground(el: NormalizedElement, width: number, height: number): boolean {
  return (
    el.bounds.width >= width * 0.95 && el.bounds.height >= height * 0.95 && el.bounds.x <= width * 0.05 && el.bounds.y <= height * 0.05
  );
}

function needsAltText(el: NormalizedElement, width: number, height: number): A11ySeverity | null {
  if (el.hidden) return null;
  if (el.placeholderType && CHROME_PLACEHOLDERS.has(el.placeholderType)) return null;
  if (el.kind === 'image') {
    if (el.raw.kind === 'image' && !el.raw.media && el.editable !== 'frame' && isFullscreenBackground(el, width, height)) return null;
    return 'error';
  }
  if (el.kind === 'unsupported') return 'error';
  if (el.kind === 'group' && el.editable === 'frame') return 'error';
  if (el.kind === 'shape') {
    const shape = el.raw as ShapeElement;
    if (el.text.length > 0) return null;
    if (isFullscreenBackground(el, width, height)) return null;
    if (el.bounds.width < 24 || el.bounds.height < 24) return null;
    const hasVisualPaint = (shape.fill !== null && shape.fill.type !== 'none') || (shape.stroke !== null && shape.stroke.width > 0);
    if (!shape.path || !hasVisualPaint) return null;
    return 'warning';
  }
  return null;
}

function isSubstantiveForReadingOrder(el: NormalizedElement, width: number, height: number): boolean {
  if (el.hidden || !el.isRoot) return false;
  if (el.placeholderType && CHROME_PLACEHOLDERS.has(el.placeholderType)) return false;
  if (isFullscreenBackground(el, width, height) && el.text.length === 0) return false;
  if (el.bounds.width <= 4 || el.bounds.height <= 4) return false;
  if (el.kind === 'image' || el.kind === 'table' || el.kind === 'unsupported') return true;
  if (el.kind === 'group') return el.editable === 'frame' || el.text.length > 0;
  return el.text.length > 0;
}

function countMergedCells(table: TableElement): number {
  let count = 0;
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (cell.colSpan > 1 || cell.rowSpan > 1) count++;
    }
  }
  return count;
}

function worstStaticContrast(
  body: TextBody | null | undefined,
  bg: readonly [number, number, number, number],
): { ratio: number; threshold: number; fontSize: number } | null {
  if (!body) return null;
  let worst: { ratio: number; threshold: number; fontSize: number } | null = null;
  for (const paragraph of body.paragraphs) {
    for (const run of paragraph.runs) {
      if (!run.text.trim()) continue;
      if (run.gradient || run.gradientFill || run.outline || run.shadow || run.shadowEffect) continue;
      const fg = parseColorRgba(run.color);
      if (!fg || fg[3] === 0) continue;
      let effectiveBg = bg;
      if (run.highlight) {
        const hl = parseColorRgba(run.highlight);
        if (hl) effectiveBg = blendOver(hl, bg);
      }
      const ratio = contrastRatio(fg, effectiveBg);
      const fontSize = run.size * (body.fontScale || 1) * (run.baseline ? 0.65 : 1);
      const threshold = fontSize >= 24 || (run.b && fontSize >= 14 * (96 / 72)) ? 3 : 4.5;
      if (ratio < threshold && (!worst || ratio < worst.ratio)) {
        worst = { ratio, threshold, fontSize };
      }
    }
  }
  return worst;
}

function formatMessage(lang: A11yLang, code: A11yIssueCode, params: Readonly<Record<string, string | number>>): string {
  const zh: Record<A11yIssueCode, string> = {
    'missing-alt-text': `对象「${params.name}」缺少替代文字（Alt Text）`,
    'missing-slide-title': `第 ${params.slideNumber} 页缺少幻灯片标题`,
    'duplicate-slide-title': `第 ${params.slideNumber} 页标题「${params.title}」与第 ${params.firstSlideNumber} 页重复`,
    'reading-order-mismatch': `对象「${params.name}」的阅读顺序（#${params.domOrder}）与视觉顺序（#${params.visualOrder}）倒置`,
    'table-missing-header-row': `表格「${params.name}」未启用标题行`,
    'table-merged-cells': `表格「${params.name}」包含 ${params.mergedCount} 处合并单元格，可能影响屏幕阅读器导航`,
    'low-contrast': `对象「${params.name}」文字对比度 ${params.ratio}:1 低于 WCAG 要求的 ${params.threshold}:1`,
  };
  const en: Record<A11yIssueCode, string> = {
    'missing-alt-text': `Object "${params.name}" is missing alternative text`,
    'missing-slide-title': `Slide ${params.slideNumber} is missing a slide title`,
    'duplicate-slide-title': `Slide ${params.slideNumber} title "${params.title}" duplicates slide ${params.firstSlideNumber}`,
    'reading-order-mismatch': `Object "${params.name}" reading order (#${params.domOrder}) conflicts with visual order (#${params.visualOrder})`,
    'table-missing-header-row': `Table "${params.name}" is missing a header row`,
    'table-merged-cells': `Table "${params.name}" contains ${params.mergedCount} merged cell region(s) that may confuse screen readers`,
    'low-contrast': `Text contrast in "${params.name}" is ${params.ratio}:1, below the WCAG ${params.threshold}:1 minimum`,
  };
  return (lang === 'en' ? en : zh)[code];
}

/**
 * 确定性执行演示文稿无障碍审计。
 * 接受只读 `Presentation` 或编辑模型 `EditDoc`，不修改任何输入对象。
 */
export function auditPresentationAccessibility(pres: Presentation | EditDoc, options: A11yAuditOptions = {}): A11yAuditReport {
  const lang: A11yLang = options.lang ?? 'zh';
  const enabled = new Set<A11yIssueCode>(options.checks?.length ? options.checks : A11Y_ISSUE_CODES);
  const includeHidden = options.includeHidden === true;
  const tolerance = options.readingOrderTolerancePx ?? 24;
  const canvasRgba = parseColorRgba(options.canvasColor ?? '#ffffff') ?? [255, 255, 255, 1];
  const externalLint = options.lintIssues ?? options.lintReport?.issues;
  const runStaticContrast = options.checkStaticContrast !== false && !externalLint;

  const model = isEditDoc(pres) ? normalizeFromEditDoc(pres) : normalizeFromPresentation(pres);
  const issues: A11yIssue[] = [];
  const seenTitles = new Map<string, { slideNumber: number; raw: string }>();
  const slideIdByNumber = new Map<number, string | undefined>();
  const elementNameById = new Map<string, string>();

  for (const slide of model.slides) {
    slideIdByNumber.set(slide.slideNumber, slide.slideId);
    for (const el of slide.elements) {
      elementNameById.set(el.id, el.name || el.id);
    }
    if (slide.hidden && !includeHidden) continue;

    // 1. 缺替代文字
    if (enabled.has('missing-alt-text')) {
      for (const el of slide.elements) {
        const severity = needsAltText(el, model.width, model.height);
        if (!severity) continue;
        if (el.altTitle.trim() || el.altDescr.trim()) continue;
        const displayName = el.name || el.id;
        issues.push({
          code: 'missing-alt-text',
          severity,
          slideNumber: slide.slideNumber,
          elementId: el.id,
          ...(slide.slideId ? { slideId: slide.slideId } : {}),
          elementName: displayName,
          message: formatMessage(lang, 'missing-alt-text', { name: displayName }),
          fixable: Boolean(el.editElementId && el.editable !== 'none'),
          details: { kind: el.kind },
        });
      }
    }

    // 2 & 3. 缺标题 / 重复标题
    const titleEl = slide.elements.find(
      (el) => !el.hidden && el.placeholderType !== null && TITLE_PLACEHOLDERS.has(el.placeholderType) && el.text.length > 0,
    );
    if (!titleEl) {
      if (enabled.has('missing-slide-title')) {
        issues.push({
          code: 'missing-slide-title',
          severity: 'error',
          slideNumber: slide.slideNumber,
          ...(slide.slideId ? { slideId: slide.slideId } : {}),
          message: formatMessage(lang, 'missing-slide-title', { slideNumber: slide.slideNumber }),
          fixable: false,
        });
      }
    } else if (enabled.has('duplicate-slide-title')) {
      const normalizedTitle = titleEl.text.replace(/\s+/g, ' ').trim().toLowerCase();
      const first = seenTitles.get(normalizedTitle);
      if (first) {
        issues.push({
          code: 'duplicate-slide-title',
          severity: 'warning',
          slideNumber: slide.slideNumber,
          elementId: titleEl.id,
          ...(slide.slideId ? { slideId: slide.slideId } : {}),
          elementName: titleEl.name || titleEl.id,
          message: formatMessage(lang, 'duplicate-slide-title', {
            slideNumber: slide.slideNumber,
            title: titleEl.text.replace(/\s+/g, ' ').trim(),
            firstSlideNumber: first.slideNumber,
          }),
          fixable: false,
          details: { title: titleEl.text.replace(/\s+/g, ' ').trim(), firstSlideNumber: first.slideNumber },
        });
      } else {
        seenTitles.set(normalizedTitle, { slideNumber: slide.slideNumber, raw: titleEl.text });
      }
    }

    // 4. 阅读顺序与视觉顺序显著倒置
    if (enabled.has('reading-order-mismatch')) {
      const flow = slide.elements.filter((el) => isSubstantiveForReadingOrder(el, model.width, model.height));
      if (flow.length >= 2) {
        const visualSorted = [...flow].sort((a, b) => {
          const dy = a.bounds.y - b.bounds.y;
          if (Math.abs(dy) > tolerance) return dy;
          return a.bounds.x - b.bounds.x;
        });
        const visualRank = new Map<string, number>(visualSorted.map((el, idx) => [el.id, idx]));

        for (let i = 1; i < flow.length; i++) {
          const current = flow[i];
          const currentVisual = visualRank.get(current.id)!;
          let conflict: NormalizedElement | null = null;
          for (let j = 0; j < i; j++) {
            const prev = flow[j];
            const verticallyHigher = current.bounds.y + tolerance < prev.bounds.y;
            const sameBandAndLeft = Math.abs(current.bounds.y - prev.bounds.y) <= tolerance && current.bounds.x + tolerance < prev.bounds.x;
            if (verticallyHigher || sameBandAndLeft) {
              conflict = prev;
              break;
            }
          }
          if (conflict) {
            const displayName = current.name || current.id;
            issues.push({
              code: 'reading-order-mismatch',
              severity: 'warning',
              slideNumber: slide.slideNumber,
              elementId: current.id,
              ...(slide.slideId ? { slideId: slide.slideId } : {}),
              elementName: displayName,
              message: formatMessage(lang, 'reading-order-mismatch', {
                name: displayName,
                domOrder: i + 1,
                visualOrder: currentVisual + 1,
              }),
              fixable: false,
              details: {
                domOrder: i + 1,
                visualOrder: currentVisual + 1,
                expectedBeforeElementId: conflict.id,
              },
            });
          }
        }
      }
    }

    // 5 & 6. 表格缺标题行与合并单元格
    for (const el of slide.elements) {
      if (el.hidden || el.kind !== 'table') continue;
      const table = el.raw as TableElement;
      const displayName = el.name || el.id;
      if (enabled.has('table-missing-header-row') && table.rows.length > 0 && el.tableFirstRow !== true) {
        issues.push({
          code: 'table-missing-header-row',
          severity: 'error',
          slideNumber: slide.slideNumber,
          elementId: el.id,
          ...(slide.slideId ? { slideId: slide.slideId } : {}),
          elementName: displayName,
          message: formatMessage(lang, 'table-missing-header-row', { name: displayName }),
          fixable: false,
        });
      }
      if (enabled.has('table-merged-cells')) {
        const mergedCount = countMergedCells(table);
        if (mergedCount > 0) {
          issues.push({
            code: 'table-merged-cells',
            severity: 'warning',
            slideNumber: slide.slideNumber,
            elementId: el.id,
            ...(slide.slideId ? { slideId: slide.slideId } : {}),
            elementName: displayName,
            message: formatMessage(lang, 'table-merged-cells', { name: displayName, mergedCount }),
            fixable: false,
            details: { mergedCount },
          });
        }
      }
    }

    // 7a. 内置纯色静态低对比度检查（当外部未传 lintReport 时运行）
    if (enabled.has('low-contrast') && runStaticContrast) {
      const slideBg = applySolidFill(slide.background, canvasRgba);
      if (slideBg) {
        for (const el of slide.elements) {
          if (el.hidden) continue;
          const displayName = el.name || el.id;
          if (el.kind === 'shape') {
            const shape = el.raw as ShapeElement;
            const bg = applySolidFill(shape.fill, slideBg);
            if (!bg) continue;
            const worst = worstStaticContrast(shape.text, bg);
            if (worst) {
              const rounded = Math.round(worst.ratio * 100) / 100;
              issues.push({
                code: 'low-contrast',
                severity: 'error',
                slideNumber: slide.slideNumber,
                elementId: el.id,
                ...(slide.slideId ? { slideId: slide.slideId } : {}),
                elementName: displayName,
                message: formatMessage(lang, 'low-contrast', {
                  name: displayName,
                  ratio: rounded,
                  threshold: worst.threshold,
                }),
                fixable: false,
                details: { ratio: rounded, threshold: worst.threshold, fontSize: worst.fontSize },
              });
            }
          } else if (el.kind === 'table') {
            const table = el.raw as TableElement;
            let tableWorst: { ratio: number; threshold: number; fontSize: number } | null = null;
            for (const row of table.rows) {
              for (const cell of row.cells) {
                if (cell.merged) continue;
                const cellBg = applySolidFill(cell.fill, slideBg);
                if (!cellBg) continue;
                const candidate = worstStaticContrast(cell.text, cellBg);
                if (candidate && (!tableWorst || candidate.ratio < tableWorst.ratio)) tableWorst = candidate;
              }
            }
            if (tableWorst) {
              const rounded = Math.round(tableWorst.ratio * 100) / 100;
              issues.push({
                code: 'low-contrast',
                severity: 'error',
                slideNumber: slide.slideNumber,
                elementId: el.id,
                ...(slide.slideId ? { slideId: slide.slideId } : {}),
                elementName: displayName,
                message: formatMessage(lang, 'low-contrast', {
                  name: displayName,
                  ratio: rounded,
                  threshold: tableWorst.threshold,
                }),
                fixable: false,
                details: { ratio: rounded, threshold: tableWorst.threshold, fontSize: tableWorst.fontSize },
              });
            }
          }
        }
      }
    }
  }

  // 7b. 并入外部 @web-ppt/edit-core/lint 的 low-contrast 结果
  if (enabled.has('low-contrast') && externalLint) {
    const dedup = new Set<string>();
    for (const item of externalLint) {
      if (item.reason !== 'low-contrast') continue;
      const key = `${item.slideNumber}:${item.elementId}`;
      if (dedup.has(key)) continue;
      dedup.add(key);
      const ratio = typeof item.measurements.ratio === 'number' ? Math.round(item.measurements.ratio * 100) / 100 : 0;
      const threshold = typeof item.measurements.threshold === 'number' ? item.measurements.threshold : 4.5;
      const displayName = elementNameById.get(item.elementId) ?? item.elementId;
      const slideId = slideIdByNumber.get(item.slideNumber);
      issues.push({
        code: 'low-contrast',
        severity: 'error',
        slideNumber: item.slideNumber,
        elementId: item.elementId,
        ...(slideId ? { slideId } : {}),
        elementName: displayName,
        message: formatMessage(lang, 'low-contrast', {
          name: displayName,
          ratio,
          threshold,
        }),
        fixable: false,
        details: { ...item.measurements, source: 'lint' },
      });
    }
  }

  // 确定性排序：页码 → 规则序 → 元素 ID
  issues.sort(
    (a, b) =>
      a.slideNumber - b.slideNumber
      || (CODE_ORDER.get(a.code) ?? 99) - (CODE_ORDER.get(b.code) ?? 99)
      || (a.elementId ?? '').localeCompare(b.elementId ?? ''),
  );

  let errorCount = 0;
  let warningCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errorCount++;
    else warningCount++;
  }

  return {
    version: 1,
    slideCount: model.slides.length,
    issueCount: issues.length,
    errorCount,
    warningCount,
    issues,
  };
}
