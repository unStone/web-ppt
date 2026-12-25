type Point = readonly [number, number];
type Edge = Point[];
const equal = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];

// 三次贝塞尔的 x y′ − y x′ 至多四次。三点 Gauss 积分精确求方向，不改写边界。
function signedArea(edge: Edge) {
  const at = (points: Point[], t: number): Point => {
    let row = points;
    while (row.length > 1) row = row.slice(1).map(([x, y], i) => [row[i][0] * (1 - t) + x * t, row[i][1] * (1 - t) + y * t]);
    return row[0];
  };
  const n = edge.length - 1;
  const derivative: Point[] = edge.slice(1).map(([x, y], i) => [(x - edge[i][0]) * n, (y - edge[i][1]) * n]);
  const integrand = (t: number) => {
    const [x, y] = at(edge, t),
      [dx, dy] = at(derivative, t);
    return x * dy - y * dx;
  };
  const d = Math.sqrt(0.15);
  return (5 * integrand(0.5 - d) + 8 * integrand(0.5) + 5 * integrand(0.5 + d)) / 36;
}
function string(edges: Edge[]) {
  const point = ([x, y]: Point) => x + ' ' + y;
  return 'M' + point(edges[0][0]) + edges.map((e) => ['', '', 'L', 'Q', 'C'][e.length] + e.slice(1).map(point).join(' ')).join('') + 'Z';
}
function rings(svg: string) {
  const contours: Edge[][] = [];
  for (const part of svg.match(/M[^M]*/g) ?? []) {
    const segments = part.match(/[MLQCZ][^MLQCZ]*/g) ?? [];
    let path: Edge[] = [],
      current: Point = [0, 0],
      start = current;
    for (const segment of segments) {
      const op = segment[0];
      const values = (segment.slice(1).match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
      if (
        !Number.isFinite(values.reduce((n, x) => n + x, 0))
        || values.length !== ({ M: 2, L: 2, Q: 4, C: 6, Z: 0 } as Record<string, number>)[op]
      )
        throw new Error('merge-invalid-curve');
      if (op === 'M') {
        current = start = [values[0], values[1]];
        continue;
      }
      const edge: Edge = [current];
      for (let i = 0; i < values.length; i += 2) edge.push([values[i], values[i + 1]]);
      if (op === 'Z') edge.push(start);
      current = edge[edge.length - 1];
      if (edge.length === 2 && equal(edge[0], current)) continue;
      path.push(edge);
      // 相切和自交可能形成共享端点的多个环。
      const index = path.findIndex((e) => equal(e[0], current));
      if (index >= 0) contours.push(path.splice(index));
    }
    if (path.length) throw new Error('merge-open-contour');
  }
  return contours;
}
export function components(svg: string, contains: (outer: string, inner: string) => boolean) {
  const list = rings(svg)
    .map((edges) => ({ edges, area: edges.reduce((sum, e) => sum + signedArea(e), 0), path: string(edges), depth: 0, parent: -1 }))
    .filter((c) => Math.abs(c.area) > 1e-8)
    .sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
  if (list.length > 512) throw new RangeError('merge-complexity');
  const pieces: string[] = [];
  list.forEach((c, i) => {
    for (let j = i - 1; j >= 0; j--) {
      if (!contains(list[j].path, c.path)) continue;
      c.depth = list[j].depth + 1;
      c.parent = j;
      break;
    }
    const hole = c.depth % 2 === 1;
    const d = hole === c.area > 0 ? string([...c.edges].reverse().map((e) => [...e].reverse())) : c.path;
    if (!hole) pieces[i] = d;
    else pieces[c.parent] += d;
  });
  return pieces.filter(Boolean);
}
