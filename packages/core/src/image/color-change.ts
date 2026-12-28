/**
 * 纯 JS 图片色键透明（`<a:blip><a:clrChange>`）转码器。
 *
 * 零外部新依赖，复用 `fflate.inflateSync`、`image/dib` 与 `image/tiff`；
 * Worker / Node 均安全，零命中直通原图，不支持的格式或畸形输入优雅返回 null。
 */
import { inflateSync } from 'fflate';
import { decodeDib, encodePng } from './dib';
import { isTiff, tiffToPng } from './tiff';

const MAX_DIM = 16384;
const MAX_PIXELS = 16_000_000;
const MAX_IDAT_BYTES = 64 * 1024 * 1024;
const MAX_ICC_BYTES = 256 * 1024;
const MAX_CHUNKS = 65536;

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHUNK_IHDR = 0x49484452;
const CHUNK_PLTE = 0x504c5445;
const CHUNK_TRNS = 0x74524e53;
const CHUNK_SRGB = 0x73524742;
const CHUNK_ICCP = 0x69434350;
const CHUNK_IDAT = 0x49444154;
const CHUNK_IEND = 0x49454e44;

// ICC PCS (D50 XYZ) → 线性 sRGB（Bradford D50→D65 色适应 × XYZ_D65→linear sRGB）。
const D50_TO_SRGB = [
  [3.1338561, -1.6168667, -0.4906146],
  [-0.9787684, 1.9161415, 0.033454],
  [0.0719453, -0.2289914, 1.4052427],
] as const;

let linSrgbLut: Uint8Array | null = null;

function srgbByte(linear: number): number {
  if (linear <= 0) return 0;
  if (linear >= 1) return 255;
  if (linear <= 0.0031308) return Math.round(linear * 3294.6);
  if (!linSrgbLut) {
    const lut = new Uint8Array(4097);
    for (let i = 0; i <= 4096; i++) {
      const c = i / 4096;
      lut[i] = Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
    }
    linSrgbLut = lut;
  }
  return linSrgbLut[(linear * 4096 + 0.5) | 0];
}

interface IccRgbTransform {
  readonly m: readonly [number, number, number, number, number, number, number, number, number];
  readonly rLut: Float32Array;
  readonly gLut: Float32Array;
  readonly bLut: Float32Array;
}

function parseIccTrc(icc: Uint8Array, dv: DataView, off: number, len: number): Float32Array | null {
  if (len < 12 || off + len > icc.length) return null;
  const type = dv.getUint32(off);
  const lut = new Float32Array(256);
  if (type === 0x63757276) {
    // 'curv'
    const count = dv.getUint32(off + 8);
    if (count === 0) {
      for (let i = 0; i < 256; i++) lut[i] = i / 255;
      return lut;
    }
    if (count === 1) {
      if (len < 14) return null;
      const g = dv.getUint16(off + 12) / 256;
      for (let i = 0; i < 256; i++) lut[i] = (i / 255) ** g;
      return lut;
    }
    if (12 + count * 2 > len) return null;
    for (let i = 0; i < 256; i++) {
      const pos = (i / 255) * (count - 1);
      const lo = Math.min(count - 2, pos | 0);
      const frac = pos - lo;
      const a = dv.getUint16(off + 12 + lo * 2) / 65535;
      const b = dv.getUint16(off + 12 + (lo + 1) * 2) / 65535;
      lut[i] = a + (b - a) * frac;
    }
    return lut;
  }
  if (type === 0x70617261) {
    // 'para' (ICC v4 parametricCurveType)
    const fn = dv.getUint16(off + 8);
    const need = fn === 0 ? 16 : fn === 1 ? 24 : fn === 2 ? 28 : fn === 3 ? 32 : fn === 4 ? 40 : 0;
    if (!need || len < need) return null;
    const p = (idx: number): number => dv.getInt32(off + 12 + idx * 4) / 65536;
    const g = p(0);
    const a = fn >= 1 ? p(1) : 1;
    const b = fn >= 1 ? p(2) : 0;
    const c = fn >= 2 ? p(3) : 0;
    const d = fn >= 3 ? p(4) : 0;
    const e = fn === 4 ? p(5) : 0;
    const f = fn === 4 ? p(6) : 0;
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      let y: number;
      if (fn === 0) y = x ** g;
      else if (fn === 1) y = a * x + b >= 0 ? (a * x + b) ** g : 0;
      else if (fn === 2) y = a * x + b >= 0 ? (a * x + b) ** g + c : c;
      else if (fn === 3) y = x >= d ? (a * x + b) ** g : c * x;
      else y = x >= d ? (a * x + b) ** g + e : c * x + f;
      lut[i] = y < 0 ? 0 : y > 1 ? 1 : y;
    }
    return lut;
  }
  return null;
}

