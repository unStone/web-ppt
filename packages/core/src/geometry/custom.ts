/** 自定义几何中的公式既要保留 OOXML 表达式，也要给编辑交互一个有限数值。 */
export interface CustomGeometryScalar {
  readonly expression: string;
  readonly value: number;
}

export interface CustomGeometryGuide {
  readonly name: string;
  readonly formula: string;
}

export type CustomGeometryPointRole = 'anchor' | 'control';

export interface CustomGeometryPoint {
  readonly id: string;
  readonly role: CustomGeometryPointRole;
  readonly x: CustomGeometryScalar;
  readonly y: CustomGeometryScalar;
}

interface CustomGeometryPointCommand {
  readonly id: string;
  readonly points: readonly CustomGeometryPoint[];
}

export interface CustomGeometryMoveCommand extends CustomGeometryPointCommand {
  readonly type: 'move';
}

export interface CustomGeometryLineCommand extends CustomGeometryPointCommand {
  readonly type: 'line';
}

export interface CustomGeometryCubicCommand extends CustomGeometryPointCommand {
  readonly type: 'cubic';
}

export interface CustomGeometryQuadraticCommand extends CustomGeometryPointCommand {
  readonly type: 'quadratic';
}

export interface CustomGeometryArcCommand {
  readonly id: string;
  readonly type: 'arc';
  readonly points: readonly [];
  readonly widthRadius: CustomGeometryScalar;
  readonly heightRadius: CustomGeometryScalar;
  readonly startAngle: CustomGeometryScalar;
  readonly sweepAngle: CustomGeometryScalar;
}

/** 同一 a:path 可以包含多个子路径；中间 close 不能折叠成路径级 closed。 */
export interface CustomGeometryCloseCommand {
  readonly id: string;
  readonly type: 'close';
  readonly points: readonly [];
}

export type CustomGeometryCommand =
  | CustomGeometryMoveCommand
  | CustomGeometryLineCommand
  | CustomGeometryCubicCommand
  | CustomGeometryQuadraticCommand
  | CustomGeometryArcCommand
  | CustomGeometryCloseCommand;

export interface CustomGeometryPath {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly stroke: boolean;
  readonly extrusionOk: boolean;
  readonly closed: boolean;
  readonly commands: readonly CustomGeometryCommand[];
}

/** 只建模顶点编辑需要的部分；ahLst/cxnLst 等未知来源节点由保留型保存原样留下。 */
export interface CustomGeometry {
  readonly adjustments: readonly CustomGeometryGuide[];
  readonly guides: readonly CustomGeometryGuide[];
  readonly paths: readonly CustomGeometryPath[];
}

/** DrawingML ST_PathFillMode；与 types.ts 的 PathFillMode 同构。 */
export type CustomPathFillMode = 'norm' | 'none' | 'darken' | 'darkenLess' | 'lighten' | 'lightenLess';

/** 自定义几何中携带独立 fill/stroke 属性的单条 <a:path> 投影；与 types.ts 的 ShapeSubPath 同构。 */
export interface ResolvedCustomSubPath {
  readonly d: string;
  readonly fill?: CustomPathFillMode;
  readonly stroke?: boolean;
}

export interface RawSubPathEntry {
  readonly d: string;
  readonly fill: CustomPathFillMode;
  readonly stroke: boolean;
}

export interface ResolvedCustomGeometry {
  readonly d: string;
  readonly open: boolean;
  readonly subPaths?: readonly ResolvedCustomSubPath[];
}

const PATH_FILL_MODES: ReadonlySet<string> = new Set<CustomPathFillMode>([
  'norm',
  'none',
  'darken',
  'darkenLess',
  'lighten',
  'lightenLess',
]);

export function normalizePathFillMode(raw: string | null | undefined): CustomPathFillMode {
  return raw && PATH_FILL_MODES.has(raw) ? (raw as CustomPathFillMode) : 'norm';
}

