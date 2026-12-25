import type { Context } from 'cordis';
import { collectFonts, presentationToPrintableHtml, slideToPng, slideToSvgFile } from '@web-ppt/core';
import type { ImageMetadata, Presentation, SlideElement, TextMeasure } from '@web-ppt/core';
import type { EditDoc } from '@web-ppt/edit-core';
import type { EditorSession, SlideEditor } from '@web-ppt/editor';
import { AgentSession, AgentToolError, listAgentTools } from '@web-ppt/edit-core/agent';
import type { AgentMutationResult, AgentRenderInput, AgentToolFailure, AgentToolName } from '@web-ppt/edit-core/agent';
import { describePresentation } from '@web-ppt/edit-core/describe';
import type { LayoutCheck } from '@web-ppt/edit-core/lint';
import { createSvgContrastSampler } from '@web-ppt/edit-core/lint/sampler';
import type { TemplateFillOutline } from '@web-ppt/edit-core/fill';
import type { DocumentFontService } from './editor-document-fonts';
import type { EditorFileActions } from './editor-file-actions';
import { prepareFileSave } from './editor-file-save';
import { download } from './download';

interface ModelContextTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  execute(input: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
}

interface ModelContext {
  registerTool(tool: ModelContextTool, options?: { signal?: AbortSignal }): Promise<void> | void;
  unregisterTool?(name: string): Promise<void> | void;
}

type ModelDocument = Document & { modelContext?: ModelContext };
type ModelNavigator = Navigator & { modelContext?: ModelContext };

export type EditorWebMcpExtraToolName = 'info' | 'a11y' | 'fill' | 'export';
export type EditorWebMcpToolName = AgentToolName | EditorWebMcpExtraToolName;

export type A11yCheck =
  | 'missing-alt-text'
  | 'missing-slide-title'
  | 'duplicate-slide-title'
  | 'reading-order-mismatch'
  | 'table-missing-header'
  | 'table-merged-cells';

export interface A11yIssue {
  readonly reason: A11yCheck;
  readonly severity: 'error' | 'warning';
  readonly slideNumber: number;
  readonly slideId: string;
  readonly elementId: string | null;
  readonly message: string;
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface A11yReport {
  readonly version: 1;
  readonly checks: readonly A11yCheck[];
  readonly totalSlides: number;
  readonly totalIssues: number;
  readonly summary: {
    readonly errors: number;
    readonly warnings: number;
    readonly byReason: Readonly<Record<A11yCheck, number>>;
  };
  readonly issues: readonly A11yIssue[];
}

export interface EditorAgentSnapshot {
  readonly session: EditorSession | null;
  readonly view: SlideEditor | null;
  readonly fonts?: DocumentFontService;
  readonly writable: boolean;
  readonly name: string;
}

export interface EditorAgentExecutorRuntime {
  readonly files: Pick<EditorFileActions, 'busy' | 'withDocumentTask'>;
  readonly recovery: { flush(session: EditorSession): Promise<void> };
  snapshot(): EditorAgentSnapshot | undefined;
  readonly expectedSession?: EditorSession;
  readonly isClosed?: () => boolean;
}

export interface EditorAgentToolDescriptor {
  readonly name: EditorWebMcpToolName;
  readonly mcpName: `ppt_${EditorWebMcpToolName}`;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

const ALL_A11Y_CHECKS: readonly A11yCheck[] = [
  'missing-alt-text',
  'missing-slide-title',
  'duplicate-slide-title',
  'reading-order-mismatch',
  'table-missing-header',
  'table-merged-cells',
];

const BUILTIN_TEMPLATES = new Set(['aurora', 'editorial', 'midnight']);
const EXPORT_FORMATS = new Set(['svg', 'png', 'jpeg', 'pdf', 'html', 'jpegZip', 'imageZip']);
const FILL_CHECKS_WITHOUT_INVENTORY: readonly LayoutCheck[] = [
  'text-overflow',
  'element-overlap',
  'off-canvas',
  'low-contrast',
  'placeholder-prompt-left',
  'image-distorted',
];
const ALL_LAYOUT_CHECKS = new Set<string>([...FILL_CHECKS_WITHOUT_INVENTORY, 'missing-font']);

function resolveModelContext(): { context: ModelContext; namespace: 'document' | 'navigator' } | null {
  const docContext = (document as ModelDocument).modelContext;
  if (typeof docContext?.registerTool === 'function') {
    return { context: docContext, namespace: 'document' };
  }
  const navContext = typeof navigator !== 'undefined' ? (navigator as ModelNavigator).modelContext : undefined;
  if (typeof navContext?.registerTool === 'function') {
    return { context: navContext, namespace: 'navigator' };
  }
  return null;
}

function failure(error: unknown): AgentToolFailure {
  const source = error as Partial<AgentToolError>;
  return {
    ok: false,
    error: {
      reason: typeof source?.reason === 'string' ? source.reason : 'tool-failed',
      message: error instanceof Error ? error.message : String(error),
      commandIndex: typeof source?.commandIndex === 'number' ? source.commandIndex : null,
      elementId: typeof source?.elementId === 'string' ? source.elementId : null,
      slideNumber: typeof source?.slideNumber === 'number' ? source.slideNumber : null,
    },
  };
}

function rootSchema(base: Readonly<Record<string, unknown>>): Record<string, unknown> {
  let resolved = base;
  while (typeof resolved.$ref === 'string') {
    resolved = resolved.$ref
      .split('/')
      .slice(1)
      .reduce((value, key) => value[key] as Record<string, unknown>, base);
  }
  return { ...resolved, ...(base.definitions ? { definitions: base.definitions } : {}) };
}

function active(signal: AbortSignal): void {
  if (signal.aborted) throw new AgentToolError('aborted', '浏览器 Agent 工具调用已取消');
}

function assertPlainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AgentToolError('invalid-input', `${label} 参数必须是对象`);
  }
  return value as Record<string, unknown>;
}

