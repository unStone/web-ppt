import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { autoStartGroups, groupSteps, parse, playbackHidden, staticHidden } from '@web-ppt/core';
import type { Presentation, Slide, TextMeasure } from '@web-ppt/core';
import { renderSlidePngInNode, renderSlideSvgInNode } from '@web-ppt/core/node';
import type { NodeRasterizer } from '@web-ppt/core/node';
import { createDoc, disposeDoc, sourceAsset, toSlide } from '@web-ppt/edit-core';
import type { EditDoc, SlideId } from '@web-ppt/edit-core';
import { animationPresets } from '@web-ppt/edit-core/animations';
import { registerCommentEditing } from '@web-ppt/edit-core/comments';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import { atomicWrite, localPath } from '../files';
import { AgentMcpError } from '../types';

export type ExportFormat = 'pptx' | 'svg' | 'png' | 'standalone-html';

export type ExportSource = EditDoc | Uint8Array;

export interface ExportDeckOptions {
  readonly format: ExportFormat;
  /** 默认导出全部页；支持 1 基单页码或页码数组。 */
  readonly slides?: 'all' | number | readonly number[];
  readonly skipHidden?: boolean;
  /**
   * 有动画的页按点击步展开为静帧；默认 false。
   * 外部已展开步骤后的 EditDoc（如 expandSlideAnimationSteps 产物）直接传入即可，保持默认 false 逐页导出。
   */
  readonly expandSteps?: boolean;
  readonly measureText?: TextMeasure;
  readonly rasterize?: NodeRasterizer;
  readonly scale?: number;
  readonly showComments?: boolean;
  /** standalone-html 是否输出演讲者备注，默认 true。 */
  readonly includeNotes?: boolean;
  readonly title?: string;
  /** standalone-html 是否附带离线翻页与打印控制栏，默认 true。 */
  readonly interactive?: boolean;
  /** 单文件输出路径（pptx / standalone-html / 单页 svg 或 png）。 */
  readonly outPath?: string;
  /** 多页输出目录（全页或选定多页的 svg / png）。 */
  readonly outDir?: string;
}

export interface ExportPptxResult {
  readonly format: 'pptx';
  readonly bytes: Uint8Array;
  readonly slideCount: number;
  readonly path?: string;
}

export interface ExportSvgPage {
  readonly slideNumber: number;
  readonly slideId: SlideId;
  readonly stepIndex?: number;
  readonly svg: string;
  readonly notes?: string;
  readonly path?: string;
}

export interface ExportSvgResult {
  readonly format: 'svg';
  readonly pages: readonly ExportSvgPage[];
}

export interface ExportPngPage {
  readonly slideNumber: number;
  readonly slideId: SlideId;
  readonly stepIndex?: number;
  readonly bytes: Uint8Array;
  readonly path?: string;
}

export interface ExportPngResult {
  readonly format: 'png';
  readonly pages: readonly ExportPngPage[];
}

export interface ExportStandaloneHtmlResult {
  readonly format: 'standalone-html';
  readonly html: string;
  readonly bytes: Uint8Array;
  readonly slideCount: number;
  readonly pageCount: number;
  readonly path?: string;
}

export type ExportDeckResult = ExportPptxResult | ExportSvgResult | ExportPngResult | ExportStandaloneHtmlResult;

interface RenderJob {
  readonly slideNumber: number;
  readonly slideId: SlideId;
  readonly slide: Slide;
  readonly stepIndex?: number;
  readonly hiddenElements: readonly number[];
}

function escapeHtml(value: string): string {
  return value.split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;').split("'").join('&#39;');
}

function decodeXmlEntityUrl(value: string): string {
  return value.split('&amp;').join('&').split('&quot;').join('"').split('&apos;').join("'");
}

/**
 * Node 22 下 parse 会为媒体创建 `blob:nodedata:...` URL；独立 SVG、resvg 与离线 HTML
 * 无法访问该内存句柄，因此导出前必须用 doc 保留的源资产内联成自包含 data URI。
 */