/**
 * 仅当多条 <a:path> 存在异构 fill/stroke 或明暗调制（darken/lighten 系列）时输出 subPaths；
 * 单 path 或全同构默认（fill='norm', stroke=true）保持 undefined，确保既有快照零漂移。
 */
export function buildCustomSubPaths(entries: readonly RawSubPathEntry[]): readonly ResolvedCustomSubPath[] | undefined {
  const nonEmpty = entries.filter((entry) => entry.d.length > 0);
  if (nonEmpty.length < 2) return undefined;
  const first = nonEmpty[0];
  const hasHeterogeneous = nonEmpty.some((entry) => entry.fill !== first.fill || entry.stroke !== first.stroke);
  const hasShade = nonEmpty.some((entry) => entry.fill !== 'norm' && entry.fill !== 'none');
  if (!hasHeterogeneous && !hasShade) return undefined;
  return nonEmpty.map((entry) => ({
    d: entry.d,
    ...(entry.fill !== 'norm' ? { fill: entry.fill } : {}),
    ...(entry.stroke === false ? { stroke: false } : {}),
  }));
}

const format = (value: number): string => (Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0');

/** 已缩放到目标元素坐标系的自定义路径段；供 custGeomPath 与 resolveCustomGeometry 共用绕向规范化。 */
export type ScaledPathSegment =
  | { readonly type: 'line'; readonly to: readonly [number, number] }
  | {
      readonly type: 'cubic';
      readonly c1: readonly [number, number];
      readonly c2: readonly [number, number];
      readonly to: readonly [number, number];
    }
  | {
      readonly type: 'quadratic';
      readonly c1: readonly [number, number];
      readonly to: readonly [number, number];
    }
  | {
      readonly type: 'arc';
      readonly wr: number;
      readonly hr: number;
      readonly startAngle: number;
      readonly sweepAngle: number;
      readonly to: readonly [number, number];
    };

export interface ScaledSubpath {
  readonly start: readonly [number, number];
  readonly segments: readonly ScaledPathSegment[];
  readonly closed: boolean;
  /** close 之后紧跟非 moveTo 命令的异常子路径不参与绕向反转，保持原样输出。 */
  readonly hasPostCloseSegments?: boolean;
}

const CUBIC_SAMPLES = 12;
const QUAD_SAMPLES = 8;

function sampleSubpath(subpath: ScaledSubpath): readonly (readonly [number, number])[] {
  const pts: [number, number][] = [[subpath.start[0], subpath.start[1]]];
  let [cx, cy] = subpath.start;
  const push = (x: number, y: number): void => {
    const last = pts[pts.length - 1];
    if (Math.hypot(x - last[0], y - last[1]) > 1e-9) pts.push([x, y]);
  };
  for (const seg of subpath.segments) {
    if (seg.type === 'line') {
      push(seg.to[0], seg.to[1]);
      [cx, cy] = seg.to;
    } else if (seg.type === 'quadratic') {
      const [x1, y1] = seg.c1;
      const [x2, y2] = seg.to;
      for (let i = 1; i <= QUAD_SAMPLES; i++) {
        const t = i / QUAD_SAMPLES;
        const mt = 1 - t;
        push(mt * mt * cx + 2 * mt * t * x1 + t * t * x2, mt * mt * cy + 2 * mt * t * y1 + t * t * y2);
      }
      [cx, cy] = seg.to;
    } else if (seg.type === 'cubic') {
      const [x1, y1] = seg.c1;
      const [x2, y2] = seg.c2;
      const [x3, y3] = seg.to;
      for (let i = 1; i <= CUBIC_SAMPLES; i++) {
        const t = i / CUBIC_SAMPLES;
        const mt = 1 - t;
        const mt2 = mt * mt;
        const t2 = t * t;
        push(
          mt2 * mt * cx + 3 * mt2 * t * x1 + 3 * mt * t2 * x2 + t2 * t * x3,
          mt2 * mt * cy + 3 * mt2 * t * y1 + 3 * mt * t2 * y2 + t2 * t * y3,
        );
      }
      [cx, cy] = seg.to;
    } else {
      const startRad = (seg.startAngle * Math.PI) / 180;
      const centerX = cx - seg.wr * Math.cos(startRad);
      const centerY = cy - seg.hr * Math.sin(startRad);
      const steps = Math.max(4, Math.min(64, Math.ceil(Math.abs(seg.sweepAngle) / 15)));
      for (let i = 1; i <= steps; i++) {
        const rad = ((seg.startAngle + (seg.sweepAngle * i) / steps) * Math.PI) / 180;
        push(centerX + seg.wr * Math.cos(rad), centerY + seg.hr * Math.sin(rad));
      }
      [cx, cy] = seg.to;
    }
  }
  if (pts.length > 1 && Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) <= 1e-9) {
    pts.pop();
  }
  return pts;
}

