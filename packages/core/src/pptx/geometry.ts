/**
 * DrawingML 几何的 OOXML 读取层：avLst 调节值与 custGeom 自定义路径。
 * 纯计算部分（预设形状表 / presetGeom）在 ../geometry，格式无关。
 */
import { attr, kid, kids, numAttr } from '../xml';
// 写全 /index：dist 同时存在 geometry.js 与 geometry/，声明文件里的 '../geometry' 会被解析到无类型的 JS 产物
import { ep, rad } from '../geometry/index';
import type { Adj, Geom, Pt } from '../geometry/index';
import { builtinGuideValues, DRAWINGML_DEGREE, evaluateGuideDefinitions, guideToken } from '../geometry/guides';
import type { GuideDefinition } from '../geometry/guides';
import { buildCustomSubPaths, normalizePathFillMode, serializeNormalizedSubpaths } from '../geometry/custom';
import type {
  CustomGeometry,
  CustomGeometryCommand,
  CustomGeometryGuide,
  CustomGeometryPoint,
  CustomGeometryPointRole,
  CustomGeometryScalar,
  RawSubPathEntry,
  ScaledPathSegment,
} from '../geometry/custom';
import { normalizeTextRect } from '../geometry/text-rect';
import type { ShapeSubPath, TextRect } from '../types';

export { isKnownPreset, presetGeom, resolveGeomPath, resolvePresetTextRect } from '../geometry/index';
export type { Adj, Geom, GeomSpec, Pt } from '../geometry/index';

export interface CustGeomResult extends Geom {
  subPaths?: ShapeSubPath[];
  textRect?: TextRect;
}

/** avLst → 调节值表（保留 100000 制原值） */
export function parseAdjustments(avLst: Element | null): Adj {
  const out: Adj = {};
  for (const gd of kids(avLst, 'gd')) {
    const name = attr(gd, 'name');
    const fmla = attr(gd, 'fmla');
    if (name && fmla?.startsWith('val ')) {
      const v = Number(fmla.slice(4));
      if (Number.isFinite(v)) out[name] = v;
    }
  }
  return out;
}

// ---------------- custGeom + guide 公式求值 ----------------

function geometryGuideDefinitions(list: Element | null): GuideDefinition[] {
  return kids(list, 'gd').flatMap((guide) => {
    const name = attr(guide, 'name');
    const formula = attr(guide, 'fmla');
    return name && formula ? [[name, formula] as const] : [];
  });
}

const geometryGuides = (definitions: readonly GuideDefinition[]): CustomGeometryGuide[] =>
  definitions.map(([name, formula]) => ({ name, formula }));