function inlineDocBlobUrls(svg: string, doc: EditDoc): string {
  if (!svg.includes('blob:')) return svg;
  const replacements = new Map<string, string>();
  const recordUrl = (rawAttr: string): void => {
    if (replacements.has(rawAttr)) return;
    const decoded = decodeXmlEntityUrl(rawAttr);
    const asset = sourceAsset(doc, decoded);
    if (!asset) return;
    const dataUri = `data:${asset.mime};base64,${Buffer.from(asset.bytes.buffer, asset.bytes.byteOffset, asset.bytes.byteLength).toString('base64')}`;
    replacements.set(rawAttr, dataUri);
  };

  for (const match of svg.matchAll(/<image\b[^>]*\bhref="(blob:[^"]+)"/g)) {
    recordUrl(match[1]);
  }
  for (const match of svg.matchAll(/@font-face\{[^}]*\bsrc:url\((?:'(blob:[^']+)'|"(blob:[^"]+)"|(blob:[^)\s]+))\)/g)) {
    const found = match[1] ?? match[2] ?? match[3];
    if (found) recordUrl(found);
  }
  if (!replacements.size) return svg;
  let output = svg;
  for (const [from, to] of replacements) {
    output = output.split(from).join(to);
  }
  return output;
}

function resolveSlideNumbers(totalSlides: number, selection: ExportDeckOptions['slides']): number[] {
  if (selection === undefined || selection === 'all') {
    return Array.from({ length: totalSlides }, (_, index) => index + 1);
  }
  const raw = typeof selection === 'number' ? [selection] : [...selection];
  if (!raw.length) {
    throw new AgentMcpError('invalid-input', 'slides 列表不能为空');
  }
  const result: number[] = [];
  for (const page of raw) {
    if (!Number.isInteger(page) || page < 1 || page > totalSlides) {
      throw new AgentMcpError('target-not-found', `页码越界：${page}（总页数 ${totalSlides}）`);
    }
    result.push(page);
  }
  return result;
}

function buildRenderJobs(doc: EditDoc, presentation: Presentation, options: ExportDeckOptions): RenderJob[] {
  const slideNumbers = resolveSlideNumbers(doc.slideOrder.length, options.slides);
  const jobs: RenderJob[] = [];
  for (const slideNumber of slideNumbers) {
    const slideId = doc.slideOrder[slideNumber - 1];
    const slide = presentation.slides[slideNumber - 1];
    if (options.skipHidden && slide.hidden) continue;
    if (!options.expandSteps) {
      jobs.push({
        slideNumber,
        slideId,
        slide,
        hiddenElements: [...staticHidden(slide)],
      });
      continue;
    }
    const groups = groupSteps(slide.animations);
    if (!groups.length) {
      jobs.push({
        slideNumber,
        slideId,
        slide,
        stepIndex: 0,
        hiddenElements: [...playbackHidden(slide, 0)],
      });
      continue;
    }
    const startStep = autoStartGroups(groups);
    for (let step = startStep; step <= groups.length; step++) {
      jobs.push({
        slideNumber,
        slideId,
        slide,
        stepIndex: step,
        hiddenElements: [...playbackHidden(slide, step)],
      });
    }
  }
  return jobs;
}

function pageFilename(job: RenderJob, extension: 'svg' | 'png'): string {
  const slidePad = String(job.slideNumber).padStart(3, '0');
  if (job.stepIndex !== undefined) {
    const stepPad = String(job.stepIndex).padStart(2, '0');
    return `slide-${slidePad}-step-${stepPad}.${extension}`;
  }
  return `slide-${slidePad}.${extension}`;
}