/** SVG Y 轴向下坐标系：带符号面积 > 0 表示顺时针（CW），< 0 表示逆时针（CCW）。 */
function signedDoubleArea(poly: readonly (readonly [number, number])[]): number {
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return sum;
}

function pointOnPolygonEdge(px: number, py: number, poly: readonly (readonly [number, number])[], eps: number): boolean {
  const eps2 = eps * eps;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    const ex = ax + t * dx - px;
    const ey = ay + t * dy - py;
    if (ex * ex + ey * ey <= eps2) return true;
  }
  return false;
}

function pointInPolygon(px: number, py: number, poly: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonContainedIn(
  inner: readonly (readonly [number, number])[],
  outer: readonly (readonly [number, number])[],
  edgeEps: number,
): boolean {
  const step = Math.max(1, Math.floor(inner.length / 9));
  let inside = 0;
  let outside = 0;
  for (let i = 0; i < inner.length; i += step) {
    const [px, py] = inner[i];
    if (pointOnPolygonEdge(px, py, outer, edgeEps)) continue;
    if (pointInPolygon(px, py, outer)) inside++;
    else outside++;
  }
  if (inside + outside > 0) return inside > outside;
  // 全部采样顶点恰落在外轮廓边上时，改测内多边形质心。
  let cx = 0;
  let cy = 0;
  for (const [x, y] of inner) {
    cx += x;
    cy += y;
  }
  return pointInPolygon(cx / inner.length, cy / inner.length, outer);
}

function reverseSubpath(subpath: ScaledSubpath): ScaledSubpath {
  if (!subpath.segments.length) return subpath;
  const segments: ScaledPathSegment[] = [];
  for (let i = subpath.segments.length - 1; i >= 0; i--) {
    const seg = subpath.segments[i];
    const prev = i > 0 ? subpath.segments[i - 1].to : subpath.start;
    if (seg.type === 'line') {
      segments.push({ type: 'line', to: prev });
    } else if (seg.type === 'quadratic') {
      segments.push({ type: 'quadratic', c1: seg.c1, to: prev });
    } else if (seg.type === 'cubic') {
      segments.push({ type: 'cubic', c1: seg.c2, c2: seg.c1, to: prev });
    } else {
      segments.push({
        type: 'arc',
        wr: seg.wr,
        hr: seg.hr,
        startAngle: seg.startAngle + seg.sweepAngle,
        sweepAngle: -seg.sweepAngle,
        to: prev,
      });
    }
  }
  return {
    start: subpath.segments[subpath.segments.length - 1].to,
    segments,
    closed: subpath.closed,
  };
}

/**
 * PowerPoint 对同一 <a:path> 内多子路径按 ALTERNATE（evenodd）规则填充，而渲染层为了保护重叠实心预设
 * （ribbon / foldedCorner 等）固定使用 fill-rule="nonzero"。在进入 SVG 之前将同 <a:path> 内的嵌套子路径
 * 按深度规范化绕向（偶深度 CW、奇深度 CCW），即可在不破坏预设与编辑源命令的前提下让孔洞天然镂空。
 */
function normalizeSubpathWindings(subpaths: readonly ScaledSubpath[]): readonly ScaledSubpath[] {
  if (subpaths.length < 2) return subpaths;
  const meta = subpaths.map((sub) => {
    if (sub.hasPostCloseSegments || !sub.segments.length) return null;
    const poly = sampleSubpath(sub);
    if (poly.length < 3) return null;
    const area2 = signedDoubleArea(poly);
    if (Math.abs(area2) <= 1e-6) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of poly) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { poly, area2, absArea2: Math.abs(area2), minX, minY, maxX, maxY };
  });

  return subpaths.map((sub, i) => {
    const cur = meta[i];
    if (!cur) return sub;
    let depth = 0;
    for (let j = 0; j < subpaths.length; j++) {
      if (i === j) continue;
      const other = meta[j];
      if (!other || other.absArea2 <= cur.absArea2 + 1e-6) continue;
      const tol = Math.max(1e-3, Math.max(other.maxX - other.minX, other.maxY - other.minY) * 1e-3);
      if (cur.minX < other.minX - tol || cur.maxX > other.maxX + tol || cur.minY < other.minY - tol || cur.maxY > other.maxY + tol) {
        continue;
      }
      if (polygonContainedIn(cur.poly, other.poly, tol)) depth++;
    }
    const wantPositive = depth % 2 === 0;
    const isPositive = cur.area2 > 0;
    return wantPositive === isPositive ? sub : reverseSubpath(sub);
  });
}