/** edit 模式专用：表达式原样保留，交互使用同一 guide 求值后的数值。 */
export function customGeometryModel(custGeom: Element, w: number, h: number): CustomGeometry {
  const adjustmentDefinitions = geometryGuideDefinitions(kid(custGeom, 'avLst'));
  const guideDefinitions = geometryGuideDefinitions(kid(custGeom, 'gdLst'));
  const adjustments = geometryGuides(adjustmentDefinitions);
  const guides = geometryGuides(guideDefinitions);
  const paths = kids(kid(custGeom, 'pathLst'), 'path').map((path, pathIndex) => {
    const width = numAttr(path, 'w') || w * 9525;
    const height = numAttr(path, 'h') || h * 9525;
    const values = builtinGuideValues(width, height);
    evaluateGuideDefinitions(adjustmentDefinitions, values);
    evaluateGuideDefinitions(guideDefinitions, values);
    const scalar = (expression: string | null): CustomGeometryScalar => {
      const source = expression ?? '0';
      const parsed = source in values ? values[source] : Number(source);
      return { expression: source, value: Number.isFinite(parsed) ? parsed : 0 };
    };
    const point = (element: Element | undefined, id: string, role: CustomGeometryPointRole): CustomGeometryPoint => ({
      id,
      role,
      x: scalar(attr(element ?? null, 'x')),
      y: scalar(attr(element ?? null, 'y')),
    });
    const commands: CustomGeometryCommand[] = [];
    let closed = false;
    const elements: Element[] = [];
    for (let element = path.firstElementChild; element; element = element.nextElementSibling) {
      if (['moveTo', 'lnTo', 'cubicBezTo', 'quadBezTo', 'arcTo', 'close'].includes(element.localName)) {
        elements.push(element);
      }
    }
    elements.forEach((element, elementIndex) => {
      const commandIndex = commands.length;
      const id = `p${pathIndex}-c${commandIndex}`;
      const commandPoints = kids(element, 'pt');
      if (element.localName === 'moveTo' || element.localName === 'lnTo') {
        const anchor = point(commandPoints[0], `${id}-a`, 'anchor');
        commands.push({
          id,
          type: element.localName === 'moveTo' ? 'move' : 'line',
          points: [anchor],
        });
      } else if (element.localName === 'cubicBezTo') {
        const points = [
          point(commandPoints[0], `${id}-c0`, 'control'),
          point(commandPoints[1], `${id}-c1`, 'control'),
          point(commandPoints[2], `${id}-a`, 'anchor'),
        ] as const;
        commands.push({
          id,
          type: 'cubic',
          points,
        });
      } else if (element.localName === 'quadBezTo') {
        const points = [point(commandPoints[0], `${id}-c0`, 'control'), point(commandPoints[1], `${id}-a`, 'anchor')] as const;
        commands.push({
          id,
          type: 'quadratic',
          points,
        });
      } else if (element.localName === 'arcTo') {
        commands.push({
          id,
          type: 'arc',
          points: [],
          widthRadius: scalar(attr(element, 'wR')),
          heightRadius: scalar(attr(element, 'hR')),
          startAngle: scalar(attr(element, 'stAng')),
          sweepAngle: scalar(attr(element, 'swAng')),
        });
      } else if (element.localName === 'close') {
        if (elementIndex === elements.length - 1) closed = true;
        else commands.push({ id, type: 'close', points: [] });
      }
    });
    return {
      id: `p${pathIndex}`,
      width,
      height,
      fill: attr(path, 'fill') ?? 'norm',
      stroke: !['0', 'false'].includes(attr(path, 'stroke') ?? '1'),
      extrusionOk: !['0', 'false'].includes(attr(path, 'extrusionOk') ?? '1'),
      closed,
      commands,
    };
  });
  return { adjustments, guides, paths };
}

/** 解析 <a:custGeom> 的非满框 <a:rect l t r b/>；满框或缺失返回 undefined。 */
function custGeomTextRect(
  custGeom: Element,
  w: number,
  h: number,
  adjustmentDefinitions: readonly GuideDefinition[],
  guideDefinitions: readonly GuideDefinition[],
): TextRect | undefined {
  const rectEl = kid(custGeom, 'rect');
  if (!rectEl || w <= 0 || h <= 0) return undefined;
  const rl = attr(rectEl, 'l') ?? 'l';
  const rt = attr(rectEl, 't') ?? 't';
  const rr = attr(rectEl, 'r') ?? 'r';
  const rb = attr(rectEl, 'b') ?? 'b';
  if ((rl === 'l' || rl === '0') && (rt === 't' || rt === '0') && rr === 'r' && rb === 'b') return undefined;
  const spaceW = w * 9525;
  const spaceH = h * 9525;
  const g = builtinGuideValues(spaceW, spaceH);
  evaluateGuideDefinitions(adjustmentDefinitions, g);
  evaluateGuideDefinitions(guideDefinitions, g);
  const sx = w / spaceW;
  const sy = h / spaceH;
  return (
    normalizeTextRect(guideToken(rl, g) * sx, guideToken(rt, g) * sy, guideToken(rr, g) * sx, guideToken(rb, g) * sy, w, h) ?? undefined
  );
}

