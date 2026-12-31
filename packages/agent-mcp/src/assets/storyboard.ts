import { parse } from '@web-ppt/core';
import type { Presentation, TextMeasure } from '@web-ppt/core';
import {
  createDoc,
  disposeDoc,
  Editor,
  effectiveElement,
  elementParentToSlideMatrix,
  elementWorldBounds,
  inverseTransformSpaceVector,
  queryTheme,
} from '@web-ppt/edit-core';
import type {
  Command,
  DesignCommand,
  DesignTarget,
  EditDoc,
  ElementId,
  ParagraphPropertyInput,
  RunPropertyOverrides,
  SlideId,
  TextBodyPropertyOverrides,
} from '@web-ppt/edit-core';
import type { GalleryEffect } from '@web-ppt/edit-core/animations';
import { describePresentation } from '@web-ppt/edit-core/describe';
import type { PresentationDescription } from '@web-ppt/edit-core/describe';
import { lintPresentation } from '@web-ppt/edit-core/lint';
import type { LayoutCheck, LayoutLintReport } from '@web-ppt/edit-core/lint';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import { createPptxFromTemplate } from '@web-ppt/edit-core/templates';
import type { BuiltinTemplateId } from '@web-ppt/edit-core/templates';
import { AgentMcpError } from '../types';
import { getBuiltinIcon } from './icon-library';
import { insertSvgVectorShape } from './svg-geometry';
import type { RectBox } from './svg-geometry';

// ---------------- 与 anim-engine 共享的 FlowRecipe / AnimationPlan 契约 ----------------

export type ElementRef = string | { readonly elementId: string } | { readonly elementName: string };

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
  readonly mode?: 'reveal-and-dim' | 'highlight-existing';
  readonly defaultEntrance?: GalleryEffect;
  readonly calloutExitPreset?: GalleryEffect;
  readonly replace?: boolean;
}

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
  readonly pacing?: 'edge-with-target' | 'nodes-then-edges';
  readonly defaultNodePreset?: GalleryEffect;
  readonly defaultEdgePreset?: GalleryEffect;
  readonly durationMs?: number;
  readonly replace?: boolean;
}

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
  readonly preserveMainSequence?: boolean;
}

export type FlowRecipe = SequenceFocusRecipe | FlowBuildRecipe | TriggerRevealRecipe;

export interface AnimationPlanItem {
  readonly slideNumber: number;
  readonly slideId: SlideId;
  readonly recipe: FlowRecipe;
  readonly summary: string;
}

export interface AnimationPlan {
  readonly version: 1;
  readonly items: readonly AnimationPlanItem[];
}

// ---------------- 教学 Storyboard 大纲类型 ----------------

export type AccentSlot = 'accent1' | 'accent2' | 'accent3' | 'accent4' | 'accent5' | 'accent6';

export interface TeachingTitleSlide {
  readonly type: 'title';
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly icon?: string;
  readonly notes?: string;
}

export interface TeachingSectionSlide {
  readonly type: 'section';
  readonly title: string;
  readonly subtitle?: string;
  readonly sectionNumber?: string;
  readonly icon?: string;
  readonly notes?: string;
}

export interface TeachingContentSlide {
  readonly type: 'content';
  readonly title: string;
  readonly subtitle?: string;
  readonly bullets: readonly string[];
  readonly summary?: string;
  readonly notes?: string;
}

export interface ProcessFlowStep {
  readonly title: string;
  readonly description?: string;
  readonly icon?: string;
  readonly badge?: string;
  readonly accent?: AccentSlot;
}

export interface ProcessFlowSlide {
  readonly type: 'process-flow';
  readonly title: string;
  readonly subtitle?: string;
  readonly direction?: 'horizontal' | 'vertical' | 'snake';
  readonly steps: readonly ProcessFlowStep[];
  readonly summary?: string;
  readonly notes?: string;
}

export interface SolutionStep {
  readonly label?: string;
  readonly content: string;
  readonly formula?: string;
  readonly tip?: string;
}

export interface StepSolutionSlide {
  readonly type: 'step-solution';
  readonly title: string;
  readonly subtitle?: string;
  readonly problemTitle?: string;
  readonly problem: string;
  readonly steps: readonly SolutionStep[];
  readonly conclusion?: string;
  readonly icon?: string;
  readonly notes?: string;
}

export interface CompareColumn {
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: string;
  readonly points: readonly string[];
  readonly highlight?: boolean;
  readonly highlightLabel?: string;
}

export interface CompareGridSlide {
  readonly type: 'compare-grid';
  readonly title: string;
  readonly subtitle?: string;
  readonly columns: readonly CompareColumn[];
  readonly takeaway?: string;
  readonly notes?: string;
}

export interface TimelineMilestone {
  readonly date: string;
  readonly title: string;
  readonly description?: string;
  readonly icon?: string;
}

export interface TimelineSlide {
  readonly type: 'timeline';
  readonly title: string;
  readonly subtitle?: string;
  readonly milestones: readonly TimelineMilestone[];
  readonly notes?: string;
}

export interface QaOption {
  readonly label?: string;
  readonly text: string;
  readonly explanation: string;
  readonly correct?: boolean;
}

export interface InteractiveQaSlide {
  readonly type: 'interactive-qa';
  readonly title: string;
  readonly subtitle?: string;
  readonly question: string;
  readonly options: readonly QaOption[];
  readonly hint?: string;
  readonly notes?: string;
}

export interface ConceptCardItem {
  readonly title: string;
  readonly description: string;
  readonly icon?: string;
  readonly tag?: string;
}

export interface ConceptCardsSlide {
  readonly type: 'concept-cards';
  readonly title: string;
  readonly subtitle?: string;
  readonly columns?: 2 | 3;
  readonly cards: readonly ConceptCardItem[];
  readonly notes?: string;
}

export type TeachingSlideSpec =
  | TeachingTitleSlide
  | TeachingSectionSlide
  | TeachingContentSlide
  | ProcessFlowSlide
  | StepSolutionSlide
  | CompareGridSlide
  | TimelineSlide
  | InteractiveQaSlide
  | ConceptCardsSlide;

export interface TeachingDeckOutline {
  readonly title?: string;
  readonly slides: readonly TeachingSlideSpec[];
}

export interface TeachingDeckOptions {
  /** 内置模板 ID 或外部模板 PPTX 字节，默认 'editorial'（无非矩形母版遮罩，对比度检查开箱即过）。 */
  readonly template?: BuiltinTemplateId | Uint8Array;
  readonly idPrefix?: string;
  readonly width?: number;
  readonly height?: number;
  /** 真实文字测量回调；传入时额外执行 text-overflow 与 low-contrast 复检。 */
  readonly measureText?: TextMeasure;
  readonly fonts?: { readonly available: readonly string[]; readonly embedded: readonly string[] };
  /** 默认 true：若最终 lint 检出越界/重叠/溢出问题则抛出异常。 */
  readonly requireClean?: boolean;
}

export interface StoryboardElementBinding {
  readonly name: string;
  readonly elementId: ElementId;
  readonly role: string;
}

export interface StoryboardSlideBinding {
  readonly slideNumber: number;
  readonly slideId: SlideId;
  readonly slideType: TeachingSlideSpec['type'];
  readonly layoutId: string;
  readonly titleId: ElementId | null;
  readonly elements: readonly StoryboardElementBinding[];
}

export interface GenerateTeachingDeckResult {
  readonly bytes: Uint8Array;
  readonly description: PresentationDescription;
  readonly bindings: readonly StoryboardSlideBinding[];
  readonly animationPlan: AnimationPlan;
  readonly lint: LayoutLintReport;
}

// ---------------- 主题调色板与 WCAG 对比度推导 ----------------

interface ThemePalette {
  readonly isDark: boolean;
  readonly canvasBg: string;
  readonly cardBg: string;
  readonly cardAltBg: string;
  readonly cardHighlightBg: string;
  readonly border: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly accents: readonly string[];
  readonly fontMajor: string;
  readonly fontMinor: string;
}

function parseRgb(color: string): readonly [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    return [Number.parseInt(hex[1].slice(0, 2), 16), Number.parseInt(hex[1].slice(2, 4), 16), Number.parseInt(hex[1].slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color.trim());
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return [31, 41, 55];
}

function toRgbString([r, g, b]: readonly [number, number, number]): string {
  return `rgb(${Math.max(0, Math.min(255, Math.round(r)))},${Math.max(0, Math.min(255, Math.round(g)))},${Math.max(0, Math.min(255, Math.round(b)))})`;
}

function mixRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  ratio: number,
): readonly [number, number, number] {
  return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
}

