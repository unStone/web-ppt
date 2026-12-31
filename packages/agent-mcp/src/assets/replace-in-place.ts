import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { readImageMetadata } from '@web-ppt/core';
import type { TextBody } from '@web-ppt/core';
import {
  detectImageMime,
  effectiveElement,
  MAX_REPLACE_IMAGE_BYTES,
  querySlideAnimations,
  slideOfElement,
  writableLayerSiblingIds,
} from '@web-ppt/edit-core';
import type {
  Command,
  EditAnimationStep,
  EditDoc,
  Editor,
  ElementId,
  ImageCrop,
  SlideId,
  TableCellAddress,
  TextEditOp,
  TextPosition,
} from '@web-ppt/edit-core';
import { createAnimationEditor } from '@web-ppt/edit-core/animations';
import type { GalleryStep } from '@web-ppt/edit-core/animations';
import { localPath } from '../files';
import { AgentMcpError } from '../types';
import { getBuiltinIcon } from './icon-library';
import { buildSvgCreateCommands, buildSvgUpdateCommands, fitRectToAspect, parseSvgToCustomGeometry } from './svg-geometry';
import type { RectBox } from './svg-geometry';

type RasterMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export type AssetSource =
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly color?: string;
      readonly strokeColor?: string;
      readonly strokeWidth?: number;
    }
  | {
      readonly kind: 'icon';
      readonly name: string;
      readonly color?: string;
      readonly strokeColor?: string;
      readonly strokeWidth?: number;
    }
  | {
      readonly kind: 'svg';
      readonly svg: string;
      readonly color?: string;
      readonly strokeColor?: string;
      readonly strokeWidth?: number;
    };

export interface ReplaceAssetInPlaceInput {
  readonly elementId: ElementId;
  readonly source: AssetSource;
  readonly fit?: 'contain' | 'cover';
  /** 可选覆盖目标元素语义名；省略时保持原名称不变。 */
  readonly name?: string;
}

export interface ReplaceAssetInPlaceResult {
  readonly elementId: ElementId;
  readonly previousElementId: ElementId;
  readonly slideId: SlideId;
  readonly mode: 'image-in-place' | 'vector-in-place' | 'image-to-vector' | 'vector-to-image';
  readonly preservedId: boolean;
  readonly bounds: RectBox;
  readonly zIndex: number;
  readonly animationsRemapped: number;
  readonly sourceKind: 'raster' | 'svg';
}

export interface ReplaceTextInPlaceInput {
  readonly elementId: ElementId;
  readonly text?: string;
  readonly paragraphs?: readonly string[];
  readonly paragraphIndex?: number;
  readonly cell?: TableCellAddress;
  /** 默认 true：精准改字并保留原段落与文字样式。 */
  readonly preserveStyle?: boolean;
  /** true / 'shape' 启用文字形状自适应（FitTextShape）；'normal' 启用框内缩字防溢出。 */
  readonly autoFit?: boolean | 'normal' | 'shape';
}

export interface ReplaceTextInPlaceResult {
  readonly elementId: ElementId;
  readonly slideId: SlideId;
  readonly paragraphCount: number;
  readonly text: string;
  readonly fitted: boolean;
}

export interface LocalAssetEntry {
  readonly kind: 'raster' | 'svg';
  readonly mime: RasterMime | 'image/svg+xml';
  readonly name: string;
  readonly path: string;
  readonly relativePath: string;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
  readonly pathCount?: number;
}

export interface ScanLocalAssetsOptions {
  readonly recursive?: boolean;
  readonly maxFiles?: number;
}

export interface ScanLocalAssetsResult {
  readonly directory: string;
  readonly total: number;
  readonly assets: readonly LocalAssetEntry[];
}

type ResolvedSource =
  | {
      readonly kind: 'raster';
      readonly bytes: Uint8Array;
      readonly mime: RasterMime;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: 'svg';
      readonly svg: string;
      readonly color?: string;
      readonly strokeColor?: string;
      readonly strokeWidth?: number;
    };