/** custGeom → SVG path，支持 gdLst 公式、多 path 独立 fill/stroke 与非满框 <a:rect> */
export function custGeomPath(custGeom: Element, w: number, h: number): CustGeomResult | null {
  const paths = kids(kid(custGeom, 'pathLst'), 'path');
  if (!paths.length) return null;
  const adjustmentDefinitions = geometryGuideDefinitions(kid(custGeom, 'avLst'));
  const guideDefinitions = geometryGuideDefinitions(kid(custGeom, 'gdLst'));

  const out: string[] = [];
  const entries: RawSubPathEntry[] = [];
  let anyFill = false;
  let anyStroke = false;

  for (const p of paths) {
    const pw = numAttr(p, 'w') || 0;
    const ph = numAttr(p, 'h') || 0;
    // 路径坐标空间：path 自带 w/h 时用它，否则用形状的 EMU 尺寸
    const spaceW = pw || w * 9525;
    const spaceH = ph || h * 9525;
    const g = builtinGuideValues(spaceW, spaceH);
    evaluateGuideDefinitions(adjustmentDefinitions, g);
    evaluateGuideDefinitions(guideDefinitions, g);

    const sx = spaceW ? w / spaceW : 1;
    const sy = spaceH ? h / spaceH : 1;

    const num = (v: string | null): number => guideToken(v, g);
    const ptOf = (el: Element | null): Pt => [num(attr(el, 'x')) * sx, num(attr(el, 'y')) * sy];

    const fillMode = normalizePathFillMode(attr(p, 'fill'));
    if (fillMode !== 'none') anyFill = true;
    const st = attr(p, 'stroke');
    const hasStroke = st !== '0' && st !== 'false';
    if (hasStroke) anyStroke = true;

    const pathOut: string[] = [];
    type MutableSubpath = {
      start: readonly [number, number];
      segments: ScaledPathSegment[];
      closed: boolean;
      hasPostCloseSegments?: boolean;
    };
    const subpaths: MutableSubpath[] = [];
    let current: MutableSubpath | null = null;
    let cx = 0,
      cy = 0,
      startX = 0,
      startY = 0;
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

    for (let cmd = p.firstElementChild; cmd; cmd = cmd.nextElementSibling) {
      const pts = kids(cmd, 'pt');
      switch (cmd.localName) {
        case 'moveTo': {
          const anchor = ptOf(pts[0]);
          [cx, cy] = anchor;
          [startX, startY] = anchor;
          current = { start: anchor, segments: [], closed: false };
          subpaths.push(current);
          break;
        }
        case 'lnTo': {
          const anchor = ptOf(pts[0]);
          ensureCurrent().segments.push({ type: 'line', to: anchor });
          [cx, cy] = anchor;
          break;
        }
        case 'cubicBezTo': {
          const c1 = ptOf(pts[0]);
          const c2 = ptOf(pts[1]);
          const anchor = ptOf(pts[2]);
          ensureCurrent().segments.push({ type: 'cubic', c1, c2, to: anchor });
          [cx, cy] = anchor;
          break;
        }
        case 'quadBezTo': {
          const c1 = ptOf(pts[0]);
          const anchor = ptOf(pts[1]);
          ensureCurrent().segments.push({ type: 'quadratic', c1, to: anchor });
          [cx, cy] = anchor;
          break;
        }
        case 'arcTo': {
          const sub = ensureCurrent();
          const wr = num(attr(cmd, 'wR')) * sx;
          const hr = num(attr(cmd, 'hR')) * sy;
          const stAng = num(attr(cmd, 'stAng')) / DRAWINGML_DEGREE;
          const swAng = num(attr(cmd, 'swAng')) / DRAWINGML_DEGREE;
          const ccx = cx - wr * Math.cos(rad(stAng));
          const ccy = cy - hr * Math.sin(rad(stAng));
          const anchor = ep(ccx, ccy, wr, hr, stAng + swAng);
          sub.segments.push({ type: 'arc', wr, hr, startAngle: stAng, sweepAngle: swAng, to: anchor });
          [cx, cy] = anchor;
          break;
        }
        case 'close':
          if (current) current.closed = true;
          else pathOut.push('Z');
          [cx, cy] = [startX, startY];
          break;
      }
    }
    pathOut.push(...serializeNormalizedSubpaths(subpaths, fillMode !== 'none'));
    out.push(...pathOut);
    entries.push({ d: pathOut.join(' '), fill: fillMode, stroke: hasStroke });
  }

  const d = out.join(' ');
  if (!d.trim()) return null;
  const subPaths = buildCustomSubPaths(entries);
  const textRect = custGeomTextRect(custGeom, w, h, adjustmentDefinitions, guideDefinitions);
  return {
    d,
    open: !anyFill && anyStroke,
    ...(subPaths ? { subPaths: subPaths.map((sp) => ({ ...sp })) } : {}),
    ...(textRect ? { textRect } : {}),
  };
}