export function serializeNormalizedSubpaths(subpaths: readonly ScaledSubpath[], normalizeWinding: boolean): string[] {
  const ordered = normalizeWinding && subpaths.length >= 2 ? normalizeSubpathWindings(subpaths) : subpaths;
  const out: string[] = [];
  for (const sub of ordered) {
    let [cx, cy] = sub.start;
    out.push(`M ${format(cx)} ${format(cy)}`);
    for (const seg of sub.segments) {
      if (seg.type === 'line') {
        [cx, cy] = seg.to;
        out.push(`L ${format(cx)} ${format(cy)}`);
      } else if (seg.type === 'quadratic') {
        [cx, cy] = seg.to;
        out.push(`Q ${format(seg.c1[0])} ${format(seg.c1[1])} ${format(cx)} ${format(cy)}`);
      } else if (seg.type === 'cubic') {
        [cx, cy] = seg.to;
        out.push(`C ${format(seg.c1[0])} ${format(seg.c1[1])} ${format(seg.c2[0])} ${format(seg.c2[1])} ${format(cx)} ${format(cy)}`);
      } else {
        const radians = (seg.startAngle * Math.PI) / 180;
        const centerX = cx - seg.wr * Math.cos(radians);
        const centerY = cy - seg.hr * Math.sin(radians);
        const steps = Math.max(1, Math.ceil(Math.abs(seg.sweepAngle) / 180));
        for (let index = 0; index < steps; index++) {
          const segment = seg.sweepAngle / steps;
          const angle = ((seg.startAngle + segment * (index + 1)) * Math.PI) / 180;
          cx = centerX + seg.wr * Math.cos(angle);
          cy = centerY + seg.hr * Math.sin(angle);
          out.push(
            `A ${format(seg.wr)} ${format(seg.hr)} 0 ${Math.abs(segment) > 180 ? 1 : 0} ${segment >= 0 ? 1 : 0} ${format(cx)} ${format(cy)}`,
          );
        }
      }
    }
    if (sub.closed) out.push('Z');
  }
  return out;
}

export type CubicArcSegment = readonly [
  control1: readonly [number, number],
  control2: readonly [number, number],
  anchor: readonly [number, number],
];

