import { playbackHidden, staticHidden, type Presentation, type SlideElement } from '@web-ppt/core';
import { VideoScene } from './video/scene';
import { WebmWriter } from './video/webm';
import { aacDelay } from './video/aac-delay';
import { Mp4Writer, CodecError } from './video/mp4-writer';
import { orderedPresentation } from '@web-ppt/viewer-core/present';
import { groupDuration, videoPlan, type VideoOptions } from './video/timing';
import { mixAudioClips, type AudioClip } from './video/mix';
import { MediaOverlay } from './video/media-overlay';
export type { VideoOptions };
export { videoPlan };

type MediaImage = Extract<SlideElement, { kind: 'image' }>;
type AudioMediaElement = MediaImage & { media: NonNullable<MediaImage['media']> };
const audioElements = (elements: SlideElement[]): AudioMediaElement[] => {
  const found: AudioMediaElement[] = [];
  const walk = (list: SlideElement[]): void => {
    for (const el of list) {
      // 视频媒体也参与（提轨）；无 timing 播放语义的媒体不响（与幻灯片触发一致）
      if (el.kind === 'image' && el.media && el.media.playback && el.media.src) found.push(el as AudioMediaElement);
      else if (el.kind === 'group') walk(el.children);
    }
  };
  walk(elements);
  return found;
};

