import { CodecError } from './mp4-writer';

// 部分平台把 AAC 首包时间戳截到零。用同配置的独立短流测量原始包解码后的位置，
// 不把探测信号混入用户音轨，也不依赖用户音频含非静音段。
export async function aacDelay(config: AudioEncoderConfig, signal?: AbortSignal): Promise<number> {
  if (typeof AudioDecoder === 'undefined') throw new CodecError('aac-unavailable', '无法测量 AAC 编码延迟');
  const { sampleRate, numberOfChannels } = config;
  const frame = 1024;
  const marker = new Float32Array(512);
  let state = 1;
  for (let i = 0; i < marker.length; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    marker[i] = state / 4294967296 - 0.5;
  }
  const packets: EncodedAudioChunk[] = [];
  let format: AudioDecoderConfig | undefined;
  let failure: unknown;
  const error = (reason: unknown) => {
    failure = reason;
  };
  const encoder = new AudioEncoder({
    error,
    output(chunk, meta) {
      packets.push(chunk);
      format ??= meta?.decoderConfig;
    },
  });
  let decoder: AudioDecoder | undefined;
  const close = () => {
    if (encoder.state !== 'closed') encoder.close();
    if (decoder && decoder.state !== 'closed') decoder.close();
  };
  signal?.addEventListener('abort', close, { once: true });
  try {
    signal?.throwIfAborted();
    encoder.configure(config);
    for (let i = 0; i < 6; i++) {
      const data = new Float32Array(frame * numberOfChannels);
      if (i === 1) for (let j = 0; j < marker.length; j++) data.fill(marker[j], j * numberOfChannels, (j + 1) * numberOfChannels);
      const raw = new AudioData({
        format: 'f32',
        data,
        sampleRate,
        numberOfChannels,
        numberOfFrames: frame,
        timestamp: Math.round((1e6 * i * frame) / sampleRate),
      });
      try {
        encoder.encode(raw);
      } finally {
        raw.close();
      }
    }
    await encoder.flush();
    if (failure) throw failure;
    if (!format || !(await AudioDecoder.isConfigSupported(format)).supported)
      throw new CodecError('aac-unavailable', '无法解码 AAC 探测流');
    signal?.throwIfAborted();
    const pcm = new Float32Array(packets.length * frame);
    let offset = 0;
    decoder = new AudioDecoder({
      error,
      output(raw) {
        try {
          raw.copyTo(pcm.subarray(offset), { planeIndex: 0, format: 'f32-planar' });
          offset += raw.numberOfFrames;
        } catch (reason) {
          error(reason);
        } finally {
          raw.close();
        }
      },
    });
    decoder.configure(format);
    for (const chunk of packets) decoder.decode(chunk);
    await decoder.flush();
    if (failure) throw failure;
    // 在采样时钟上取互相关最大值。幅度太弱或探测流被截断时拒绝生成错位文件。
    let best = 0,
      delay = -1;
    for (let start = frame; start + marker.length <= offset; start++) {
      let correlation = 0;
      for (let j = 0; j < marker.length; j++) correlation += pcm[start + j] * marker[j];
      if (correlation > best) {
        best = correlation;
        delay = start - frame;
      }
    }
    if (best < marker.reduce((sum, x) => sum + x * x, 0) * 0.1) throw new CodecError('invalid-mp4-sample', 'AAC 编码延迟探测失败');
    return delay;
  } catch (reason) {
    signal?.throwIfAborted();
    throw failure ?? reason;
  } finally {
    signal?.removeEventListener('abort', close);
    close();
  }
}
