/**
 * 纯 JS 基线 TIFF 6.0 → PNG 转码器（零外部新依赖，复用 fflate 与 image/dib）。
 *
 * Chrome / Firefox 等浏览器不原生解码 `image/tiff`，嵌入 .pptx 的 TIFF 会整块空白。
 * 本模块按魔数识别基线 TIFF 并软解码为 PNG，Worker / Node 均安全，失败返回 null 回退原字节。
 */
import { inflateSync } from 'fflate';
import { base64, encodePng } from './dib';

const MAX_DIM = 16384;
const MAX_PIXELS = 16_000_000;
const MAX_IFD = 4096;
const MAX_STRIPS = 65536;

// 仅解析解码必需的 TIFF 6.0 标签（宽/高/位深/压缩/光度/条带偏移/方向/通道数/条带行数/条带长度/平面布局/预测/调色板/额外通道/样本格式）。
const WANTED = new Set([256, 257, 258, 259, 262, 273, 274, 277, 278, 279, 284, 317, 320, 338, 339]);

/** 按魔数识别经典 TIFF 6.0（II 42 / MM 42），不依赖扩展名。 */
export function isTiff(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  return (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  );
}

function decodeStrip(slice: Uint8Array, comp: number, expected: number, mutable: boolean): Uint8Array | null {
  if (comp === 1) {
    if (slice.length < expected) return null;
    return mutable ? slice.slice(0, expected) : slice.subarray(0, expected);
  }
  if (comp === 8 || comp === 32946) {
    // 复用 zip 已引入的 inflateSync 解 RFC 1950 zlib 流，并预分配精确缓冲上限防压缩炸弹 OOM。
    if (slice.length < 6) return null;
    const cmf = slice[0];
    const flg = slice[1];
    if ((cmf & 0x0f) !== 8 || cmf >>> 4 > 7 || ((cmf << 8) | flg) % 31 !== 0 || (flg & 0x20) !== 0) return null;
    const out = inflateSync(slice.subarray(2), { out: new Uint8Array(expected) });
    return out.length < expected ? null : out;
  }
  if (comp === 32773) {
    const out = new Uint8Array(expected);
    let src = 0;
    let dst = 0;
    while (src < slice.length && dst < expected) {
      const h = slice[src++];
      if (h <= 127) {
        const n = h + 1;
        if (n > slice.length - src) return null;
        const copy = Math.min(n, expected - dst);
        out.set(slice.subarray(src, src + copy), dst);
        src += n;
        dst += copy;
      } else if (h >= 129) {
        if (src >= slice.length) return null;
        const end = Math.min(dst + 257 - h, expected);
        out.fill(slice[src++], dst, end);
        dst = end;
      }
    }
    return dst < expected ? null : out;
  }
  return null;
}

/** Predictor=2 水平差分还原；16-bit 必须在样本域按文件字节序累加模 65536。 */
function undoPredictor(buf: Uint8Array, w: number, rows: number, rowBytes: number, stride: number, bps: number, le: boolean): void {
  if (bps === 8) {
    for (let r = 0; r < rows; r++) {
      const base = r * rowBytes;
      for (let i = stride; i < rowBytes; i++) buf[base + i] = (buf[base + i] + buf[base + i - stride]) & 0xff;
    }
    return;
  }
  const n = w * stride;
  for (let r = 0; r < rows; r++) {
    const base = r * rowBytes;
    for (let s = stride; s < n; s++) {
      const c = base + s * 2;
      const p = base + (s - stride) * 2;
      const cur = le ? buf[c] | (buf[c + 1] << 8) : (buf[c] << 8) | buf[c + 1];
      const prev = le ? buf[p] | (buf[p + 1] << 8) : (buf[p] << 8) | buf[p + 1];
      const sum = (cur + prev) & 0xffff;
      buf[c] = le ? sum & 0xff : sum >>> 8;
      buf[c + 1] = le ? sum >>> 8 : sum & 0xff;
    }
  }
}

function unpremul(v: number, a: number): number {
  return a === 0 ? 0 : a === 255 ? v : Math.min(255, ((v * 255 + (a >> 1)) / a) | 0);
}

function orientRgba(rgba: Uint8Array, w: number, h: number, o: number): [Uint8Array, number, number] {
  if (o <= 1 || o > 8) return [rgba, w, h];
  const swap = o >= 5;
  const ow = swap ? h : w;
  const oh = swap ? w : h;
  const fx = o === 2 || o === 3 || o === 6 || o === 7;
  const fy = o === 3 || o === 4 || o === 7 || o === 8;
  const out = new Uint8Array(ow * oh * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = swap ? y : x;
      const sy = swap ? x : y;
      const dst = ((fy ? oh - 1 - sy : sy) * ow + (fx ? ow - 1 - sx : sx)) * 4;
      const src = (y * w + x) * 4;
      out[dst] = rgba[src];
      out[dst + 1] = rgba[src + 1];
      out[dst + 2] = rgba[src + 2];
      out[dst + 3] = rgba[src + 3];
    }
  }
  return [out, ow, oh];
}