/**
 * 解析 PNG iCCP 块中的 RGB Matrix+TRC ICC 配置文件，得到原色彩空间 → sRGB 变换。
 *
 * 实测 PowerPoint / macOS 截图（如 eddi p13 的 SyncMaster ICC）带 iCCP 时，
 * PowerPoint 吸管与 Office 渲染均在 sRGB 空间执行色键匹配；转换到 sRGB 既让色键精确命中，
 * 又能保证重新编码为无 iCCP 的 sRGB PNG 时前景色彩零偏移。
 */
function parsePngIccp(iccp: Uint8Array): IccRgbTransform | null {
  try {
    let nul = -1;
    const limit = Math.min(iccp.length, 80);
    for (let i = 1; i < limit; i++) {
      if (iccp[i] === 0) {
        nul = i;
        break;
      }
    }
    if (nul < 1 || nul + 8 > iccp.length || iccp[nul + 1] !== 0) return null;
    const z = iccp.subarray(nul + 2);
    const cmf = z[0];
    const flg = z[1];
    if ((cmf & 0x0f) !== 8 || cmf >>> 4 > 7 || ((cmf << 8) | flg) % 31 !== 0 || (flg & 0x20) !== 0) return null;
    const icc = inflateSync(z.subarray(2, z.length - 4), { out: new Uint8Array(MAX_ICC_BYTES + 1) });
    if (icc.length < 132 || icc.length > MAX_ICC_BYTES) return null;
    const dv = new DataView(icc.buffer, icc.byteOffset, icc.byteLength);
    // 校验 ICC 头：signature='acsp', colorSpace='RGB ', PCS='XYZ '。
    if (dv.getUint32(36) !== 0x61637370 || dv.getUint32(16) !== 0x52474220 || dv.getUint32(20) !== 0x58595a20) return null;
    const tagCount = dv.getUint32(128);
    if (tagCount === 0 || tagCount > 128 || 132 + tagCount * 12 > icc.length) return null;

    const tags = new Map<number, [number, number]>();
    for (let i = 0; i < tagCount; i++) {
      const o = 132 + i * 12;
      tags.set(dv.getUint32(o), [dv.getUint32(o + 4), dv.getUint32(o + 8)]);
    }
    const readXyz = (sig: number): [number, number, number] | null => {
      const entry = tags.get(sig);
      if (!entry || entry[1] < 20 || entry[0] + entry[1] > icc.length || dv.getUint32(entry[0]) !== 0x58595a20) return null;
      return [dv.getInt32(entry[0] + 8) / 65536, dv.getInt32(entry[0] + 12) / 65536, dv.getInt32(entry[0] + 16) / 65536];
    };
    const rXyz = readXyz(0x7258595a); // rXYZ
    const gXyz = readXyz(0x6758595a); // gXYZ
    const bXyz = readXyz(0x6258595a); // bXYZ
    const rTag = tags.get(0x72545243); // rTRC
    const gTag = tags.get(0x67545243); // gTRC
    const bTag = tags.get(0x62545243); // bTRC
    if (!rXyz || !gXyz || !bXyz || !rTag || !gTag || !bTag) return null;
    const rLut = parseIccTrc(icc, dv, rTag[0], rTag[1]);
    const gLut = parseIccTrc(icc, dv, gTag[0], gTag[1]);
    const bLut = parseIccTrc(icc, dv, bTag[0], bTag[1]);
    if (!rLut || !gLut || !bLut) return null;

    const d = D50_TO_SRGB;
    const m = [
      d[0][0] * rXyz[0] + d[0][1] * rXyz[1] + d[0][2] * rXyz[2],
      d[0][0] * gXyz[0] + d[0][1] * gXyz[1] + d[0][2] * gXyz[2],
      d[0][0] * bXyz[0] + d[0][1] * bXyz[1] + d[0][2] * bXyz[2],
      d[1][0] * rXyz[0] + d[1][1] * rXyz[1] + d[1][2] * rXyz[2],
      d[1][0] * gXyz[0] + d[1][1] * gXyz[1] + d[1][2] * gXyz[2],
      d[1][0] * bXyz[0] + d[1][1] * bXyz[1] + d[1][2] * bXyz[2],
      d[2][0] * rXyz[0] + d[2][1] * rXyz[1] + d[2][2] * rXyz[2],
      d[2][0] * gXyz[0] + d[2][1] * gXyz[1] + d[2][2] * gXyz[2],
      d[2][0] * bXyz[0] + d[2][1] * bXyz[1] + d[2][2] * bXyz[2],
    ] as const;
    return { m, rLut, gLut, bLut };
  } catch {
    return null;
  }
}