/** arcTo 没有可拖端点；编辑模型将它按不超过 90° 的段物化为可寻址三次贝塞尔。 */
export function arcToCubicSegments(
  fromX: number,
  fromY: number,
  widthRadius: number,
  heightRadius: number,
  startAngle: number,
  sweepAngle: number,
): readonly CubicArcSegment[] {
  if (![fromX, fromY, widthRadius, heightRadius, startAngle, sweepAngle].every(Number.isFinite)) return [];
  const rx = Math.abs(widthRadius);
  const ry = Math.abs(heightRadius);
  if (!sweepAngle) return [];
  const start = (startAngle * Math.PI) / 180;
  const centerX = fromX - rx * Math.cos(start);
  const centerY = fromY - ry * Math.sin(start);
  const count = Math.min(4096, Math.max(1, Math.ceil(Math.abs(sweepAngle) / 90)));
  const delta = ((sweepAngle / count) * Math.PI) / 180;
  const segments: CubicArcSegment[] = [];
  for (let index = 0; index < count; index++) {
    const a0 = start + delta * index;
    const a1 = a0 + delta;
    const k = (4 / 3) * Math.tan(delta / 4);
    const endX = centerX + rx * Math.cos(a1);
    const endY = centerY + ry * Math.sin(a1);
    segments.push([
      [centerX + rx * (Math.cos(a0) - k * Math.sin(a0)), centerY + ry * (Math.sin(a0) + k * Math.cos(a0))],
      [centerX + rx * (Math.cos(a1) + k * Math.sin(a1)), centerY + ry * (Math.sin(a1) - k * Math.cos(a1))],
      [endX, endY],
    ]);
  }
  return segments;
}

const numericScalar = (value: number): CustomGeometryScalar => {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return { expression: String(rounded), value: rounded };
};

/** 来源模型保留 arcTo；进入顶点编辑时才稳定物化，避免未编辑投影产生近似误差。 */
export function materializeCustomGeometryArcs(geometry: CustomGeometry): CustomGeometry {
  return {
    adjustments: [...geometry.adjustments],
    guides: [...geometry.guides],
    paths: geometry.paths.map((path, pathIndex) => {
      const pathId = `p${pathIndex}`;
      const commands: CustomGeometryCommand[] = [];
      let currentX = 0;
      let currentY = 0;
      let subpathX = 0;
      let subpathY = 0;
      for (const command of path.commands) {
        if (command.type === 'close') {
          commands.push({ id: `${pathId}-c${commands.length}`, type: 'close', points: [] });
          [currentX, currentY] = [subpathX, subpathY];
          continue;
        }
        if (command.type === 'arc') {
          const segments = arcToCubicSegments(
            currentX,
            currentY,
            command.widthRadius.value,
            command.heightRadius.value,
            command.startAngle.value / 60000,
            command.sweepAngle.value / 60000,
          );
          segments.forEach((segment) => {
            const id = `${pathId}-c${commands.length}`;
            const point = ([x, y]: readonly [number, number], index: 0 | 1 | 2): CustomGeometryPoint => ({
              id: `${id}-${index === 2 ? 'a' : `c${index}`}`,
              role: index === 2 ? 'anchor' : 'control',
              x: numericScalar(x),
              y: numericScalar(y),
            });
            const points = [point(segment[0], 0), point(segment[1], 1), point(segment[2], 2)] as const;
            commands.push({ id, type: 'cubic', points });
            [currentX, currentY] = [points[2].x.value, points[2].y.value];
          });
          continue;
        }
        const id = `${pathId}-c${commands.length}`;
        const clone = {
          ...command,
          id,
          points: command.points.map((point, pointIndex) => ({
            ...point,
            id: `${id}-${pointIndex === command.points.length - 1 ? 'a' : `c${pointIndex}`}`,
          })),
        };
        commands.push(clone);
        const anchor = clone.points[clone.points.length - 1];
        if (anchor) [currentX, currentY] = [anchor.x.value, anchor.y.value];
        if (command.type === 'move') [subpathX, subpathY] = [currentX, currentY];
      }
      return { ...path, id: pathId, commands };
    }),
  };
}