function decodeBaselineTiff(bytes: Uint8Array): Uint8Array | null {
  if (!isTiff(bytes)) return null;
  const le = bytes[0] === 0x49;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (off: number): number => dv.getUint16(off, le);
  const u32 = (off: number): number => dv.getUint32(off, le);

  const ifd = u32(4);
  if (ifd < 8 || ifd > bytes.length - 2) return null;
  const entryCount = u16(ifd);
  if (entryCount === 0 || entryCount > MAX_IFD || entryCount * 12 > bytes.length - ifd - 2) return null;

  const tags = new Map<number, number[]>();
  for (let i = 0; i < entryCount; i++) {
    const e = ifd + 2 + i * 12;
    const tag = u16(e);
    if (!WANTED.has(tag)) continue;
    const type = u16(e + 2);
    const cnt = u32(e + 4);
    const sz = type === 1 ? 1 : type === 3 ? 2 : type === 4 ? 4 : 0;
    if (!sz || cnt === 0 || cnt > MAX_STRIPS) return null;
    const total = cnt * sz;
    const off = total <= 4 ? e + 8 : u32(e + 8);
    if (total > 4 && (off > bytes.length || total > bytes.length - off)) return null;
    const vals = new Array<number>(cnt);
    for (let j = 0; j < cnt; j++) {
      const at = off + j * sz;
      vals[j] = type === 1 ? bytes[at] : type === 3 ? u16(at) : u32(at);
    }
    tags.set(tag, vals);
  }

  const width = tags.get(256)?.[0] ?? 0;
  const height = tags.get(257)?.[0] ?? 0;
  if (width <= 0 || height <= 0 || width > MAX_DIM || height > MAX_DIM || width * height > MAX_PIXELS) return null;

  const comp = tags.get(259)?.[0] ?? 1;
  if (comp !== 1 && comp !== 8 && comp !== 32946 && comp !== 32773) return null;

  const photo = tags.get(262)?.[0];
  if (photo !== 0 && photo !== 1 && photo !== 2 && photo !== 3) return null;

  const baseCh = photo === 2 ? 3 : 1;
  const spp = tags.get(277)?.[0] ?? baseCh;
  if (spp < baseCh || spp > 8) return null;

  const bpsTag = tags.get(258);
  if (bpsTag && bpsTag.length !== 1 && bpsTag.length !== spp) return null;
  const bps = bpsTag?.[0] ?? 1;
  if (
    bpsTag?.some((v) => v !== bps)
    || (bps !== 1 && bps !== 4 && bps !== 8 && bps !== 16)
    || (photo === 2 && bps < 8)
    || (photo === 3 && bps === 16)
    || (bps < 8 && spp > 1)
    || tags.get(339)?.some((v) => v !== 1)
  ) {
    return null;
  }

  const planar = tags.get(284)?.[0] ?? 1;
  const pred = tags.get(317)?.[0] ?? 1;
  if ((planar !== 1 && planar !== 2) || (pred !== 1 && pred !== 2) || (pred === 2 && bps < 8)) return null;

  const extra = tags.get(338)?.[0];
  const alphaMode = spp > baseCh ? (extra === 1 ? 2 : extra === 2 || extra === undefined ? 1 : 0) : 0; // 0:无 1:直通 2:预乘

  let pal: Uint8Array | null = null;
  if (photo === 3) {
    const cm = tags.get(320);
    const n = 1 << bps;
    if (!cm || cm.length < n * 3) return null;
    pal = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) {
      pal[i * 3] = cm[i] >>> 8;
      pal[i * 3 + 1] = cm[n + i] >>> 8;
      pal[i * 3 + 2] = cm[n * 2 + i] >>> 8;
    }
  }

  const offsets = tags.get(273);
  const counts = tags.get(279);
  if (!offsets?.length) return null;

  const rpsTag = tags.get(278)?.[0] ?? height;
  const rps = rpsTag > 0 ? Math.min(rpsTag, height) : height;
  const stripsPerPlane = Math.ceil(height / rps);
  const isPlanar = planar === 2 && spp > 1;
  const needed = stripsPerPlane * (planar === 2 ? spp : 1);
  if (needed > MAX_STRIPS || offsets.length < needed || (!counts && !(comp === 1 && needed === 1)) || (counts && counts.length < needed)) {
    return null;
  }

  const rgba = new Uint8Array(width * height * 4);
  const hi = bps === 16 && le ? 1 : 0;
  const step = bps === 16 ? 2 : 1;
  const rowBytes = Math.ceil((width * (isPlanar ? 1 : spp) * bps) / 8);
  const activePlanes = isPlanar ? baseCh + (alphaMode ? 1 : 0) : 1;

  for (let s = 0; s < stripsPerPlane; s++) {
    const yStart = s * rps;
    const stripRows = Math.min(rps, height - yStart);
    const expected = stripRows * rowBytes;
    const bufs: Uint8Array[] = [];
    for (let p = 0; p < activePlanes; p++) {
      const idx = p * stripsPerPlane + s;
      const off = offsets[idx];
      const len = counts ? counts[idx] : bytes.length - off;
      if (off < 0 || len <= 0 || off > bytes.length || len > bytes.length - off) return null;
      const buf = decodeStrip(bytes.subarray(off, off + len), comp, expected, pred === 2);
      if (!buf) return null;
      if (pred === 2) undoPredictor(buf, width, stripRows, rowBytes, isPlanar ? 1 : spp, bps, le);
      bufs.push(buf);
    }

    const b0 = bufs[0];
    // 8-bit 交错 RGB / RGBA 无预乘快路径，避免逐像素闭包开销。
    if (!isPlanar && bps === 8 && photo === 2 && alphaMode !== 2 && (spp === 3 || (spp === 4 && alphaMode === 1))) {
      const dstBase = yStart * width * 4;
      if (spp === 4) {
        rgba.set(b0.subarray(0, expected), dstBase);
      } else {
        for (let si = 0, di = dstBase; si < expected; si += 3, di += 4) {
          rgba[di] = b0[si];
          rgba[di + 1] = b0[si + 1];
          rgba[di + 2] = b0[si + 2];
          rgba[di + 3] = 255;
        }
      }
      continue;
    }

    for (let r = 0; r < stripRows; r++) {
      const sr = r * rowBytes;
      const dr = (yStart + r) * width * 4;
      for (let x = 0; x < width; x++) {
        const dst = dr + x * 4;
        if (bps < 8) {
          const bp = x * bps;
          const v = bps === 1 ? (b0[sr + (bp >> 3)] >> (7 - (bp & 7))) & 1 : (b0[sr + (bp >> 3)] >> (4 - (bp & 4))) & 0x0f;
          if (pal) {
            rgba[dst] = pal[v * 3];
            rgba[dst + 1] = pal[v * 3 + 1];
            rgba[dst + 2] = pal[v * 3 + 2];
          } else {
            const g = bps === 1 ? (v ? 255 : 0) : v * 17;
            rgba[dst] = rgba[dst + 1] = rgba[dst + 2] = photo === 0 ? 255 - g : g;
          }
          rgba[dst + 3] = 255;
          continue;
        }
        const at = (ch: number): number => (isPlanar ? bufs[ch][sr + x * step + hi] : b0[sr + (x * spp + ch) * step + hi]);
        const a = alphaMode ? at(baseCh) : 255;
        let rv: number;
        let gv: number;
        let bv: number;
        if (photo === 2) {
          rv = at(0);
          gv = at(1);
          bv = at(2);
        } else if (pal) {
          const pi = at(0) * 3;
          rv = pal[pi];
          gv = pal[pi + 1];
          bv = pal[pi + 2];
        } else {
          rv = gv = bv = photo === 0 ? 255 - at(0) : at(0);
        }
        if (alphaMode === 2) {
          rv = unpremul(rv, a);
          gv = unpremul(gv, a);
          bv = unpremul(bv, a);
        }
        rgba[dst] = rv;
        rgba[dst + 1] = gv;
        rgba[dst + 2] = bv;
        rgba[dst + 3] = a;
      }
    }
  }

  const [finalRgba, outW, outH] = orientRgba(rgba, width, height, tags.get(274)?.[0] ?? 1);
  return encodePng(finalRgba, outW, outH);
}

/** 将基线 TIFF 字节流转为 PNG 字节流；不支持的变体或畸形数据优雅返回 null。 */
export function tiffToPng(bytes: Uint8Array): Uint8Array | null {
  try {
    return decodeBaselineTiff(bytes);
  } catch {
    return null;
  }
}

/** 将基线 TIFF 字节流转为 `data:image/png;base64,...`；失败返回 null。 */
export function tiffToDataUri(bytes: Uint8Array): string | null {
  const png = tiffToPng(bytes);
  return png ? `data:image/png;base64,${base64(png)}` : null;
}
