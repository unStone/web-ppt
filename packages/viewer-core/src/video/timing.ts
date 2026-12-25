import { autoStartGroups, groupSteps, type AnimStep, type Presentation, type Slide } from '@web-ppt/core';
export interface VideoOptions {
  container?: 'webm' | 'mp4';
  scale?: number;
  fps?: number;
  bitrate?: number;
  skipHidden?: boolean;
  showComments?: boolean;
  animations?: boolean;
  transitions?: boolean;
  /** 没有自动换片时使用的停留时长，默认 3000 ms。 */
  slideDurationMs?: number;
  /** 自动触发每个点击批次前的停留，默认 700 ms。 */
  clickDelayMs?: number;
  /**
   * 显式允许内嵌音视频以静态封面呈现；文稿含媒体时必须开启，否则导出直接拒绝。
   * 开启 `audio` / `videoOverlay` 时同样必需：二者只覆盖带 timing 播放语义的媒体，失败时退回封面。
   */
  mediaPosters?: boolean;
  /** 导出音轨：timing 媒体节点的音频混为 Opus；无音频媒体时仍为无声视频 */
  audio?: boolean;
  /** 导出时把内嵌视频的当前帧叠加到画面（替代海报帧）；需要 timing 播放语义 */
  videoOverlay?: boolean;
  signal?: AbortSignal;
  onProgress?: (value: { completed: number; total: number; slideNumber: number }) => void;
  /**
   * 增强能力失败的显式通道（稳定 reason），不阻断导出；产品层可订阅展示：
   * - `video-audio-decode-failed`：视频提轨解码失败，该视频不混入音轨
   * - `video-overlay-unavailable`：内嵌视频加载失败或超时，全程保留海报帧
   * - `video-overlay-frame-unavailable`：内嵌视频取帧失败（seek 超时等），部分帧可能为海报或非目标时刻画面
   */
  onWarning?: (reason: string, detail: { slideNumber: number; elementName: string }) => void;
}
export function groupDuration(steps: AnimStep[]): number {
  let start = 0,
    end = 0,
    duration = 0;
  for (const step of steps) {
    if (![step.delayMs, step.durationMs].every((n) => Number.isFinite(n) && n >= 0 && n <= 3600000)) throw new Error('视频动画时长无效');
    start = (step.trigger === 'afterPrev' ? end : step.trigger === 'withPrev' ? start : 0) + step.delayMs;
    end = start + step.durationMs * (step.repeat ?? 1);
    duration = Math.max(duration, end);
  }
  return duration;
}
export function videoPlan(pres: Presentation, options: VideoOptions) {
  const fps = options.fps ?? 24,
    scale = options.scale ?? 1,
    hold = options.slideDurationMs ?? 3000,
    click = options.clickDelayMs ?? 700;
  if (
    !Number.isInteger(fps)
    || fps < 1
    || fps > 60
    || !Number.isFinite(scale)
    || scale <= 0
    || ![hold, click].every((n) => Number.isFinite(n) && n >= 0 && n <= 3600000)
  )
    throw new Error('视频帧率、倍率或停留时长无效');
  const width = Math.round(pres.width * scale),
    height = Math.round(pres.height * scale);
  if (![width, height].every((n) => Number.isFinite(n) && n > 0 && n <= 4096) || width * height > 8388608)
    throw new Error('视频尺寸需要在 4096 边长、800 万像素以内');
  const bitrate = options.bitrate ?? Math.max(1000000, width * height * fps * 0.15);
  if (!Number.isFinite(bitrate) || bitrate < 10000 || bitrate > 100000000) throw new Error('视频码率无效');
  const frames = (duration: number) => Math.max(1, Math.ceil((duration * fps) / 1000));
  const pages = pres.slides.flatMap((slide: Slide, index: number) => {
    if (options.skipHidden && slide.hidden) return [];
    const groups = options.animations === false ? [] : groupSteps(slide.animations);
    const transition = options.transitions !== false && slide.transition?.type !== 'none' ? (slide.transition?.durationMs ?? 0) : 0;
    const duration = slide.transition?.advanceAfterMs ?? hold;
    if (![duration, transition].every((n) => Number.isFinite(n) && n >= 0 && n <= 3600000)) throw new Error('视频页面时长无效');
    // 每批开播前的停留：进页自动批次不是点击，切换一结束就接着播；保留 click 字段以向后兼容 1.0 调用方
    const pauses = groups.map((_, group) => (group < autoStartGroups(groups) ? 0 : click));
    return [{ slide, slideNumber: index + 1, groups, click, pauses, transition, hold: duration }];
  });
  const total = pages.reduce(
    (sum, p, i) =>
      sum
      + (i && p.transition ? frames(p.transition) : 0)
      + frames(p.hold)
      + p.groups.reduce((n, g, group) => n + (p.pauses[group] ? frames(p.pauses[group]) : 0) + frames(groupDuration(g)), 0),
    0,
  );
  if (!pages.length) throw new Error('没有可导出的视频页面');
  if (total / fps > 3600 || total > 108000) throw new Error('视频不能超过一小时或 108000 帧');
  return { width, height, fps, bitrate: Math.round(bitrate), pages, total, frames };
}