function buildStandaloneHtmlDocument(
  pres: Presentation,
  pages: readonly ExportSvgPage[],
  options: {
    readonly title: string;
    readonly includeNotes: boolean;
    readonly showComments: boolean;
    readonly interactive: boolean;
  },
): string {
  const width = Math.round(pres.width);
  const height = Math.round(pres.height);
  const toolbar = options.interactive
    ? '<header class="toolbar" role="toolbar" aria-label="Presentation controls">'
      + `<div class="toolbar-title">${escapeHtml(options.title)}</div>`
      + '<div class="toolbar-actions">'
      + '<span id="slide-counter" class="counter"></span>'
      + '<button type="button" id="btn-prev" aria-label="Previous slide">Prev</button>'
      + '<button type="button" id="btn-next" aria-label="Next slide">Next</button>'
      + (options.includeNotes ? '<button type="button" id="btn-notes">Toggle Notes</button>' : '')
      + '<button type="button" id="btn-print">Print / PDF</button>'
      + '</div></header>'
    : '';

  const sections = pages
    .map((page, index) => {
      const label = page.stepIndex !== undefined ? `Slide ${page.slideNumber} · Step ${page.stepIndex}` : `Slide ${page.slideNumber}`;
      const notesBlock =
        options.includeNotes && page.notes && page.notes.trim().length > 0
          ? `<aside class="slide-notes" data-slide-notes="${page.slideNumber}"><h3>${escapeHtml(label)} Notes</h3><p>${escapeHtml(page.notes)}</p></aside>`
          : '';
      return `<section class="slide-page" data-page-index="${index}" data-slide-number="${page.slideNumber}"${
        page.stepIndex !== undefined ? ` data-step-index="${page.stepIndex}"` : ''
      }><div class="slide-frame">${page.svg}</div>${notesBlock}</section>`;
    })
    .join('\n');

  const exportedSlideNumbers: number[] = [];
  const seenSlideNumbers = new Set<number>();
  for (const page of pages) {
    if (seenSlideNumbers.has(page.slideNumber)) continue;
    seenSlideNumbers.add(page.slideNumber);
    exportedSlideNumbers.push(page.slideNumber);
  }

  const commentsAppendix = options.showComments
    ? exportedSlideNumbers
        .map((slideNumber) => {
          const slide = pres.slides[slideNumber - 1];
          if (!slide?.comments?.length) return '';
          const items = slide.comments
            .map(
              (comment, idx) =>
                `<li value="${escapeHtml(String(comment.idx ?? idx + 1))}"><strong>${escapeHtml(comment.author)}</strong>`
                + (comment.date ? `<time> · ${escapeHtml(comment.date)}</time>` : '')
                + `<p>${escapeHtml(comment.text)}</p></li>`,
            )
            .join('');
          return `<section class="comments-appendix" data-comments-slide="${slideNumber}"><h2>Slide ${slideNumber} Comments</h2><ol>${items}</ol></section>`;
        })
        .filter(Boolean)
        .join('\n')
    : '';

  const script = options.interactive
    ? `<script>(function(){
var pages=Array.prototype.slice.call(document.querySelectorAll('.slide-page'));
var counter=document.getElementById('slide-counter');
var current=0;
function update(){
  if(counter)counter.textContent=(pages.length?(current+1):0)+' / '+pages.length;
}
function go(index){
  if(!pages.length)return;
  current=Math.max(0,Math.min(pages.length-1,index));
  pages[current].scrollIntoView({behavior:'smooth',block:'start'});
  update();
}
var prev=document.getElementById('btn-prev');
var next=document.getElementById('btn-next');
var notes=document.getElementById('btn-notes');
var printBtn=document.getElementById('btn-print');
if(prev)prev.addEventListener('click',function(){go(current-1);});
if(next)next.addEventListener('click',function(){go(current+1);});
if(notes)notes.addEventListener('click',function(){document.body.classList.toggle('hide-notes');});
if(printBtn)printBtn.addEventListener('click',function(){window.print();});
document.addEventListener('keydown',function(e){
  if(e.key==='ArrowRight'||e.key==='PageDown')go(current+1);
  else if(e.key==='ArrowLeft'||e.key==='PageUp')go(current-1);
});
update();
})();</script>`
    : '';

  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(options.title)}</title>`,
    '<style>',
    `@page{size:${width}px ${height}px;margin:0}`,
    '*{box-sizing:border-box}',
    'html,body{margin:0;padding:0;background:#111318;color:#eef1f6;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}',
    '.toolbar{position:sticky;top:0;z-index:10;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 18px;background:rgba(17,19,24,.94);border-bottom:1px solid rgba(255,255,255,.1)}',
    '.toolbar-title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.toolbar-actions{display:flex;align-items:center;gap:8px}',
    '.toolbar button{background:#232836;color:#eef1f6;border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:5px 10px;cursor:pointer;font-size:13px}',
    '.toolbar button:hover{background:#2e3547}',
    '.counter{font-variant-numeric:tabular-nums;color:#a9b3c7;margin-right:4px}',
    'main{max-width:1280px;margin:0 auto;padding:24px 16px 48px;display:flex;flex-direction:column;gap:24px}',
    '.slide-page{background:#191d26;border:1px solid rgba(255,255,255,.08);border-radius:10px;overflow:hidden;box-shadow:0 8px 24px rgba(0,0,0,.35)}',
    `.slide-frame{width:100%;aspect-ratio:${width}/${height};background:#fff;display:flex;align-items:center;justify-content:center}`,
    '.slide-frame svg{width:100%;height:100%;display:block}',
    '.slide-notes{padding:14px 18px;border-top:1px solid rgba(255,255,255,.08);background:#151820;color:#d6dce8}',
    '.slide-notes h3{margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#8f9ab0}',
    '.slide-notes p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}',
    'body.hide-notes .slide-notes{display:none}',
    '.comments-appendix{background:#fff;color:#111;padding:24px 28px;border-radius:10px}',
    '.comments-appendix p{white-space:pre-wrap;overflow-wrap:anywhere}',
    '@media print{',
    '  html,body{background:#fff;color:#111}',
    '  .toolbar{display:none !important}',
    '  main{max-width:none;padding:0;gap:0}',
    '  .slide-page{border:none;border-radius:0;box-shadow:none;background:#fff;page-break-after:always;break-after:page}',
    '  .slide-frame{width:100vw;height:100vh}',
    '  .slide-notes{border-top:1px solid #d0d7de;background:#fff;color:#111;page-break-before:avoid}',
    '  .comments-appendix{page-break-before:always;break-before:page;border-radius:0}',
    '}',
    '</style>',
    '</head>',
    '<body>',
    toolbar,
    '<main>',
    sections,
    commentsAppendix,
    '</main>',
    script,
    '</body>',
    '</html>',
  ].join('\n');
}

