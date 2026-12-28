/**
 * ECMA-376 预设形状固有文本框（<a:rect>）求值 —— 零外部依赖纯数学层。
 *
 * 与 geometry/handles/generated.ts 解耦，避免把 21KB gzip 句柄表拉进 core / edit-core 主入口；
 * 全部非满框预设均按 ECMA-376 presetShapeDefinitions.xml 的 <rect l t r b/> 公式求值，
 * 满框预设（rect / 线条 / 连接线 / 动作按钮等）返回 null。
 */
import type { Adj, GeomSpec } from './path-kit';

/** 形状几何固有的文本排布框（局部坐标 0..w, 0..h）；与 types.ts 的 TextRect 同构。 */
export interface TextRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type RectBounds = readonly [l: number, t: number, r: number, b: number];
type RectFn = (w: number, h: number, a: Adj) => RectBounds;

const TEXT_RECT_EPSILON = 0.5;
const K45 = 29289 / 100000;
const SQRT1_2 = Math.SQRT1_2;
const ELLIPSE_INSET = (1 - SQRT1_2) / 2;
const FULL_CIRCLE = 21600000;
const DEG60 = Math.PI / (180 * 60000);

const pin = (lo: number, value: number, hi: number): number => (value < lo ? lo : value > hi ? hi : value);
const adjVal = (a: Adj, key: string, dflt: number): number => {
  const raw = a[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : dflt;
};
const adjPin = (a: Adj, key: string, dflt: number, lo: number, hi: number): number => pin(lo, adjVal(a, key, dflt), hi);

/** 仅当四边有效且至少一边偏离满框 > 0.5px 时产出 TextRect；满框或退化框一律返回 null。 */
export function normalizeTextRect(l: number, t: number, r: number, b: number, w: number, h: number): TextRect | null {
  if (!Number.isFinite(l) || !Number.isFinite(t) || !Number.isFinite(r) || !Number.isFinite(b)) return null;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  if (r <= l || b <= t) return null;
  if (
    Math.abs(l) <= TEXT_RECT_EPSILON
    && Math.abs(t) <= TEXT_RECT_EPSILON
    && Math.abs(w - r) <= TEXT_RECT_EPSILON
    && Math.abs(h - b) <= TEXT_RECT_EPSILON
  ) {
    return null;
  }
  return { x: l, y: t, w: r - l, h: b - t };
}

const ellipseRect: RectFn = (w, h) => [w * ELLIPSE_INSET, h * ELLIPSE_INSET, w * (1 - ELLIPSE_INSET), h * (1 - ELLIPSE_INSET)];

const diamondRect: RectFn = (w, h) => [w / 4, h / 4, (w * 3) / 4, (h * 3) / 4];

const fixedRatioRect =
  (fl: number, ft: number, fr: number, fb: number): RectFn =>
  (w, h) => [w * fl, h * ft, w * fr, h * fb];

const ellipsePt = (hc: number, vc: number, rx: number, ry: number, ang60: number): readonly [number, number] => {
  const rad = ang60 * DEG60;
  const theta = Math.atan2(rx * Math.sin(rad), ry * Math.cos(rad));
  return [hc + rx * Math.cos(theta), vc + ry * Math.sin(theta)];
};

function arcBounds(w: number, h: number, stAng: number, enAng: number, xs: readonly number[], ys: readonly number[]): RectBounds {
  const sw11 = enAng - stAng;
  const swAng = sw11 > 0 ? sw11 : sw11 + FULL_CIRCLE;
  const da1 = swAng - (FULL_CIRCLE - stAng);
  const sw1 = 5400000 - stAng;
  const da2 = swAng - (sw1 > 0 ? sw1 : 27000000 - stAng);
  const sw4 = 10800000 - stAng;
  const da3 = swAng - (sw4 > 0 ? sw4 : 32400000 - stAng);
  const sw7 = 16200000 - stAng;
  const da4 = swAng - (sw7 > 0 ? sw7 : 37800000 - stAng);
  return [da3 > 0 ? 0 : Math.min(...xs), da4 > 0 ? 0 : Math.min(...ys), da1 > 0 ? w : Math.max(...xs), da2 > 0 ? h : Math.max(...ys)];
}

const circularArrowRect: RectFn = (w, h, a) => {
  const ss = Math.min(w, h);
  const a5 = adjPin(a, 'adj5', 12500, 0, 25000);
  const a1 = adjPin(a, 'adj1', 12500, 0, a5 * 2);
  const th = (ss * a1) / 100000;
  const thh = (ss * a5) / 100000;
  const rw1 = w / 2 + th / 2 - thh;
  const rh1 = h / 2 + th / 2 - thh;
  const idx = rw1 * SQRT1_2;
  const idy = rh1 * SQRT1_2;
  return [w / 2 - idx, h / 2 - idy, w / 2 + idx, h / 2 + idy];
};

const waveRect =
  (dflt1: number, max1: number): RectFn =>
  (w, h, a) => {
    const a1 = adjPin(a, 'adj1', dflt1, 0, max1);
    const a2 = adjPin(a, 'adj2', 0, -10000, 10000);
    const of2 = (w * a2) / 50000;
    const dx2 = of2 > 0 ? 0 : of2;
    const dx5 = of2 > 0 ? of2 : 0;
    const il = Math.max(-dx2, dx5);
    const ir = Math.min(w - dx5, w + dx2);
    const it = (h * a1) / 50000;
    return [il, it, ir, h - it];
  };

const scrollRect: RectFn = (w, h, a) => {
  const ch = (Math.min(w, h) * adjPin(a, 'adj', 12500, 0, 25000)) / 100000;
  return [ch, ch, w - ch, h - ch];
};

const starRadialRect =
  (dflt: number): RectFn =>
  (w, h, a) => {
    const av = adjPin(a, 'adj', dflt, 0, 50000);
    const idx = ((w / 2) * av * SQRT1_2) / 50000;
    const idy = ((h / 2) * av * SQRT1_2) / 50000;
    return [w / 2 - idx, h / 2 - idy, w / 2 + idx, h / 2 + idy];
  };

const PRESET_TEXT_RECTS: Readonly<Record<string, RectFn>> = {
  // ---------------- 矩形族 ----------------
  roundRect: (w, h, a) => {
    const il = ((Math.min(w, h) * adjPin(a, 'adj', 16667, 0, 50000)) / 100000) * K45;
    return [il, il, w - il, h - il];
  },
  round1Rect: (w, h, a) => {
    const idx = ((Math.min(w, h) * adjPin(a, 'adj', 16667, 0, 50000)) / 100000) * K45;
    return [0, idx, w - idx, h];
  },
  round2SameRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const tx1 = (ss * adjPin(a, 'adj1', 16667, 0, 50000)) / 100000;
    const bx1 = (ss * adjPin(a, 'adj2', 0, 0, 50000)) / 100000;
    const tdx = tx1 * K45;
    const bdx = bx1 * K45;
    const il = tx1 > bx1 ? tdx : bdx;
    return [il, tdx, w - il, h - bdx];
  },
  round2DiagRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const dx1 = ((ss * adjPin(a, 'adj1', 16667, 0, 50000)) / 100000) * K45;
    const dx2 = ((ss * adjPin(a, 'adj2', 0, 0, 50000)) / 100000) * K45;
    const dx = dx1 > dx2 ? dx1 : dx2;
    return [dx, dx, w - dx, h - dx];
  },
  snip1Rect: (w, h, a) => {
    const dx1 = (Math.min(w, h) * adjPin(a, 'adj', 16667, 0, 50000)) / 100000;
    const half = dx1 / 2;
    return [0, half, w - half, h];
  },
  snip2SameRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const tx1 = (ss * adjPin(a, 'adj1', 16667, 0, 50000)) / 100000;
    const bx1 = (ss * adjPin(a, 'adj2', 0, 0, 50000)) / 100000;
    const il = (tx1 > bx1 ? tx1 : bx1) / 2;
    return [il, tx1 / 2, w - il, h - bx1 / 2];
  },
  snip2DiagRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const lx1 = (ss * adjPin(a, 'adj1', 0, 0, 50000)) / 100000;
    const rx1 = (ss * adjPin(a, 'adj2', 16667, 0, 50000)) / 100000;
    const il = (lx1 > rx1 ? lx1 : rx1) / 2;
    return [il, il, w - il, h - il];
  },
  snipRoundRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const x1 = (ss * adjPin(a, 'adj1', 16667, 0, 50000)) / 100000;
    const dx2 = (ss * adjPin(a, 'adj2', 16667, 0, 50000)) / 100000;
    const il = x1 * K45;
    return [il, il, w - dx2 / 2, h];
  },
  plaque: (w, h, a) => {
    const x1 = (Math.min(w, h) * adjPin(a, 'adj', 16667, 0, 50000)) / 100000;
    const il = (x1 * 70711) / 100000;
    return [il, il, w - il, h - il];
  },
  bevel: (w, h, a) => {
    const x1 = (Math.min(w, h) * adjPin(a, 'adj', 12500, 0, 50000)) / 100000;
    return [x1, x1, w - x1, h - x1];
  },
  frame: (w, h, a) => {
    const x1 = (Math.min(w, h) * adjPin(a, 'adj1', 12500, 0, 50000)) / 100000;
    return [x1, x1, w - x1, h - x1];
  },
  foldedCorner: (w, h, a) => {
    const dy2 = (Math.min(w, h) * adjPin(a, 'adj', 16667, 0, 50000)) / 100000;
    return [0, 0, w, h - dy2];
  },
  corner: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, (100000 * h) / ss);
    const a2 = adjPin(a, 'adj2', 50000, 0, (100000 * w) / ss);
    const x1 = (ss * a2) / 100000;
    const y1 = h - (ss * a1) / 100000;
    return w > h ? [0, y1, w, h] : [0, 0, x1, h];
  },
  can: (w, h, a) => {
    const ss = Math.min(w, h);
    const av = adjPin(a, 'adj', 25000, 0, (50000 * h) / ss);
    const y1 = (ss * av) / 200000;
    return [0, y1 * 2, w, h - y1];
  },
  cube: (w, h, a) => {
    const y1 = (Math.min(w, h) * adjPin(a, 'adj', 25000, 0, 100000)) / 100000;
    return [0, y1, w - y1, h];
  },

  // ---------------- 圆 / 椭圆 / 扇形 / 标注 ----------------
  ellipse: ellipseRect,
  wedgeEllipseCallout: ellipseRect,
  pie: ellipseRect,
  chord: ellipseRect,
  donut: ellipseRect,
  noSmoking: ellipseRect,
  smileyFace: ellipseRect,
  teardrop: ellipseRect,
  pieWedge: (w, h) => [w * (1 - SQRT1_2), h * (1 - SQRT1_2), w, h],
  wedgeRoundRectCallout: (w, h, a) => {
    const u1 = (Math.min(w, h) * adjPin(a, 'adj3', 16667, 0, 50000)) / 100000;
    const il = u1 * K45;
    return [il, il, w - il, h - il];
  },
  cloudCallout: fixedRatioRect(2977 / 21600, 3262 / 21600, 17087 / 21600, 17337 / 21600),
  cloud: fixedRatioRect(3450 / 21600, 4050 / 21600, 18450 / 21600, 17550 / 21600),
  arc: (w, h, a) => {
    const stAng = adjPin(a, 'adj1', 16200000, 0, 21599999);
    const enAng = adjPin(a, 'adj2', 0, 0, 21599999);
    const [x1, y1] = ellipsePt(w / 2, h / 2, w / 2, h / 2, stAng);
    const [x2, y2] = ellipsePt(w / 2, h / 2, w / 2, h / 2, enAng);
    return arcBounds(w, h, stAng, enAng, [x1, x2], [y1, y2]);
  },
  blockArc: (w, h, a) => {
    const stAng = adjPin(a, 'adj1', 10800000, 0, 21599999);
    const istAng = adjPin(a, 'adj2', 0, 0, 21599999);
    const dr = (Math.min(w, h) * adjPin(a, 'adj3', 25000, 0, 50000)) / 100000;
    const iwd2 = w / 2 - dr;
    const ihd2 = h / 2 - dr;
    const [x1, y1] = ellipsePt(w / 2, h / 2, w / 2, h / 2, stAng);
    const [x3, y3] = ellipsePt(w / 2, h / 2, w / 2, h / 2, istAng);
    const [x2, y2] = ellipsePt(w / 2, h / 2, iwd2, ihd2, istAng);
    const [x4, y4] = ellipsePt(w / 2, h / 2, iwd2, ihd2, stAng);
    return arcBounds(w, h, stAng, istAng, [x1, x2, x3, x4], [y1, y2, y3, y4]);
  },
  circularArrow: circularArrowRect,
  leftCircularArrow: circularArrowRect,
  leftRightCircularArrow: circularArrowRect,

  // ---------------- 基本多边形 / 符号 / 星形 ----------------
  diamond: diamondRect,
  triangle: (w, h, a) => {
    const av = adjPin(a, 'adj', 50000, 0, 100000);
    const x1 = (w * av) / 200000;
    return [x1, h / 2, x1 + w / 2, h];
  },
  rtTriangle: fixedRatioRect(1 / 12, 7 / 12, 7 / 12, 11 / 12),
  parallelogram: (w, h, a) => {
    const ss = Math.min(w, h);
    const maxAdj = (100000 * w) / ss;
    const av = adjPin(a, 'adj', 25000, 0, maxAdj);
    const q2 = (1 + (5 * av) / maxAdj) / 12;
    const il = q2 * w;
    const it = q2 * h;
    return [il, it, w - il, h - it];
  },
  trapezoid: (w, h, a) => {
    const ss = Math.min(w, h);
    const maxAdj = (50000 * w) / ss;
    const av = adjPin(a, 'adj', 25000, 0, maxAdj);
    const il = ((w / 3) * av) / maxAdj;
    const it = ((h / 3) * av) / maxAdj;
    return [il, it, w - il, h];
  },
  nonIsoscelesTrapezoid: (w, h, a) => {
    const ss = Math.min(w, h);
    const maxAdj = (50000 * w) / ss;
    const a1 = adjPin(a, 'adj1', 25000, 0, maxAdj);
    const a2 = adjPin(a, 'adj2', 25000, 0, maxAdj);
    const il = ((w / 3) * a1) / maxAdj;
    const it = ((h / 3) * Math.max(a1, a2)) / maxAdj;
    const ir = w - ((w / 3) * a2) / maxAdj;
    return [il, it, ir, h];
  },
  pentagon: (w, h) => {
    // ECMA-376 <pentagon>: hf=105146, vf=110557；顶边 y1 与底边两顶点 x2..x3 构成内接文本框
    const swd2 = (w * 105146) / 200000;
    const shd2 = (h * 110557) / 200000;
    const svc = (h * 110557) / 200000;
    const dx2 = swd2 * Math.cos((54 * Math.PI) / 180);
    const dy1 = shd2 * Math.sin((18 * Math.PI) / 180);
    return [w / 2 - dx2, svc - dy1, w / 2 + dx2, h];
  },
  hexagon: (w, h, a) => {
    const ss = Math.min(w, h);
    const maxAdj = (50000 * w) / ss;
    const av = adjPin(a, 'adj', 25000, 0, maxAdj);
    const q1 = -maxAdj / 2;
    const q2 = av + q1;
    const q3 = q2 > 0 ? 4 : 2;
    const q4 = q2 > 0 ? 3 : 2;
    const q5 = q2 > 0 ? q1 : 0;
    const q6 = (av + q5) / q1;
    const q8 = q3 - q6 * q4;
    const il = (w * q8) / 24;
    const it = (h * q8) / 24;
    return [il, it, w - il, h - it];
  },
  heptagon: (w, h) => {
    const swd2 = (w * 102572) / 200000;
    const shd2 = (h * 105210) / 200000;
    const svc = (h * 105210) / 200000;
    const dx2 = (swd2 * 78183) / 100000;
    const dy1 = (shd2 * 62349) / 100000;
    const dy2 = (shd2 * 22252) / 100000;
    return [w / 2 - dx2, svc - dy1, w / 2 + dx2, svc + dy2];
  },
  octagon: (w, h, a) => {
    const il = (Math.min(w, h) * adjPin(a, 'adj', 29289, 0, 50000)) / 200000;
    return [il, il, w - il, h - il];
  },
  decagon: (w, h) => {
    const swd2 = (w * 105146) / 200000;
    const dx2 = (swd2 * 58779) / 100000;
    const dy1 = ((h / 2) * 80902) / 100000;
    return [w / 2 - dx2, h / 2 - dy1, w / 2 + dx2, h / 2 + dy1];
  },
  dodecagon: fixedRatioRect(0.1585, 0.1585, 0.8415, 0.8415),
  homePlate: (w, h, a) => {
    const ss = Math.min(w, h);
    const av = adjPin(a, 'adj', 50000, 0, (100000 * w) / ss);
    const x1 = w - (ss * av) / 100000;
    return [0, 0, (x1 + w) / 2, h];
  },
  chevron: (w, h, a) => {
    const ss = Math.min(w, h);
    const av = adjPin(a, 'adj', 50000, 0, (100000 * w) / ss);
    const x1 = (ss * av) / 100000;
    const x2 = w - x1;
    return x2 > x1 ? [x1, 0, x2, h] : [0, 0, w, h];
  },
  plus: (w, h, a) => {
    const x1 = (Math.min(w, h) * adjPin(a, 'adj', 25000, 0, 50000)) / 100000;
    return w > h ? [0, x1, w, h - x1] : [x1, 0, w - x1, h];
  },
  heart: fixedRatioRect(4680 / 21600, 5670 / 21600, 16920 / 21600, 14760 / 21600),
  lightningBolt: fixedRatioRect(8395 / 21600, 7608 / 21600, 14127 / 21600, 13448 / 21600),
  irregularSeal1: fixedRatioRect(4680 / 21600, 6772 / 21600, 16535 / 21600, 15597 / 21600),
  irregularSeal2: fixedRatioRect(5185 / 21600, 5370 / 21600, 16180 / 21600, 15060 / 21600),
  sun: (w, h, a) => {
    const av = adjPin(a, 'adj', 25000, 12500, 46875);
    const g0 = 50000 - av;
    const g7 = (g0 * 23170) / 32768;
    const lo = (50000 - g7) / 100000;
    const hi = (50000 + g7) / 100000;
    return [w * lo, h * lo, w * hi, h * hi];
  },
  moon: (w, h, a) => {
    const ss = Math.min(w, h);
    const av = adjPin(a, 'adj', 50000, 0, 87500);
    const g0 = (ss * av) / 100000;
    const g0w = (w * av) / 100000;
    const g12 = (g0 * 9598) / 32768;
    const g12w = (g0w * 9598) / 32768;
    const g13 = ss - g12;
    const dy4 = ((h / 2) * Math.sqrt(Math.max(ss * ss - g13 * g13, 0))) / ss;
    return [g12w, h / 2 - dy4, g0w, h / 2 + dy4];
  },
  star4: starRadialRect(12500),
  star5: (w, h, a) => {
    const av = adjPin(a, 'adj', 19098, 0, 50000);
    const iwd2 = ((w * 105146) / 200000) * (av / 50000);
    const ihd2 = ((h * 110557) / 200000) * (av / 50000);
    const svc = (h * 110557) / 200000;
    const sdx2 = iwd2 * Math.cos((54 * Math.PI) / 180);
    const sdy1 = ihd2 * Math.sin((54 * Math.PI) / 180);
    const sdy2 = ihd2 * Math.sin((342 * Math.PI) / 180);
    return [w / 2 - sdx2, svc - sdy1, w / 2 + sdx2, svc - sdy2];
  },
  star6: (w, h, a) => {
    const av = adjPin(a, 'adj', 28868, 0, 50000);
    const iwd2 = ((w * 115470) / 200000) * (av / 50000);
    const ihd2 = (h / 2) * (av / 50000);
    const sdx2 = iwd2 / 2;
    const sdy1 = ihd2 * Math.sin((60 * Math.PI) / 180);
    return [w / 2 - sdx2, h / 2 - sdy1, w / 2 + sdx2, h / 2 + sdy1];
  },
  star7: (w, h, a) => {
    const av = adjPin(a, 'adj', 34601, 0, 50000);
    const iwd2 = ((w * 102572) / 200000) * (av / 50000);
    const ihd2 = ((h * 105210) / 200000) * (av / 50000);
    const svc = (h * 105210) / 200000;
    const sdx2 = (iwd2 * 78183) / 100000;
    const sdy2 = (ihd2 * 22252) / 100000;
    const sdy3 = (ihd2 * 62349) / 100000;
    return [w / 2 - sdx2, svc - sdy2, w / 2 + sdx2, svc + sdy3];
  },
  star8: (w, h, a) => {
    const av = adjPin(a, 'adj', 37500, 0, 50000);
    const iwd2 = (w / 2) * (av / 50000);
    const ihd2 = (h / 2) * (av / 50000);
    const sdx1 = (iwd2 * 92388) / 100000;
    const sdy2 = (ihd2 * 38268) / 100000;
    return [w / 2 - sdx1, h / 2 - sdy2, w / 2 + sdx1, h / 2 + sdy2];
  },
  star10: (w, h, a) => {
    const av = adjPin(a, 'adj', 42533, 0, 50000);
    const iwd2 = ((w * 105146) / 200000) * (av / 50000);
    const ihd2 = (h / 2) * (av / 50000);
    const sdx1 = (iwd2 * 80902) / 100000;
    const sdy2 = (ihd2 * 58779) / 100000;
    return [w / 2 - sdx1, h / 2 - sdy2, w / 2 + sdx1, h / 2 + sdy2];
  },
  star12: starRadialRect(37500),
  star16: starRadialRect(37500),
  star24: starRadialRect(37500),
  star32: starRadialRect(37500),

  // ---------------- 箭头族 ----------------
  rightArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (100000 * w) / ss);
    const dx1 = (ss * a2) / 100000;
    const x1 = w - dx1;
    const dy1 = (h * a1) / 200000;
    const y1 = h / 2 - dy1;
    const dx2 = (y1 * dx1) / (h / 2);
    return [0, y1, x1 + dx2, h / 2 + dy1];
  },
  leftArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (100000 * w) / ss);
    const dx2 = (ss * a2) / 100000;
    const dy1 = (h * a1) / 200000;
    const y1 = h / 2 - dy1;
    const dx1 = (y1 * dx2) / (h / 2);
    return [dx2 - dx1, y1, w, h / 2 + dy1];
  },
  upArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (100000 * h) / ss);
    const dy2 = (ss * a2) / 100000;
    const dx1 = (w * a1) / 200000;
    const x1 = w / 2 - dx1;
    const dy1 = (x1 * dy2) / (w / 2);
    return [x1, dy2 - dy1, w / 2 + dx1, h];
  },
  downArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (100000 * h) / ss);
    const dy1 = (ss * a2) / 100000;
    const y1 = h - dy1;
    const dx1 = (w * a1) / 200000;
    const x1 = w / 2 - dx1;
    const dy2 = (x1 * dy1) / (w / 2);
    return [x1, 0, w / 2 + dx1, y1 + dy2];
  },
  leftRightArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (50000 * w) / ss);
    const x2 = (ss * a2) / 100000;
    const x3 = w - x2;
    const dy = (h * a1) / 200000;
    const y1 = h / 2 - dy;
    const dx1 = (y1 * x2) / (h / 2);
    return [x2 - dx1, y1, x3 + dx1, h / 2 + dy];
  },
  upDownArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (50000 * h) / ss);
    const y2 = (ss * a2) / 100000;
    const y3 = h - y2;
    const dx1 = (w * a1) / 200000;
    const x1 = w / 2 - dx1;
    const dy1 = (x1 * y2) / (w / 2);
    return [x1, y2 - dy1, w / 2 + dx1, y3 + dy1];
  },
  notchedRightArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (100000 * w) / ss);
    const dx2 = (ss * a2) / 100000;
    const dy1 = (h * a1) / 200000;
    const x1 = (dy1 * dx2) / (h / 2);
    return [x1, h / 2 - dy1, w - x1, h / 2 + dy1];
  },
  stripedRightArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 0, (84375 * w) / ss);
    const x4 = (ss * 5) / 32;
    const dx5 = (ss * a2) / 100000;
    const dy1 = (h * a1) / 200000;
    const dx6 = (dy1 * dx5) / (h / 2);
    return [x4, h / 2 - dy1, w - dx6, h / 2 + dy1];
  },
  quadArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a2 = adjPin(a, 'adj2', 22500, 0, 50000);
    const a1 = adjPin(a, 'adj1', 22500, 0, a2 * 2);
    const a3 = adjPin(a, 'adj3', 22500, 0, (100000 - a2 * 2) / 2);
    const x1 = (ss * a3) / 100000;
    const dx2 = (ss * a2) / 100000;
    const dx3 = (ss * a1) / 200000;
    const il = dx2 === 0 ? 0 : (dx3 * x1) / dx2;
    return [il, h / 2 - dx3, w - il, h / 2 + dx3];
  },
  leftRightUpArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a2 = adjPin(a, 'adj2', 25000, 0, 50000);
    const a1 = adjPin(a, 'adj1', 25000, 0, a2 * 2);
    const a3 = adjPin(a, 'adj3', 25000, 0, (100000 - a2 * 2) / 2);
    const x1 = (ss * a3) / 100000;
    const dx2 = (ss * a2) / 100000;
    const dx3 = (ss * a1) / 200000;
    const y4 = h - dx2;
    const il = dx2 === 0 ? 0 : (dx3 * x1) / dx2;
    return [il, y4 - dx3, w - il, y4 + dx3];
  },
  leftUpArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a2 = adjPin(a, 'adj2', 25000, 0, 50000);
    const a1 = adjPin(a, 'adj1', 25000, 0, a2 * 2);
    const a3 = adjPin(a, 'adj3', 25000, 0, 100000 - a2 * 2);
    const x1 = (ss * a3) / 100000;
    const dx4 = (ss * a2) / 100000;
    const dx3 = (ss * a1) / 200000;
    const x4 = w - dx4;
    const y4 = h - dx4;
    const il = dx4 === 0 ? 0 : (dx3 * x1) / dx4;
    return [il, y4 - dx3, x4 + dx3, y4 + dx3];
  },
  bentArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a2 = adjPin(a, 'adj2', 25000, 0, 50000);
    const a1 = adjPin(a, 'adj1', 25000, 0, a2 * 2);
    const a3 = adjPin(a, 'adj3', 25000, 0, 50000);
    const th = (ss * a1) / 100000;
    const dh2 = (ss * a2) / 100000 - th / 2;
    const ah = (ss * a3) / 100000;
    const bs = Math.min(w - ah, h - dh2);
    const a4 = adjPin(a, 'adj4', 43750, 0, (100000 * bs) / ss);
    const bd = (ss * a4) / 100000;
    const x3 = th + Math.max(bd - th, 0);
    return [x3, dh2, w - ah, dh2 + th];
  },
  bentUpArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a1 = adjPin(a, 'adj1', 25000, 0, 50000);
    const a2 = adjPin(a, 'adj2', 25000, 0, 50000);
    const x3 = w - (ss * a2) / 100000;
    const x4 = x3 + (ss * a1) / 200000;
    const y2 = h - (ss * a1) / 100000;
    return [0, y2, x4, h];
  },
  uturnArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const a2 = adjPin(a, 'adj2', 25000, 0, 25000);
    const a1 = adjPin(a, 'adj1', 25000, 0, a2 * 2);
    const maxAdj3 = ((100000 - (a1 * ss) / h) * h) / ss;
    const a3 = adjPin(a, 'adj3', 25000, 0, maxAdj3);
    const minAdj5 = ((a3 + a1) * ss) / h;
    const a5 = adjPin(a, 'adj5', 75000, minAdj5, 100000);
    const th = (ss * a1) / 100000;
    const dh2 = (ss * a2) / 100000 - th / 2;
    const y4 = (h * a5) / 100000 - (ss * a3) / 100000;
    const bs = Math.min((w - dh2) / 2, y4);
    const a4 = adjPin(a, 'adj4', 43750, 0, (bs * 100000) / ss);
    const bd = (ss * a4) / 100000;
    return [0, bd, th, h];
  },
  rightArrowCallout: (w, h, a) => {
    const ss = Math.min(w, h);
    const a3 = adjPin(a, 'adj3', 25000, 0, (100000 * w) / ss);
    const a4 = adjPin(a, 'adj4', 64977, 0, 100000 - (a3 * ss) / w);
    return [0, 0, (w * a4) / 100000, h];
  },
  leftArrowCallout: (w, h, a) => {
    const ss = Math.min(w, h);
    const a3 = adjPin(a, 'adj3', 25000, 0, (100000 * w) / ss);
    const a4 = adjPin(a, 'adj4', 64977, 0, 100000 - (a3 * ss) / w);
    return [w - (w * a4) / 100000, 0, w, h];
  },
  downArrowCallout: (w, h, a) => {
    const ss = Math.min(w, h);
    const a3 = adjPin(a, 'adj3', 25000, 0, (100000 * h) / ss);
    const a4 = adjPin(a, 'adj4', 64977, 0, 100000 - (a3 * ss) / h);
    return [0, 0, w, (h * a4) / 100000];
  },
  upArrowCallout: (w, h, a) => {
    const ss = Math.min(w, h);
    const a3 = adjPin(a, 'adj3', 25000, 0, (100000 * h) / ss);
    const a4 = adjPin(a, 'adj4', 64977, 0, 100000 - (a3 * ss) / h);
    return [0, h - (h * a4) / 100000, w, h];
  },
  leftRightArrowCallout: (w, h, a) => {
    const ss = Math.min(w, h);
    const a3 = adjPin(a, 'adj3', 25000, 0, (50000 * w) / ss);
    const a4 = adjPin(a, 'adj4', 48123, 0, 100000 - (a3 * ss) / (w / 2));
    const dx2 = (w * a4) / 200000;
    return [w / 2 - dx2, 0, w / 2 + dx2, h];
  },
  upDownArrowCallout: (w, h, a) => {
    const ss = Math.min(w, h);
    const a3 = adjPin(a, 'adj3', 25000, 0, (50000 * h) / ss);
    const a4 = adjPin(a, 'adj4', 48123, 0, 100000 - (a3 * ss) / (h / 2));
    const dy2 = (h * a4) / 200000;
    return [0, h / 2 - dy2, w, h / 2 + dy2];
  },
  quadArrowCallout: (w, h, a) => {
    const a2 = adjPin(a, 'adj2', 18515, 0, 50000);
    const a1 = adjPin(a, 'adj1', 18515, 0, a2 * 2);
    const a3 = adjPin(a, 'adj3', 18515, 0, 50000 - a2);
    const a4 = adjPin(a, 'adj4', 48123, a1, 100000 - a3 * 2);
    const dx1 = (w * a4) / 200000;
    const dy1 = (h * a4) / 200000;
    return [w / 2 - dx1, h / 2 - dy1, w / 2 + dx1, h / 2 + dy1];
  },

  // ---------------- 括号 / 缎带 / 卷轴 / 波浪 ----------------
  bracketPair: (w, h, a) => {
    const il = ((Math.min(w, h) * adjPin(a, 'adj', 16667, 0, 50000)) / 100000) * K45;
    return [il, il, w - il, h - il];
  },
  bracePair: (w, h, a) => {
    const x1 = (Math.min(w, h) * adjPin(a, 'adj', 8333, 0, 25000)) / 100000;
    const it = x1 * K45;
    const il = x1 + it;
    return [il, it, w - il, h - it];
  },
  leftBracket: (w, h, a) => {
    const ss = Math.min(w, h);
    const y1 = (ss * adjPin(a, 'adj', 8333, 0, (50000 * h) / ss)) / 100000;
    const il = w - w * SQRT1_2;
    const it = y1 - y1 * SQRT1_2;
    return [il, it, w, h - it];
  },
  rightBracket: (w, h, a) => {
    const ss = Math.min(w, h);
    const y1 = (ss * adjPin(a, 'adj', 8333, 0, (50000 * h) / ss)) / 100000;
    const ir = w * SQRT1_2;
    const it = y1 - y1 * SQRT1_2;
    return [0, it, ir, h - it];
  },
  leftBrace: (w, h, a) => {
    const ss = Math.min(w, h);
    const a2 = adjPin(a, 'adj2', 50000, 0, 100000);
    const maxAdj1 = ((Math.min(100000 - a2, a2) / 2) * h) / ss;
    const y1 = (ss * adjPin(a, 'adj1', 8333, 0, maxAdj1)) / 100000;
    const il = w - (w / 2) * SQRT1_2;
    const it = y1 - y1 * SQRT1_2;
    return [il, it, w, h - it];
  },
  rightBrace: (w, h, a) => {
    const ss = Math.min(w, h);
    const a2 = adjPin(a, 'adj2', 50000, 0, 100000);
    const maxAdj1 = ((Math.min(100000 - a2, a2) / 2) * h) / ss;
    const y1 = (ss * adjPin(a, 'adj1', 8333, 0, maxAdj1)) / 100000;
    const ir = (w / 2) * SQRT1_2;
    const it = y1 - y1 * SQRT1_2;
    return [0, it, ir, h - it];
  },
  ribbon: (w, h, a) => {
    const a1 = adjPin(a, 'adj1', 16667, 0, 33333);
    const a2 = adjPin(a, 'adj2', 50000, 25000, 75000);
    const dx2 = (w * a2) / 200000;
    return [w / 2 - dx2, (h * a1) / 100000, w / 2 + dx2, h];
  },
  ribbon2: (w, h, a) => {
    const a1 = adjPin(a, 'adj1', 16667, 0, 33333);
    const a2 = adjPin(a, 'adj2', 50000, 25000, 75000);
    const dx2 = (w * a2) / 200000;
    return [w / 2 - dx2, 0, w / 2 + dx2, h - (h * a1) / 100000];
  },
  ellipseRibbon: (w, h, a) => {
    const a1 = adjPin(a, 'adj1', 25000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 25000, 75000);
    const minAdj3 = Math.max(0, a1 - (100000 - a1) / 2);
    const a3 = adjPin(a, 'adj3', 12500, minAdj3, a1);
    const dx2 = (w * a2) / 200000;
    return [w / 2 - dx2, (h * a1) / 100000, w / 2 + dx2, h - (h * a3) / 100000];
  },
  ellipseRibbon2: (w, h, a) => {
    const a1 = adjPin(a, 'adj1', 25000, 0, 100000);
    const a2 = adjPin(a, 'adj2', 50000, 25000, 75000);
    const minAdj3 = Math.max(0, a1 - (100000 - a1) / 2);
    const a3 = adjPin(a, 'adj3', 12500, minAdj3, a1);
    const dx2 = (w * a2) / 200000;
    return [w / 2 - dx2, (h * a3) / 100000, w / 2 + dx2, h - (h * a1) / 100000];
  },
  leftRightRibbon: (w, h, a) => {
    const ss = Math.min(w, h);
    const a3 = adjPin(a, 'adj3', 16667, 0, 33333);
    const a1 = adjPin(a, 'adj1', 50000, 0, 100000 - a3);
    const maxAdj2 = (100000 * (w / 2 - w / 32)) / ss;
    const a2 = adjPin(a, 'adj2', 50000, 0, maxAdj2);
    const x1 = (ss * a2) / 100000;
    const dy1 = (h * a1) / 200000;
    const dy2 = (h * a3) / -200000;
    const ly1 = h / 2 + dy2 - dy1;
    const ly4 = (ly1 + dy1) * 2;
    const ly3 = ly4 - ly1;
    const ry2 = h - ly3;
    return [x1, ry2, w - x1, ly3];
  },
  verticalScroll: scrollRect,
  horizontalScroll: scrollRect,
  wave: waveRect(12500, 20000),
  doubleWave: waveRect(6250, 12500),

  // ---------------- 流程图 ----------------
  flowChartAlternateProcess: (w, h) => {
    const il = (Math.min(w, h) / 6) * K45;
    return [il, il, w - il, h - il];
  },
  flowChartDecision: diamondRect,
  flowChartInputOutput: fixedRatioRect(0.2, 0, 0.8, 1),
  flowChartPredefinedProcess: fixedRatioRect(0.125, 0, 0.875, 1),
  flowChartInternalStorage: fixedRatioRect(0.125, 0.125, 1, 1),
  flowChartDocument: fixedRatioRect(0, 0, 1, 17315 / 21600),
  flowChartMultidocument: fixedRatioRect(0, 3655 / 21600, 18510 / 21600, 17965 / 21600),
  flowChartTerminator: (w, h) => {
    // ECMA-376 <flowChartTerminator>：端盖半椭圆水平半径 x1 = w * 3475/21600，45° 内切框仅内收 4.71% 宽与 14.64% 高
    const il = w * (3475 / 21600) * (1 - SQRT1_2);
    const it = h * ELLIPSE_INSET;
    return [il, it, w - il, h - it];
  },
  flowChartPreparation: fixedRatioRect(0.2, 0, 0.8, 1),
  flowChartManualInput: fixedRatioRect(0, 0.2, 1, 1),
  flowChartManualOperation: fixedRatioRect(0.2, 0, 0.8, 1),
  flowChartConnector: ellipseRect,
  flowChartOffpageConnector: fixedRatioRect(0, 0, 1, 0.8),
  flowChartPunchedCard: fixedRatioRect(0, 0.2, 1, 1),
  flowChartPunchedTape: fixedRatioRect(0, 0.2, 1, 0.8),
  flowChartSummingJunction: ellipseRect,
  flowChartOr: ellipseRect,
  flowChartCollate: diamondRect,
  flowChartSort: diamondRect,
  flowChartExtract: fixedRatioRect(0.25, 0.5, 0.75, 1),
  flowChartMerge: fixedRatioRect(0.25, 0, 0.75, 0.5),
  flowChartOnlineStorage: fixedRatioRect(1 / 6, 0, 5 / 6, 1),
  flowChartOfflineStorage: fixedRatioRect(0.25, 0, 0.75, 0.5),
  flowChartMagneticTape: ellipseRect,
  flowChartMagneticDisk: fixedRatioRect(0, 1 / 3, 1, 5 / 6),
  flowChartMagneticDrum: fixedRatioRect(1 / 6, 0, 2 / 3, 1),
  flowChartDisplay: fixedRatioRect(1 / 6, 0, 5 / 6, 1),
  flowChartDelay: (w, h) => [0, h * ELLIPSE_INSET, w * (0.5 + 0.5 * SQRT1_2), h * (1 - ELLIPSE_INSET)],
};

/** 计算 ECMA-376 预设形状在指定尺寸与调节值下的固有文本框；满框或无效尺寸返回 null。 */
export function resolvePresetTextRect(spec: GeomSpec, w: number, h: number): TextRect | null {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  const fn = PRESET_TEXT_RECTS[spec.preset];
  if (!fn) return null;
  try {
    const [l, t, r, b] = fn(w, h, spec.adj);
    return normalizeTextRect(l, t, r, b, w, h);
  } catch {
    return null;
  }
}
