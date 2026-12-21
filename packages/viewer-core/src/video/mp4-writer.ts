/** ISO BMFF 非分片快启。实时基线编码禁止 B 帧，样本顺序即解码顺序。 */
type Bytes = Uint8Array<ArrayBuffer>;
const bytes = (...values: number[]) => new Uint8Array(values);
const short = (n: number) => bytes(n >>> 8, n);
const long = (n: number) => bytes(n >>> 24, n >>> 16, n >>> 8, n);
const text = (s: string) => new TextEncoder().encode(s);
const zeros = (length: number) => new Uint8Array(length);
function concat(parts: readonly Uint8Array[]): Bytes {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = zeros(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}
const box = (name: string, ...parts: Uint8Array[]) => concat([long(8 + parts.reduce((n, p) => n + p.byteLength, 0)), text(name), ...parts]);
const full = (name: string, flags: number, ...parts: Uint8Array[]) => box(name, long(flags), ...parts);
const matrix = concat([long(65536), zeros(12), long(65536), zeros(12), long(1 << 30)]);
const reference = concat([zeros(6), short(1)]);
interface Sample {
  bytes: Bytes;
  key: boolean;
  timestamp: number;
  duration: number;
}
interface Track {
  audio: boolean;
  priming: number;
  description?: Bytes;
  samples: Sample[];
}
export class CodecError extends Error {
  constructor(
    readonly reason: 'h264-unavailable' | 'aac-unavailable' | 'invalid-mp4-sample' | 'mp4-limit',
    detail: string,
  ) {
    super(reason + ': ' + detail);
  }
}
function descriptor(tag: number, ...parts: Uint8Array[]) {
  const data = concat(parts);
  if (data.length > 127) throw new CodecError('invalid-mp4-sample', 'AAC 解码描述过长');
  return concat([bytes(tag, data.length), data]);
}
function entry(track: Track, width: number, height: number) {
  const config = track.description;
  if (!config?.length) throw new CodecError('invalid-mp4-sample', '编码器缺少解码配置');
  if (track.audio) {
    const decoder = descriptor(4, bytes(0x40, 0x15, 0, 0, 0), long(96000), long(96000), descriptor(5, config));
    const es = descriptor(3, short(2), bytes(0), decoder, descriptor(6, bytes(2)));
    return box('mp4a', reference, zeros(8), short(2), short(16), zeros(4), long(48000 * 65536), full('esds', 0, es));
  }
  return box(
    'avc1',
    reference,
    zeros(16),
    short(width),
    short(height),
    long(72 * 65536),
    long(72 * 65536),
    zeros(4),
    short(1),
    zeros(32),
    short(24),
    short(65535),
    box('avcC', config),
  );
}
function trackBox(track: Track, offset: number, width: number, height: number, duration: number, fps: number) {
  const { audio, samples } = track;
  const scale = audio ? 48000 : fps;
  const sampleDuration = audio ? 1024 : 1;
  const ticks = samples.length * sampleDuration;
  const size = audio ? zeros(8) : concat([long(width * 65536), long(height * 65536)]);
  const tkhd = full(
    'tkhd',
    7,
    zeros(8),
    long(audio ? 2 : 1),
    zeros(4),
    long(duration),
    zeros(12),
    short(audio ? 256 : 0),
    short(0),
    matrix,
    size,
  );
  const mdhd = full('mdhd', 0, zeros(8), long(scale), long(ticks), short(0x55c4), short(0));
  const hdlr = full('hdlr', 0, zeros(4), text(audio ? 'soun' : 'vide'), zeros(12), text(audio ? 'SoundHandler' : 'VideoHandler'), bytes(0));
  const header = audio ? full('smhd', 0, zeros(4)) : full('vmhd', 1, zeros(8));
  const dinf = box('dinf', full('dref', 0, long(1), full('url ', 1)));
  const stsd = full('stsd', 0, long(1), entry(track, width, height));
  const stts = full('stts', 0, long(1), long(samples.length), long(sampleDuration));
  const stsc = full('stsc', 0, long(1), long(1), long(samples.length), long(1));
  const stsz = full('stsz', 0, long(0), long(samples.length), concat(samples.map((s) => long(s.bytes.length))));
  const stco = full('stco', 0, long(1), long(offset));
  const keys = samples.flatMap((s, i) => (s.key ? [long(i + 1)] : []));
  const sync = audio ? zeros(0) : full('stss', 0, long(keys.length), concat(keys));
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco, sync);
  const media = box('mdia', mdhd, hdlr, box('minf', header, dinf, stbl));
  const trim = audio ? box('edts', full('elst', 0, long(1), long(duration), long(track.priming), long(65536))) : zeros(0);
  return box('trak', tkhd, trim, media);
}
export class Mp4Writer {
  private video: Track = { audio: false, priming: 0, samples: [] };
  private sound: Track = { audio: true, priming: 0, samples: [] };
  private length = 0;
  constructor(
    private width: number,
    private height: number,
    private fps: number,
    private audio: boolean,
  ) {}
  private append(track: Track, sample: Sample, description?: AllowSharedBufferSource) {
    if (description) {
      const raw = ArrayBuffer.isView(description)
        ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
        : new Uint8Array(description);
      if (track.description && (raw.length !== track.description.length || raw.some((v, i) => track.description![i] !== v)))
        throw new CodecError('invalid-mp4-sample', '视频或音频的解码配置发生变化');
      track.description = new Uint8Array(raw);
    }
    const last = track.samples[track.samples.length - 1];
    if (!sample.bytes.length || (!last && !sample.key) || (last && sample.timestamp <= last.timestamp))
      throw new CodecError('invalid-mp4-sample', '首帧须为关键帧，时间戳必须递增');
    this.length += sample.bytes.length;
    if (this.length > 256 * 1024 * 1024) throw new CodecError('mp4-limit', 'MP4 数据超过 256 MiB');
    track.samples.push(sample);
  }
  addFrame(bytes: Bytes, timestamp: number, duration: number, key: boolean, config?: AllowSharedBufferSource) {
    this.append(this.video, { bytes, timestamp, duration, key }, config);
  }
  setPriming(samples: number) {
    if (!Number.isSafeInteger(samples) || samples < 0) throw new CodecError('invalid-mp4-sample', 'AAC 预填充长度无效');
    this.sound.priming = samples;
  }
  addAudio(bytes: Bytes, timestamp: number, config?: AllowSharedBufferSource) {
    this.append(this.sound, { bytes, timestamp, duration: (1024 / 48000) * 1e6, key: true }, config);
  }
  finish() {
    const duration = Math.round((this.video.samples.length / this.fps) * 1000);
    if (!duration || (this.audio && !this.sound.samples.length)) throw new CodecError('invalid-mp4-sample', '缺少编码后的音视频样本');
    const ftyp = box('ftyp', text('isom'), long(512), text('isomiso2avc1mp41'));
    const mvhd = full(
      'mvhd',
      0,
      zeros(8),
      long(1000),
      long(duration),
      long(65536),
      short(256),
      zeros(10),
      matrix,
      zeros(24),
      long(this.audio ? 3 : 2),
    );
    const videoSize = this.video.samples.reduce((n, s) => n + s.bytes.length, 0);
    const movie = (pos: number) =>
      box(
        'moov',
        mvhd,
        trackBox(this.video, pos, this.width, this.height, duration, this.fps),
        ...(this.audio ? [trackBox(this.sound, pos + videoSize, this.width, this.height, duration, this.fps)] : []),
      );
    const moov = movie(ftyp.length + movie(0).length + 8);
    const chunks = [
      ftyp,
      moov,
      long(this.length + 8),
      text('mdat'),
      ...this.video.samples.map((s) => s.bytes),
      ...this.sound.samples.map((s) => s.bytes),
    ];
    return new Blob(chunks, { type: 'video/mp4' });
  }
}
