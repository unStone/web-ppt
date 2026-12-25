interface Point {
  x: number;
  y: number;
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function gap(p: Point, a: Point, b: Point) {
  const u = b.x - a.x,
    v = b.y - a.y;
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * u + (p.y - a.y) * v) / (u * u + v * v || 1)));
  return distance(p, { x: a.x + u * t, y: a.y + v * t });
}
function simplify(input: readonly Point[], tolerance: number, depth = 0): Point[] {
  const a = input[0],
    b = input[input.length - 1];
  let far = tolerance,
    at = 0;
  for (let i = 1; i < input.length - 1; i++) {
    const d = gap(input[i], a, b);
    if (d > far) {
      at = i;
      far = d;
    }
  }
  if (!at) return [a, b];
  if (depth > 12) return [...input];
  return [...simplify(input.slice(0, at + 1), tolerance, depth + 1).slice(0, -1), ...simplify(input.slice(at), tolerance, depth + 1)];
}
export function fitInk(points: readonly Point[]): 'line' | 'triangle' | 'ellipse' | 'rect' | null {
  if (points.length < 2 || points.length > 100000 || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y)))
    throw new Error('invalid-ink-points');
  let l = Infinity,
    t = Infinity,
    r = -Infinity,
    b = -Infinity,
    length = 0;
  for (const [i, p] of points.entries()) {
    l = Math.min(l, p.x);
    t = Math.min(t, p.y);
    r = Math.max(r, p.x);
    b = Math.max(b, p.y);
    if (i) length += distance(p, points[i - 1]);
  }
  const diagonal = Math.hypot(r - l, b - t),
    a = points[0],
    end = points[points.length - 1];
  if (diagonal < 1) return null;
  if (length <= 1.09 * distance(a, end) && points.every((p) => gap(p, a, end) < 0.04 * diagonal)) return 'line';
  if (distance(a, end) > 0.15 * diagonal || Math.min(r - l, b - t) < diagonal * 0.08) return null;
  const normalized = points.map((p) => ({ x: (2 * (p.x - l)) / (r - l) - 1, y: (2 * (p.y - t)) / (b - t) - 1 }));
  if (points.length >= 12 && normalized.every((p) => Math.abs(Math.hypot(p.x, p.y) - 1) < 0.14)) {
    const sectors = new Set(normalized.map((p) => Math.floor(((Math.atan2(p.y, p.x) + Math.PI) * 4) / Math.PI) % 8));
    if (sectors.size === 8) return 'ellipse';
  }
  const corners = simplify([...points.slice(0, -1), a], diagonal * 0.06).slice(0, -1);
  if (corners.length >= 4 && gap(a, corners[corners.length - 1], corners[1]) < diagonal * 0.06) corners.shift();
  const area =
    Math.abs(
      corners.reduce((sum, p, i) => {
        const q = corners[(i + 1) % corners.length];
        return sum + p.x * q.y - q.x * p.y;
      }, 0),
    ) / 2;
  if (area < (r - l) * (b - t) * 0.22) return null;
  if (corners.length === 3) return 'triangle';
  if (
    corners.length === 4
    && corners.every((p, i) => {
      const u = corners[(i + 1) % 4],
        v = corners[(i + 3) % 4];
      return Math.abs((u.x - p.x) * (v.x - p.x) + (u.y - p.y) * (v.y - p.y)) < 0.22 * distance(p, u) * distance(p, v);
    })
  )
    return 'rect';
  return null;
}