function looksLikeSvg(bytes: Uint8Array): string | null {
  if (!bytes.length) return null;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const head = text
    .replace(/^\uFEFF/, '')
    .trimStart()
    .slice(0, 1024);
  if (/<svg[\s>]/i.test(head)) return text;
  return null;
}

async function resolveAssetSource(source: AssetSource): Promise<ResolvedSource> {
  if (!source || typeof source !== 'object') {
    throw new AgentMcpError('invalid-input', 'source 必须是对象');
  }
  if (source.kind === 'icon') {
    const icon = getBuiltinIcon(source.name);
    if (!icon) {
      throw new AgentMcpError('icon-not-found', `找不到内置图标：${String(source.name)}`);
    }
    return {
      kind: 'svg',
      svg: icon.svg,
      color: source.color,
      strokeColor: source.strokeColor,
      strokeWidth: source.strokeWidth,
    };
  }
  if (source.kind === 'svg') {
    if (typeof source.svg !== 'string' || !source.svg.trim()) {
      throw new AgentMcpError('invalid-svg', 'source.svg 必须是非空 SVG 字符串');
    }
    return {
      kind: 'svg',
      svg: source.svg,
      color: source.color,
      strokeColor: source.strokeColor,
      strokeWidth: source.strokeWidth,
    };
  }
  if (source.kind === 'file') {
    const resolved = localPath(source.path);
    let raw: Uint8Array;
    try {
      raw = await readFile(resolved);
    } catch (error) {
      throw new AgentMcpError('open-failed', `读取素材文件 ${resolved} 失败：${error instanceof Error ? error.message : String(error)}`);
    }
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    // 按魔数识别图片格式，不依赖文件扩展名
    const mime = detectImageMime(bytes);
    if (mime) {
      const metadata = readImageMetadata(bytes);
      if (
        !metadata
        || !Number.isFinite(metadata.width)
        || !Number.isFinite(metadata.height)
        || metadata.width <= 0
        || metadata.height <= 0
      ) {
        throw new AgentMcpError('invalid-asset', `无法解析图片尺寸元数据：${resolved}`);
      }
      return { kind: 'raster', bytes, mime, width: metadata.width, height: metadata.height };
    }
    const svgText = looksLikeSvg(bytes);
    if (svgText) {
      return {
        kind: 'svg',
        svg: svgText,
        color: source.color,
        strokeColor: source.strokeColor,
        strokeWidth: source.strokeWidth,
      };
    }
    throw new AgentMcpError('unsupported-asset', `文件不是受支持的光栅图片（PNG/JPEG/GIF/WebP）或 SVG：${resolved}`);
  }
  throw new AgentMcpError('invalid-input', `不支持的素材来源类型：${String((source as { kind?: unknown }).kind)}`);
}

function computeCoverCrop(sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number): ImageCrop {
  const sourceRatio = sourceWidth / sourceHeight;
  const targetRatio = targetWidth / targetHeight;
  if (Math.abs(sourceRatio - targetRatio) <= 1e-6) {
    return { l: 0, t: 0, r: 0, b: 0 };
  }
  const horizontal = sourceRatio > targetRatio;
  const total = Math.round((1 - (horizontal ? targetRatio / sourceRatio : sourceRatio / targetRatio)) * 100000);
  if (total >= 100000) {
    throw new AgentMcpError('invalid-asset', 'cover 裁剪比例超出 OOXML 精度上限，无法无失真表示');
  }
  // 与 fill/content.ts 保持一致：避免两边同时向上取整把仅剩的可见区裁空
  const leading = Math.floor(total / 2) / 100000;
  const trailing = (total - Math.floor(total / 2)) / 100000;
  return {
    l: horizontal ? leading : 0,
    r: horizontal ? trailing : 0,
    t: horizontal ? 0 : leading,
    b: horizontal ? 0 : trailing,
  };
}

