import { autoStartGroups, groupSteps, playbackHidden, slideToPng, staticHidden } from '@web-ppt/core';
import type { AnimStep, ExportFontOptions, Presentation, Slide } from '@web-ppt/core';
import { zipSync, type Zippable } from 'fflate';

const DETERMINISTIC_ZIP_MTIME = new Date(1980, 0, 1, 0, 0, 0, 0);

/** 展开后的一张静态导出帧描述（确定性、无 DOM 依赖）。 */
export interface StepExpandedFrame {
  readonly slide: Slide;
  readonly slideIndex: number;
  readonly slideNumber: number;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly isExpanded: boolean;
  readonly hiddenElements: readonly number[];
  readonly settledSteps: readonly AnimStep[];
  readonly fileStem: string;
}

export interface PlanAnimationStepsOptions {
  /** 跳过隐藏页，默认 false。 */
  readonly skipHidden?: boolean;
  /** 是否按动画点击步展开成多帧；默认 false（保持原静态终态输出）。 */
  readonly expandAnimationSteps?: boolean;
  /**
   * 展开时是否强制包含进页自动批次之前的第 0 步。
   * 默认 false：与 core PDF / 打印展开一致，从 `autoStartGroups(groups)` 开始；
   * 首批为点击触发时 `autoStartGroups === 0`，自然覆盖 0..N 全步。
   */
  readonly includeInitialStep?: boolean;
}

export interface ExpandedImageZipOptions {
  readonly scale?: number;
  readonly skipHidden?: boolean;
  readonly showComments?: boolean;
  readonly animationSteps?: boolean;
  readonly includeInitialStep?: boolean;
  readonly quality?: number;
  readonly fonts?: ExportFontOptions;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: { completed: number; total: number; slideNumber: number; stepIndex: number; fileName: string }) => void;
}

/**
 * 计算静态/按动画步骤展开的导出帧序列。
 *
 * 复用 `@web-ppt/core` 的 `groupSteps` / `playbackHidden` / `staticHidden`，
 * 确保有入场与退场动画的页面展开成清晰静帧，不会将多步元素叠成一团。
 */
export function planAnimationStepFrames(pres: Presentation, options: PlanAnimationStepsOptions = {}): StepExpandedFrame[] {
  const skipHidden = options.skipHidden ?? false;
  const expand = options.expandAnimationSteps ?? false;
  const includeInitial = options.includeInitialStep ?? false;
  const slideDigits = Math.max(3, String(Math.max(1, pres.slides.length)).length);
  const frames: StepExpandedFrame[] = [];

  pres.slides.forEach((slide, slideIndex) => {
    if (skipHidden && slide.hidden) return;
    const slideNumber = slideIndex + 1;
    const slideTag = `slide-${String(slideNumber).padStart(slideDigits, '0')}`;

    if (!expand) {
      frames.push({
        slide,
        slideIndex,
        slideNumber,
        stepIndex: 0,
        totalSteps: 0,
        isExpanded: false,
        hiddenElements: [...staticHidden(slide)],
        settledSteps: [],
        fileStem: slideTag,
      });
      return;
    }

    const groups = groupSteps(slide.animations);
    if (!groups.length) {
      frames.push({
        slide,
        slideIndex,
        slideNumber,
        stepIndex: 0,
        totalSteps: 0,
        isExpanded: false,
        hiddenElements: [...playbackHidden(slide, 0)],
        settledSteps: [],
        fileStem: slideTag,
      });
      return;
    }

    const startStep = includeInitial ? 0 : autoStartGroups(groups);
    const stepDigits = Math.max(2, String(groups.length).length);
    for (let step = startStep; step <= groups.length; step++) {
      frames.push({
        slide,
        slideIndex,
        slideNumber,
        stepIndex: step,
        totalSteps: groups.length,
        isExpanded: true,
        hiddenElements: [...playbackHidden(slide, step)],
        settledSteps: groups.slice(0, step).flat(),
        fileStem: `${slideTag}-step-${String(step).padStart(stepDigits, '0')}`,
      });
    }
  });

  return frames;
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('图片导出已取消', 'AbortError');
}

/** 同步通过 canvas 将 PNG Blob 转为 JPEG 字节（避免 Chromium toBlob 空闲调度卡顿）。 */
async function pngBlobToJpegBytes(png: Blob, quality: number): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(png);
  const canvas = document.createElement('canvas');
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 JPEG 画布上下文');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (!dataUrl.startsWith('data:image/jpeg;base64,')) {
      throw new Error('浏览器不支持 JPEG 编码');
    }
    const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * 导出 PNG ZIP。
 * 默认 `animationSteps=false` 时直接走 `@web-ppt/core/image-zip`，保证既有产物逐字节不变；
 * 勾选展开时按点击步 0..N 渲染清晰静帧并确定性打包。
 */
