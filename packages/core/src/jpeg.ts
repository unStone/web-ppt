import { zipSync, type Zippable } from 'fflate';
import { slideToPng, staticHidden, type Presentation, type Slide, type ExportFontOptions } from '@web-ppt/core';
import { rasterizeJpeg } from './browser-export';

export interface JpegOptions {
  quality?: number;
  fonts?: ExportFontOptions;
  showComments?: boolean;
  signal?: AbortSignal;
}
export class JpegExportError extends Error {
  constructor(
    readonly reason: 'jpeg-quality' | 'jpeg-empty' | 'jpeg-unavailable',
    detail: string,
  ) {
    super(reason + ': ' + detail);
  }
}
function check(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('JPEG 导出已取消', 'AbortError');
}
export async function slideToJpeg(pres: Presentation, slide: Slide, scale = 2, options: JpegOptions = {}) {
  check(options.signal);
  const quality = options.quality ?? 0.9;
  if (!Number.isFinite(quality) || quality < 0 || quality > 1) throw new JpegExportError('jpeg-quality', 'JPEG 质量必须在 0 和 1 之间');
  const blob = await rasterizeJpeg(
    await slideToPng(pres, slide, scale, {
      showComments: options.showComments,
      hiddenElements: [...staticHidden(slide)],
      strictResources: true,
      fonts: options.fonts,
    }),
    quality,
  );
  check(options.signal);
  if (blob.type !== 'image/jpeg') throw new JpegExportError('jpeg-unavailable', '浏览器不支持 JPEG 编码');
  return blob;
}
export async function presentationToJpegZip(
  pres: Presentation,
  options: JpegOptions & {
    scale?: number;
    skipHidden?: boolean;
    onProgress?: (value: { completed: number; total: number; slideNumber: number }) => void;
  } = {},
) {
  const entries: Zippable = {};
  const pages = pres.slides.flatMap((slide, i) => (options.skipHidden && slide.hidden ? [] : [{ slide, slideNumber: i + 1 }]));
  if (!pages.length) throw new JpegExportError('jpeg-empty', '没有可导出的页面');
  for (const [index, { slide, slideNumber }] of pages.entries()) {
    const jpg = await slideToJpeg(pres, slide, options.scale ?? 2, options);
    entries['slide-' + String(slideNumber).padStart(Math.max(3, String(pres.slides.length).length), '0') + '.jpg'] = new Uint8Array(
      await jpg.arrayBuffer(),
    );
    options.onProgress?.({ completed: index + 1, total: pages.length, slideNumber });
  }
  check(options.signal);
  return new Blob([new Uint8Array(zipSync(entries, { level: 0, mtime: new Date(1980, 0, 1) }))], { type: 'application/zip' });
}