function hasOwn<T extends object>(obj: T, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

interface CapturedAnimations {
  readonly kind: 'none' | 'extension' | 'legacy';
  readonly extensionSteps?: readonly GalleryStep[];
  readonly legacySteps?: readonly EditAnimationStep[];
}

/** 跨类型替换前先捕获旧元素的全部动画绑定（兼容高级扩展时间线与旧版 animations）。 */
function captureSlideAnimations(editor: Editor, slideId: SlideId, elementId: ElementId): CapturedAnimations {
  const slide = editor.doc.slides[slideId];
  if (!slide) return { kind: 'none' };

  if (slide.ovr.extensions?.animations) {
    const steps = createAnimationEditor(editor).query(slideId);
    const matches = steps.some((step) => step.target === elementId || step.triggerTarget === elementId);
    return matches ? { kind: 'extension', extensionSteps: steps } : { kind: 'none' };
  }

  const legacyState = querySlideAnimations(editor.doc, [slideId]);
  const hasInteractive = (slide.src.interactiveSequences?.length ?? 0) > 0;
  if (!hasInteractive && !legacyState.sourceReadonly && legacyState.value.some((step) => step.target === elementId)) {
    return { kind: 'legacy', legacySteps: legacyState.value };
  }

  // 若页面存在交互触发器或高级来源时间线，通过动画扩展读取并准备重映射
  if (hasInteractive || legacyState.sourceReadonly || (slide.src.animations?.length ?? 0) > 0) {
    try {
      const steps = createAnimationEditor(editor).query(slideId);
      if (steps.some((step) => step.target === elementId || step.triggerTarget === elementId)) {
        return { kind: 'extension', extensionSteps: steps };
      }
    } catch {
      if (legacyState.value.some((step) => step.target === elementId)) {
        return { kind: 'legacy', legacySteps: legacyState.value };
      }
    }
  }
  return { kind: 'none' };
}

function remapCapturedAnimations(
  editor: Editor,
  slideId: SlideId,
  captured: CapturedAnimations,
  oldId: ElementId,
  newId: ElementId,
): number {
  if (captured.kind === 'none') return 0;
  if (captured.kind === 'extension' && captured.extensionSteps) {
    let count = 0;
    const remapped = captured.extensionSteps.map((step): GalleryStep => {
      const targetHit = step.target === oldId;
      const triggerHit = step.triggerTarget === oldId;
      if (targetHit) count++;
      if (triggerHit) count++;
      if (!targetHit && !triggerHit) return step;
      return {
        ...step,
        ...(targetHit ? { target: newId } : {}),
        ...(triggerHit ? { triggerTarget: newId } : {}),
      };
    });
    if (count > 0) createAnimationEditor(editor).set(slideId, remapped);
    return count;
  }
  if (captured.kind === 'legacy' && captured.legacySteps) {
    let count = 0;
    const remapped = captured.legacySteps.map((step): EditAnimationStep => {
      if (step.target !== oldId) return step;
      count++;
      return { ...step, target: newId };
    });
    if (count > 0) editor.exec({ type: 'SetAnimations', slideId, steps: remapped });
    return count;
  }
  return 0;
}

function moveElementToBeforeSibling(editor: Editor, movingId: ElementId, anchorId: ElementId): void {
  const doc = editor.doc;
  const movingRecord = doc.elements[movingId];
  if (!movingRecord) return;
  const siblings = writableLayerSiblingIds(doc, movingRecord);
  const anchorIdx = siblings.indexOf(anchorId);
  const movingIdx = siblings.indexOf(movingId);
  if (anchorIdx < 0 || movingIdx < 0) return;
  // 把新元素退到紧贴旧元素之后的位置，随后删除旧元素即可准确落到原 z-order
  const stepsBack = movingIdx - (anchorIdx + 1);
  if (stepsBack <= 0) return;
  const commands: Command[] = Array.from({ length: stepsBack }, () => ({
    type: 'SetZ',
    id: movingId,
    to: 'backward',
  }));
  editor.exec(...commands);
}

function inheritColorFromShape(doc: EditDoc, elementId: ElementId): { color?: string; strokeColor?: string } {
  const element = effectiveElement(doc, elementId);
  if (element.kind !== 'shape') return {};
  const solidFill = element.fill?.type === 'solid' ? element.fill.color : undefined;
  const strokeColor = element.stroke?.color;
  return {
    color: solidFill ?? strokeColor,
    strokeColor: strokeColor ?? solidFill,
  };
}

/**
 * 原位替换页面上的图片、形状或矢量图标：
 * - 图片→图片：走 ReplaceImage，保原 ID、z-order 与全部动画绑定，按 fit 保持纵横比；
 * - 形状→SVG/Icon：原位更新 CustomGeometry 与填色/描边，严格保原 ID、外框、z-order 与动画绑定；
 * - 图片↔SVG/Icon 跨类型：自动迁移位置/旋转/翻转/名称/z-order 并同步重映射全部动画目标与触发器引用。
 */
export async function replaceAssetInPlace(editor: Editor, input: ReplaceAssetInPlaceInput): Promise<ReplaceAssetInPlaceResult> {
  const doc = editor.doc;
  const record = doc.elements[input.elementId];
  if (!record) {
    throw new AgentMcpError('target-not-found', `找不到待替换元素：${input.elementId}`);
  }
  if (record.meta.editable !== 'full') {
    throw new AgentMcpError('command-rejected', `元素不可完整编辑，无法原位替换：${input.elementId}`);
  }
  if (record.meta.locked) {
    throw new AgentMcpError('command-rejected', `元素已锁定，无法原位替换：${input.elementId}`);
  }
  if (record.src.kind !== 'image' && record.src.kind !== 'shape') {
    throw new AgentMcpError('unsupported-target', `原位替换仅支持图片与形状元素，当前类型为 ${record.src.kind}`);
  }

  const fit = input.fit ?? 'contain';
  if (fit !== 'contain' && fit !== 'cover') {
    throw new AgentMcpError('invalid-input', `fit 必须是 'contain' 或 'cover'，收到：${String(fit)}`);
  }

  const resolved = await resolveAssetSource(input.source);
  const slideId = slideOfElement(doc, input.elementId);
  const effective = effectiveElement(doc, input.elementId);
  const originalBox: RectBox = { x: effective.x, y: effective.y, w: effective.w, h: effective.h };
  const originalName = input.name !== undefined ? input.name : effective.name;
  const originalZIndex = writableLayerSiblingIds(doc, record).indexOf(input.elementId);

  // 1) 图片 → 光栅图片：纯原位 ReplaceImage，零删重建
  if (record.src.kind === 'image' && resolved.kind === 'raster') {
    const commands: Command[] = [{ type: 'ReplaceImage', id: input.elementId, bytes: resolved.bytes, mime: resolved.mime }];
    let finalBox = originalBox;
    if (fit === 'contain') {
      finalBox = fitRectToAspect(originalBox, resolved.width, resolved.height, 'contain');
      commands.push({ type: 'SetCrop', id: input.elementId, crop: { l: 0, t: 0, r: 0, b: 0 } });
      commands.push({
        type: 'SetXfrm',
        id: input.elementId,
        x: finalBox.x,
        y: finalBox.y,
        w: finalBox.w,
        h: finalBox.h,
      });
    } else {
      const crop = computeCoverCrop(resolved.width, resolved.height, originalBox.w, originalBox.h);
      commands.push({ type: 'SetCrop', id: input.elementId, crop });
    }
    if (input.name !== undefined) {
      commands.push({ type: 'SetName', id: input.elementId, name: input.name });
    }
    editor.exec(...commands);
    const updated = effectiveElement(doc, input.elementId);
    return {
      elementId: input.elementId,
      previousElementId: input.elementId,
      slideId,
      mode: 'image-in-place',
      preservedId: true,
      bounds: { x: updated.x, y: updated.y, w: updated.w, h: updated.h },
      zIndex: writableLayerSiblingIds(doc, doc.elements[input.elementId]).indexOf(input.elementId),
      animationsRemapped: 0,
      sourceKind: 'raster',
    };
  }

  // 2) 形状 → SVG/Icon：纯原位更新 CustomGeometry 与配色，严格保原 ID、x/y/w/h、z-order 与动画
  if (record.src.kind === 'shape' && resolved.kind === 'svg') {
    const inherited = inheritColorFromShape(doc, input.elementId);
    const hasGeometryOverride = hasOwn(record.ovr, 'geometry');
    const hasPresetOverride = hasOwn(record.ovr, 'presetGeometry');
    const needsConvert = !hasGeometryOverride && (!record.meta.customGeometry || hasPresetOverride);
    const existingCustom = needsConvert ? undefined : (record.ovr.geometry ?? record.meta.customGeometry);
    const parsed = parseSvgToCustomGeometry(resolved.svg, {
      color: resolved.color ?? inherited.color,
      strokeColor: resolved.strokeColor ?? resolved.color ?? inherited.strokeColor,
      strokeWidth: resolved.strokeWidth,
      targetSize: { width: originalBox.w, height: originalBox.h },
      fit: fit === 'contain' ? 'contain' : 'stretch',
      ...(existingCustom ? { preserveGuides: { adjustments: existingCustom.adjustments, guides: existingCustom.guides } } : {}),
    });
    const commands = buildSvgUpdateCommands(input.elementId, parsed, {
      convertFromPreset: needsConvert,
      ...(input.name !== undefined ? { name: input.name } : {}),
    });
    editor.exec(...commands);
    const updated = effectiveElement(doc, input.elementId);
    return {
      elementId: input.elementId,
      previousElementId: input.elementId,
      slideId,
      mode: 'vector-in-place',
      preservedId: true,
      bounds: { x: updated.x, y: updated.y, w: updated.w, h: updated.h },
      zIndex: writableLayerSiblingIds(doc, doc.elements[input.elementId]).indexOf(input.elementId),
      animationsRemapped: 0,
      sourceKind: 'svg',
    };
  }

  // 3) 跨类型替换（图片 → SVG 图标 或 形状 → 光栅图片）：先新建并迁移变换/层级/动画，再移除旧元素
  if (record.parent !== slideId) {
    throw new AgentMcpError('unsupported-target', `跨类型原位替换暂不支持组合内子元素，请先取消组合：${input.elementId}`);
  }
  const captured = captureSlideAnimations(editor, slideId, input.elementId);
  const previousIds = new Set(doc.slides[slideId].children);
  let newId: ElementId | undefined;

  if (record.src.kind === 'image' && resolved.kind === 'svg') {
    const parsed = parseSvgToCustomGeometry(resolved.svg, {
      color: resolved.color,
      strokeColor: resolved.strokeColor,
      strokeWidth: resolved.strokeWidth,
      targetSize: { width: originalBox.w, height: originalBox.h },
      fit: fit === 'contain' ? 'contain' : 'stretch',
    });
    const plan = buildSvgCreateCommands(slideId, originalBox, parsed, {
      ...(originalName !== undefined ? { name: originalName } : {}),
    });
    editor.exec(plan.addCommand);
    newId = doc.slides[slideId].children.find((id) => !previousIds.has(id));
    if (!newId) {
      throw new AgentMcpError('command-failed', `跨类型替换创建矢量元素失败：${input.elementId}`);
    }
    const apply = plan.applyCommands(newId);
    if (effective.rot) apply.push({ type: 'SetXfrm', id: newId, rot: effective.rot });
    if (effective.flipH || effective.flipV) apply.push({ type: 'SetFlip', id: newId, h: effective.flipH, v: effective.flipV });
    editor.exec(...apply);
  } else if (record.src.kind === 'shape' && resolved.kind === 'raster') {
    const rect = fit === 'contain' ? fitRectToAspect(originalBox, resolved.width, resolved.height, 'contain') : originalBox;
    editor.exec({
      type: 'AddImage',
      slideId,
      rect,
      bytes: resolved.bytes,
      mime: resolved.mime,
    });
    newId = doc.slides[slideId].children.find((id) => !previousIds.has(id));
    if (!newId) {
      throw new AgentMcpError('command-failed', `跨类型替换创建图片元素失败：${input.elementId}`);
    }
    const post: Command[] = [];
    if (fit === 'cover') {
      post.push({ type: 'SetCrop', id: newId, crop: computeCoverCrop(resolved.width, resolved.height, originalBox.w, originalBox.h) });
    }
    if (effective.rot) post.push({ type: 'SetXfrm', id: newId, rot: effective.rot });
    if (effective.flipH || effective.flipV) post.push({ type: 'SetFlip', id: newId, h: effective.flipH, v: effective.flipV });
    if (originalName !== undefined) post.push({ type: 'SetName', id: newId, name: originalName });
    if (post.length) editor.exec(...post);
  }

  if (!newId) {
    throw new AgentMcpError('command-failed', `无法完成跨类型替换：${input.elementId}`);
  }

  // 先恢复层级并重映射动画，最后删除旧元素（避免 RemoveElement 顺带剥离旧动画）
  moveElementToBeforeSibling(editor, newId, input.elementId);
  const animationsRemapped = remapCapturedAnimations(editor, slideId, captured, input.elementId, newId);
  editor.exec({ type: 'RemoveElement', id: input.elementId });
  // 带原文本的占位符形状首次 RemoveElement 只清空文字不删结构，需要二次删除才能彻底移除占位符
  if (doc.elements[input.elementId]) {
    editor.exec({ type: 'RemoveElement', id: input.elementId });
  }

  const updated = effectiveElement(doc, newId);
  const finalZIndex = writableLayerSiblingIds(doc, doc.elements[newId]).indexOf(newId);
  return {
    elementId: newId,
    previousElementId: input.elementId,
    slideId,
    mode: record.src.kind === 'image' ? 'image-to-vector' : 'vector-to-image',
    preservedId: false,
    bounds: { x: updated.x, y: updated.y, w: updated.w, h: updated.h },
    zIndex: finalZIndex >= 0 ? finalZIndex : originalZIndex,
    animationsRemapped,
    sourceKind: resolved.kind,
  };
}

function paragraphEndPosition(body: TextBody, paragraphIndex: number): TextPosition {
  const paragraph = body.paragraphs[paragraphIndex];
  if (!paragraph || !paragraph.runs.length) return { p: paragraphIndex, r: 0, off: 0 };
  const lastRunIndex = paragraph.runs.length - 1;
  const lastRun = paragraph.runs[lastRunIndex];
  return { p: paragraphIndex, r: lastRunIndex, off: lastRun.math?.length ? 1 : lastRun.text.length };
}

function readTargetTextBody(doc: EditDoc, elementId: ElementId, cell?: TableCellAddress): TextBody {
  const record = doc.elements[elementId];
  if (!record) throw new AgentMcpError('target-not-found', `找不到元素：${elementId}`);
  const effective = effectiveElement(doc, elementId);
  if (cell !== undefined) {
    if (effective.kind !== 'table') {
      throw new AgentMcpError('invalid-input', `指定了 cell，但目标元素不是表格：${elementId}`);
    }
    const targetCell = effective.rows[cell.r]?.cells[cell.c];
    const body = targetCell?.text ?? targetCell?.editInfo?.textTemplate;
    if (!body) throw new AgentMcpError('target-not-found', `表格单元格 ${cell.r},${cell.c} 不存在或无文本体`);
    return body;
  }
  if (effective.kind !== 'shape') {
    throw new AgentMcpError('unsupported-target', `元素不是文本框/形状，无法直接替换文字：${elementId}`);
  }
  const body = effective.text ?? record.meta.textTemplate;
  if (!body) {
    throw new AgentMcpError('unsupported-target', `形状缺少可编辑文本模板：${elementId}`);
  }
  return body;
}

/**
 * 原位精准改字并保留原有段落/字符样式（字体、字号、颜色、加粗、对齐、项目符号）。
 * 支持整框替换、按段索引定点改写与表格单元格改写，可选触发 FitTextShape 或 normal 自动缩字防溢出。
 */
export function replaceTextInPlace(editor: Editor, input: ReplaceTextInPlaceInput): ReplaceTextInPlaceResult {
  const doc = editor.doc;
  const record = doc.elements[input.elementId];
  if (!record) {
    throw new AgentMcpError('target-not-found', `找不到待改字元素：${input.elementId}`);
  }
  if (input.text === undefined && input.paragraphs === undefined) {
    throw new AgentMcpError('invalid-input', 'replaceTextInPlace 必须提供 text 或 paragraphs');
  }
  if (input.text !== undefined && typeof input.text !== 'string') {
    throw new AgentMcpError('invalid-input', 'text 必须是字符串');
  }
  if (input.paragraphs !== undefined && (!Array.isArray(input.paragraphs) || input.paragraphs.some((line) => typeof line !== 'string'))) {
    throw new AgentMcpError('invalid-input', 'paragraphs 必须是字符串数组');
  }

  const lines = (input.paragraphs ?? input.text!.split(/\r?\n/)).map((line) => line.replace(/\r/g, ''));
  if (!lines.length) {
    throw new AgentMcpError('invalid-input', '替换文本至少需要一个段落');
  }

  const body = readTargetTextBody(doc, input.elementId, input.cell);
  const slideId = slideOfElement(doc, input.elementId);
  const preserveStyle = input.preserveStyle !== false;
  const ops: TextEditOp[] = [];
  let clearRange: { from: TextPosition; to: TextPosition } | null = null;

  if (input.paragraphIndex !== undefined) {
    if (!Number.isInteger(input.paragraphIndex) || input.paragraphIndex < 0 || input.paragraphIndex >= body.paragraphs.length) {
      throw new AgentMcpError(
        'invalid-input',
        `paragraphIndex=${String(input.paragraphIndex)} 超出当前段落范围 0..${Math.max(0, body.paragraphs.length - 1)}`,
      );
    }
    if (lines.length !== 1 || lines[0].includes('\n')) {
      throw new AgentMcpError('invalid-input', '指定 paragraphIndex 时仅支持单段文本替换');
    }
    const p = input.paragraphIndex;
    ops.push({
      type: 'replace',
      from: { p, r: 0, off: 0 },
      to: paragraphEndPosition(body, p),
      text: lines[0],
    });
    clearRange = { from: { p, r: 0, off: 0 }, to: { p, r: 0, off: lines[0].length } };
  } else {
    const existingCount = Math.max(1, body.paragraphs.length);
    const shared = Math.min(existingCount, lines.length);
    // 逐段原位 replace，完整保留每个既有段落各自的字体/颜色/字号/对齐/项目符号
    for (let p = 0; p < shared; p++) {
      const end = p < body.paragraphs.length ? paragraphEndPosition(body, p) : { p, r: 0, off: 0 };
      const sanitized = lines[p].replace(/\n/g, ' ');
      ops.push({
        type: 'replace',
        from: { p, r: 0, off: 0 },
        to: end,
        text: sanitized,
      });
    }
    if (lines.length > existingCount) {
      for (let p = existingCount; p < lines.length; p++) {
        const prevLen = lines[p - 1].replace(/\n/g, ' ').length;
        const sanitized = lines[p].replace(/\n/g, ' ');
        ops.push({ type: 'splitParagraph', at: { p: p - 1, r: 0, off: prevLen } });
        if (sanitized.length) {
          ops.push({
            type: 'replace',
            from: { p, r: 0, off: 0 },
            to: { p, r: 0, off: 0 },
            text: sanitized,
          });
        }
      }
    } else if (lines.length < body.paragraphs.length) {
      const keepLast = lines.length - 1;
      const keepLastLen = lines[keepLast].replace(/\n/g, ' ').length;
      ops.push({
        type: 'replace',
        from: { p: keepLast, r: 0, off: keepLastLen },
        to: paragraphEndPosition(body, body.paragraphs.length - 1),
        text: '',
      });
    }
    const lastIdx = lines.length - 1;
    clearRange = {
      from: { p: 0, r: 0, off: 0 },
      to: { p: lastIdx, r: 0, off: lines[lastIdx].replace(/\n/g, ' ').length },
    };
  }

  editor.exec({
    type: 'EditText',
    id: input.elementId,
    ...(input.cell !== undefined ? { cell: input.cell } : {}),
    ops,
  });

  if (!preserveStyle && clearRange) {
    editor.exec({
      type: 'ClearFormat',
      id: input.elementId,
      ...(input.cell !== undefined ? { cell: input.cell } : {}),
      range: clearRange,
    });
  }

  let fitted = false;
  if (input.autoFit && input.cell === undefined && record.src.kind === 'shape') {
    if (input.autoFit === 'normal') {
      editor.exec({ type: 'SetBodyProps', id: input.elementId, props: { autoFit: 'normal' } });
      fitted = true;
    } else {
      // edit-core 禁止在同一事务混排 EditText 与 FitTextShape，因此独立提交自适应命令
      editor.exec({ type: 'SetBodyProps', id: input.elementId, props: { autoFit: 'shape' } });
      editor.exec({ type: 'FitTextShape', id: input.elementId });
      fitted = true;
    }
  }

  const afterBody = readTargetTextBody(doc, input.elementId, input.cell);
  const fullText = afterBody.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join('')).join('\n');
  return {
    elementId: input.elementId,
    slideId,
    paragraphCount: afterBody.paragraphs.length,
    text: fullText,
    fitted,
  };
}