export async function exportStepExpandedPngZip(pres: Presentation, options: ExpandedImageZipOptions = {}): Promise<Blob> {
  if (!options.animationSteps) {
    const { presentationToImageZip } = await import('@web-ppt/core/image-zip');
    return presentationToImageZip(pres, {
      scale: options.scale,
      skipHidden: options.skipHidden,
      showComments: options.showComments,
      fonts: options.fonts,
      onProgress: options.onProgress ? (progress) => options.onProgress?.({ ...progress, stepIndex: 0 }) : undefined,
    });
  }

  checkAbort(options.signal);
  const frames = planAnimationStepFrames(pres, {
    skipHidden: options.skipHidden,
    expandAnimationSteps: true,
    includeInitialStep: options.includeInitialStep,
  });
  if (!frames.length) throw new Error('没有可导出的页面');
  const scale = options.scale ?? 2;
  const entries: Zippable = {};

  for (let i = 0; i < frames.length; i++) {
    checkAbort(options.signal);
    const frame = frames[i];
    const fileName = `${frame.fileStem}.png`;
    const png = await slideToPng(pres, frame.slide, scale, {
      showComments: options.showComments,
      hiddenElements: frame.hiddenElements,
      strictResources: true,
      fonts: options.fonts,
    });
    checkAbort(options.signal);
    entries[fileName] = new Uint8Array(await png.arrayBuffer());
    options.onProgress?.({
      completed: i + 1,
      total: frames.length,
      slideNumber: frame.slideNumber,
      stepIndex: frame.stepIndex,
      fileName,
    });
  }

  checkAbort(options.signal);
  const archive = zipSync(entries, { level: 0, mtime: DETERMINISTIC_ZIP_MTIME });
  return new Blob([new Uint8Array(archive)], { type: 'application/zip' });
}

/**
 * 导出 JPEG ZIP。
 * 默认 `animationSteps=false` 时直接走 `@web-ppt/core/jpeg`，保证既有产物逐字节不变；
 * 勾选展开时按点击步 0..N 渲染静帧并确定性打包。
 */
export async function exportStepExpandedJpegZip(pres: Presentation, options: ExpandedImageZipOptions = {}): Promise<Blob> {
  if (!options.animationSteps) {
    const { presentationToJpegZip } = await import('@web-ppt/core/jpeg');
    return presentationToJpegZip(pres, {
      scale: options.scale,
      skipHidden: options.skipHidden,
      showComments: options.showComments,
      quality: options.quality,
      fonts: options.fonts,
      signal: options.signal,
      onProgress: options.onProgress
        ? (progress) =>
            options.onProgress?.({
              ...progress,
              stepIndex: 0,
              fileName: `slide-${String(progress.slideNumber).padStart(Math.max(3, String(pres.slides.length).length), '0')}.jpg`,
            })
        : undefined,
    });
  }

  checkAbort(options.signal);
  const quality = options.quality ?? 0.9;
  if (!Number.isFinite(quality) || quality < 0 || quality > 1) {
    throw new Error('JPEG 质量必须在 0 和 1 之间');
  }
  const frames = planAnimationStepFrames(pres, {
    skipHidden: options.skipHidden,
    expandAnimationSteps: true,
    includeInitialStep: options.includeInitialStep,
  });
  if (!frames.length) throw new Error('没有可导出的页面');
  const scale = options.scale ?? 2;
  const entries: Zippable = {};

  for (let i = 0; i < frames.length; i++) {
    checkAbort(options.signal);
    const frame = frames[i];
    const fileName = `${frame.fileStem}.jpg`;
    const png = await slideToPng(pres, frame.slide, scale, {
      showComments: options.showComments,
      hiddenElements: frame.hiddenElements,
      strictResources: true,
      fonts: options.fonts,
    });
    checkAbort(options.signal);
    entries[fileName] = await pngBlobToJpegBytes(png, quality);
    options.onProgress?.({
      completed: i + 1,
      total: frames.length,
      slideNumber: frame.slideNumber,
      stepIndex: frame.stepIndex,
      fileName,
    });
  }

  checkAbort(options.signal);
  const archive = zipSync(entries, { level: 0, mtime: DETERMINISTIC_ZIP_MTIME });
  return new Blob([new Uint8Array(archive)], { type: 'application/zip' });
}