function applyIccToSrgb(rgba: Uint8Array, icc: IccRgbTransform): void {
  const { m, rLut, gLut, bLut } = icc;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = m;
  for (let i = 0; i < rgba.length; i += 4) {
    const lr = rLut[rgba[i]];
    const lg = gLut[rgba[i + 1]];
    const lb = bLut[rgba[i + 2]];
    rgba[i] = srgbByte(m0 * lr + m1 * lg + m2 * lb);
    rgba[i + 1] = srgbByte(m3 * lr + m4 * lg + m5 * lb);
    rgba[i + 2] = srgbByte(m6 * lr + m7 * lg + m8 * lb);
  }
}

export type RgbaTuple = readonly [number, number, number, number];

export interface ColorChangeRule {
  readonly from: RgbaTuple;
  readonly to: RgbaTuple;
  /** ECMA-376 §20.1.8.16 useA；true 时同时比对源 alpha 并写入目标 alpha，false 时仅比对 RGB。 */
  readonly useA: boolean;
  /** useA=false 且 clrTo 未显式设 alpha 时为 true，替换时保留像素原有 alpha。 */
  readonly preserveAlpha?: boolean;
}

interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/** 将 `rgb(...)` / `rgba(...)` / `#RRGGBB` 转为 `[r, g, b, a]`（0..255）。 */
export function parseCssRgba(css: string): RgbaTuple | null {
  const m = css.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(',').map((s) => Number(s.trim()));
    if (parts.length < 3 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1]) || !Number.isFinite(parts[2])) {
      return null;
    }
    const a = parts.length >= 4 && Number.isFinite(parts[3]) ? clampByte(parts[3] * 255) : 255;
    return [clampByte(parts[0]), clampByte(parts[1]), clampByte(parts[2]), a];
  }
  const hex = css.startsWith('#') ? css.slice(1) : css;
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 255];
  }
  return null;
}

