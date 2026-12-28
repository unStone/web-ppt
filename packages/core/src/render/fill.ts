import { round } from './serialize';
import type { Fill, GradientFill } from '../types';
import { imageFillPaint } from './image-fill';
import type { ImageFillContext } from './image-fill';

const PATTERN_DEFS: Record<string, string> = {
  pct5: 'M0 0h1v1H0z',
  pct10: 'M0 0h1v1H0z',
  pct20: 'M0 0h2v2H0z',
  pct25: 'M0 0h2v2H0z',
  pct30: 'M0 0h2v2H0zM2 2h2v2H2z',
  pct40: 'M0 0h2v2H0zM2 2h2v2H2z',
  pct50: 'M0 0h2v2H0zM2 2h2v2H2z',
  pct60: 'M0 0h3v3H0z',
  pct70: 'M0 0h3v3H0z',
  pct75: 'M0 0h3v3H0z',
  pct80: 'M0 0h4v4H0z',
  pct90: 'M0 0h4v4H0z',
  ltHorz: 'M0 2h8v1H0z',
  horz: 'M0 2h8v2H0z',
  dkHorz: 'M0 1h8v3H0z',
  ltVert: 'M2 0h1v8H0z',
  vert: 'M2 0h2v8H2z',
  dkVert: 'M1 0h3v8H1z',
  ltUpDiag: 'M0 4L4 0M-1 1L1 -1M3 5L5 3',
  upDiag: 'M0 8L8 0M-2 2L2 -2M6 10L10 6',
  ltDnDiag: 'M0 0L4 4M-1 3L1 5M3 -1L5 1',
  dnDiag: 'M0 0L8 8M-2 6L2 10M6 -2L10 2',
  smGrid: 'M0 0h4v1H0zM0 0h1v4H0z',
  lgGrid: 'M0 0h8v1H0zM0 0h1v8H0z',
  cross: 'M0 3h8v2H0zM3 0h2v8H3z',
  diagCross: 'M0 0L8 8M8 0L0 8',
  trellis: 'M0 0L8 8M8 0L0 8',
  wave: 'M0 4Q2 2 4 4T8 4',
};

const PATTERN_SIZE: Record<string, number> = {
  pct5: 8,
  pct10: 6,
  pct20: 5,
  pct25: 4,
  pct30: 4,
  pct40: 4,
  pct50: 4,
  pct60: 4,
  pct70: 4,
  pct75: 4,
  pct80: 5,
  pct90: 5,
  ltUpDiag: 4,
  ltDnDiag: 4,
  smGrid: 4,
};

const PATTERN_STROKE_WIDTH: Record<string, number> = {
  ltUpDiag: 0.75,
  ltDnDiag: 0.75,
};

function gradientStopsMarkup(fill: GradientFill): string {
  return fill.stops
    .map((stop) => `<stop offset="${round(Math.max(0, Math.min(1, stop.pos)) * 100)}%" stop-color="${stop.color}"/>`)
    .join('');
}

function pushRadialGradientDef(
  fill: GradientFill,
  id: string,
  ctx: ImageFillContext,
  w: number,
  h: number,
  ox = 0,
  oy = 0,
  minRadius = 1e-3,
): void {
  const stops = gradientStopsMarkup(fill);
  const radialPath = fill.radialPath ?? 'circle';
  const ftr = fill.fillToRect;
  const tr = fill.tileRect;
  // rect/shape 走不带 gradientTransform 的 objectBoundingBox 椭圆近似，兼顾矩形比例且与矢量 PDF 100% 兼容。
  if ((radialPath === 'rect' || radialPath === 'shape') && w > 0 && h > 0) {
    const tx0 = tr?.l ?? 0;
    const ty0 = tr?.t ?? 0;
    const tx1 = 1 - (tr?.r ?? 0);
    const ty1 = 1 - (tr?.b ?? 0);
    const cx = ftr ? (ftr.l + 1 - ftr.r) / 2 : 0.5;
    const cy = ftr ? (ftr.t + 1 - ftr.b) / 2 : 0.5;
    const rad = Math.max(Math.abs(cx - tx0), Math.abs(cx - tx1), Math.abs(cy - ty0), Math.abs(cy - ty1), 1e-3);
    ctx.defs.push(
      `<radialGradient id="${id}" cx="${round(cx * 100)}%" cy="${round(cy * 100)}%" r="${round(rad * 100)}%">${stops}</radialGradient>`,
    );
    return;
  }
  // DrawingML path="circle" 是欧氏正圆（覆盖至 tileRect 四角），默认 objectBoundingBox 会在非正方形元素上压扁成椭圆。
  if (w > 0 || h > 0) {
    const tx0 = ox + (tr?.l ?? 0) * w;
    const ty0 = oy + (tr?.t ?? 0) * h;
    const tx1 = ox + (1 - (tr?.r ?? 0)) * w;
    const ty1 = oy + (1 - (tr?.b ?? 0)) * h;
    const cx = ox + (ftr ? ((ftr.l + 1 - ftr.r) / 2) * w : w / 2);
    const cy = oy + (ftr ? ((ftr.t + 1 - ftr.b) / 2) * h : h / 2);
    const rad = Math.max(
      Math.hypot(cx - tx0, cy - ty0),
      Math.hypot(cx - tx1, cy - ty0),
      Math.hypot(cx - tx0, cy - ty1),
      Math.hypot(cx - tx1, cy - ty1),
      minRadius,
    );
    ctx.defs.push(
      `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${round(cx)}" cy="${round(cy)}" r="${round(rad)}">${stops}</radialGradient>`,
    );
    return;
  }
  ctx.defs.push(`<radialGradient id="${id}" cx="50%" cy="50%" r="70%">${stops}</radialGradient>`);
}