/** 编辑模型已持有公式求值结果；投影只负责从路径坐标空间缩放到当前 frame。 */
export function resolveCustomGeometry(geometry: CustomGeometry, width: number, height: number): ResolvedCustomGeometry {
  const out: string[] = [];
  const entries: RawSubPathEntry[] = [];
  let anyFill = false;
  let anyStroke = false;
  for (const path of geometry.paths) {
    const sx = path.width ? Math.max(width, 0) / path.width : 1;
    const sy = path.height ? Math.max(height, 0) / path.height : 1;
    const point = (value: CustomGeometryPoint): readonly [number, number] => [value.x.value * sx, value.y.value * sy];
    const fillMode = normalizePathFillMode(path.fill);
    if (fillMode !== 'none') anyFill = true;
    if (path.stroke) anyStroke = true;

    const pathOut: string[] = [];
    type MutableSubpath = {
      start: readonly [number, number];
      segments: ScaledPathSegment[];
      closed: boolean;
      hasPostCloseSegments?: boolean;
    };
    const subpaths: MutableSubpath[] = [];
    let current: MutableSubpath | null = null;
    let cx = 0;
    let cy = 0;
    let startX = 0;
    let startY = 0;
    const ensureCurrent = (): MutableSubpath => {
      if (!current) {
        current = { start: [cx, cy], segments: [], closed: false };
        subpaths.push(current);
      } else if (current.closed) {
        current.hasPostCloseSegments = true;
        current = { start: [cx, cy], segments: [], closed: false, hasPostCloseSegments: true };
        subpaths.push(current);
      }
      return current;
    };

    for (const command of path.commands) {
      if (command.type === 'close') {
        if (current) current.closed = true;
        else pathOut.push('Z');
        cx = startX;
        cy = startY;
        continue;
      }
      if (command.type === 'arc') {
        const sub = ensureCurrent();
        const wr = command.widthRadius.value * sx;
        const hr = command.heightRadius.value * sy;
        const start = command.startAngle.value / 60000;
        const sweep = command.sweepAngle.value / 60000;
        const startRad = (start * Math.PI) / 180;
        const endRad = ((start + sweep) * Math.PI) / 180;
        const centerX = cx - wr * Math.cos(startRad);
        const centerY = cy - hr * Math.sin(startRad);
        const endX = centerX + wr * Math.cos(endRad);
        const endY = centerY + hr * Math.sin(endRad);
        sub.segments.push({ type: 'arc', wr, hr, startAngle: start, sweepAngle: sweep, to: [endX, endY] });
        cx = endX;
        cy = endY;
        continue;
      }
      const points = command.points.map(point);
      const anchor = points[points.length - 1] ?? [cx, cy];
      if (command.type === 'move') {
        [startX, startY] = anchor;
        current = { start: anchor, segments: [], closed: false };
        subpaths.push(current);
      } else if (command.type === 'line') {
        ensureCurrent().segments.push({ type: 'line', to: anchor });
      } else if (command.type === 'quadratic') {
        ensureCurrent().segments.push({ type: 'quadratic', c1: points[0], to: anchor });
      } else {
        ensureCurrent().segments.push({ type: 'cubic', c1: points[0], c2: points[1], to: anchor });
      }
      [cx, cy] = anchor;
    }
    if (path.closed) {
      if (current) current.closed = true;
      else pathOut.push('Z');
    }
    pathOut.push(...serializeNormalizedSubpaths(subpaths, fillMode !== 'none'));
    out.push(...pathOut);
    entries.push({ d: pathOut.join(' '), fill: fillMode, stroke: path.stroke });
  }
  const subPaths = buildCustomSubPaths(entries);
  return { d: out.join(' '), open: !anyFill && anyStroke, ...(subPaths ? { subPaths } : {}) };
}
