import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { playbackHidden, staticHidden, type Presentation } from '@web-ppt/core';
import { orderedPresentation } from '@web-ppt/viewer-core/present';
import { videoPlan, groupDuration, type VideoOptions } from './video/timing';
import { VideoScene } from './video/scene';

export interface GifOptions extends Omit<VideoOptions, 'audio' | 'bitrate' | 'videoOverlay' | 'container'> {
  repeat?: number;
}
export class GifExportError extends Error {
  constructor(
    readonly reason: 'gif-limit' | 'gif-canvas' | 'gif-media',
    detail: string,
  ) {
    super(reason + ': ' + detail);
  }
}
export async function presentationToGif(source: Presentation, options: GifOptions = {}) {
  const pres = source.show ? orderedPresentation(source) : source;
  const fps = options.fps ?? 10,
    repeat = options.repeat ?? 0;
  const limit = new GifExportError('gif-limit', 'GIF 需要 1–30 fps、最长边不超过 1920、最多 1800 帧及 3 亿总像素');
  if (
    !Number.isInteger(fps)
    || fps < 1
    || fps > 30
    || !Number.isInteger(repeat)
    || repeat < -1
    || repeat > 65535
    || Math.max(pres.width, pres.height) * (options.scale ?? 1) > 1920
  )
    throw limit;
  const plan = videoPlan(pres, { ...options, fps });
  if (plan.total > 1800 || plan.width * plan.height * plan.total > 300000000) throw limit;
  const media = (list: Presentation['slides'][number]['elements']): boolean =>
    list.some((el) => (el.kind === 'image' && !!el.media) || (el.kind === 'group' && media(el.children)));
  if (!options.mediaPosters && plan.pages.some((p) => media(p.slide.elements)))
    throw new GifExportError('gif-media', '请明确允许使用媒体静态封面');
  const check = () => {
    if (options.signal?.aborted) throw new DOMException('GIF 导出已取消', 'AbortError');
  };
  check();
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new GifExportError('gif-canvas', '不能创建 GIF 画布');
  const gif = GIFEncoder(),
    scene = new VideoScene(pres, !!options.showComments);
  let index = 0;
  const render = async (ms: number, slideNumber: number, animations: Animation[] = []) => {
    const count = plan.frames(ms);
    for (let i = 0; i < count; i++) {
      check();
      for (const a of animations) a.currentTime = (ms * i) / count;
      await scene.draw(ctx, plan.width, plan.height);
      check();
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const palette = quantize(data, 256);
      if (palette.length === 1) palette.push([0, 0, 0]);
      const pixels = applyPalette(data, palette);
      const delay = 10 * (Math.round(((index + 1) * 100) / fps) - Math.round((index * 100) / fps));
      gif.writeFrame(pixels, canvas.width, canvas.height, { palette, delay, repeat });
      if (gif.bytesView().length > 256 * 1024 * 1024) throw limit;
      options.onProgress?.({ completed: ++index, total: plan.total, slideNumber });
    }
    scene.settle(animations);
  };
  try {
    let previous: SVGGElement | undefined;
    for (const page of plan.pages) {
      check();
      const current = await scene.page(page.slide, [
        ...(options.animations === false ? staticHidden(page.slide) : playbackHidden(page.slide, 0)),
      ]);
      if (previous && page.transition) await render(page.transition, page.slideNumber, scene.transition(previous, current, page.slide));
      previous?.remove();
      for (const [groupIndex, group] of page.groups.entries()) {
        const pause = page.pauses[groupIndex];
        if (pause) await render(pause, page.slideNumber);
        await render(groupDuration(group), page.slideNumber, scene.group(current, group));
      }
      await render(page.hold, page.slideNumber);
      previous = current;
    }
    check();
    gif.finish();
    return new Blob([gif.bytes()], { type: 'image/gif' });
  } finally {
    scene.dispose();
    canvas.width = canvas.height = 0;
  }
}