/**
 * 形状/线段渐变描边：0 高横线与 0 宽竖线在 objectBoundingBox 下会被 SVG 判空导致隐身，
 * 因此线性渐变描边统一走 userSpaceOnUse 轴向投影，径向渐变描边复用 v1.1-1 真圆/椭圆公式。
 */
export function paintStrokeGradient(
  fill: GradientFill,
  ctx: ImageFillContext,
  w: number,
  h: number,
  strokeWidth = 1,
  ox = 0,
  oy = 0,
): string {
  const id = ctx.nextId('g');
  if (fill.radial) {
    const minRadius = Math.max((strokeWidth || 1) / 2, 1e-3);
    if (w > 0 || h > 0) {
      pushRadialGradientDef(fill, id, ctx, w, h, ox, oy, minRadius);
    } else {
      const stops = gradientStopsMarkup(fill);
      ctx.defs.push(
        `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${round(ox)}" cy="${round(oy)}" r="${round(minRadius)}">${stops}</radialGradient>`,
      );
    }
    return `url(#${id})`;
  }
  const stops = gradientStopsMarkup(fill);
  const rad = (fill.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const bw = Math.max(w, strokeWidth || 1);
  const bh = Math.max(h, strokeWidth || 1);
  let half = (Math.abs(w * cos) + Math.abs(h * sin)) / 2;
  if (half < 0.5) half = Math.max((Math.abs(bw * cos) + Math.abs(bh * sin)) / 2, 0.5);
  const cx = ox + w / 2;
  const cy = oy + h / 2;
  ctx.defs.push(
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round(cx - cos * half)}" y1="${round(cy - sin * half)}" `
      + `x2="${round(cx + cos * half)}" y2="${round(cy + sin * half)}">${stops}</linearGradient>`,
  );
  return `url(#${id})`;
}

export function paint(fill: Fill, ctx: ImageFillContext, w: number, h: number): string {
  switch (fill.type) {
    case 'none':
      return 'none';
    case 'solid':
      return fill.color;
    case 'gradient': {
      const id = ctx.nextId('g');
      if (fill.radial) {
        pushRadialGradientDef(fill, id, ctx, w, h);
      } else {
        const stops = gradientStopsMarkup(fill);
        const radians = (fill.angle * Math.PI) / 180;
        const dx = Math.cos(radians) / 2;
        const dy = Math.sin(radians) / 2;
        ctx.defs.push(
          `<linearGradient id="${id}" x1="${round(0.5 - dx)}" y1="${round(0.5 - dy)}" `
            + `x2="${round(0.5 + dx)}" y2="${round(0.5 + dy)}">${stops}</linearGradient>`,
        );
      }
      return `url(#${id})`;
    }
    case 'image':
      return imageFillPaint(fill, ctx, w, h);
    case 'pattern': {
      const id = ctx.nextId('pt');
      const size = PATTERN_SIZE[fill.preset] ?? 8;
      const path = PATTERN_DEFS[fill.preset] ?? PATTERN_DEFS.pct50;
      const stroked = /^[MLQT].*[ML]/.test(path) && !path.includes('h') && !path.includes('v');
      const strokeWidth = PATTERN_STROKE_WIDTH[fill.preset] ?? 1;
      ctx.defs.push(
        `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${size}" height="${size}">`
          + `<rect width="${size}" height="${size}" fill="${fill.bg}"/>`
          + `<path d="${path}" ${stroked ? `stroke="${fill.fg}" stroke-width="${strokeWidth}" fill="none"` : `fill="${fill.fg}"`}/>`
          + '</pattern>',
      );
      return `url(#${id})`;
    }
  }
}