function relativeLuminance([r, g, b]: readonly [number, number, number]): number {
  const chan = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

function contrastRatio(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function bestInkForBackground(bgColor: string): string {
  const bg = parseRgb(bgColor);
  const dark: readonly [number, number, number] = [17, 24, 39];
  const light: readonly [number, number, number] = [255, 255, 255];
  return contrastRatio(light, bg) >= contrastRatio(dark, bg) ? 'rgb(255,255,255)' : 'rgb(17,24,39)';
}

/** 模板强调色落在中灰亮度死区时（如 4.4:1）保持色相微调背景明暗，确保徽章满足 WCAG AA >= 4.8:1。 */
function ensureReadableFill(fillColor: string, inkColor: string): string {
  const fg = parseRgb(inkColor);
  const bg = parseRgb(fillColor);
  if (contrastRatio(fg, bg) >= 4.8) return fillColor;
  const target: readonly [number, number, number] = relativeLuminance(fg) > 0.5 ? [0, 0, 0] : [255, 255, 255];
  for (let step = 1; step <= 20; step++) {
    const candidate = mixRgb(bg, target, step * 0.04);
    if (contrastRatio(fg, candidate) >= 4.8) return toRgbString(candidate);
  }
  return toRgbString(target);
}

function deriveThemePalette(doc: EditDoc, availableFonts?: readonly string[]): ThemePalette {
  const themeId = doc.themeOrder[0];
  const theme = themeId ? queryTheme(doc, themeId) : null;
  const colors = theme?.colors ?? {
    dk1: 'rgb(23,34,59)',
    lt1: 'rgb(246,247,255)',
    dk2: 'rgb(48,55,90)',
    lt2: 'rgb(231,235,252)',
    accent1: 'rgb(79,70,229)',
    accent2: 'rgb(14,165,164)',
    accent3: 'rgb(234,88,12)',
    accent4: 'rgb(37,99,235)',
    accent5: 'rgb(147,51,234)',
    accent6: 'rgb(22,163,74)',
    hlink: 'rgb(37,99,235)',
    folHlink: 'rgb(126,34,206)',
  };

  // 通过首页母版背景判定深浅画布，兼顾 aurora / editorial（浅色）与 midnight（深色）
  const firstMaster = doc.masterOrder[0] ? doc.masters[doc.masterOrder[0]] : undefined;
  const masterBg = firstMaster?.ovr.background ?? firstMaster?.background;
  const masterColor = masterBg?.type === 'solid' ? masterBg.color : colors.lt1;
  const isDark = relativeLuminance(parseRgb(masterColor)) < 0.35;

  const bgRgb = parseRgb(isDark ? colors.dk1 : colors.lt1);
  const accent1Rgb = parseRgb(colors.accent1);
  const cardBg = isDark ? toRgbString(mixRgb(bgRgb, [255, 255, 255], 0.08)) : 'rgb(255,255,255)';
  const cardAltBg = isDark ? toRgbString(mixRgb(bgRgb, [255, 255, 255], 0.13)) : toRgbString(mixRgb(bgRgb, accent1Rgb, 0.06));
  const cardHighlightBg = isDark ? toRgbString(mixRgb(bgRgb, accent1Rgb, 0.22)) : toRgbString(mixRgb([255, 255, 255], accent1Rgb, 0.08));
  const border = isDark ? toRgbString(mixRgb(bgRgb, [255, 255, 255], 0.22)) : toRgbString(mixRgb(bgRgb, [15, 23, 42], 0.14));

  const cardBgRgb = parseRgb(cardBg);
  let textPrimary = isDark ? colors.lt1 : colors.dk1;
  if (contrastRatio(parseRgb(textPrimary), cardBgRgb) < 7) {
    textPrimary = isDark ? 'rgb(248,250,252)' : 'rgb(15,23,42)';
  }
  let textSecondary = isDark ? colors.lt2 : colors.dk2;
  if (contrastRatio(parseRgb(textSecondary), cardBgRgb) < 4.5) {
    textSecondary = isDark ? 'rgb(203,213,225)' : 'rgb(51,65,85)';
  }

  const fallbackFont = availableFonts?.find((f) => !['serif', 'sans-serif', 'monospace', 'system-ui'].includes(f.trim().toLowerCase()));
  const fontMajor = fallbackFont ?? theme?.fonts.major.latin ?? 'Arial';
  const fontMinor = fallbackFont ?? theme?.fonts.minor.latin ?? 'Arial';

  return {
    isDark,
    canvasBg: toRgbString(bgRgb),
    cardBg,
    cardAltBg,
    cardHighlightBg,
    border,
    textPrimary,
    textSecondary,
    accents: [colors.accent1, colors.accent2, colors.accent3, colors.accent4, colors.accent5, colors.accent6],
    fontMajor,
    fontMinor,
  };
}

// ---------------- 模板与母版安全归一化 ----------------

function fitOffCanvasDesignElement(doc: EditDoc, editor: Editor, canvas: DesignTarget, id: ElementId): void {
  const b = elementWorldBounds(doc, id);
  const outside = Math.max(-b.left, -b.top, b.right - doc.meta.width, b.bottom - doc.meta.height);
  if (outside <= 0.01) return;
  let value = effectiveElement(doc, id);
  const w = b.right - b.left;
  const h = b.bottom - b.top;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
  const margin = Math.min(0.5, doc.meta.width / 100, doc.meta.height / 100);
  const scale = Math.min(1, (doc.meta.width - margin * 2) / w, (doc.meta.height - margin * 2) / h);
  if (scale < 1) {
    editor.execDesign(canvas, {
      type: 'SetXfrm',
      id,
      x: value.x + (value.w * (1 - scale)) / 2,
      y: value.y + (value.h * (1 - scale)) / 2,
      w: value.w * scale,
      h: value.h * scale,
    } as DesignCommand);
  }
  const scaled = elementWorldBounds(doc, id);
  const dx =
    scaled.left < margin ? margin - scaled.left : scaled.right > doc.meta.width - margin ? doc.meta.width - margin - scaled.right : 0;
  const dy =
    scaled.top < margin ? margin - scaled.top : scaled.bottom > doc.meta.height - margin ? doc.meta.height - margin - scaled.bottom : 0;
  if (dx || dy) {
    const delta = inverseTransformSpaceVector(elementParentToSlideMatrix(doc, id), { x: dx, y: dy });
    value = effectiveElement(doc, id);
    editor.execDesign(canvas, { type: 'SetXfrm', id, x: value.x + delta.x, y: value.y + delta.y } as DesignCommand);
  }
}

/** 对齐母版字体并收拢模板中越出画布的装饰元素，确保不同内置模板都能零 off-canvas 通过 lint。 */
function sanitizeTemplateDesign(
  doc: EditDoc,
  editor: Editor,
  fonts?: { readonly available: readonly string[]; readonly embedded: readonly string[] },
): void {
  if (fonts) {
    const known = new Set(
      [...fonts.available, ...fonts.embedded, 'serif', 'sans-serif', 'monospace', 'system-ui'].map((f) => f.trim().toLowerCase()),
    );
    const fallback = [...fonts.available, ...fonts.embedded].find(
      (f) => !['serif', 'sans-serif', 'monospace', 'system-ui'].includes(f.trim().toLowerCase()),
    );
    if (fallback) {
      for (const themeId of doc.themeOrder) {
        const theme = queryTheme(doc, themeId);
        const changes: Record<string, Record<string, unknown>> = {};
        for (const role of ['major', 'minor'] as const) {
          const fields: Record<string, unknown> = {};
          for (const field of ['latin', 'ea', 'cs'] as const) {
            const name = theme.fonts[role][field];
            if (name && !known.has(name.trim().toLowerCase())) fields[field] = fallback;
          }
          if (Object.keys(fields).length) changes[role] = fields;
        }
        if (Object.keys(changes).length) {
          editor.exec({ type: 'SetTheme', id: themeId, fontScheme: changes });
        }
      }
    }
  }
  for (const masterId of doc.masterOrder) {
    for (const root of doc.masters[masterId].children) {
      fitOffCanvasDesignElement(doc, editor, { kind: 'master', id: masterId }, root);
    }
  }
  for (const layoutId of doc.layoutOrder) {
    for (const root of doc.layouts[layoutId].children) {
      fitOffCanvasDesignElement(doc, editor, { kind: 'layout', id: layoutId }, root);
    }
  }
}

function findBlankLayoutId(doc: EditDoc): string {
  const ranked = [...doc.layoutOrder].sort((a, b) => {
    const countA = doc.layouts[a].children.filter((id) => {
      const ph = doc.elements[id].meta.ph?.type;
      return ph && !['dt', 'sldNum', 'ftr', 'hdr'].includes(ph);
    }).length;
    const countB = doc.layouts[b].children.filter((id) => {
      const ph = doc.elements[id].meta.ph?.type;
      return ph && !['dt', 'sldNum', 'ftr', 'hdr'].includes(ph);
    }).length;
    return countA - countB;
  });
  if (!ranked.length) throw new AgentMcpError('invalid-template', '模板缺少可用版式');
  return ranked[0];
}

// ---------------- 页面构建原语 ----------------

interface TrackedElement {
  readonly name: string;
  readonly role: string;
}

class SlideBuilder {
  readonly tracked: TrackedElement[] = [];
  private readonly usedNames = new Set<string>();
  private readonly sx: number;
  private readonly sy: number;

  constructor(
    readonly editor: Editor,
    readonly slideId: SlideId,
    readonly palette: ThemePalette,
    width: number,
    height: number,
  ) {
    this.sx = width / 1280;
    this.sy = height / 720;
  }

  private scaleRect(r: RectBox): RectBox {
    return {
      x: Math.round(r.x * this.sx * 100) / 100,
      y: Math.round(r.y * this.sy * 100) / 100,
      w: Math.max(2, Math.round(r.w * this.sx * 100) / 100),
      h: Math.max(2, Math.round(r.h * this.sy * 100) / 100),
    };
  }

  private scaleFont(px: number): number {
    return Math.max(10, Math.round(px * Math.min(this.sx, this.sy) * 10) / 10);
  }

  private registerName(name: string, role: string): string {
    let unique = name;
    let suffix = 2;
    while (this.usedNames.has(unique)) {
      unique = `${name}-${suffix++}`;
    }
    this.usedNames.add(unique);
    this.tracked.push({ name: unique, role });
    return unique;
  }

  private addRectShape(name: string, role: string, rect: RectBox): { id: ElementId; name: string } {
    const uniqueName = this.registerName(name, role);
    const scaled = this.scaleRect(rect);
    const before = new Set(this.editor.doc.slides[this.slideId].children);
    this.editor.exec({ type: 'AddShape', slideId: this.slideId, preset: 'rect', rect: scaled });
    const id = this.editor.doc.slides[this.slideId].children.find((candidate) => !before.has(candidate));
    if (!id) throw new AgentMcpError('command-failed', `创建元素 ${uniqueName} 失败`);
    return { id, name: uniqueName };
  }

  /** 添加纯装饰矩形（无文字，不参与文本重叠判断，使用 rect 预设保证背景对比度可解析）。 */
  addBox(
    name: string,
    role: string,
    rect: RectBox,
    style: { readonly fill: string | 'none'; readonly stroke?: string; readonly strokeWidth?: number },
  ): string {
    const created = this.addRectShape(name, role, rect);
    const cmds: Command[] = [
      { type: 'SetName', id: created.id, name: created.name },
      { type: 'SetFill', id: created.id, fill: style.fill === 'none' ? { type: 'none' } : { type: 'solid', color: style.fill } },
      {
        type: 'SetStroke',
        id: created.id,
        stroke: style.stroke
          ? { color: style.stroke, width: style.strokeWidth ?? 1.25, dash: null, cap: 'butt', join: 'miter' }
          : { type: 'none' },
      },
    ];
    this.editor.exec(...cmds);
    return created.name;
  }

  /** 添加带样式文本框或徽章（严格使用 rect 预设，默认启用 normal autoFit 防溢出）。 */
  addTextBox(
    name: string,
    role: string,
    rect: RectBox,
    lines: readonly string[],
    style: {
      readonly fill?: string | 'none';
      readonly stroke?: string;
      readonly strokeWidth?: number;
      readonly font?: string;
      readonly fontSize: number;
      readonly bold?: boolean;
      readonly color: string;
      readonly align?: 'left' | 'center' | 'right';
      readonly anchor?: 'top' | 'middle' | 'bottom';
      readonly bullet?: boolean;
      readonly insets?: readonly [number, number, number, number];
      readonly spaceAfter?: number;
    },
  ): string {
    const created = this.addRectShape(name, role, rect);
    const safeLines = (lines.length ? lines : ['']).flatMap((line) => line.split(/\r?\n/));
    const fillVal =
      style.fill && style.fill !== 'none'
        ? { type: 'solid' as const, color: ensureReadableFill(style.fill, style.color) }
        : { type: 'none' as const };
    const strokeVal = style.stroke
      ? { color: style.stroke, width: style.strokeWidth ?? 1.25, dash: null, cap: 'butt' as const, join: 'miter' as const }
      : { type: 'none' as const };
    const bodyProps: TextBodyPropertyOverrides = {
      autoFit: 'normal',
      anchor: style.anchor ?? 'top',
      insets: style.insets ?? [4, 6, 4, 6],
      wrap: true,
    };
    const cmds: Command[] = [
      { type: 'SetName', id: created.id, name: created.name },
      { type: 'SetFill', id: created.id, fill: fillVal },
      { type: 'SetStroke', id: created.id, stroke: strokeVal },
      {
        type: 'EditText',
        id: created.id,
        ops: [
          {
            type: 'replaceFragment',
            from: { p: 0, r: 0, off: 0 },
            to: { p: 0, r: 0, off: 0 },
            fragment: {
              paragraphs: safeLines.map((text) => ({
                text,
                marks: text.length ? [{ from: 0, to: text.length, props: {} }] : [],
              })),
            },
          },
        ],
      },
      { type: 'SetBodyProps', id: created.id, props: bodyProps },
    ];

    const hasChars = safeLines.some((line) => line.length > 0);
    if (hasChars) {
      const lastP = safeLines.length - 1;
      const runProps: RunPropertyOverrides = {
        font: style.font ?? this.palette.fontMinor,
        size: this.scaleFont(style.fontSize),
        color: style.color,
        b: style.bold === true,
      };
      cmds.push({
        type: 'SetRunProps',
        id: created.id,
        range: { from: { p: 0, r: 0, off: 0 }, to: { p: lastP, r: 0, off: safeLines[lastP].length } },
        props: runProps,
      });
    }

    safeLines.forEach((line, p) => {
      const paraProps: ParagraphPropertyInput = {
        align: style.align ?? 'left',
        level: 0,
        bullet: style.bullet ? { kind: 'char', char: '•' } : { kind: 'none' },
        ...(style.spaceAfter !== undefined ? { spaceAfter: style.spaceAfter } : {}),
      };
      cmds.push({
        type: 'SetParaProps',
        id: created.id,
        range: { from: { p, r: 0, off: 0 }, to: { p, r: 0, off: line.length } },
        props: paraProps,
      });
    });

    this.editor.exec(...cmds);
    return created.name;
  }

  /** 添加内置或自定义 SVG 矢量图标（原生 CustomGeometry，无文字，零重叠风险）。 */
  addIcon(name: string, role: string, rect: RectBox, iconName: string, color: string, strokeWidth?: number): string {
    const icon = getBuiltinIcon(iconName) ?? getBuiltinIcon('sparkles')!;
    const uniqueName = this.registerName(name, role);
    const scaled = this.scaleRect(rect);
    insertSvgVectorShape(this.editor, {
      slideId: this.slideId,
      svg: icon.svg,
      rect: scaled,
      color,
      strokeColor: color,
      ...(strokeWidth !== undefined ? { strokeWidth } : {}),
      fit: 'contain',
      name: uniqueName,
    });
    return uniqueName;
  }

  /** 渲染统一教学页眉（标题 + 可选副标题 + 强调短线）。 */
  addHeader(title: string, subtitle?: string): { readonly titleName: string; readonly contentTop: number } {
    const titleName = this.addTextBox('slide-title', 'title', { x: 56, y: 30, w: 1168, h: 48 }, [title], {
      font: this.palette.fontMajor,
      fontSize: 30,
      bold: true,
      color: this.palette.textPrimary,
      anchor: 'middle',
      insets: [2, 4, 2, 4],
    });
    let dividerY = 86;
    if (subtitle?.trim()) {
      this.addTextBox('slide-subtitle', 'subtitle', { x: 56, y: 82, w: 1168, h: 28 }, [subtitle], {
        font: this.palette.fontMinor,
        fontSize: 15,
        color: this.palette.textSecondary,
        anchor: 'middle',
        insets: [2, 4, 2, 4],
      });
      dividerY = 114;
    }
    this.addBox('slide-divider', 'divider', { x: 56, y: dividerY, w: 96, h: 4 }, { fill: this.palette.accents[0] });
    return { titleName, contentTop: dividerY + 18 };
  }
}

const refName = (name: string): ElementRef => ({ elementName: name });

const DEFAULT_STEP_ICONS = ['compass', 'book', 'gear', 'flask', 'chart', 'target', 'check', 'sparkles'] as const;
const DEFAULT_CONCEPT_ICONS = ['bulb', 'atom', 'layers', 'database', 'cpu', 'microscope'] as const;

function resolveAccent(palette: ThemePalette, slot: AccentSlot | undefined, index: number): string {
  if (slot) {
    const slotIndex = Number(slot.slice(6)) - 1;
    if (slotIndex >= 0 && slotIndex < palette.accents.length) return palette.accents[slotIndex];
  }
  return palette.accents[index % palette.accents.length];
}

// ---------------- 各页型构建函数 ----------------

function buildTitleSlide(builder: SlideBuilder, spec: TeachingTitleSlide): FlowRecipe {
  const { palette } = builder;
  const accent = palette.accents[0];
  const card = builder.addBox(
    'title-hero-card',
    'card',
    { x: 84, y: 120, w: 1112, h: 468 },
    {
      fill: palette.cardBg,
      stroke: palette.border,
      strokeWidth: 1.5,
    },
  );
  const stripe = builder.addBox('title-accent-bar', 'accent', { x: 84, y: 120, w: 12, h: 468 }, { fill: accent });
  const icon = builder.addIcon('title-icon', 'icon', { x: 144, y: 164, w: 54, h: 54 }, spec.icon ?? 'book', accent);
  const targets: ElementRef[] = [refName(card), refName(stripe), refName(icon)];
  if (spec.badge?.trim()) {
    const badge = builder.addTextBox('title-badge', 'badge', { x: 214, y: 174, w: 280, h: 34 }, [spec.badge], {
      fill: accent,
      font: palette.fontMinor,
      fontSize: 14,
      bold: true,
      color: bestInkForBackground(accent),
      align: 'center',
      anchor: 'middle',
    });
    targets.push(refName(badge));
  }
  const titleName = builder.addTextBox('slide-title', 'title', { x: 144, y: 244, w: 990, h: 128 }, [spec.title], {
    font: palette.fontMajor,
    fontSize: 44,
    bold: true,
    color: palette.textPrimary,
    anchor: 'middle',
  });
  targets.push(refName(titleName));
  if (spec.subtitle?.trim()) {
    const sub = builder.addTextBox('slide-subtitle', 'subtitle', { x: 144, y: 392, w: 990, h: 110 }, [spec.subtitle], {
      font: palette.fontMinor,
      fontSize: 22,
      color: palette.textSecondary,
      anchor: 'top',
    });
    targets.push(refName(sub));
  }
  return {
    kind: 'sequence-focus',
    mode: 'reveal-and-dim',
    steps: [{ targets, entrancePreset: 'fadeIn', dimPrevious: false, durationMs: 500 }],
  };
}

function buildSectionSlide(builder: SlideBuilder, spec: TeachingSectionSlide): FlowRecipe {
  const { palette } = builder;
  const accent = palette.accents[1] ?? palette.accents[0];
  const card = builder.addBox(
    'section-card',
    'card',
    { x: 96, y: 164, w: 1088, h: 380 },
    {
      fill: palette.cardBg,
      stroke: palette.border,
      strokeWidth: 1.5,
    },
  );
  const bar = builder.addBox('section-accent', 'accent', { x: 96, y: 164, w: 1088, h: 10 }, { fill: accent });
  const badgeText = spec.sectionNumber?.trim() || 'PART';
  const badge = builder.addTextBox('section-badge', 'badge', { x: 148, y: 214, w: 128, h: 42 }, [badgeText], {
    fill: accent,
    font: palette.fontMajor,
    fontSize: 18,
    bold: true,
    color: bestInkForBackground(accent),
    align: 'center',
    anchor: 'middle',
  });
  const icon = builder.addIcon('section-icon', 'icon', { x: 1068, y: 212, w: 48, h: 48 }, spec.icon ?? 'flag', accent);
  const titleName = builder.addTextBox('section-title', 'title', { x: 148, y: 280, w: 980, h: 108 }, [spec.title], {
    font: palette.fontMajor,
    fontSize: 40,
    bold: true,
    color: palette.textPrimary,
    anchor: 'middle',
  });
  const targets: ElementRef[] = [refName(card), refName(bar), refName(badge), refName(icon), refName(titleName)];
  if (spec.subtitle?.trim()) {
    const sub = builder.addTextBox('section-subtitle', 'subtitle', { x: 148, y: 404, w: 980, h: 96 }, [spec.subtitle], {
      font: palette.fontMinor,
      fontSize: 20,
      color: palette.textSecondary,
      anchor: 'top',
    });
    targets.push(refName(sub));
  }
  return {
    kind: 'sequence-focus',
    mode: 'reveal-and-dim',
    steps: [{ targets, entrancePreset: 'fadeIn', dimPrevious: false, durationMs: 480 }],
  };
}

function buildContentSlide(builder: SlideBuilder, spec: TeachingContentSlide): FlowRecipe {
  const { palette } = builder;
  const { contentTop } = builder.addHeader(spec.title, spec.subtitle);
  const hasSummary = Boolean(spec.summary?.trim());
  const bodyBottom = hasSummary ? 566 : 636;
  const cardH = bodyBottom - contentTop;
  const card = builder.addBox(
    'content-card',
    'card',
    { x: 56, y: contentTop, w: 1168, h: cardH },
    {
      fill: palette.cardBg,
      stroke: palette.border,
    },
  );
  const bodyName = builder.addTextBox('slide-body', 'body', { x: 84, y: contentTop + 20, w: 1112, h: cardH - 40 }, spec.bullets, {
    font: palette.fontMinor,
    fontSize: 20,
    color: palette.textPrimary,
    bullet: true,
    spaceAfter: 10,
  });
  const steps: SequenceFocusStep[] = [
    { targets: [refName(card), refName(bodyName)], entrancePreset: 'fadeIn', dimPrevious: false, durationMs: 420 },
  ];
  if (hasSummary) {
    const accent = palette.accents[0];
    const sumCard = builder.addBox(
      'content-summary-card',
      'summary-card',
      { x: 56, y: 580, w: 1168, h: 56 },
      {
        fill: palette.cardHighlightBg,
        stroke: accent,
      },
    );
    const sumIcon = builder.addIcon('content-summary-icon', 'icon', { x: 74, y: 594, w: 28, h: 28 }, 'bulb', accent);
    const sumText = builder.addTextBox('content-summary-text', 'summary', { x: 114, y: 588, w: 1094, h: 40 }, [spec.summary!], {
      font: palette.fontMinor,
      fontSize: 16,
      bold: true,
      color: palette.textPrimary,
      anchor: 'middle',
    });
    steps.push({
      targets: [refName(sumCard), refName(sumIcon), refName(sumText)],
      entrancePreset: 'fadeIn',
      dimPrevious: false,
      durationMs: 380,
    });
  }
  return { kind: 'sequence-focus', mode: 'reveal-and-dim', steps };
}

function buildProcessFlowSlide(builder: SlideBuilder, spec: ProcessFlowSlide): FlowRecipe {
  if (spec.steps.length < 2 || spec.steps.length > 8) {
    throw new AgentMcpError('invalid-input', `process-flow 需要 2–8 个步骤，收到 ${spec.steps.length} 个`);
  }
  const { palette } = builder;
  const { contentTop } = builder.addHeader(spec.title, spec.subtitle);
  const hasSummary = Boolean(spec.summary?.trim());
  const areaBottom = hasSummary ? 566 : 636;
  const areaH = areaBottom - contentTop;
  const direction = spec.direction ?? (spec.steps.length <= 4 ? 'horizontal' : 'snake');
  const nodes: FlowBuildNode[] = [];
  const edges: FlowBuildEdge[] = [];

  if (direction === 'horizontal') {
    const n = spec.steps.length;
    const arrowGap = 40;
    const cardW = (1168 - (n - 1) * arrowGap) / n;
    const cardH = Math.min(440, areaH - 12);
    const cardY = contentTop + (areaH - cardH) / 2;

    spec.steps.forEach((step, idx) => {
      const stepNum = idx + 1;
      const prefix = `step-${stepNum}`;
      const accent = resolveAccent(palette, step.accent, idx);
      const x = 56 + idx * (cardW + arrowGap);

      const card = builder.addBox(
        `${prefix}-card`,
        'step-card',
        { x, y: cardY, w: cardW, h: cardH },
        {
          fill: palette.cardBg,
          stroke: palette.border,
        },
      );
      const bar = builder.addBox(`${prefix}-accent`, 'step-accent', { x, y: cardY, w: cardW, h: 6 }, { fill: accent });
      const badge = builder.addTextBox(
        `${prefix}-badge`,
        'step-badge',
        { x: x + 16, y: cardY + 20, w: 46, h: 32 },
        [step.badge ?? String(stepNum).padStart(2, '0')],
        {
          fill: accent,
          font: palette.fontMajor,
          fontSize: 15,
          bold: true,
          color: bestInkForBackground(accent),
          align: 'center',
          anchor: 'middle',
        },
      );
      const iconName = step.icon ?? DEFAULT_STEP_ICONS[idx % DEFAULT_STEP_ICONS.length];
      const icon = builder.addIcon(`${prefix}-icon`, 'step-icon', { x: x + cardW - 50, y: cardY + 18, w: 34, h: 34 }, iconName, accent);
      const titleBox = builder.addTextBox(
        `${prefix}-title`,
        'step-title',
        { x: x + 16, y: cardY + 68, w: cardW - 32, h: 52 },
        [step.title],
        {
          font: palette.fontMajor,
          fontSize: n >= 5 ? 17 : 20,
          bold: true,
          color: palette.textPrimary,
          anchor: 'top',
        },
      );
      const targets: ElementRef[] = [refName(card), refName(bar), refName(badge), refName(icon), refName(titleBox)];
      if (step.description?.trim()) {
        const bodyBox = builder.addTextBox(
          `${prefix}-body`,
          'step-body',
          { x: x + 16, y: cardY + 128, w: cardW - 32, h: cardH - 144 },
          [step.description],
          {
            font: palette.fontMinor,
            fontSize: n >= 5 ? 14 : 15,
            color: palette.textSecondary,
            anchor: 'top',
          },
        );
        targets.push(refName(bodyBox));
      }
      nodes.push({ id: prefix, targets, preset: 'fadeIn', durationMs: 420 });

      if (idx < n - 1) {
        const arrowX = x + cardW + (arrowGap - 26) / 2;
        const arrowY = cardY + cardH / 2 - 13;
        const arrow = builder.addIcon(
          `${prefix}-to-step-${stepNum + 1}-arrow`,
          'connector',
          { x: arrowX, y: arrowY, w: 26, h: 26 },
          'arrow-right',
          accent,
        );
        edges.push({
          from: prefix,
          to: `step-${stepNum + 1}`,
          connector: refName(arrow),
          preset: 'wipeIn',
          option: 'left',
          durationMs: 300,
        });
      }
    });
  } else if (direction === 'vertical') {
    const n = spec.steps.length;
    const arrowGap = 24;
    const rowH = (areaH - (n - 1) * arrowGap) / n;

    spec.steps.forEach((step, idx) => {
      const stepNum = idx + 1;
      const prefix = `step-${stepNum}`;
      const accent = resolveAccent(palette, step.accent, idx);
      const y = contentTop + idx * (rowH + arrowGap);

      const card = builder.addBox(
        `${prefix}-card`,
        'step-card',
        { x: 56, y, w: 1168, h: rowH },
        {
          fill: palette.cardBg,
          stroke: palette.border,
        },
      );
      const bar = builder.addBox(`${prefix}-accent`, 'step-accent', { x: 56, y, w: 8, h: rowH }, { fill: accent });
      const badgeH = Math.min(36, rowH - 16);
      const badge = builder.addTextBox(
        `${prefix}-badge`,
        'step-badge',
        { x: 80, y: y + (rowH - badgeH) / 2, w: 48, h: badgeH },
        [step.badge ?? String(stepNum).padStart(2, '0')],
        {
          fill: accent,
          font: palette.fontMajor,
          fontSize: 15,
          bold: true,
          color: bestInkForBackground(accent),
          align: 'center',
          anchor: 'middle',
        },
      );
      const iconSize = Math.min(32, rowH - 16);
      const icon = builder.addIcon(
        `${prefix}-icon`,
        'step-icon',
        { x: 144, y: y + (rowH - iconSize) / 2, w: iconSize, h: iconSize },
        step.icon ?? DEFAULT_STEP_ICONS[idx % DEFAULT_STEP_ICONS.length],
        accent,
      );
      const hasDesc = Boolean(step.description?.trim());
      const titleW = hasDesc ? 290 : 1000;
      const titleBox = builder.addTextBox(`${prefix}-title`, 'step-title', { x: 192, y: y + 8, w: titleW, h: rowH - 16 }, [step.title], {
        font: palette.fontMajor,
        fontSize: 18,
        bold: true,
        color: palette.textPrimary,
        anchor: 'middle',
      });
      const targets: ElementRef[] = [refName(card), refName(bar), refName(badge), refName(icon), refName(titleBox)];
      if (hasDesc) {
        const bodyBox = builder.addTextBox(`${prefix}-body`, 'step-body', { x: 498, y: y + 8, w: 710, h: rowH - 16 }, [step.description!], {
          font: palette.fontMinor,
          fontSize: 15,
          color: palette.textSecondary,
          anchor: 'middle',
        });
        targets.push(refName(bodyBox));
      }
      nodes.push({ id: prefix, targets, preset: 'fadeIn', durationMs: 400 });

      if (idx < n - 1) {
        const arrow = builder.addIcon(
          `${prefix}-to-step-${stepNum + 1}-arrow`,
          'connector',
          { x: 93, y: y + rowH + 2, w: 20, h: 20 },
          'arrow-down',
          accent,
        );
        edges.push({
          from: prefix,
          to: `step-${stepNum + 1}`,
          connector: refName(arrow),
          preset: 'wipeIn',
          option: 'top',
          durationMs: 260,
        });
      }
    });
  } else {
    // 蛇形双行流程图：上行从左向右，右侧垂直拐下，下行从右向左
    const n = spec.steps.length;
    const cols = Math.ceil(n / 2);
    const arrowGapX = 36;
    const arrowGapY = 38;
    const cardW = (1168 - (cols - 1) * arrowGapX) / cols;
    const cardH = (areaH - arrowGapY) / 2;
    const positions: Array<{ readonly x: number; readonly y: number; readonly row: 0 | 1; readonly col: number }> = [];

    for (let idx = 0; idx < n; idx++) {
      if (idx < cols) {
        positions.push({ x: 56 + idx * (cardW + arrowGapX), y: contentTop, row: 0, col: idx });
      } else {
        const bottomOffset = idx - cols;
        const col = cols - 1 - bottomOffset;
        positions.push({ x: 56 + col * (cardW + arrowGapX), y: contentTop + cardH + arrowGapY, row: 1, col });
      }
    }

    spec.steps.forEach((step, idx) => {
      const stepNum = idx + 1;
      const prefix = `step-${stepNum}`;
      const accent = resolveAccent(palette, step.accent, idx);
      const pos = positions[idx];

      const card = builder.addBox(
        `${prefix}-card`,
        'step-card',
        { x: pos.x, y: pos.y, w: cardW, h: cardH },
        {
          fill: palette.cardBg,
          stroke: palette.border,
        },
      );
      const bar = builder.addBox(`${prefix}-accent`, 'step-accent', { x: pos.x, y: pos.y, w: cardW, h: 5 }, { fill: accent });
      const badge = builder.addTextBox(
        `${prefix}-badge`,
        'step-badge',
        { x: pos.x + 12, y: pos.y + 14, w: 40, h: 28 },
        [step.badge ?? String(stepNum).padStart(2, '0')],
        {
          fill: accent,
          font: palette.fontMajor,
          fontSize: 13,
          bold: true,
          color: bestInkForBackground(accent),
          align: 'center',
          anchor: 'middle',
        },
      );
      const icon = builder.addIcon(
        `${prefix}-icon`,
        'step-icon',
        { x: pos.x + cardW - 42, y: pos.y + 14, w: 28, h: 28 },
        step.icon ?? DEFAULT_STEP_ICONS[idx % DEFAULT_STEP_ICONS.length],
        accent,
      );
      const titleBox = builder.addTextBox(
        `${prefix}-title`,
        'step-title',
        { x: pos.x + 12, y: pos.y + 50, w: cardW - 24, h: 42 },
        [step.title],
        {
          font: palette.fontMajor,
          fontSize: 17,
          bold: true,
          color: palette.textPrimary,
          anchor: 'top',
        },
      );
      const targets: ElementRef[] = [refName(card), refName(bar), refName(badge), refName(icon), refName(titleBox)];
      if (step.description?.trim()) {
        const bodyBox = builder.addTextBox(
          `${prefix}-body`,
          'step-body',
          { x: pos.x + 12, y: pos.y + 96, w: cardW - 24, h: cardH - 108 },
          [step.description],
          {
            font: palette.fontMinor,
            fontSize: 14,
            color: palette.textSecondary,
            anchor: 'top',
          },
        );
        targets.push(refName(bodyBox));
      }
      nodes.push({ id: prefix, targets, preset: 'fadeIn', durationMs: 400 });

      if (idx < n - 1) {
        const nextPos = positions[idx + 1];
        let arrowIcon: 'arrow-right' | 'arrow-down' | 'arrow-left' = 'arrow-right';
        let wipeDir: 'left' | 'top' | 'right' = 'left';
        let arrowRect: RectBox;
        if (pos.row === 0 && nextPos.row === 0) {
          arrowIcon = 'arrow-right';
          wipeDir = 'left';
          arrowRect = { x: pos.x + cardW + (arrowGapX - 24) / 2, y: pos.y + cardH / 2 - 12, w: 24, h: 24 };
        } else if (pos.row === 0 && nextPos.row === 1) {
          arrowIcon = 'arrow-down';
          wipeDir = 'top';
          arrowRect = { x: pos.x + cardW / 2 - 13, y: pos.y + cardH + (arrowGapY - 26) / 2, w: 26, h: 26 };
        } else {
          arrowIcon = 'arrow-left';
          wipeDir = 'right';
          arrowRect = { x: nextPos.x + cardW + (arrowGapX - 24) / 2, y: pos.y + cardH / 2 - 12, w: 24, h: 24 };
        }
        const arrow = builder.addIcon(`${prefix}-to-step-${stepNum + 1}-arrow`, 'connector', arrowRect, arrowIcon, accent);
        edges.push({
          from: prefix,
          to: `step-${stepNum + 1}`,
          connector: refName(arrow),
          preset: 'wipeIn',
          option: wipeDir,
          durationMs: 280,
        });
      }
    });
  }

  if (hasSummary) {
    const accent = palette.accents[0];
    const sumCard = builder.addBox(
      'flow-summary-card',
      'summary-card',
      { x: 56, y: 580, w: 1168, h: 56 },
      {
        fill: palette.cardHighlightBg,
        stroke: accent,
      },
    );
    const sumIcon = builder.addIcon('flow-summary-icon', 'icon', { x: 74, y: 594, w: 28, h: 28 }, 'sparkles', accent);
    const sumText = builder.addTextBox('flow-summary-text', 'summary', { x: 114, y: 588, w: 1094, h: 40 }, [spec.summary!], {
      font: palette.fontMinor,
      fontSize: 16,
      bold: true,
      color: palette.textPrimary,
      anchor: 'middle',
    });
    nodes.push({
      id: 'flow-summary',
      targets: [refName(sumCard), refName(sumIcon), refName(sumText)],
      preset: 'fadeIn',
      durationMs: 360,
    });
  }

  return {
    kind: 'flow-build',
    nodes,
    edges,
    pacing: 'edge-with-target',
    defaultNodePreset: 'fadeIn',
    defaultEdgePreset: 'wipeIn',
  };
}

function buildStepSolutionSlide(builder: SlideBuilder, spec: StepSolutionSlide): FlowRecipe {
  if (spec.steps.length < 1 || spec.steps.length > 5) {
    throw new AgentMcpError('invalid-input', `step-solution 需要 1–5 个解析步骤，收到 ${spec.steps.length} 个`);
  }
  const { palette } = builder;
  const { contentTop } = builder.addHeader(spec.title, spec.subtitle);
  const accent = palette.accents[0];
  const conclusionAccent = palette.accents[5] ?? palette.accents[1];
  const areaBottom = 636;
  const areaH = areaBottom - contentTop;
  const hasConclusion = Boolean(spec.conclusion?.trim());
  const problemH = hasConclusion ? Math.round(areaH * 0.64) : areaH;

  // 左侧：核心例题框 + 可选结论框
  builder.addBox(
    'problem-card',
    'problem-card',
    { x: 56, y: contentTop, w: 400, h: problemH },
    {
      fill: palette.cardBg,
      stroke: accent,
      strokeWidth: 1.5,
    },
  );
  builder.addBox('problem-accent', 'problem-accent', { x: 56, y: contentTop, w: 8, h: problemH }, { fill: accent });
  builder.addIcon('problem-icon', 'problem-icon', { x: 80, y: contentTop + 18, w: 30, h: 30 }, spec.icon ?? 'formula', accent);
  builder.addTextBox(
    'problem-title',
    'problem-title',
    { x: 120, y: contentTop + 16, w: 320, h: 34 },
    [spec.problemTitle ?? '核心问题 / 例题'],
    {
      font: palette.fontMajor,
      fontSize: 19,
      bold: true,
      color: palette.textPrimary,
      anchor: 'middle',
    },
  );
  builder.addTextBox('problem-body', 'problem-body', { x: 80, y: contentTop + 62, w: 358, h: problemH - 78 }, [spec.problem], {
    font: palette.fontMinor,
    fontSize: 16,
    color: palette.textSecondary,
    anchor: 'top',
  });

  // 右侧：分步解析推导卡
  const rightX = 480;
  const rightW = 744;
  const gap = 14;
  const stepH = (areaH - (spec.steps.length - 1) * gap) / spec.steps.length;
  const animSteps: SequenceFocusStep[] = [];

  spec.steps.forEach((step, idx) => {
    const stepNum = idx + 1;
    const prefix = `solution-step-${stepNum}`;
    const stepAccent = palette.accents[idx % palette.accents.length];
    const y = contentTop + idx * (stepH + gap);

    const card = builder.addBox(
      `${prefix}-card`,
      'solution-card',
      { x: rightX, y, w: rightW, h: stepH },
      {
        fill: palette.cardBg,
        stroke: palette.border,
      },
    );
    const badgeH = Math.min(34, stepH - 16);
    const badge = builder.addTextBox(
      `${prefix}-badge`,
      'solution-badge',
      { x: rightX + 14, y: y + (stepH - badgeH) / 2, w: 42, h: badgeH },
      [String(stepNum)],
      {
        fill: stepAccent,
        font: palette.fontMajor,
        fontSize: 15,
        bold: true,
        color: bestInkForBackground(stepAccent),
        align: 'center',
        anchor: 'middle',
      },
    );

    const hasTip = Boolean(step.tip?.trim());
    const bodyW = hasTip ? 464 : rightW - 84;
    const lines = [`${step.label ? `${step.label}：` : ''}${step.content}`, ...(step.formula?.trim() ? [`⇒ ${step.formula.trim()}`] : [])];
    const bodyBox = builder.addTextBox(`${prefix}-body`, 'solution-body', { x: rightX + 68, y: y + 8, w: bodyW, h: stepH - 16 }, lines, {
      font: palette.fontMinor,
      fontSize: 15,
      color: palette.textPrimary,
      anchor: 'middle',
      spaceAfter: 4,
    });
    const targets: ElementRef[] = [refName(card), refName(badge), refName(bodyBox)];
    if (hasTip) {
      const tipBox = builder.addTextBox(
        `${prefix}-tip`,
        'solution-tip',
        { x: rightX + 544, y: y + 10, w: 186, h: stepH - 20 },
        [step.tip!],
        {
          fill: palette.cardAltBg,
          font: palette.fontMinor,
          fontSize: 13,
          color: palette.textSecondary,
          anchor: 'middle',
        },
      );
      targets.push(refName(tipBox));
    }
    animSteps.push({ targets, entrancePreset: 'fadeIn', dimPrevious: true, durationMs: 420 });
  });

  if (hasConclusion) {
    const conclY = contentTop + problemH + 16;
    const conclH = areaBottom - conclY;
    const conclCard = builder.addBox(
      'conclusion-card',
      'conclusion-card',
      { x: 56, y: conclY, w: 400, h: conclH },
      {
        fill: palette.cardHighlightBg,
        stroke: conclusionAccent,
        strokeWidth: 1.5,
      },
    );
    const conclIcon = builder.addIcon('conclusion-icon', 'icon', { x: 76, y: conclY + 16, w: 28, h: 28 }, 'check', conclusionAccent);
    const conclTitle = builder.addTextBox('conclusion-title', 'conclusion-title', { x: 114, y: conclY + 14, w: 326, h: 32 }, ['最终结论'], {
      font: palette.fontMajor,
      fontSize: 17,
      bold: true,
      color: palette.textPrimary,
      anchor: 'middle',
    });
    const conclBody = builder.addTextBox(
      'conclusion-body',
      'conclusion-body',
      { x: 76, y: conclY + 52, w: 364, h: conclH - 64 },
      [spec.conclusion!],
      {
        font: palette.fontMinor,
        fontSize: 15,
        bold: true,
        color: palette.textPrimary,
        anchor: 'top',
      },
    );
    animSteps.push({
      targets: [refName(conclCard), refName(conclIcon), refName(conclTitle), refName(conclBody)],
      entrancePreset: 'fadeIn',
      dimPrevious: false,
      durationMs: 460,
    });
  }

  return { kind: 'sequence-focus', mode: 'reveal-and-dim', steps: animSteps };
}

function buildCompareGridSlide(builder: SlideBuilder, spec: CompareGridSlide): FlowRecipe {
  if (spec.columns.length < 2 || spec.columns.length > 3) {
    throw new AgentMcpError('invalid-input', `compare-grid 需要 2–3 列，收到 ${spec.columns.length} 列`);
  }
  const { palette } = builder;
  const { contentTop } = builder.addHeader(spec.title, spec.subtitle);
  const hasTakeaway = Boolean(spec.takeaway?.trim());
  const areaBottom = hasTakeaway ? 566 : 636;
  const cardH = areaBottom - contentTop;
  const gap = 26;
  const colCount = spec.columns.length;
  const cardW = (1168 - (colCount - 1) * gap) / colCount;
  const animSteps: SequenceFocusStep[] = [];

  spec.columns.forEach((col, idx) => {
    const colNum = idx + 1;
    const prefix = `compare-col-${colNum}`;
    const accent = palette.accents[idx % palette.accents.length];
    const x = 56 + idx * (cardW + gap);

    const card = builder.addBox(
      `${prefix}-card`,
      'compare-card',
      { x, y: contentTop, w: cardW, h: cardH },
      {
        fill: col.highlight ? palette.cardHighlightBg : palette.cardBg,
        stroke: col.highlight ? accent : palette.border,
        strokeWidth: col.highlight ? 2.25 : 1.25,
      },
    );
    const bar = builder.addBox(`${prefix}-bar`, 'compare-bar', { x, y: contentTop, w: cardW, h: 8 }, { fill: accent });
    const icon = builder.addIcon(
      `${prefix}-icon`,
      'compare-icon',
      { x: x + 20, y: contentTop + 24, w: 36, h: 36 },
      col.icon ?? (idx === 0 ? 'layers' : idx === 1 ? 'scale' : 'sparkles'),
      accent,
    );
    const targets: ElementRef[] = [refName(card), refName(bar), refName(icon)];
    if (col.highlight) {
      const tag = builder.addTextBox(
        `${prefix}-tag`,
        'compare-tag',
        { x: x + cardW - 116, y: contentTop + 26, w: 96, h: 28 },
        [col.highlightLabel ?? '重点对比'],
        {
          fill: accent,
          font: palette.fontMinor,
          fontSize: 13,
          bold: true,
          color: bestInkForBackground(accent),
          align: 'center',
          anchor: 'middle',
        },
      );
      targets.push(refName(tag));
    }
    const titleBox = builder.addTextBox(
      `${prefix}-title`,
      'compare-title',
      { x: x + 20, y: contentTop + 72, w: cardW - 40, h: 42 },
      [col.title],
      {
        font: palette.fontMajor,
        fontSize: 21,
        bold: true,
        color: palette.textPrimary,
        anchor: 'middle',
      },
    );
    targets.push(refName(titleBox));

    let pointsTop = contentTop + 122;
    if (col.subtitle?.trim()) {
      const subBox = builder.addTextBox(
        `${prefix}-subtitle`,
        'compare-subtitle',
        { x: x + 20, y: contentTop + 116, w: cardW - 40, h: 28 },
        [col.subtitle],
        {
          font: palette.fontMinor,
          fontSize: 14,
          color: palette.textSecondary,
          anchor: 'middle',
        },
      );
      targets.push(refName(subBox));
      pointsTop = contentTop + 150;
    }

    const pointsBox = builder.addTextBox(
      `${prefix}-points`,
      'compare-points',
      { x: x + 20, y: pointsTop, w: cardW - 40, h: contentTop + cardH - pointsTop - 16 },
      col.points,
      {
        font: palette.fontMinor,
        fontSize: 16,
        color: palette.textPrimary,
        bullet: true,
        spaceAfter: 8,
      },
    );
    targets.push(refName(pointsBox));
    animSteps.push({
      targets,
      entrancePreset: 'fadeIn',
      ...(col.highlight ? { emphasisPreset: 'pulse' as const } : {}),
      dimPrevious: false,
      durationMs: 420,
    });
  });

  if (hasTakeaway) {
    const accent = palette.accents[0];
    const barCard = builder.addBox(
      'compare-takeaway-card',
      'takeaway-card',
      { x: 56, y: 580, w: 1168, h: 56 },
      {
        fill: palette.cardBg,
        stroke: accent,
      },
    );
    const barIcon = builder.addIcon('compare-takeaway-icon', 'icon', { x: 74, y: 594, w: 28, h: 28 }, 'scale', accent);
    const barText = builder.addTextBox('compare-takeaway-text', 'takeaway', { x: 114, y: 588, w: 1094, h: 40 }, [spec.takeaway!], {
      font: palette.fontMinor,
      fontSize: 16,
      bold: true,
      color: palette.textPrimary,
      anchor: 'middle',
    });
    animSteps.push({
      targets: [refName(barCard), refName(barIcon), refName(barText)],
      entrancePreset: 'fadeIn',
      dimPrevious: false,
      durationMs: 380,
    });
  }

  return { kind: 'sequence-focus', mode: 'reveal-and-dim', steps: animSteps };
}

function buildTimelineSlide(builder: SlideBuilder, spec: TimelineSlide): FlowRecipe {
  if (spec.milestones.length < 2 || spec.milestones.length > 6) {
    throw new AgentMcpError('invalid-input', `timeline 需要 2–6 个时间节点，收到 ${spec.milestones.length} 个`);
  }
  const { palette } = builder;
  const { contentTop } = builder.addHeader(spec.title, spec.subtitle);
  const n = spec.milestones.length;
  const areaBottom = 636;
  const axisY = Math.round((contentTop + areaBottom) / 2);
  const colW = 1168 / n;
  const cardW = Math.min(320, colW - 16);
  const topCardH = axisY - contentTop - 36;
  const bottomCardH = areaBottom - axisY - 36;
  const nodes: FlowBuildNode[] = [];
  const edges: FlowBuildEdge[] = [];

  const centers = spec.milestones.map((_, idx) => 56 + idx * colW + colW / 2);

  // 先绘段间时间轴连线，确保节点圆点自然压在连线上方
  for (let idx = 0; idx < n - 1; idx++) {
    const x1 = centers[idx] + 12;
    const x2 = centers[idx + 1] - 12;
    const edgeName = builder.addBox(
      `timeline-edge-${idx + 1}-to-${idx + 2}`,
      'timeline-edge',
      { x: x1, y: axisY - 2, w: Math.max(8, x2 - x1), h: 4 },
      { fill: palette.accents[idx % palette.accents.length] },
    );
    edges.push({
      from: `timeline-node-${idx + 1}`,
      to: `timeline-node-${idx + 2}`,
      connector: refName(edgeName),
      preset: 'wipeIn',
      option: 'left',
      durationMs: 280,
    });
  }

  spec.milestones.forEach((item, idx) => {
    const num = idx + 1;
    const prefix = `timeline-node-${num}`;
    const accent = palette.accents[idx % palette.accents.length];
    const cx = centers[idx];
    const isTop = idx % 2 === 0;
    const cardX = Math.max(56, Math.min(1224 - cardW, cx - cardW / 2));
    const cardY = isTop ? contentTop : axisY + 34;
    const cardH = isTop ? topCardH : bottomCardH;

    const dot = builder.addBox(`${prefix}-dot`, 'timeline-dot', { x: cx - 10, y: axisY - 10, w: 20, h: 20 }, { fill: accent });
    const stemY = isTop ? cardY + cardH : axisY + 10;
    const stemH = isTop ? axisY - 10 - (cardY + cardH) : cardY - (axisY + 10);
    const stem = builder.addBox(
      `${prefix}-stem`,
      'timeline-stem',
      { x: cx - 1.5, y: stemY, w: 3, h: Math.max(4, stemH) },
      {
        fill: accent,
      },
    );
    const card = builder.addBox(
      `${prefix}-card`,
      'timeline-card',
      { x: cardX, y: cardY, w: cardW, h: cardH },
      {
        fill: palette.cardBg,
        stroke: palette.border,
      },
    );
    const dateBox = builder.addTextBox(
      `${prefix}-date`,
      'timeline-date',
      { x: cardX + 12, y: cardY + 12, w: Math.min(110, cardW - 58), h: 28 },
      [item.date],
      {
        fill: accent,
        font: palette.fontMajor,
        fontSize: 13,
        bold: true,
        color: bestInkForBackground(accent),
        align: 'center',
        anchor: 'middle',
      },
    );
    const icon = builder.addIcon(
      `${prefix}-icon`,
      'timeline-icon',
      { x: cardX + cardW - 38, y: cardY + 12, w: 26, h: 26 },
      item.icon ?? (idx === 0 ? 'clock' : idx === n - 1 ? 'flag' : 'star'),
      accent,
    );
    const titleBox = builder.addTextBox(
      `${prefix}-title`,
      'timeline-title',
      { x: cardX + 12, y: cardY + 48, w: cardW - 24, h: 42 },
      [item.title],
      {
        font: palette.fontMajor,
        fontSize: n >= 5 ? 15 : 17,
        bold: true,
        color: palette.textPrimary,
        anchor: 'top',
      },
    );
    const targets: ElementRef[] = [refName(dot), refName(stem), refName(card), refName(dateBox), refName(icon), refName(titleBox)];
    if (item.description?.trim()) {
      const bodyBox = builder.addTextBox(
        `${prefix}-body`,
        'timeline-body',
        { x: cardX + 12, y: cardY + 94, w: cardW - 24, h: cardH - 104 },
        [item.description],
        {
          font: palette.fontMinor,
          fontSize: n >= 5 ? 13 : 14,
          color: palette.textSecondary,
          anchor: 'top',
        },
      );
      targets.push(refName(bodyBox));
    }
    nodes.push({ id: prefix, targets, preset: 'fadeIn', durationMs: 400 });
  });

  return {
    kind: 'flow-build',
    nodes,
    edges,
    pacing: 'edge-with-target',
    defaultNodePreset: 'fadeIn',
    defaultEdgePreset: 'wipeIn',
  };
}

function buildInteractiveQaSlide(builder: SlideBuilder, spec: InteractiveQaSlide): FlowRecipe {
  if (spec.options.length < 2 || spec.options.length > 4) {
    throw new AgentMcpError('invalid-input', `interactive-qa 需要 2–4 个选项，收到 ${spec.options.length} 个`);
  }
  const { palette } = builder;
  const { contentTop } = builder.addHeader(spec.title, spec.subtitle);
  const accent = palette.accents[0];
  const okAccent = palette.accents[5] ?? palette.accents[1];
  const warnAccent = palette.accents[2] ?? palette.accents[0];

  // 顶部题干横幅
  const qH = 92;
  builder.addBox(
    'qa-question-card',
    'qa-question-card',
    { x: 56, y: contentTop, w: 1168, h: qH },
    {
      fill: palette.cardBg,
      stroke: accent,
      strokeWidth: 1.5,
    },
  );
  builder.addBox('qa-question-accent', 'qa-question-accent', { x: 56, y: contentTop, w: 8, h: qH }, { fill: accent });
  builder.addIcon('qa-question-icon', 'qa-question-icon', { x: 78, y: contentTop + 26, w: 38, h: 38 }, 'question', accent);
  builder.addTextBox('qa-question-text', 'qa-question-text', { x: 132, y: contentTop + 12, w: 1074, h: qH - 24 }, [spec.question], {
    font: palette.fontMajor,
    fontSize: 20,
    bold: true,
    color: palette.textPrimary,
    anchor: 'middle',
  });

  // 左右对称行布局：左列选项触发按钮 + 右列对应解析卡（不堆叠，保证静态导出与 lint 零重叠）
  const rowsTop = contentTop + qH + 20;
  const rowsBottom = spec.hint?.trim() ? 580 : 636;
  const gap = 14;
  const rowH = (rowsBottom - rowsTop - (spec.options.length - 1) * gap) / spec.options.length;
  const bindings: TriggerRevealBinding[] = [];

  spec.options.forEach((opt, idx) => {
    const num = idx + 1;
    const letter = opt.label?.trim() || String.fromCharCode(65 + idx);
    const y = rowsTop + idx * (rowH + gap);
    const optAccent = palette.accents[idx % palette.accents.length];
    const ansAccent = opt.correct ? okAccent : warnAccent;

    const btnName = builder.addBox(
      `qa-option-${num}-btn`,
      'qa-trigger',
      { x: 56, y, w: 540, h: rowH },
      {
        fill: palette.cardBg,
        stroke: optAccent,
        strokeWidth: 1.5,
      },
    );
    const badgeH = Math.min(36, rowH - 16);
    builder.addTextBox(`qa-option-${num}-badge`, 'qa-option-badge', { x: 74, y: y + (rowH - badgeH) / 2, w: 40, h: badgeH }, [letter], {
      fill: optAccent,
      font: palette.fontMajor,
      fontSize: 16,
      bold: true,
      color: bestInkForBackground(optAccent),
      align: 'center',
      anchor: 'middle',
    });
    builder.addTextBox(`qa-option-${num}-text`, 'qa-option-text', { x: 128, y: y + 8, w: 454, h: rowH - 16 }, [opt.text], {
      font: palette.fontMinor,
      fontSize: 16,
      bold: true,
      color: palette.textPrimary,
      anchor: 'middle',
    });

    const ansCard = builder.addBox(
      `qa-answer-${num}-card`,
      'qa-answer-card',
      { x: 620, y, w: 604, h: rowH },
      {
        fill: opt.correct ? palette.cardHighlightBg : palette.cardAltBg,
        stroke: ansAccent,
        strokeWidth: 1.5,
      },
    );
    const ansIconSize = Math.min(30, rowH - 16);
    const ansIcon = builder.addIcon(
      `qa-answer-${num}-icon`,
      'qa-answer-icon',
      { x: 638, y: y + (rowH - ansIconSize) / 2, w: ansIconSize, h: ansIconSize },
      opt.correct ? 'check' : 'cross',
      ansAccent,
    );
    const prefixLabel = opt.correct ? '正确解析：' : '辨析提示：';
    const ansText = builder.addTextBox(
      `qa-answer-${num}-text`,
      'qa-answer-text',
      { x: 682, y: y + 8, w: 528, h: rowH - 16 },
      [`${prefixLabel}${opt.explanation}`],
      {
        font: palette.fontMinor,
        fontSize: 15,
        color: palette.textPrimary,
        anchor: 'middle',
      },
    );

    bindings.push({
      trigger: refName(btnName),
      targets: [refName(ansCard), refName(ansIcon), refName(ansText)],
      preset: 'fadeIn',
      durationMs: 360,
      revealMode: 'together',
      restart: 'always',
    });
  });

  if (spec.hint?.trim()) {
    builder.addBox(
      'qa-hint-card',
      'hint-card',
      { x: 56, y: 592, w: 1168, h: 44 },
      {
        fill: palette.cardBg,
        stroke: palette.border,
      },
    );
    builder.addIcon('qa-hint-icon', 'icon', { x: 74, y: 602, w: 24, h: 24 }, 'bulb', accent);
    builder.addTextBox('qa-hint-text', 'hint-text', { x: 108, y: 598, w: 1100, h: 32 }, [spec.hint], {
      font: palette.fontMinor,
      fontSize: 14,
      color: palette.textSecondary,
      anchor: 'middle',
    });
  }

  return {
    kind: 'trigger-reveal',
    bindings,
    preserveMainSequence: true,
  };
}

function buildConceptCardsSlide(builder: SlideBuilder, spec: ConceptCardsSlide): FlowRecipe {
  if (spec.cards.length < 2 || spec.cards.length > 6) {
    throw new AgentMcpError('invalid-input', `concept-cards 需要 2–6 张知识卡，收到 ${spec.cards.length} 张`);
  }
  const { palette } = builder;
  const { contentTop } = builder.addHeader(spec.title, spec.subtitle);
  const cols = spec.columns ?? (spec.cards.length <= 4 ? 2 : 3);
  const rows = Math.ceil(spec.cards.length / cols);
  const gapX = 24;
  const gapY = 22;
  const cardW = (1168 - (cols - 1) * gapX) / cols;
  const cardH = (636 - contentTop - (rows - 1) * gapY) / rows;
  const animSteps: SequenceFocusStep[] = [];

  spec.cards.forEach((item, idx) => {
    const num = idx + 1;
    const prefix = `concept-${num}`;
    const accent = palette.accents[idx % palette.accents.length];
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const x = 56 + col * (cardW + gapX);
    const y = contentTop + row * (cardH + gapY);

    const card = builder.addBox(
      `${prefix}-card`,
      'concept-card',
      { x, y, w: cardW, h: cardH },
      {
        fill: palette.cardBg,
        stroke: palette.border,
      },
    );
    const accentBar = builder.addBox(`${prefix}-accent`, 'concept-accent', { x, y, w: cardW, h: 6 }, { fill: accent });
    const icon = builder.addIcon(
      `${prefix}-icon`,
      'concept-icon',
      { x: x + 18, y: y + 20, w: 34, h: 34 },
      item.icon ?? DEFAULT_CONCEPT_ICONS[idx % DEFAULT_CONCEPT_ICONS.length],
      accent,
    );
    const targets: ElementRef[] = [refName(card), refName(accentBar), refName(icon)];
    if (item.tag?.trim()) {
      const tag = builder.addTextBox(`${prefix}-tag`, 'concept-tag', { x: x + cardW - 110, y: y + 22, w: 92, h: 28 }, [item.tag], {
        fill: accent,
        font: palette.fontMinor,
        fontSize: 12,
        bold: true,
        color: bestInkForBackground(accent),
        align: 'center',
        anchor: 'middle',
      });
      targets.push(refName(tag));
    }
    const titleBox = builder.addTextBox(`${prefix}-title`, 'concept-title', { x: x + 18, y: y + 66, w: cardW - 36, h: 38 }, [item.title], {
      font: palette.fontMajor,
      fontSize: 19,
      bold: true,
      color: palette.textPrimary,
      anchor: 'middle',
    });
    const bodyBox = builder.addTextBox(
      `${prefix}-body`,
      'concept-body',
      { x: x + 18, y: y + 110, w: cardW - 36, h: cardH - 124 },
      [item.description],
      {
        font: palette.fontMinor,
        fontSize: 15,
        color: palette.textSecondary,
        anchor: 'top',
      },
    );
    targets.push(refName(titleBox), refName(bodyBox));
    animSteps.push({ targets, entrancePreset: 'fadeIn', dimPrevious: false, durationMs: 380 });
  });

  return { kind: 'sequence-focus', mode: 'reveal-and-dim', steps: animSteps };
}

function summarizeRecipe(spec: TeachingSlideSpec): string {
  switch (spec.type) {
    case 'process-flow':
      return `流程图级联构建（${spec.steps.length} 步）`;
    case 'step-solution':
      return `例题分步推导聚焦（${spec.steps.length} 步）`;
    case 'compare-grid':
      return `概念对比逐列呈现（${spec.columns.length} 列）`;
    case 'timeline':
      return `时间轴脉络推进（${spec.milestones.length} 个节点）`;
    case 'interactive-qa':
      return `课堂互动问答触发揭示（${spec.options.length} 个选项）`;
    case 'concept-cards':
      return `概念知识卡片网格呈现（${spec.cards.length} 张）`;
    case 'title':
      return '封面页入场';
    case 'section':
      return '章节过渡页入场';
    case 'content':
      return '内容要点呈现';
  }
}

async function openEditableTemplate(bytes: Uint8Array, idPrefix: string): Promise<{ pres: Presentation; doc: EditDoc; editor: Editor }> {
  const pres = await parse(bytes, { edit: true, keepPackage: true, lazy: false });
  let doc: EditDoc | undefined;
  try {
    doc = createDoc(pres, { idPrefix });
    if (doc.meta.source !== 'pptx' || doc.meta.readonly || !doc.package) {
      throw new AgentMcpError('invalid-template', '模板必须是可编辑的 OOXML PPTX');
    }
    return { pres, doc, editor: new Editor(doc) };
  } catch (error) {
    if (doc) disposeDoc(doc);
    else pres.dispose?.();
    throw error;
  }
}

/**
 * 教学型 Storyboard 声明式生成器：
 * 基于现有模板主题色自动生成 6 种教学专用版式（并兼容 title/section/content），
 * 为所有元素写入稳定语义 name 锚点，产出最终 .pptx 字节、规范描述、元素绑定与对齐 FlowRecipe 的 animationPlan，
 * 并在返回前经 lintPresentation 验证零越界、零重叠。
 */
export async function generateTeachingDeck(
  outline: TeachingDeckOutline,
  options: TeachingDeckOptions = {},
): Promise<GenerateTeachingDeckResult> {
  if (!outline || typeof outline !== 'object' || !Array.isArray(outline.slides) || !outline.slides.length) {
    throw new AgentMcpError('invalid-input', 'TeachingDeckOutline.slides 必须是非空数组');
  }
  const idPrefix = options.idPrefix ?? 'teaching-deck-';
  const templateSource = options.template ?? 'editorial';
  const templateBytes =
    typeof templateSource === 'string'
      ? createPptxFromTemplate(templateSource, {
          ...(options.width !== undefined ? { width: options.width } : {}),
          ...(options.height !== undefined ? { height: options.height } : {}),
        })
      : new Uint8Array(templateSource);

  let working: Awaited<ReturnType<typeof openEditableTemplate>> | undefined;
  let finalDocState: Awaited<ReturnType<typeof openEditableTemplate>> | undefined;

  try {
    working = await openEditableTemplate(templateBytes, `${idPrefix}build-`);
    sanitizeTemplateDesign(working.doc, working.editor, options.fonts);
    const palette = deriveThemePalette(working.doc, options.fonts?.available);
    const blankLayoutId = findBlankLayoutId(working.doc);
    const originalSlides = [...working.doc.slideOrder];

    const draftSlides: Array<{
      readonly spec: TeachingSlideSpec;
      readonly layoutId: string;
      readonly tracked: readonly TrackedElement[];
      readonly recipe: FlowRecipe;
    }> = [];

    for (const spec of outline.slides) {
      const addRes = working.editor.exec({
        type: 'AddSlide',
        layoutId: blankLayoutId,
        at: { after: working.doc.slideOrder[working.doc.slideOrder.length - 1] ?? null },
      });
      const slideId = [...addRes.createdSlides][0];
      if (!slideId) throw new AgentMcpError('command-failed', '新增教学页后未取得 slideId');

      // 与 fill/content.ts 一致：页码/日期/页脚占位符启用 normal autoFit，避免默认行高触发 text-overflow
      for (const id of working.doc.slides[slideId].children) {
        const record = working.doc.elements[id];
        if (record.src.kind === 'shape' && record.meta.ph && ['dt', 'sldNum', 'ftr', 'hdr'].includes(record.meta.ph.type)) {
          working.editor.exec({ type: 'SetBodyProps', id, props: { autoFit: 'normal' } });
        }
      }

      const builder = new SlideBuilder(working.editor, slideId, palette, working.doc.meta.width, working.doc.meta.height);
      let recipe: FlowRecipe;
      switch (spec.type) {
        case 'title':
          recipe = buildTitleSlide(builder, spec);
          break;
        case 'section':
          recipe = buildSectionSlide(builder, spec);
          break;
        case 'content':
          recipe = buildContentSlide(builder, spec);
          break;
        case 'process-flow':
          recipe = buildProcessFlowSlide(builder, spec);
          break;
        case 'step-solution':
          recipe = buildStepSolutionSlide(builder, spec);
          break;
        case 'compare-grid':
          recipe = buildCompareGridSlide(builder, spec);
          break;
        case 'timeline':
          recipe = buildTimelineSlide(builder, spec);
          break;
        case 'interactive-qa':
          recipe = buildInteractiveQaSlide(builder, spec);
          break;
        case 'concept-cards':
          recipe = buildConceptCardsSlide(builder, spec);
          break;
        default:
          throw new AgentMcpError('invalid-input', `不支持的教学页型：${String((spec as { type?: unknown }).type)}`);
      }
      if (spec.notes !== undefined) {
        working.editor.exec({ type: 'SetNotes', id: slideId, text: spec.notes });
      }
      draftSlides.push({ spec, layoutId: blankLayoutId, tracked: builder.tracked, recipe });
    }

    for (const oldSlideId of originalSlides) {
      working.editor.exec({ type: 'RemoveSlide', id: oldSlideId });
    }

    const saved = await serializeEditDoc(working.doc);
    if (saved.package !== working.doc.package) disposeOpcPackage(saved.package);
    const outputBytes = saved.bytes;
    working.editor.dispose();
    disposeDoc(working.doc);
    working = undefined;

    // 从最终保存的 PPTX 重开以拿到跨会话一致的规范 elementId / slideId 并做完整 lint 复验
    finalDocState = await openEditableTemplate(outputBytes, idPrefix);
    const description = describePresentation(finalDocState.doc);
    const bindings: StoryboardSlideBinding[] = draftSlides.map((draft, index) => {
      const slideId = finalDocState!.doc.slideOrder[index];
      const slideDesc = description.slides[index];
      const byName = new Map(slideDesc.elements.map((el) => [el.name, el.id]));
      const elements: StoryboardElementBinding[] = draft.tracked.flatMap((entry) => {
        const elementId = byName.get(entry.name);
        return elementId ? [{ name: entry.name, elementId, role: entry.role }] : [];
      });
      const titleEntry = elements.find((e) => e.role === 'title');
      return {
        slideNumber: index + 1,
        slideId,
        slideType: draft.spec.type,
        layoutId: draft.layoutId,
        titleId: titleEntry?.elementId ?? null,
        elements,
      };
    });

    const animationPlan: AnimationPlan = {
      version: 1,
      items: draftSlides.map((draft, index) => ({
        slideNumber: index + 1,
        slideId: finalDocState!.doc.slideOrder[index],
        recipe: draft.recipe,
        summary: summarizeRecipe(draft.spec),
      })),
    };

    const checks: LayoutCheck[] = ['off-canvas', 'element-overlap', 'placeholder-prompt-left', 'image-distorted'];
    if (options.measureText) checks.push('text-overflow');
    if (options.fonts) checks.push('missing-font');
    const lint = await lintPresentation(finalDocState.doc, {
      checks,
      ...(options.measureText ? { measureText: options.measureText } : {}),
      ...(options.fonts ? { fonts: options.fonts } : {}),
    });

    if (options.requireClean !== false && lint.issues.length > 0) {
      const first = lint.issues[0];
      throw new AgentMcpError(
        'layout-invalid',
        `生成教学课件存在 ${lint.issues.length} 项布局问题；首项为第 ${first.slideNumber} 页 ${first.elementId} 的 ${first.reason}`,
      );
    }

    return {
      bytes: outputBytes,
      description,
      bindings,
      animationPlan,
      lint,
    };
  } finally {
    if (working) {
      working.editor.dispose();
      disposeDoc(working.doc);
    }
    if (finalDocState) {
      finalDocState.editor.dispose();
      disposeDoc(finalDocState.doc);
    }
  }
}