function assertEmptyObject(value: unknown, label: string): void {
  const obj = assertPlainObject(value, label);
  if (Object.keys(obj).length) {
    throw new AgentToolError('invalid-input', `${label} 参数必须是空对象`);
  }
}

function assertAllowedKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>, label: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new AgentToolError('invalid-input', `${label} 不支持参数字段：${key}`);
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function safeFileName(candidate: unknown, fallback: string, ext: string): string {
  if (candidate === undefined) return fallback;
  if (typeof candidate !== 'string' || !candidate.trim()) {
    throw new AgentToolError('invalid-input', 'fileName 必须是非空字符串');
  }
  const cleaned = candidate.trim().replace(/[\\/:*?"<>|]+/g, '-');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new AgentToolError('invalid-input', 'fileName 不是有效文件名');
  }
  return cleaned.toLowerCase().endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

async function waitForFonts(signal: AbortSignal): Promise<void> {
  active(signal);
  if (!document.fonts) return;
  let abort = () => {};
  try {
    await Promise.race([
      document.fonts.ready,
      new Promise<never>((_, reject) => {
        abort = () => reject(new AgentToolError('aborted', '字体等待已取消'));
        signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
    active(signal);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function browserMeasurement(): TextMeasure {
  let canvas: HTMLCanvasElement | undefined, context: CanvasRenderingContext2D | null | undefined;
  return (text, run, scale) => {
    if (context === undefined) {
      canvas = document.createElement('canvas');
      context = canvas.getContext('2d');
    }
    if (!context) throw new AgentToolError('canvas-unavailable', '当前浏览器不能提供真实 Canvas 字宽');
    const fonts = run.fonts.length ? [...run.fonts] : ['Helvetica', 'Arial'];
    if (/^(等线|dengxian)$/i.test(fonts[0] ?? '')) {
      fonts.push('WebPPT DengXian Latin', 'Arial', 'Helvetica', 'Arimo', 'Liberation Sans');
    }
    fonts.push('PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei');
    const stack = [...new Set(fonts)].map((font) => JSON.stringify(font)).join(',');
    const size = run.size * scale * (run.baseline ? 0.65 : 1);
    context.font = `${run.i ? 'italic ' : ''}${run.b ? '700 ' : '400 '}${size}px ${stack || 'sans-serif'},sans-serif`;
    return context.measureText(text).width + (run.spacing ?? 0) * text.length;
  };
}

async function pixels(svg: string, width: number, height: number, signal?: AbortSignal): Promise<Uint8ClampedArray> {
  if (signal) active(signal);
  const image = new Image();
  let abort = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => {
        image.src = '';
        reject(new AgentToolError('aborted', '对比度取样已取消'));
      };
      signal?.addEventListener('abort', abort, { once: true });
      image.onload = () => resolve();
      image.onerror = () => reject(new AgentToolError('contrast-rasterizer-failed', '浏览器无法解码对比度取样 SVG'));
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
    if (signal) active(signal);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new AgentToolError('canvas-unavailable', '当前浏览器不能提供对比度取样 Canvas');
      context.drawImage(image, 0, 0, width, height);
      return context.getImageData(0, 0, width, height).data;
    } finally {
      canvas.width = canvas.height = 0;
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    image.onload = image.onerror = null;
  }
}

async function imageSize(src: string, signal: AbortSignal): Promise<ImageMetadata> {
  active(signal);
  const image = new Image();
  let abort = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => {
        image.src = '';
        reject(new AgentToolError('aborted', '图片尺寸读取已取消'));
      };
      signal.addEventListener('abort', abort, { once: true });
      image.onload = () => resolve();
      image.onerror = () => reject(new AgentToolError('image-metadata-unavailable', '浏览器无法读取图片的原始尺寸'));
      image.src = src;
    });
    active(signal);
    // naturalWidth/Height 是浏览器按密度修正后的 CSS 像素，统一以 CSS 的 96dpi 表示。
    return { width: image.naturalWidth, height: image.naturalHeight, dpiX: 96, dpiY: 96 };
  } finally {
    signal.removeEventListener('abort', abort);
    image.onload = image.onerror = null;
  }
}

function classifyFrameObject(doc: EditDoc, id: string): 'chart' | 'smartart' | 'other' {
  const record = doc.elements[id];
  if (!record) return 'other';
  const ext = record.ovr.extensions;
  if (ext && ('chart' in ext || 'chart-authoring' in ext || 'chart-design' in ext || 'chart-ex' in ext)) return 'chart';
  if (ext && 'smartart' in ext) return 'smartart';
  const name = (record.ovr.name ?? record.src.name ?? '').toLowerCase();
  if (name.includes('chart') || name.includes('图表')) return 'chart';
  if (name.includes('smartart') || name.includes('diagram') || name.includes('图示')) return 'smartart';
  return 'other';
}

function collectPresentationInfo(session: EditorSession, presentation: Presentation, snapshot: EditorAgentSnapshot) {
  const doc = session.editor.doc;
  const counts = {
    images: 0,
    media: 0,
    charts: 0,
    smartArt: 0,
    tables: 0,
    equations: 0,
    comments: 0,
    slidesWithNotes: 0,
  };
  let elementCount = 0;
  let hiddenSlideCount = 0;

  const walk = (elements: readonly SlideElement[]) => {
    for (const el of elements) {
      elementCount++;
      if (el.kind === 'image') {
        if (el.media) counts.media++;
        else counts.images++;
      } else if (el.kind === 'table') {
        counts.tables++;
      } else if (el.kind === 'shape') {
        for (const p of el.text?.paragraphs ?? []) {
          for (const r of p.runs) {
            if (r.math) counts.equations++;
          }
        }
      } else if (el.kind === 'group') {
        walk(el.children);
      }
    }
  };

  for (const slide of presentation.slides) {
    if (slide.hidden) hiddenSlideCount++;
    if (slide.notes?.trim()) counts.slidesWithNotes++;
    counts.comments += slide.comments?.length ?? 0;
    walk(slide.elements);
  }

  for (const [id, record] of Object.entries(doc.elements)) {
    if (record.src.kind === 'group' && (record.meta.editable === 'frame' || record.src.editInfo?.editable === 'frame')) {
      const kind = classifyFrameObject(doc, id);
      if (kind === 'chart') counts.charts++;
      else if (kind === 'smartart') counts.smartArt++;
    }
  }

  const sel = session.editor.selection;
  const selectedIds = sel.kind === 'elements' ? [...sel.ids] : sel.kind === 'text' || sel.kind === 'table' ? [sel.id] : [];
  const declaredFonts = collectFonts(presentation.slides);
  return {
    name: snapshot.name,
    source: doc.meta.source,
    readonly: !!doc.meta.readonly,
    writable: snapshot.writable,
    mode: snapshot.view?.mode ?? 'edit',
    dirty: session.editor.isDirty(),
    width: doc.meta.width,
    height: doc.meta.height,
    slideCount: doc.slideOrder.length,
    hiddenSlideCount,
    layoutCount: Object.keys(doc.layouts).length,
    masterCount: Object.keys(doc.masters).length,
    sectionCount: doc.sections.order.length,
    elementCount,
    counts,
    fonts: {
      declaredCount: declaredFonts.length,
      declared: declaredFonts.map((f) => f.family),
      embeddedCount: presentation.embeddedFonts?.length ?? 0,
      activeCount: snapshot.fonts?.activeFaces().length ?? 0,
    },
    selection: {
      kind: sel.kind,
      slideId: snapshot.view?.slideId ?? null,
      elementIds: selectedIds,
    },
    history: {
      undoCount: session.editor.history.undoCount,
      redoCount: session.editor.history.redoCount,
    },
    coi: {
      isolated: globalThis.crossOriginIsolated === true,
      sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
      secureContext: globalThis.isSecureContext === true,
    },
  };
}

/** 纯函数无障碍审计：与 014 票检查分类对齐，确定性输出且不修改文稿。 */
export function auditAccessibility(doc: EditDoc, input: unknown = {}): A11yReport {
  const obj = assertPlainObject(input, 'ppt_a11y');
  assertAllowedKeys(obj, new Set(['checks', 'slideNumbers']), 'ppt_a11y');

  let selectedChecks: readonly A11yCheck[] = ALL_A11Y_CHECKS;
  if (obj.checks !== undefined) {
    if (!Array.isArray(obj.checks) || !obj.checks.length) {
      throw new AgentToolError('invalid-input', 'checks 必须是非空数组');
    }
    const allowed = new Set<string>(ALL_A11Y_CHECKS);
    const deduped: A11yCheck[] = [];
    for (const item of obj.checks) {
      if (typeof item !== 'string' || !allowed.has(item)) {
        throw new AgentToolError('invalid-input', `不支持的无障碍检查项：${String(item)}`);
      }
      if (!deduped.includes(item as A11yCheck)) deduped.push(item as A11yCheck);
    }
    selectedChecks = deduped;
  }
  const checkSet = new Set<A11yCheck>(selectedChecks);

  let slideFilter: Set<number> | null = null;
  if (obj.slideNumbers !== undefined) {
    if (!Array.isArray(obj.slideNumbers) || !obj.slideNumbers.length) {
      throw new AgentToolError('invalid-input', 'slideNumbers 必须是非空页码数组');
    }
    slideFilter = new Set<number>();
    for (const num of obj.slideNumbers) {
      if (typeof num !== 'number' || !Number.isInteger(num) || num < 1 || num > doc.slideOrder.length) {
        throw new AgentToolError('target-not-found', `找不到页码：${String(num)}`, null, null, typeof num === 'number' ? num : null);
      }
      slideFilter.add(num);
    }
  }

  const description = describePresentation(doc);
  const issues: A11yIssue[] = [];
  const seenTitles = new Map<string, number>();
  const slideArea = Math.max(1, description.width * description.height);

  for (const slide of description.slides) {
    if (slideFilter && !slideFilter.has(slide.number)) continue;

    // 1. 缺标题 / 重复标题（跳过隐藏页）
    if (!slide.hidden && (checkSet.has('missing-slide-title') || checkSet.has('duplicate-slide-title'))) {
      const titleElement = slide.elements.find(
        (el) =>
          !el.hidden
          && (el.placeholder?.type === 'title' || el.placeholder?.type === 'ctrTitle')
          && el.paragraphs.some((p) => p.text.trim().length > 0),
      );
      const titleText = titleElement
        ? titleElement.paragraphs
            .map((p) => p.text.trim())
            .filter(Boolean)
            .join(' ')
        : '';

      if (!titleText) {
        if (checkSet.has('missing-slide-title')) {
          issues.push({
            reason: 'missing-slide-title',
            severity: 'error',
            slideNumber: slide.number,
            slideId: slide.id,
            elementId: null,
            message: `第 ${slide.number} 页缺少非空幻灯片标题`,
          });
        }
      } else if (checkSet.has('duplicate-slide-title')) {
        const normalized = titleText.toLowerCase();
        const firstSlide = seenTitles.get(normalized);
        if (firstSlide !== undefined) {
          issues.push({
            reason: 'duplicate-slide-title',
            severity: 'warning',
            slideNumber: slide.number,
            slideId: slide.id,
            elementId: titleElement?.id ?? null,
            message: `第 ${slide.number} 页标题与第 ${firstSlide} 页重复`,
            detail: { title: titleText, duplicateOfSlideNumber: firstSlide },
          });
        } else {
          seenTitles.set(normalized, slide.number);
        }
      }
    }

    // 2. 缺替代文字 & 表格检查
    for (const el of slide.elements) {
      if (el.hidden || el.canvas.kind !== 'slide') continue;
      const record = doc.elements[el.id];
      const isFrameObject = el.kind === 'group' && el.editable === 'frame';
      const needsAlt = el.kind === 'image' || isFrameObject;
      if (checkSet.has('missing-alt-text') && needsAlt) {
        const hasAlt = el.altText.title.trim().length > 0 || el.altText.description.trim().length > 0;
        if (!hasAlt) {
          const role =
            el.kind === 'image' ? (record?.src.kind === 'image' && record.src.media ? 'media' : 'image') : classifyFrameObject(doc, el.id);
          issues.push({
            reason: 'missing-alt-text',
            severity: 'error',
            slideNumber: slide.number,
            slideId: slide.id,
            elementId: el.id,
            message: `第 ${slide.number} 页对象 ${el.name || el.id} 缺少替代文字`,
            detail: { role },
          });
        }
      }

      if (el.kind === 'table' && record?.src.kind === 'table') {
        const effectiveStyle = record.ovr.tableStyle ?? record.src.editInfo?.tableStyle;
        if (checkSet.has('table-missing-header') && effectiveStyle?.firstRow !== true) {
          issues.push({
            reason: 'table-missing-header',
            severity: 'warning',
            slideNumber: slide.number,
            slideId: slide.id,
            elementId: el.id,
            message: `第 ${slide.number} 页表格 ${el.name || el.id} 未启用标题行（firstRow）`,
          });
        }
        if (checkSet.has('table-merged-cells')) {
          const mergedFromOverride = record.ovr.tableMerges?.length ?? 0;
          let mergedCount = mergedFromOverride;
          if (record.ovr.tableMerges === undefined) {
            for (const row of record.src.rows) {
              for (const cell of row.cells) {
                if (!cell.merged && (cell.colSpan > 1 || cell.rowSpan > 1)) mergedCount++;
              }
            }
          }
          if (mergedCount > 0) {
            issues.push({
              reason: 'table-merged-cells',
              severity: 'warning',
              slideNumber: slide.number,
              slideId: slide.id,
              elementId: el.id,
              message: `第 ${slide.number} 页表格 ${el.name || el.id} 包含 ${mergedCount} 处合并单元格`,
              detail: { mergedCells: mergedCount },
            });
          }
        }
      }
    }

    // 3. 阅读顺序与视觉顺序一致性（过滤满屏背景与纯空装饰）
    if (checkSet.has('reading-order-mismatch')) {
      const meaningful = slide.elements.filter((el) => {
        if (el.hidden || el.canvas.kind !== 'slide' || el.path.length !== 1) return false;
        const area = Math.max(0, el.bounds.width) * Math.max(0, el.bounds.height);
        if (area <= 0 || area >= slideArea * 0.9) return false;
        const hasText = el.paragraphs.some((p) => p.text.trim().length > 0);
        return hasText || el.kind === 'image' || el.kind === 'table' || (el.kind === 'group' && el.editable === 'frame');
      });
      for (let i = 1; i < meaningful.length; i++) {
        const prev = meaningful[i - 1];
        const curr = meaningful[i];
        const rowTolerance = Math.max(24, Math.min(prev.bounds.height, curr.bounds.height) * 0.5);
        const separateRightColumn = curr.bounds.x >= prev.bounds.x + prev.bounds.width - 8;
        if (prev.bounds.y > curr.bounds.y + rowTolerance && !separateRightColumn) {
          issues.push({
            reason: 'reading-order-mismatch',
            severity: 'warning',
            slideNumber: slide.number,
            slideId: slide.id,
            elementId: curr.id,
            message: `第 ${slide.number} 页元素 ${curr.name || curr.id} 的视觉位置明显高于前序元素 ${prev.name || prev.id}`,
            detail: {
              previousElementId: prev.id,
              previousY: Math.round(prev.bounds.y),
              currentY: Math.round(curr.bounds.y),
            },
          });
        }
      }
    }
  }

  const byReason = Object.fromEntries(ALL_A11Y_CHECKS.map((key) => [key, 0])) as Record<A11yCheck, number>;
  let errors = 0;
  let warnings = 0;
  for (const issue of issues) {
    byReason[issue.reason]++;
    if (issue.severity === 'error') errors++;
    else warnings++;
  }

  return {
    version: 1,
    checks: selectedChecks,
    totalSlides: slideFilter ? slideFilter.size : description.totalSlides,
    totalIssues: issues.length,
    summary: { errors, warnings, byReason },
    issues,
  };
}

const EXTRA_TOOL_DESCRIPTORS: readonly EditorAgentToolDescriptor[] = [
  {
    name: 'info',
    mcpName: 'ppt_info',
    description: '读取当前文稿摘要、对象与字体统计、选中状态、历史计数及浏览器跨源隔离（COI）状态',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'a11y',
    mcpName: 'ppt_a11y',
    description: '执行确定性无障碍检查（缺替代文字、缺/重标题、阅读顺序偏差、表格缺标题行与合并单元格）',
    inputSchema: {
      type: 'object',
      properties: {
        checks: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', enum: [...ALL_A11Y_CHECKS] },
        },
        slideNumbers: {
          type: 'array',
          minItems: 1,
          items: { type: 'integer', minimum: 1 },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fill',
    mcpName: 'ppt_fill',
    description: '按内置模板与结构化大纲生成原生可编辑 PPTX 并触发浏览器下载交付',
    inputSchema: {
      type: 'object',
      properties: {
        template: { type: 'string', enum: ['aurora', 'editorial', 'midnight'] },
        outline: { type: 'object', description: 'TemplateFillOutline v1 结构化大纲' },
        fileName: { type: 'string' },
        repair: { type: 'boolean' },
        requireClean: { type: 'boolean' },
        checks: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', enum: [...ALL_LAYOUT_CHECKS] },
        },
        fonts: {
          type: 'object',
          properties: {
            available: { type: 'array', items: { type: 'string' } },
            embedded: { type: 'array', items: { type: 'string' } },
          },
          required: ['available'],
          additionalProperties: false,
        },
      },
      required: ['template', 'outline'],
      additionalProperties: false,
    },
  },
  {
    name: 'export',
    mcpName: 'ppt_export',
    description: '按页或整稿导出 SVG / PNG / JPEG / PDF / 打印 HTML / 图片 ZIP 并触发下载或返回单页数据',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['svg', 'png', 'jpeg', 'pdf', 'html', 'jpegZip', 'imageZip'] },
        slideNumber: { type: 'integer', minimum: 1 },
        scale: { type: 'number', minimum: 0.25, maximum: 4 },
        quality: { type: 'number', minimum: 0.1, maximum: 1 },
        skipHidden: { type: 'boolean' },
        showComments: { type: 'boolean' },
        download: { type: 'boolean' },
        fileName: { type: 'string' },
      },
      required: ['format'],
      additionalProperties: false,
    },
  },
];

export function listEditorAgentToolDescriptors(): readonly EditorAgentToolDescriptor[] {
  const base: EditorAgentToolDescriptor[] = listAgentTools().map((tool) => ({
    name: tool.name,
    mcpName: `ppt_${tool.name}`,
    description: tool.description,
    inputSchema: rootSchema(tool.inputSchema),
  }));
  return [...base, ...EXTRA_TOOL_DESCRIPTORS];
}

/** WebMCP 与浏览器 Console CLI 共用的同构工具执行器，保证读写校验与资源串行一致。 */
export function createEditorAgentExecutor(runtime: EditorAgentExecutorRuntime) {
  const measureText = browserMeasurement();
  let revision = 0;
  let trackedSession: EditorSession | null = null;
  let unsubscribe: (() => void) | undefined;

  const ensureRevisionTracker = (session: EditorSession) => {
    if (trackedSession === session) return;
    unsubscribe?.();
    trackedSession = session;
    revision = 0;
    unsubscribe = session.editor.subscribe((change) => {
      if (change.source !== 'selection') revision++;
    });
  };

  const current = (signal: AbortSignal, writable = false): EditorAgentSnapshot & { readonly session: EditorSession } => {
    active(signal);
    const snapshot = runtime.snapshot();
    if (
      runtime.isClosed?.()
      || !snapshot?.session
      || snapshot.session.disposed
      || (runtime.expectedSession && snapshot.session !== runtime.expectedSession)
    ) {
      throw new AgentToolError('document-unavailable', '工具绑定的文稿已经关闭、切换或尚未就绪');
    }
    if (writable && !snapshot.writable) {
      throw new AgentToolError('document-not-writable', '当前文稿未开放编辑：请确认编辑模式、格式转换及文件任务状态');
    }
    ensureRevisionTracker(snapshot.session);
    return snapshot as EditorAgentSnapshot & { readonly session: EditorSession };
  };

  const runFill = async (input: unknown, signal: AbortSignal) => {
    const obj = assertPlainObject(input, 'ppt_fill');
    assertAllowedKeys(obj, new Set(['template', 'outline', 'fileName', 'repair', 'requireClean', 'checks', 'fonts']), 'ppt_fill');
    if (typeof obj.template !== 'string' || !BUILTIN_TEMPLATES.has(obj.template)) {
      throw new AgentToolError('invalid-input', 'template 必须是 aurora、editorial 或 midnight');
    }
    const outline = assertPlainObject(obj.outline, 'outline') as unknown as TemplateFillOutline;
    if (obj.repair !== undefined && typeof obj.repair !== 'boolean') {
      throw new AgentToolError('invalid-input', 'repair 必须是布尔值');
    }
    if (obj.requireClean !== undefined && typeof obj.requireClean !== 'boolean') {
      throw new AgentToolError('invalid-input', 'requireClean 必须是布尔值');
    }
    let fonts: { available: string[]; embedded: string[] } | undefined;
    if (obj.fonts !== undefined) {
      const f = assertPlainObject(obj.fonts, 'fonts');
      assertAllowedKeys(f, new Set(['available', 'embedded']), 'fonts');
      if (!Array.isArray(f.available) || f.available.some((item) => typeof item !== 'string' || !item.trim())) {
        throw new AgentToolError('invalid-input', 'fonts.available 必须是非空字体名数组');
      }
      if (f.embedded !== undefined && (!Array.isArray(f.embedded) || f.embedded.some((item) => typeof item !== 'string' || !item.trim()))) {
        throw new AgentToolError('invalid-input', 'fonts.embedded 必须是非空字体名数组');
      }
      fonts = { available: [...f.available], embedded: f.embedded ? [...f.embedded] : [] };
    }
    let checks: readonly LayoutCheck[] | undefined;
    if (obj.checks !== undefined) {
      if (!Array.isArray(obj.checks) || !obj.checks.length || obj.checks.some((c) => typeof c !== 'string' || !ALL_LAYOUT_CHECKS.has(c))) {
        throw new AgentToolError('invalid-input', 'checks 必须是非空合法检查项数组');
      }
      checks = obj.checks as LayoutCheck[];
    }
    const fileName = safeFileName(obj.fileName, `web-ppt-${obj.template}.pptx`, '.pptx');
    const snapshot = current(signal);
    if (runtime.files.busy) throw new AgentToolError('document-busy', '当前文稿正在完成文件任务');

    return runtime.files.withDocumentTask(snapshot.session, async () => {
      await waitForFonts(signal);
      current(signal);
      const { fillTemplate } = await import('@web-ppt/edit-core/fill');
      active(signal);
      const result = await fillTemplate(obj.template as 'aurora' | 'editorial' | 'midnight', outline, {
        signal,
        repair: obj.repair as boolean | undefined,
        requireClean: obj.requireClean as boolean | undefined,
        lint: {
          signal,
          measureText,
          // 浏览器无法可靠列举系统字体库存；未显式传入 fonts 时只运行不依赖字体库存的 6 项检查，不伪造库存。
          checks: checks ?? (fonts ? undefined : FILL_CHECKS_WITHOUT_INVENTORY),
          ...(fonts ? { fonts } : {}),
          resolveContrast: createSvgContrastSampler({ rasterize: pixels }),
        },
      });
      current(signal);
      download(
        new Blob([new Uint8Array(result.bytes)], {
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        }),
        fileName,
      );
      return {
        ok: true,
        value: {
          fileName,
          bytes: result.bytes.byteLength,
          slideCount: result.description.totalSlides,
          bindings: result.bindings,
          repairs: result.repairs,
          lint: result.lint,
        },
      };
    });
  };

  const runExport = async (input: unknown, signal: AbortSignal) => {
    const obj = assertPlainObject(input, 'ppt_export');
    assertAllowedKeys(
      obj,
      new Set(['format', 'slideNumber', 'scale', 'quality', 'skipHidden', 'showComments', 'download', 'fileName']),
      'ppt_export',
    );
    if (typeof obj.format !== 'string' || !EXPORT_FORMATS.has(obj.format)) {
      throw new AgentToolError('invalid-input', 'format 必须是 svg、png、jpeg、pdf、html、jpegZip 或 imageZip');
    }
    const format = obj.format as 'svg' | 'png' | 'jpeg' | 'pdf' | 'html' | 'jpegZip' | 'imageZip';
    const singlePage = format === 'svg' || format === 'png' || format === 'jpeg';
    if (singlePage) {
      if (typeof obj.slideNumber !== 'number' || !Number.isInteger(obj.slideNumber) || obj.slideNumber < 1) {
        throw new AgentToolError('invalid-input', `${format} 单页导出必须提供从 1 开始的整数 slideNumber`);
      }
    } else if (obj.slideNumber !== undefined) {
      throw new AgentToolError('invalid-input', `${format} 整稿导出不接受 slideNumber`);
    }
    const scale = obj.scale === undefined ? 2 : obj.scale;
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0.25 || scale > 4) {
      throw new AgentToolError('invalid-input', 'scale 必须是 0.25 到 4 之间的有限数字');
    }
    const quality = obj.quality === undefined ? 0.9 : obj.quality;
    if (typeof quality !== 'number' || !Number.isFinite(quality) || quality < 0.1 || quality > 1) {
      throw new AgentToolError('invalid-input', 'quality 必须是 0.1 到 1 之间的有限数字');
    }
    if (obj.skipHidden !== undefined && typeof obj.skipHidden !== 'boolean') {
      throw new AgentToolError('invalid-input', 'skipHidden 必须是布尔值');
    }
    if (obj.showComments !== undefined && typeof obj.showComments !== 'boolean') {
      throw new AgentToolError('invalid-input', 'showComments 必须是布尔值');
    }
    if (obj.download !== undefined && typeof obj.download !== 'boolean') {
      throw new AgentToolError('invalid-input', 'download 必须是布尔值');
    }
    const shouldDownload = singlePage ? obj.download !== false : true;
    const snapshot = current(signal);
    if (runtime.files.busy) throw new AgentToolError('document-busy', '当前文稿正在完成文件任务');
    const stem = snapshot.name.replace(/\.(pptx?|potx?|ppsx?)$/i, '') || 'presentation';

    return runtime.files.withDocumentTask(snapshot.session, async () => {
      await waitForFonts(signal);
      current(signal);
      const version = revision;
      const presentation = snapshot.session.toPresentation();
      const showComments = obj.showComments === true;
      const skipHidden = obj.skipHidden !== false;

      if (singlePage) {
        const slideNumber = obj.slideNumber as number;
        if (slideNumber > presentation.slides.length) {
          throw new AgentToolError('target-not-found', `找不到页码：${slideNumber}`, null, null, slideNumber);
        }
        const slide = presentation.slides[slideNumber - 1];
        const fonts = await import('./export-fonts').then(({ exportFontOptions }) => exportFontOptions([slide]));
        active(signal);

        if (format === 'svg') {
          const data = await slideToSvgFile(presentation, slide, undefined, {
            showComments,
            ...(fonts ? { fonts } : {}),
          });
          current(signal);
          if (revision !== version) throw new AgentToolError('document-changed', '文稿在导出期间已变化，请重新调用工具');
          const bytes = new TextEncoder().encode(data);
          if (shouldDownload) {
            const fileName = safeFileName(obj.fileName, `${stem}-slide-${slideNumber}.svg`, '.svg');
            download(new Blob([bytes], { type: 'image/svg+xml;charset=utf-8' }), fileName);
            return { ok: true, value: { format, slideNumber, fileName, bytes: bytes.byteLength, downloaded: true } };
          }
          return { ok: true, value: { format, slideNumber, data, bytes: bytes.byteLength, downloaded: false } };
        }

        let blob: Blob;
        if (format === 'png') {
          blob = await slideToPng(presentation, slide, scale, {
            strictResources: true,
            showComments,
            ...(fonts ? { fonts } : {}),
          });
        } else {
          const { slideToJpeg } = await import('@web-ppt/core/jpeg');
          blob = await slideToJpeg(presentation, slide, scale, {
            quality,
            showComments,
            signal,
            ...(fonts ? { fonts } : {}),
          });
        }
        current(signal);
        if (revision !== version) throw new AgentToolError('document-changed', '文稿在导出期间已变化，请重新调用工具');
        const raw = new Uint8Array(await blob.arrayBuffer());
        const ext = format === 'png' ? '.png' : '.jpg';
        if (shouldDownload) {
          const fileName = safeFileName(obj.fileName, `${stem}-slide-${slideNumber}${ext}`, ext);
          download(blob, fileName);
          return { ok: true, value: { format, slideNumber, fileName, bytes: raw.byteLength, downloaded: true } };
        }
        return { ok: true, value: { format, slideNumber, data: encodeBase64(raw), bytes: raw.byteLength, downloaded: false } };
      }

      let blob: Blob;
      let ext: string;
      if (format === 'html') {
        const printable = skipHidden ? { ...presentation, slides: presentation.slides.filter((s) => !s.hidden) } : presentation;
        const fonts = await import('./export-fonts').then(({ exportFontOptions }) => exportFontOptions(printable.slides));
        const html = await presentationToPrintableHtml(printable, {
          showComments,
          ...(fonts ? { fonts } : {}),
        });
        blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        ext = '.html';
      } else if (format === 'pdf') {
        const { presentationToPdf } = await import('@web-ppt/core/pdf');
        blob = await presentationToPdf(presentation, { scale, skipHidden, showComments, signal, title: snapshot.name });
        ext = '.pdf';
      } else if (format === 'jpegZip') {
        const { presentationToJpegZip } = await import('@web-ppt/core/jpeg');
        blob = await presentationToJpegZip(presentation, { scale, quality, skipHidden, showComments, signal });
        ext = '.zip';
      } else {
        const { presentationToImageZip } = await import('@web-ppt/core/image-zip');
        blob = await presentationToImageZip(presentation, { scale, skipHidden, showComments });
        ext = '.zip';
      }
      current(signal);
      if (revision !== version) throw new AgentToolError('document-changed', '文稿在导出期间已变化，请重新调用工具');
      const fileName = safeFileName(obj.fileName, `${stem}${ext}`, ext);
      download(blob, fileName);
      return {
        ok: true,
        value: {
          format,
          fileName,
          bytes: blob.size,
          slideCount: presentation.slides.length,
          downloaded: true,
        },
      };
    });
  };

  const execute = async (name: EditorWebMcpToolName, input: unknown, signal: AbortSignal): Promise<unknown> => {
    if (name === 'info') {
      assertEmptyObject(input ?? {}, 'ppt_info');
      const snapshot = current(signal);
      if (runtime.files.busy) throw new AgentToolError('document-busy', '当前文稿正在完成文件任务');
      const version = revision;
      const presentation = snapshot.session.toPresentation();
      const value = collectPresentationInfo(snapshot.session, presentation, snapshot);
      current(signal);
      if (revision !== version) throw new AgentToolError('document-changed', '文稿在读取期间已变化，请重新调用工具');
      return { ok: true, value };
    }
    if (name === 'a11y') {
      const snapshot = current(signal);
      if (runtime.files.busy) throw new AgentToolError('document-busy', '当前文稿正在完成文件任务');
      const version = revision;
      const report = auditAccessibility(snapshot.session.editor.doc, input ?? {});
      current(signal);
      if (revision !== version) throw new AgentToolError('document-changed', '文稿在读取期间已变化，请重新调用工具');
      return { ok: true, value: report };
    }
    if (name === 'fill') return runFill(input, signal);
    if (name === 'export') return runExport(input, signal);

    const writing = name === 'edit' || name === 'undo' || name === 'redo' || name === 'save';
    const snapshot = current(signal, writing);
    const { session } = snapshot;
    if (runtime.files.busy) throw new AgentToolError('document-busy', '当前文稿正在完成文件任务');
    if (name === 'save') {
      assertEmptyObject(input, 'ppt_save');
      const fileName = `${snapshot.name.replace(/\.(pptx?|potx?|ppsx?)$/i, '')}-edited.pptx`;
      return runtime.files.withDocumentTask(session, async () => {
        current(signal);
        const prepared = await prepareFileSave(session);
        try {
          current(signal);
          if (prepared.changed) throw new AgentToolError('document-changed', '文稿在生成期间已变化，请重新保存');
          download(
            new Blob([new Uint8Array(prepared.bytes)], {
              type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            }),
            fileName,
          );
          prepared.confirm();
          await runtime.recovery.flush(session);
          return { ok: true, value: { fileName, bytes: prepared.bytes.byteLength } };
        } finally {
          prepared.release();
        }
      });
    }
    if (name === 'edit' || name === 'undo' || name === 'redo' || name === 'lint' || name === 'render') {
      await waitForFonts(signal);
      current(signal, writing);
    }
    const presentation = session.toPresentation();
    const agent = new AgentSession(session.editor, {
      measureText,
      presentation,
      lint: {
        signal,
        measureText,
        resolveContrast: createSvgContrastSampler({ rasterize: pixels, embeddedFonts: presentation.embeddedFonts }),
        resolveImageMetadata: (context) => (context.element.kind === 'image' ? imageSize(context.element.src, signal) : undefined),
      },
      rasterize: async () => {
        const render = input as AgentRenderInput;
        const slide = presentation.slides[render.slideNumber - 1];
        const fonts = await import('./export-fonts').then(({ exportFontOptions }) => exportFontOptions([slide]));
        const blob = await slideToPng(presentation, slide, render.scale, {
          strictResources: true,
          ...(fonts ? { fonts } : {}),
        });
        active(signal);
        return new Uint8Array(await blob.arrayBuffer());
      },
    });
    const call = () => agent.call(name, input as never);
    if (writing) {
      const task = call();
      const committedRevision = revision;
      const result = await task;
      if (result.ok && (signal.aborted || revision !== committedRevision)) {
        const value = result.value as AgentMutationResult;
        return {
          ok: true,
          value: {
            ...value,
            lint: {
              status: 'failed',
              slideNumbers: value.lint.slideNumbers,
              reason: signal.aborted ? 'aborted' : 'document-changed',
              message: '命令已提交；提交后的布局观察因取消或后续编辑而失效',
            },
          },
        };
      }
      return result;
    }
    const read = async () => {
      current(signal);
      const version = revision;
      let result = await call();
      if (result.ok && name === 'render' && (input as AgentRenderInput).format === 'svg') {
        const render = input as AgentRenderInput;
        const slide = presentation.slides[render.slideNumber - 1];
        // 使用既有资源内联路径，返回值不依赖当前文稿的 blob URL。
        const fonts = await import('./export-fonts').then(({ exportFontOptions }) => exportFontOptions([slide]));
        const data = await slideToSvgFile(presentation, slide, undefined, fonts ? { fonts } : {});
        result = { ok: true, value: { slideNumber: render.slideNumber, format: 'svg', data } };
      }
      current(signal);
      if (revision !== version) throw new AgentToolError('document-changed', '文稿在读取期间已变化，请重新调用工具');
      return result;
    };
    return name === 'lint' || name === 'render' ? runtime.files.withDocumentTask(session, read) : read();
  };

  return {
    execute,
    dispose() {
      unsubscribe?.();
      unsubscribe = undefined;
      trackedSession = null;
    },
  };
}

/** 工具借用文稿的 Editor；注册和调用结束前，文稿资源必须继续由其原作用域持有。 */
export const editorWebMcpPlugin = {
  name: 'editor-document-webmcp',
  inject: ['editorHost', 'editorDocument', 'editorFiles', 'editorRecovery'],
  async apply(ctx: Context, config: { signal?: AbortSignal } = {}) {
    const resolved = resolveModelContext();
    if (!resolved) return;
    const { context: modelContext } = resolved;
    const documentScope = ctx.editorDocument;
    const { session } = documentScope;
    const lifetime = new AbortController();
    const cancel = () => lifetime.abort();
    config.signal?.addEventListener('abort', cancel, { once: true });
    if (config.signal?.aborted) lifetime.abort();
    let closed = false;
    const registeredNames: string[] = [];
    const unregisterAll = () => {
      if (typeof modelContext.unregisterTool !== 'function' || !registeredNames.length) return;
      for (const name of registeredNames.splice(0)) {
        try {
          void Promise.resolve(modelContext.unregisterTool(name)).catch(() => {});
        } catch {
          // 工具可能已由 AbortSignal 注销，清理保持幂等。
        }
      }
    };
    const stop = () => {
      closed = true;
      lifetime.abort();
      unregisterAll();
    };
    documentScope.stopAgentTools = stop;
    let pending: Promise<void> = Promise.resolve();
    const executor = createEditorAgentExecutor({
      files: ctx.editorFiles,
      recovery: ctx.editorRecovery,
      snapshot: () => ctx.editorHost.tools?.snapshot(),
      expectedSession: session,
      isClosed: () => closed,
    });

    ctx.effect(() => () => {
      stop();
      if (documentScope.stopAgentTools === stop) delete documentScope.stopAgentTools;
      config.signal?.removeEventListener('abort', cancel);
      executor.dispose();
      return pending;
    });

    try {
      for (const tool of listEditorAgentToolDescriptors()) {
        active(lifetime.signal);
        await modelContext.registerTool(
          {
            name: tool.mcpName,
            description: tool.description,
            inputSchema: tool.inputSchema,
            execute(input, options = {}) {
              const request = new AbortController();
              const abort = () => request.abort();
              lifetime.signal.addEventListener('abort', abort, { once: true });
              options.signal?.addEventListener('abort', abort, { once: true });
              if (lifetime.signal.aborted || options.signal?.aborted) request.abort();
              const task = pending
                .then(() => executor.execute(tool.name, input, request.signal))
                .catch(failure)
                .finally(() => {
                  lifetime.signal.removeEventListener('abort', abort);
                  options.signal?.removeEventListener('abort', abort);
                });
              pending = task.then(() => {});
              return task;
            },
          },
          { signal: lifetime.signal },
        );
        registeredNames.push(tool.mcpName);
      }
    } catch (error) {
      const cancelled = lifetime.signal.aborted;
      stop();
      await pending;
      if (!cancelled) throw error;
    }
  },
};