/** 解码音频媒体（WAV / 浏览器可解的嵌入音频）为浮点样本；blob 与外链都经 fetch 取字节 */
async function decodeClip(src: string, signal?: AbortSignal): Promise<{ samples: Float32Array; sampleRate: number; channels: number }> {
  const response = await fetch(src, { signal });
  if (!response.ok) throw new Error(`音频媒体读取失败：HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const OfflineAudioContextClass: typeof OfflineAudioContext | undefined = (
    globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }
  ).OfflineAudioContext;
  if (!OfflineAudioContextClass) throw new Error('当前浏览器不支持音频解码（OfflineAudioContext 缺失）');
  const buffer = await new OfflineAudioContextClass(1, 1, 48000).decodeAudioData(bytes);
  const samples = new Float32Array(buffer.length * buffer.numberOfChannels);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) samples.set(buffer.getChannelData(channel), channel * buffer.length);
  return { samples, sampleRate: buffer.sampleRate, channels: Math.min(2, buffer.numberOfChannels) };
}

/** Opus 接受 20ms 分块，AAC-LC 每帧 1024 个采样。 */
async function encodeAudioTrack(
  writer: WebmWriter | Mp4Writer,
  mixed: Float32Array,
  sampleRate: number,
  channels: number,
  signal?: AbortSignal,
): Promise<void> {
  const mp4 = writer instanceof Mp4Writer;
  const configuration: AudioEncoderConfig = { codec: mp4 ? 'mp4a.40.2' : 'opus', sampleRate, numberOfChannels: channels, bitrate: 96000 };
  if (
    typeof AudioEncoder === 'undefined'
    || typeof AudioData === 'undefined'
    || !(await AudioEncoder.isConfigSupported(configuration)).supported
  )
    throw mp4 ? new CodecError('aac-unavailable', '当前浏览器不支持 AAC-LC') : new Error('当前浏览器不支持 Opus 音频编码');
  const delay = mp4 ? await aacDelay(configuration, signal) : 0;
  if (mp4) writer.setPriming(delay);
  const inputFrames = mixed.length / channels;
  const totalFrames = inputFrames + delay;
  let failure: unknown;
  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      try {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        if (writer instanceof Mp4Writer) writer.addAudio(data, chunk.timestamp, metadata?.decoderConfig?.description);
        else writer.addAudio(data, Math.round(chunk.timestamp / 1000));
      } catch (error) {
        failure = error;
      }
    },
    error: (error) => {
      failure = error;
    },
  });
  const stop = () => {
    if (encoder.state !== 'closed') encoder.close();
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    encoder.configure(configuration);
    const framesPerChunk = mp4 ? 1024 : Math.round(sampleRate * 0.02);
    for (let offset = 0; offset < totalFrames; offset += framesPerChunk) {
      if (signal?.aborted) throw new DOMException('视频导出已取消', 'AbortError');
      if (failure) throw failure;
      const count = Math.min(framesPerChunk, totalFrames - offset);
      if (count <= 0) break;
      // 部分实现只输出输入时长的整包，补足尾部后由编辑列表限定播放长度。
      const data = new Float32Array(count * channels);
      data.set(mixed.subarray(offset * channels, (offset + count) * channels));
      const chunk = new AudioData({
        format: 'f32',
        sampleRate,
        numberOfFrames: count,
        numberOfChannels: channels,
        timestamp: Math.round((offset / sampleRate) * 1000000),
        data,
      });
      try {
        encoder.encode(chunk);
      } finally {
        chunk.close();
      }
      if (encoder.encodeQueueSize >= 16)
        await new Promise<void>((resolve) => {
          const ready = () => {
            if (encoder.encodeQueueSize < 16 || failure || signal?.aborted) {
              encoder.removeEventListener('dequeue', ready);
              signal?.removeEventListener('abort', ready);
              resolve();
            }
          };
          encoder.addEventListener('dequeue', ready);
          signal?.addEventListener('abort', ready, { once: true });
          ready();
        });
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
  }
}

/**
 * 固定时间轴导出，WebM 使用 VP8/VP9 与 Opus，MP4 使用 H.264 与 AAC。
 * `audio` 开启时把 timing 媒体的音频混为 48kHz 音轨，`videoOverlay` 开启时把内嵌视频当前帧
 * 叠加到画面；两者默认关闭，关闭时产物与无此选项时逐字节一致。增强能力失败经 `onWarning` 暴露。
 */
export async function presentationToVideo(pres: Presentation, options: VideoOptions = {}): Promise<Blob> {
  if (pres.show) pres = orderedPresentation(pres);
  const mp4 = options.container === 'mp4';
  const plan = videoPlan(pres, options);
  const abort = () => {
    if (options.signal?.aborted) throw new DOMException('视频导出已取消', 'AbortError');
  };
  abort();
  if (
    mp4
    && (typeof VideoEncoder === 'undefined'
      || typeof VideoFrame === 'undefined'
      || typeof document === 'undefined'
      || plan.width % 2
      || plan.height % 2)
  )
    throw new CodecError('h264-unavailable', '需要支持 H.264 的浏览器和偶数宽高');
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof document === 'undefined')
    throw new Error('当前浏览器不支持 WebCodecs 视频编码，请使用支持的 HTTPS 或本机浏览器');
  const hasMedia = (elements: SlideElement[]): boolean =>
    elements.some((e) => (e.kind === 'image' && !!e.media) || (e.kind === 'group' && hasMedia(e.children)));
  // audio / videoOverlay 只覆盖带 timing 播放语义的媒体，且失败按 reason 退回海报，
  // 所以开启它们仍要求 mediaPosters：海报呈现必须是调用方显式接受的结果
  if (!options.mediaPosters && plan.pages.some((p) => hasMedia(p.slide.elements)))
    throw new Error(
      '文稿含内嵌音视频，导出时可能以静态封面呈现（含 audio / videoOverlay 未覆盖或失败的媒体）；请设置 mediaPosters: true 显式允许',
    );
  let configuration: VideoEncoderConfig | undefined,
    codec: 'VP8' | 'VP9' = 'VP9';
  for (const candidate of mp4 ? ['avc1.42001f', 'avc1.42002a', 'avc1.420034'] : ['vp09.00.10.08', 'vp8']) {
    const config: VideoEncoderConfig = {
      codec: candidate,
      width: plan.width,
      height: plan.height,
      framerate: plan.fps,
      bitrate: plan.bitrate,
      latencyMode: 'realtime',
      ...(mp4 ? { avc: { format: 'avc' as const } } : {}),
    };
    if ((await VideoEncoder.isConfigSupported(config)).supported) {
      configuration = config;
      codec = candidate === 'vp8' ? 'VP8' : 'VP9';
      break;
    }
  }
  if (!configuration)
    throw mp4
      ? new CodecError('h264-unavailable', '当前浏览器没有支持此尺寸的 H.264 编码器')
      : new Error('当前浏览器没有支持此尺寸的 VP8/VP9 视频编码器');
  abort();
  // 声明音频轨的依据是预扫描：任意页存在带 timing 播放语义的音频媒体（混音输出固定双声道 48kHz）
  const wantsAudio = !!options.audio && plan.pages.some((p) => audioElements(p.slide.elements).length > 0);
  if (
    mp4
    && wantsAudio
    && (typeof AudioEncoder === 'undefined'
      || typeof AudioData === 'undefined'
      || !(await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 96000 })).supported)
  )
    throw new CodecError('aac-unavailable', '当前浏览器不支持 AAC-LC');
  abort();
  const writer = mp4
    ? new Mp4Writer(plan.width, plan.height, plan.fps, wantsAudio)
    : new WebmWriter(plan.width, plan.height, plan.fps, codec, wantsAudio ? { sampleRate: 48000, channels: 2 } : undefined);
  let failure: unknown,
    frameNumber = 0;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      try {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        writer.addFrame(
          data,
          chunk.timestamp,
          chunk.duration ?? Math.round(1000000 / plan.fps),
          chunk.type === 'key',
          metadata?.decoderConfig?.description,
        );
      } catch (error) {
        failure = error;
      }
    },
    error: (error) => {
      failure = error;
    },
  });
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext('2d');
  if (!context) {
    encoder.close();
    throw new Error('无法获取视频画布');
  }
  const scene = new VideoScene(pres, !!options.showComments);
  // 内嵌视频合成层：videoOverlay 开启时预加载并叠加当前帧（须与 render 同作用域）
  const overlay = options.videoOverlay ? new MediaOverlay(options.onWarning) : null;
  const stop = () => {
    if (encoder.state !== 'closed') encoder.close();
  };
  options.signal?.addEventListener('abort', stop, { once: true });
  const healthy = () => {
    abort();
    if (failure) throw failure;
  };
  const drain = async () => {
    if (encoder.encodeQueueSize < 8) return;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        encoder.removeEventListener('dequeue', ready);
        options.signal?.removeEventListener('abort', cancel);
      };
      const ready = () => {
        if (encoder.encodeQueueSize < 8 || failure) {
          cleanup();
          resolve();
        }
      };
      const cancel = () => {
        cleanup();
        reject(new DOMException('视频导出已取消', 'AbortError'));
      };
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('视频编码器等待超时'));
      }, 30000);
      encoder.addEventListener('dequeue', ready);
      options.signal?.addEventListener('abort', cancel, { once: true });
      ready();
    });
    healthy();
  };
  const render = async (duration: number, slideNumber: number, animations: Animation[] = [], pageTimelineMs?: number) => {
    const count = plan.frames(duration);
    for (let i = 0; i < count; i++) {
      healthy();
      for (const a of animations) a.currentTime = (duration * i) / count;
      await scene.draw(context, plan.width, plan.height);
      healthy();
      // 视频叠加：在 SVG 光栅化之后画当前帧，覆盖海报帧
      if (overlay)
        await overlay.draw(
          context,
          slideNumber,
          (pageTimelineMs ?? 0) + (duration * i) / count,
          plan.width / pres.width,
          plan.height / pres.height,
        );
      await drain();
      const timestamp = Math.round((frameNumber * 1000000) / plan.fps),
        next = Math.round(((frameNumber + 1) * 1000000) / plan.fps);
      const frame = new VideoFrame(canvas, { timestamp, duration: next - timestamp });
      try {
        encoder.encode(frame, { keyFrame: frameNumber % (plan.fps * 2) === 0 });
      } finally {
        frame.close();
      }
      frameNumber++;
      options.onProgress?.({ completed: frameNumber, total: plan.total, slideNumber });
    }
    scene.settle(animations);
    // 退场句柄的完成回调先收束，避免它在下一批入场后重新隐藏同一目标。
    await Promise.resolve();
  };
  try {
    // 音轨片段：音频开关开启时，按渲染循环的时间轴游标换算每个媒体组的起始毫秒。
    // 页时间轴 = [切换][组×N（点击停顿 + 组动画；进页自动批次无停顿）][停留]；媒体在其批次的触发时刻起步
    const clips: AudioClip[] = [];
    encoder.configure(configuration);
    let previous: SVGGElement | undefined;
    // 每段独立向上取整到帧。音频起点必须取实际帧号，否则多次切换会累积提前。
    const clockMs = () => (frameNumber * 1000) / plan.fps;
    const segmentMs = (ms: number) => (plan.frames(ms) * 1000) / plan.fps;
    for (const page of plan.pages) {
      const pageStartMs = clockMs();
      healthy();
      // 视频是线性播放：没有人点触发形状，交互序列的入场目标整页保持隐藏
      const hidden = options.animations === false ? staticHidden(page.slide) : playbackHidden(page.slide, 0);
      const transitionMs = previous && page.transition ? page.transition : 0;
      const current = await scene.page(page.slide, [...hidden]);
      healthy();
      // 组 g 的触发时刻 = 页起点 + 切换 + 前 g 组时长；音轨与视频叠加共用同一换算
      const groupStarts: number[] = [];
      {
        let cursorMs = pageStartMs + (transitionMs ? segmentMs(transitionMs) : 0);
        page.groups.forEach((group, index) => {
          groupStarts.push(cursorMs);
          const pause = page.pauses[index];
          cursorMs += (pause ? segmentMs(pause) : 0) + segmentMs(groupDuration(group));
        });
      }
      if (overlay) await overlay.load(pres, page.slide, page.slideNumber, groupStarts);
      let cursorMs = pageStartMs;
      if (transitionMs) {
        await render(page.transition!, page.slideNumber, scene.transition(previous!, current, page.slide), cursorMs);
        cursorMs = clockMs();
      }
      previous?.remove();
      if (options.audio) {
        for (const element of audioElements(page.slide.elements)) {
          const playback = element.media.playback!;
          const startsAt = groupStarts.length ? groupStarts[Math.min(playback.clickGroup, groupStarts.length - 1)] : cursorMs;
          // 失败分级：音频媒体解不出 = 用户核心意图受损，显式抛错；
          // 视频提轨（增强能力）失败不阻断（无轨视频常见），经 onWarning 用稳定 reason 暴露
          let decoded;
          try {
            decoded = await decodeClip(element.media.src!, options.signal);
          } catch (error) {
            if (!(error instanceof DOMException && error.name === 'AbortError') && element.media.kind === 'video') {
              options.onWarning?.('video-audio-decode-failed', { slideNumber: page.slideNumber, elementName: element.name ?? '' });
              continue;
            }
            throw error;
          }
          healthy();
          clips.push({
            samples: decoded.samples,
            sampleRate: decoded.sampleRate,
            channels: decoded.channels,
            startMs: startsAt,
            loop: playback.loop,
            volume: playback.volume,
            endMs: playback.loop ? undefined : startsAt + (decoded.samples.length / decoded.channels / decoded.sampleRate) * 1000,
          });
        }
      }
      for (const [index, group] of page.groups.entries()) {
        const pause = page.pauses[index];
        if (pause) {
          await render(pause, page.slideNumber, undefined, cursorMs);
          cursorMs = clockMs();
        }
        await render(groupDuration(group), page.slideNumber, scene.group(current, group), cursorMs);
        cursorMs = clockMs();
      }
      await render(page.hold, page.slideNumber, undefined, cursorMs);
      previous = current;
    }
    await encoder.flush();
    healthy();
    // 按实际输出帧数裁剪混音，使尾帧进位不截断音轨。
    if (options.audio && clips.length) {
      const totalMs = Math.round((frameNumber / plan.fps) * 1000);
      const mixed = mixAudioClips(clips, totalMs, { sampleRate: 48000, channels: 2 });
      await encodeAudioTrack(writer, mixed, 48000, 2, options.signal);
    }
    return writer.finish();
  } finally {
    options.signal?.removeEventListener('abort', stop);
    stop();
    overlay?.dispose();
    scene.dispose();
    canvas.width = canvas.height = 0;
  }
}