/** 构造稳定的规则列表缓存键，确保同图同规则跨页复用同一份转码结果。 */
export function colorChangeRulesKey(rules: readonly ColorChangeRule[]): string {
  return rules
    .map((rule) => {
      const keepA = !rule.useA && (rule.preserveAlpha ?? rule.to[3] === 255);
      return `${rule.from.join(',')}>${rule.to.join(',')}:${rule.useA ? 1 : 0}${keepA ? 'k' : ''}`;
    })
    .join(';');
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

function isBmp(bytes: Uint8Array): boolean {
  return bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d;
}

function pngChannels(colorType: number, bitDepth: number): number {
  switch (colorType) {
    case 0:
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16 ? 1 : 0;
    case 2:
      return bitDepth === 8 || bitDepth === 16 ? 3 : 0;
    case 3:
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 ? 1 : 0;
    case 4:
      return bitDepth === 8 || bitDepth === 16 ? 2 : 0;
    case 6:
      return bitDepth === 8 || bitDepth === 16 ? 4 : 0;
    default:
      return 0;
  }
}

/** 纯 JS 非隔行 PNG 解码器（bitDepth 1/2/4/8/16，colorType 0/2/3+PLTE+tRNS/4/6，5 种滤波器）。 */
function decodePng(bytes: Uint8Array): DecodedImage | null {
  if (!isPng(bytes)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let channels = 0;
  let seenIhdr = false;
  let seenIdat = false;
  let idatEnded = false;
  let seenIend = false;
  let seenSrgb = false;
  let plte: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  let iccp: Uint8Array | null = null;
  const idatChunks: Uint8Array[] = [];
  let idatTotal = 0;

  let at = 8;
  let chunks = 0;
  while (at + 12 <= bytes.length) {
    if (++chunks > MAX_CHUNKS) return null;
    const length = dv.getUint32(at);
    const type = dv.getUint32(at + 4);
    if (length > bytes.length - at - 12) return null;
    const dataOff = at + 8;

    if (at === 8 && (type !== CHUNK_IHDR || length !== 13)) return null;

    if (type === CHUNK_IHDR) {
      if (seenIhdr || length !== 13) return null;
      seenIhdr = true;
      width = dv.getUint32(dataOff);
      height = dv.getUint32(dataOff + 4);
      bitDepth = bytes[dataOff + 8];
      colorType = bytes[dataOff + 9];
      const comp = bytes[dataOff + 10];
      const flt = bytes[dataOff + 11];
      const interlace = bytes[dataOff + 12];
      channels = pngChannels(colorType, bitDepth);
      if (
        width <= 0
        || height <= 0
        || width > MAX_DIM
        || height > MAX_DIM
        || width * height > MAX_PIXELS
        || !channels
        || comp !== 0
        || flt !== 0
        || interlace !== 0
      ) {
        return null;
      }
    } else if (type === CHUNK_PLTE) {
      if (seenIdat || plte || colorType === 0 || colorType === 4 || length === 0 || length > 768 || length % 3 !== 0) {
        return null;
      }
      plte = bytes.subarray(dataOff, dataOff + length);
    } else if (type === CHUNK_TRNS) {
      if (seenIdat || trns) return null;
      if (colorType === 0) {
        if (length !== 2) return null;
      } else if (colorType === 2) {
        if (length !== 6) return null;
      } else if (colorType === 3) {
        if (!plte || length > plte.length / 3) return null;
      } else {
        return null;
      }
      trns = bytes.subarray(dataOff, dataOff + length);
    } else if (type === CHUNK_SRGB) {
      if (!seenIdat) seenSrgb = true;
    } else if (type === CHUNK_ICCP) {
      if (!seenIdat && !iccp) iccp = bytes.subarray(dataOff, dataOff + length);
    } else if (type === CHUNK_IDAT) {
      if (idatEnded) return null;
      seenIdat = true;
      idatTotal += length;
      if (idatTotal > MAX_IDAT_BYTES) return null;
      if (length > 0) idatChunks.push(bytes.subarray(dataOff, dataOff + length));
    } else if (type === CHUNK_IEND) {
      if (length !== 0) return null;
      seenIend = true;
      break;
    } else {
      if (seenIdat) idatEnded = true;
      // PNG 关键块（首字节第 5 位为 0）未知时不能静默跳过。
      if ((bytes[at + 4] & 0x20) === 0) return null;
    }

    at += length + 12;
  }

  if (!seenIhdr || !seenIend || !seenIdat || idatTotal < 6) return null;
  if (colorType === 3 && !plte) return null;

  let zlibData: Uint8Array;
  if (idatChunks.length === 1) {
    zlibData = idatChunks[0];
  } else {
    zlibData = new Uint8Array(idatTotal);
    let off = 0;
    for (const part of idatChunks) {
      zlibData.set(part, off);
      off += part.length;
    }
  }

  // RFC 1950 zlib 头校验：CM=8 (Deflate)、CINFO<=7、FCHECK 模 31 为 0、不含预设字典 FDICT。
  const cmf = zlibData[0];
  const flg = zlibData[1];
  if ((cmf & 0x0f) !== 8 || cmf >>> 4 > 7 || ((cmf << 8) | flg) % 31 !== 0 || (flg & 0x20) !== 0) {
    return null;
  }

  const rowBytes = Math.floor((width * channels * bitDepth + 7) / 8);
  const stride = rowBytes + 1;
  const expected = stride * height;
  // 预分配 expected + 1 定长缓冲：既阻止 Deflate 炸弹 OOM，又能识别解压输出超长或截断。
  const raw = inflateSync(zlibData.subarray(2, zlibData.length - 4), { out: new Uint8Array(expected + 1) });
  if (raw.length !== expected) return null;

  const bpp = Math.max(1, (channels * bitDepth) >> 3);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    const filter = raw[rowOff];
    const cur = rowOff + 1;
    const prev = cur - stride;
    if (filter === 0) continue;
    if (filter === 1) {
      for (let i = bpp; i < rowBytes; i++) {
        raw[cur + i] = (raw[cur + i] + raw[cur + i - bpp]) & 0xff;
      }
    } else if (filter === 2) {
      if (y > 0) {
        for (let i = 0; i < rowBytes; i++) {
          raw[cur + i] = (raw[cur + i] + raw[prev + i]) & 0xff;
        }
      }
    } else if (filter === 3) {
      for (let i = 0; i < rowBytes; i++) {
        const a = i >= bpp ? raw[cur + i - bpp] : 0;
        const b = y > 0 ? raw[prev + i] : 0;
        raw[cur + i] = (raw[cur + i] + ((a + b) >>> 1)) & 0xff;
      }
    } else if (filter === 4) {
      for (let i = 0; i < rowBytes; i++) {
        const a = i >= bpp ? raw[cur + i - bpp] : 0;
        const b = y > 0 ? raw[prev + i] : 0;
        const c = y > 0 && i >= bpp ? raw[prev + i - bpp] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        raw[cur + i] = (raw[cur + i] + pr) & 0xff;
      }
    } else {
      return null;
    }
  }

  const rgba = new Uint8Array(width * height * 4);

  // 8-bit RGBA 快路径：覆盖绝大多数演示文稿 PNG，整行块拷贝。
  if (colorType === 6 && bitDepth === 8) {
    for (let y = 0; y < height; y++) {
      const cur = y * stride + 1;
      rgba.set(raw.subarray(cur, cur + width * 4), y * width * 4);
    }
    if (!seenSrgb && iccp) {
      const transform = parsePngIccp(iccp);
      if (transform) applyIccToSrgb(rgba, transform);
    }
    return { width, height, rgba };
  }

  const trnsGray = trns && colorType === 0 ? (trns[0] << 8) | trns[1] : -1;
  const trnsR = trns && colorType === 2 ? (trns[0] << 8) | trns[1] : -1;
  const trnsG = trns && colorType === 2 ? (trns[2] << 8) | trns[3] : -1;
  const trnsB = trns && colorType === 2 ? (trns[4] << 8) | trns[5] : -1;
  const mask = bitDepth < 8 ? (1 << bitDepth) - 1 : 0xff;
  const grayScale = bitDepth < 8 ? 255 / mask : 1;

  for (let y = 0; y < height; y++) {
    const cur = y * stride + 1;
    let dst = y * width * 4;
    if (colorType === 2) {
      if (bitDepth === 8) {
        for (let x = 0, src = cur; x < width; x++, src += 3, dst += 4) {
          const r = raw[src];
          const g = raw[src + 1];
          const b = raw[src + 2];
          rgba[dst] = r;
          rgba[dst + 1] = g;
          rgba[dst + 2] = b;
          rgba[dst + 3] = trns && r === trnsR && g === trnsG && b === trnsB ? 0 : 255;
        }
      } else {
        for (let x = 0, src = cur; x < width; x++, src += 6, dst += 4) {
          const r16 = (raw[src] << 8) | raw[src + 1];
          const g16 = (raw[src + 2] << 8) | raw[src + 3];
          const b16 = (raw[src + 4] << 8) | raw[src + 5];
          rgba[dst] = raw[src];
          rgba[dst + 1] = raw[src + 2];
          rgba[dst + 2] = raw[src + 4];
          rgba[dst + 3] = trns && r16 === trnsR && g16 === trnsG && b16 === trnsB ? 0 : 255;
        }
      }
    } else if (colorType === 6) {
      // 16-bit RGBA：取每个大端样本高字节。
      for (let x = 0, src = cur; x < width; x++, src += 8, dst += 4) {
        rgba[dst] = raw[src];
        rgba[dst + 1] = raw[src + 2];
        rgba[dst + 2] = raw[src + 4];
        rgba[dst + 3] = raw[src + 6];
      }
    } else if (colorType === 4) {
      const step = bitDepth === 16 ? 4 : 2;
      const aOff = bitDepth === 16 ? 2 : 1;
      for (let x = 0, src = cur; x < width; x++, src += step, dst += 4) {
        const g = raw[src];
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = raw[src + aOff];
      }
    } else if (colorType === 3) {
      const pal = plte!;
      for (let x = 0; x < width; x++, dst += 4) {
        const idx = bitDepth === 8 ? raw[cur + x] : (raw[cur + ((x * bitDepth) >> 3)] >> (8 - bitDepth - ((x * bitDepth) & 7))) & mask;
        const pi = idx * 3;
        if (pi + 2 >= pal.length) return null;
        rgba[dst] = pal[pi];
        rgba[dst + 1] = pal[pi + 1];
        rgba[dst + 2] = pal[pi + 2];
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    } else {
      // colorType === 0（灰度 1/2/4/8/16-bit）
      for (let x = 0; x < width; x++, dst += 4) {
        let sample: number;
        let g8: number;
        if (bitDepth === 16) {
          const src = cur + x * 2;
          sample = (raw[src] << 8) | raw[src + 1];
          g8 = raw[src];
        } else if (bitDepth === 8) {
          sample = raw[cur + x];
          g8 = sample;
        } else {
          sample = (raw[cur + ((x * bitDepth) >> 3)] >> (8 - bitDepth - ((x * bitDepth) & 7))) & mask;
          g8 = sample * grayScale;
        }
        rgba[dst] = g8;
        rgba[dst + 1] = g8;
        rgba[dst + 2] = g8;
        rgba[dst + 3] = trns && sample === trnsGray ? 0 : 255;
      }
    }
  }

  if (!seenSrgb && iccp && (colorType === 2 || colorType === 3 || colorType === 6)) {
    const transform = parsePngIccp(iccp);
    if (transform) applyIccToSrgb(rgba, transform);
  }
  return { width, height, rgba };
}

function decodeBmp(bytes: Uint8Array): DecodedImage | null {
  if (!isBmp(bytes)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bfOffBits = dv.getUint32(10, true);
  const hdrSize = dv.getUint32(14, true);
  let w = 0;
  let h = 0;
  if (hdrSize === 12) {
    w = dv.getInt16(18, true);
    h = dv.getInt16(20, true);
  } else if (hdrSize >= 16) {
    w = dv.getInt32(18, true);
    h = dv.getInt32(22, true);
  } else {
    return null;
  }
  const absH = Math.abs(h);
  if (w <= 0 || absH <= 0 || w > MAX_DIM || absH > MAX_DIM || w * absH > MAX_PIXELS) return null;
  if (bfOffBits < 14 + hdrSize || bfOffBits >= bytes.length) return null;
  const dib = decodeDib(bytes, 14, bfOffBits - 14, bfOffBits, bytes.length - bfOffBits);
  return dib ? { width: dib.w, height: dib.h, rgba: dib.rgba } : null;
}

function decodeImage(bytes: Uint8Array): DecodedImage | null {
  if (isPng(bytes)) return decodePng(bytes);
  if (isBmp(bytes)) return decodeBmp(bytes);
  if (isTiff(bytes)) {
    const png = tiffToPng(bytes);
    return png ? decodePng(png) : null;
  }
  return null;
}

/**
 * 按顺序对图像字节应用 `<a:clrChange>` 色键替换并重新编码为 RGBA PNG。
 *
 * - 无命中像素时直接返回 null，调用方复用原图，避免无谓重编码；
 * - 不支持的格式（如 JPEG、隔行 PNG）或畸形/截断数据返回 null 回退原图，绝不抛未捕获异常。
 */
export function applyColorChanges(bytes: Uint8Array, rules: readonly ColorChangeRule[]): Uint8Array | null {
  if (!rules.length) return null;
  try {
    const decoded = decodeImage(bytes);
    if (!decoded) return null;
    const { width, height, rgba } = decoded;
    const nRules = rules.length;
    const keepAlphas = rules.map((rule) => !rule.useA && (rule.preserveAlpha ?? rule.to[3] === 255));

    let changedCount = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      const r0 = rgba[i];
      const g0 = rgba[i + 1];
      const b0 = rgba[i + 2];
      const a0 = rgba[i + 3];
      let r = r0;
      let g = g0;
      let b = b0;
      let a = a0;
      for (let k = 0; k < nRules; k++) {
        const rule = rules[k];
        const f = rule.from;
        if (r === f[0] && g === f[1] && b === f[2] && (!rule.useA || a === f[3])) {
          const t = rule.to;
          r = t[0];
          g = t[1];
          b = t[2];
          if (!keepAlphas[k]) a = t[3];
        }
      }
      if (r !== r0 || g !== g0 || b !== b0 || a !== a0) {
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = a;
        changedCount++;
      }
    }

    if (changedCount === 0) return null;
    return encodePng(rgba, width, height);
  } catch {
    return null;
  }
}
