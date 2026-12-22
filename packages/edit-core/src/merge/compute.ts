import type { ImageElement, ShapeElement } from '@web-ppt/core';
import { customGeometryFromSvgPath } from '../custom-geometry-path';
import { resolveCustomGeometry } from '@web-ppt/core/geometry';
import { components } from './contours';

export type MergeOperation = 'union' | 'xor' | 'intersect' | 'subtract' | 'fragment';
export type Operand = ShapeElement | ImageElement;
export interface MergePiece {
  x: number;
  y: number;
  w: number;
  h: number;
  path: string;
}
interface Path {
  delete(): void;
  copy(): Path;
  transform(matrix: number[]): Path | null;
  simplify(): Path | null;
  stroke(options: { width: number; cap: unknown; join: unknown; miter_limit: number }): Path | null;
  op(path: Path, op: unknown): Path | null;
  toSVGString(): string;
  computeTightBounds(): { fLeft: number; fTop: number; fRight: number; fBottom: number };
}
export interface Kit {
  FromSVGString(path: string): Path | null;
  PathOp: Record<string, unknown>;
  StrokeCap: Record<string, unknown>;
  StrokeJoin: Record<string, unknown>;
}
export function compute(kit: Kit, operands: readonly Operand[], operation: MergeOperation): MergePiece[] {
  if (operands.length < 2 || operands.length > 128 || !['union', 'xor', 'intersect', 'subtract', 'fragment'].includes(operation))
    throw new RangeError('merge-invalid-input');
  const owned = new Set<Path>();
  function keep(p: Path | null) {
    if (!p) throw new Error('merge-path-failed');
    owned.add(p);
    return p;
  }
  const drop = (p: Path) => {
    if (owned.delete(p)) p.delete();
  };
  const read = (d: string) => keep(kit.FromSVGString(d));
  const valid = (p: Path | null) => {
    if (!p) throw new Error('merge-path-failed');
    return p;
  };
  function combine(a: Path, b: Path, op: string) {
    const p = keep(a.copy());
    return valid(p.op(b, kit.PathOp[op]));
  }
  function contains(outer: string, inner: string) {
    const a = read(outer),
      b = read(inner);
    try {
      return !valid(b.op(a, kit.PathOp.DIFFERENCE)).toSVGString();
    } finally {
      drop(a);
      drop(b);
    }
  }
  function operand(el: Operand) {
    if (![el.x, el.y, el.w, el.h, el.rot].every(Number.isFinite) || el.w < 0 || el.h < 0) throw new RangeError('merge-invalid-frame');
    const open = el.kind === 'shape' && el.openGeom;
    const svg = el.kind === 'image' ? (el.clipPath ?? 'M0 0H' + el.w + 'V' + el.h + 'H0Z') : el.path;
    if (!svg || svg.length > 1_000_000) throw new Error('merge-invalid-geometry');
    // 先将 SVG 椭圆弧物化为三次曲线，避免在布尔运算前丢失控制点。
    const p = read(/[Aa]/.test(svg) ? resolveCustomGeometry(customGeometryFromSvgPath(svg, el.w, el.h, !!open), el.w, el.h).d : svg);
    if (open) {
      const line = el.stroke;
      if (!line || !(line.width > 0)) throw new Error('merge-no-stroke');
      valid(
        p.stroke({
          width: line.width,
          join: kit.StrokeJoin[(line.join ?? 'miter').toUpperCase()],
          cap: kit.StrokeCap[(line.cap ?? 'butt').toUpperCase()],
          miter_limit: 4,
        }),
      );
    }
    const rad = (el.rot * Math.PI) / 180,
      c = Math.cos(rad),
      s = Math.sin(rad),
      fx = el.flipH ? -1 : 1,
      fy = el.flipV ? -1 : 1;
    const x = el.x + el.w / 2 - (fx * c * el.w - fy * s * el.h) / 2,
      y = el.y + el.h / 2 - (fx * s * el.w + fy * c * el.h) / 2;
    valid(p.transform([fx * c, -fy * s, x, fx * s, fy * c, y, 0, 0, 1]));
    return valid(p.simplify());
  }
  function piece(d: string) {
    const p = read(d);
    const { fLeft: x, fTop: y, fRight: r, fBottom: b } = p.computeTightBounds();
    const path = valid(p.transform([1, 0, -x, 0, 1, -y, 0, 0, 1])).toSVGString();
    return { x, y, w: r - x, h: b - y, path };
  }
  try {
    const [first, ...rest] = operands.map(operand);
    let regions = [first];
    for (const next of rest) {
      if (operation === 'fragment') {
        let remainder = keep(next.copy());
        const pieces: Path[] = [];
        for (const region of regions) {
          const diff = combine(region, next, 'DIFFERENCE'),
            overlap = combine(region, next, 'INTERSECT');
          for (const p of [diff, overlap])
            if (p.toSVGString()) pieces.push(p);
            else drop(p);
          valid(remainder.op(region, kit.PathOp.DIFFERENCE));
          drop(region);
        }
        if (remainder.toSVGString()) pieces.push(remainder);
        else drop(remainder);
        if (pieces.length > 256) throw new RangeError('merge-complexity');
        regions = pieces;
      } else {
        const op = operation === 'subtract' ? 'DIFFERENCE' : operation.toUpperCase();
        valid(regions[0].op(next, kit.PathOp[op]));
      }
      drop(next);
    }
    const results = regions.flatMap((region) => components(region.toSVGString(), contains));
    if (results.length > 256) throw new RangeError('merge-complexity');
    return operation === 'fragment' ? results.map(piece) : results.length ? [piece(results.join(''))] : [];
  } finally {
    for (const path of owned) path.delete();
  }
}