/** 扫描本地素材目录（光栅图片与 SVG），按魔数与结构识别并返回尺寸/类型元数据，供 Agent 确定性选材。 */
export async function scanLocalAssets(dirPath: string, options: ScanLocalAssetsOptions = {}): Promise<ScanLocalAssetsResult> {
  const rootDir = localPath(dirPath);
  const recursive = options.recursive === true;
  const maxFiles = options.maxFiles !== undefined && options.maxFiles > 0 ? Math.floor(options.maxFiles) : 500;

  let rootStat: Awaited<ReturnType<typeof stat>>;
  try {
    rootStat = await stat(rootDir);
  } catch (error) {
    throw new AgentMcpError('open-failed', `无法访问素材目录 ${rootDir}：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!rootStat.isDirectory()) {
    throw new AgentMcpError('invalid-path', `路径不是目录：${rootDir}`);
  }

  const filePaths: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      if (filePaths.length >= maxFiles) return;
      if (entry.name.startsWith('.')) continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) await walk(fullPath);
      } else if (entry.isFile()) {
        filePaths.push(fullPath);
      }
    }
  };
  await walk(rootDir);

  const assets: LocalAssetEntry[] = [];
  for (const filePath of filePaths) {
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(filePath);
    } catch {
      continue;
    }
    if (info.size === 0 || info.size > MAX_REPLACE_IMAGE_BYTES) continue;
    let raw: Uint8Array;
    try {
      raw = await readFile(filePath);
    } catch {
      continue;
    }
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    const relPath = relative(rootDir, filePath).replace(/\\/g, '/');

    const mime = detectImageMime(bytes);
    if (mime) {
      const meta = readImageMetadata(bytes);
      if (!meta || meta.width <= 0 || meta.height <= 0) continue;
      assets.push({
        kind: 'raster',
        mime,
        name: basename(filePath),
        path: filePath,
        relativePath: relPath,
        sizeBytes: bytes.byteLength,
        width: meta.width,
        height: meta.height,
        aspectRatio: Math.round((meta.width / meta.height) * 10000) / 10000,
      });
      continue;
    }

    const svgText = looksLikeSvg(bytes);
    if (svgText) {
      try {
        const parsed = parseSvgToCustomGeometry(svgText);
        assets.push({
          kind: 'svg',
          mime: 'image/svg+xml',
          name: basename(filePath),
          path: filePath,
          relativePath: relPath,
          sizeBytes: bytes.byteLength,
          width: parsed.viewBox.width,
          height: parsed.viewBox.height,
          aspectRatio: Math.round((parsed.viewBox.width / parsed.viewBox.height) * 10000) / 10000,
          pathCount: parsed.pathCount,
        });
      } catch {
        // 损坏或非标准 SVG 跳过，不阻断整目录扫描
      }
    }
  }

  return {
    directory: rootDir,
    total: assets.length,
    assets,
  };
}