function ensureExportEditExtensions(): void {
  registerCommentEditing();
  // 引用导出符号确保独立 CLI/导出进程始终注册动画扩展，防止保存或投影丢失扩展时间线。
  if (animationPresets.length < 0) throw new Error('动画扩展未就绪');
}

function projectDocToPresentation(doc: EditDoc): Presentation {
  ensureExportEditExtensions();
  return {
    width: doc.meta.width,
    height: doc.meta.height,
    source: doc.meta.source,
    slides: doc.slideOrder.map((slideId) => toSlide(doc, slideId)),
  };
}

/**
 * CLI 统一多格式导出入口：支持 pptx / svg / png / standalone-html，
 * 既可接收原始 .pptx 字节，也可直接接收外部构造或按动画步骤展开后的 EditDoc。
 */
export async function exportDeckFormats(source: ExportSource, options: ExportDeckOptions): Promise<ExportDeckResult> {
  ensureExportEditExtensions();
  const ownsDoc = source instanceof Uint8Array;
  let doc: EditDoc;
  if (ownsDoc) {
    const pres = await parse(source, { edit: true, keepPackage: true, lazy: false });
    try {
      doc = createDoc(pres, { idPrefix: 'export-' });
    } catch (error) {
      pres.dispose?.();
      throw error;
    }
  } else {
    doc = source;
  }

  try {
    if (options.format === 'pptx') {
      const serialized = await serializeEditDoc(doc);
      if (serialized.package !== doc.package) disposeOpcPackage(serialized.package);
      if (options.outPath !== undefined) {
        const dest = localPath(options.outPath);
        await mkdir(dirname(dest), { recursive: true });
        await atomicWrite(dest, serialized.bytes);
        return {
          format: 'pptx',
          bytes: serialized.bytes,
          slideCount: doc.slideOrder.length,
          path: dest,
        };
      }
      return {
        format: 'pptx',
        bytes: serialized.bytes,
        slideCount: doc.slideOrder.length,
      };
    }

    const presentation = projectDocToPresentation(doc);
    const jobs = buildRenderJobs(doc, presentation, options);

    if (options.format === 'svg') {
      const pages: ExportSvgPage[] = [];
      const destDir = options.outDir !== undefined ? localPath(options.outDir) : undefined;
      if (destDir) await mkdir(destDir, { recursive: true });
      const singleOut = options.outPath !== undefined ? localPath(options.outPath) : undefined;
      if (singleOut && jobs.length > 1) {
        throw new AgentMcpError('invalid-input', `导出多页 SVG（${jobs.length} 页）请使用 outDir 而非单一 outPath`);
      }

      for (const job of jobs) {
        const rawSvg = renderSlideSvgInNode(presentation, job.slide, {
          measureText: options.measureText!,
          hiddenElements: job.hiddenElements,
          showComments: options.showComments,
        });
        const svg = inlineDocBlobUrls(rawSvg, doc);
        let writtenPath: string | undefined;
        if (singleOut) {
          await mkdir(dirname(singleOut), { recursive: true });
          await atomicWrite(singleOut, new TextEncoder().encode(svg));
          writtenPath = singleOut;
        } else if (destDir) {
          writtenPath = join(destDir, pageFilename(job, 'svg'));
          await atomicWrite(writtenPath, new TextEncoder().encode(svg));
        }
        pages.push({
          slideNumber: job.slideNumber,
          slideId: job.slideId,
          ...(job.stepIndex !== undefined ? { stepIndex: job.stepIndex } : {}),
          svg,
          ...(job.slide.notes !== undefined ? { notes: job.slide.notes } : {}),
          ...(writtenPath !== undefined ? { path: writtenPath } : {}),
        });
      }
      return { format: 'svg', pages };
    }

    if (options.format === 'png') {
      const pages: ExportPngPage[] = [];
      const destDir = options.outDir !== undefined ? localPath(options.outDir) : undefined;
      if (destDir) await mkdir(destDir, { recursive: true });
      const singleOut = options.outPath !== undefined ? localPath(options.outPath) : undefined;
      if (singleOut && jobs.length > 1) {
        throw new AgentMcpError('invalid-input', `导出多页 PNG（${jobs.length} 页）请使用 outDir 而非单一 outPath`);
      }

      const wrappedRasterize: NodeRasterizer | undefined =
        typeof options.rasterize === 'function' ? (svg, size) => options.rasterize!(inlineDocBlobUrls(svg, doc), size) : undefined;

      for (const job of jobs) {
        const bytes = await renderSlidePngInNode(presentation, job.slide, {
          measureText: options.measureText!,
          rasterize: wrappedRasterize!,
          scale: options.scale,
          hiddenElements: job.hiddenElements,
          showComments: options.showComments,
        });
        let writtenPath: string | undefined;
        if (singleOut) {
          await mkdir(dirname(singleOut), { recursive: true });
          await atomicWrite(singleOut, bytes);
          writtenPath = singleOut;
        } else if (destDir) {
          writtenPath = join(destDir, pageFilename(job, 'png'));
          await atomicWrite(writtenPath, bytes);
        }
        pages.push({
          slideNumber: job.slideNumber,
          slideId: job.slideId,
          ...(job.stepIndex !== undefined ? { stepIndex: job.stepIndex } : {}),
          bytes,
          ...(writtenPath !== undefined ? { path: writtenPath } : {}),
        });
      }
      return { format: 'png', pages };
    }

    if (options.format === 'standalone-html') {
      const svgPages: ExportSvgPage[] = [];
      for (const job of jobs) {
        const rawSvg = renderSlideSvgInNode(presentation, job.slide, {
          measureText: options.measureText!,
          hiddenElements: job.hiddenElements,
          showComments: options.showComments,
        });
        svgPages.push({
          slideNumber: job.slideNumber,
          slideId: job.slideId,
          ...(job.stepIndex !== undefined ? { stepIndex: job.stepIndex } : {}),
          svg: inlineDocBlobUrls(rawSvg, doc),
          ...(job.slide.notes !== undefined ? { notes: job.slide.notes } : {}),
        });
      }
      const html = buildStandaloneHtmlDocument(presentation, svgPages, {
        title: options.title ?? 'Web-PPT Presentation',
        includeNotes: options.includeNotes ?? true,
        showComments: options.showComments ?? false,
        interactive: options.interactive ?? true,
      });
      const bytes = new TextEncoder().encode(html);
      let writtenPath: string | undefined;
      if (options.outPath !== undefined) {
        writtenPath = localPath(options.outPath);
        await mkdir(dirname(writtenPath), { recursive: true });
        await atomicWrite(writtenPath, bytes);
      }
      return {
        format: 'standalone-html',
        html,
        bytes,
        slideCount: doc.slideOrder.length,
        pageCount: svgPages.length,
        ...(writtenPath !== undefined ? { path: writtenPath } : {}),
      };
    }

    throw new AgentMcpError('invalid-input', `不支持的导出格式：${String(options.format)}`);
  } finally {
    if (ownsDoc) disposeDoc(doc);
  }
}
