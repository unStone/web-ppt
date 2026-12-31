import type {
  CustomGeometry,
  CustomGeometryCommand,
  CustomGeometryPath,
  CustomGeometryPoint,
  CustomGeometryScalar,
  Stroke,
} from '@web-ppt/core';
import type { AddShapeCommand, Command, Editor, ElementId, SlideId, VectorFill } from '@web-ppt/edit-core';
import { assertCustomGeometry } from '@web-ppt/edit-core';
import { parseXmlTree, xmlElementChildren } from '@web-ppt/edit-core/xml';
import type { XmlElement } from '@web-ppt/edit-core/xml';
import { AgentMcpError } from '../types';

/** 90° 圆弧的三次贝塞尔控制柄系数：4/3 * (sqrt(2) - 1)。 */
const KAPPA = 0.5522847498307936;
const TARGET_GRID_EXTENT = 24000;
const PATH_FILL_MODES = new Set(['norm', 'none', 'darken', 'darkenLess', 'lighten', 'lightenLess']);
const SKIPPED_ELEMENTS = new Set([
  'defs',
  'title',
  'desc',
  'metadata',
  'style',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'pattern',
  'filter',
  'marker',
  'symbol',
  'script',
]);

const NAMED_COLORS: Readonly<Record<string, string>> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ef4444',
  green: '#22c55e',
  blue: '#3b82f6',
  yellow: '#eab308',
  orange: '#f97316',
  purple: '#a855f7',
  pink: '#ec4899',
  cyan: '#06b6d4',
  teal: '#14b8a6',
  indigo: '#6366f1',
  navy: '#1e3a8a',
  gray: '#6b7280',
  grey: '#6b7280',
  silver: '#cbd5e1',
  gold: '#f59e0b',
  brown: '#92400e',
  maroon: '#7f1d1d',
  olive: '#65a30d',
  lime: '#84cc16',
  aqua: '#06b6d4',
  fuchsia: '#d946ef',
  slate: '#475569',
};

export interface RectBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface SvgViewBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SvgVectorOptions {
  /** 覆盖主填色（同时作为 currentColor 的解析色），支持 #RGB/#RRGGBB/rgb()/rgba()/常见色名。 */
  readonly color?: string;
  /** 覆盖描边色；缺省时描边沿用 SVG 自带颜色或回退到 color。 */
  readonly strokeColor?: string;
  /** 覆盖描边宽度（px）。 */
  readonly strokeWidth?: number;
  /** 目标绘制盒尺寸（px），用于换算描边宽度与可选等比留白。 */
  readonly targetSize?: { readonly width: number; readonly height: number };
  /** 结合 targetSize 控制视图框适配方式；'contain' 会在几何坐标空间内居中留白以保原框不形变。 */
  readonly fit?: 'contain' | 'stretch';
  /** 内部整数网格放大倍率，默认自动映射到约 24000 整数网格以满足 OOXML 整数坐标要求。 */
  readonly coordScale?: number;
  /** 保留目标形状原有的 avLst / gdLst，避免覆盖已有自由形状时触发重写拒绝。 */
  readonly preserveGuides?: Pick<CustomGeometry, 'adjustments' | 'guides'>;
}

export interface ParsedSvgVector {
  readonly viewBox: SvgViewBox;
  readonly geometry: CustomGeometry;
  readonly fill: VectorFill;
  readonly stroke: Stroke | { readonly type: 'none' };
  readonly hasFill: boolean;
  readonly hasStroke: boolean;
  readonly pathCount: number;
}

export interface InsertSvgShapeOptions extends Omit<SvgVectorOptions, 'targetSize' | 'preserveGuides'> {
  readonly slideId: SlideId;
  readonly svg: string;
  readonly rect: RectBox;
  readonly name?: string;
}

export interface InsertSvgShapeResult {
  readonly elementId: ElementId;
  readonly rect: RectBox;
  readonly parsed: ParsedSvgVector;
  readonly commands: readonly Command[];
}

/** 2D 仿射矩阵：[a, b, c, d, e, f]，映射 x' = a*x + c*y + e, y' = b*x + d*y + f。 */
type Matrix2D = readonly [number, number, number, number, number, number];
const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

interface InheritedStyle {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly strokeLinecap?: 'butt' | 'round' | 'square';
  readonly strokeLinejoin?: 'miter' | 'round' | 'bevel';
  readonly opacity: number;
  readonly fillOpacity: number;
  readonly strokeOpacity: number;
  readonly color: string;
  readonly fillMode?: string;
}

type RawSegment =
  | { readonly type: 'move'; readonly x: number; readonly y: number }
  | { readonly type: 'line'; readonly x: number; readonly y: number }
  | { readonly type: 'quadratic'; readonly x1: number; readonly y1: number; readonly x: number; readonly y: number }
  | {
      readonly type: 'cubic';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly type: 'close' };

interface CollectedPath {
  readonly segments: readonly RawSegment[];
  readonly fillMode: string;
  readonly stroke: boolean;
  readonly fillColor: string | null;
  readonly strokeColor: string | null;
  readonly strokeWidth: number;
  readonly cap?: 'butt' | 'round' | 'square';
  readonly join?: 'miter' | 'round' | 'bevel';
}

function multiplyMatrix(left: Matrix2D, right: Matrix2D): Matrix2D {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): readonly [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseTransform(raw: string | undefined): Matrix2D {
  if (!raw?.trim()) return IDENTITY_MATRIX;
  let current: Matrix2D = IDENTITY_MATRIX;
  const pattern = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  for (const match of raw.matchAll(pattern)) {
    const fn = match[1].toLowerCase();
    const nums = (match[2].match(/[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) continue;
    let next: Matrix2D = IDENTITY_MATRIX;
    if (fn === 'matrix' && nums.length === 6) {
      next = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
    } else if (fn === 'translate' && nums.length >= 1) {
      next = [1, 0, 0, 1, nums[0], nums[1] ?? 0];
    } else if (fn === 'scale' && nums.length >= 1) {
      const sx = nums[0];
      const sy = nums[1] ?? sx;
      next = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate' && nums.length >= 1) {
      const rad = (nums[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const cx = nums[1] ?? 0;
      const cy = nums[2] ?? 0;
      next = [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
    } else if (fn === 'skewx' && nums.length >= 1) {
      next = [1, 0, Math.tan((nums[0] * Math.PI) / 180), 1, 0, 0];
    } else if (fn === 'skewy' && nums.length >= 1) {
      next = [1, Math.tan((nums[0] * Math.PI) / 180), 0, 1, 0, 0];
    }
    current = multiplyMatrix(current, next);
  }
  return current;
}

function getAttr(element: XmlElement, name: string): string | undefined {
  return element.attributes.find((attr) => !attr.namespaceUri && attr.localName === name)?.value;
}

function parseStyleMap(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function parseLength(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  const match = /^([-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?)(px|pt|pc|in|cm|mm)?$/i.exec(trimmed);
  if (!match) return fallback;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return fallback;
  const unit = (match[2] ?? 'px').toLowerCase();
  if (unit === 'pt') return (num * 96) / 72;
  if (unit === 'pc') return num * 16;
  if (unit === 'in') return num * 96;
  if (unit === 'cm') return (num * 96) / 2.54;
  if (unit === 'mm') return (num * 96) / 25.4;
  return num;
}

function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function parseOpacity(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw.trim());
  return Number.isFinite(value) ? clampOpacity(value) : fallback;
}

/** 将常见 SVG 颜色表达式归一到 edit-core 接受的 #RRGGBB / rgb() / rgba() 格式。 */
export function normalizeSvgColor(raw: string | undefined, currentColor: string, opacity = 1): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (!lower || lower === 'none' || lower === 'transparent' || lower.startsWith('url(')) return null;
  const resolved = lower === 'currentcolor' ? currentColor.trim() : (NAMED_COLORS[lower] ?? trimmed);
  const alphaMul = clampOpacity(opacity);

  const hex3 = /^#([0-9a-f]{3,4})$/i.exec(resolved);
  if (hex3) {
    const digits = hex3[1];
    const r = Number.parseInt(digits[0] + digits[0], 16);
    const g = Number.parseInt(digits[1] + digits[1], 16);
    const b = Number.parseInt(digits[2] + digits[2], 16);
    const a = digits.length === 4 ? Number.parseInt(digits[3] + digits[3], 16) / 255 : 1;
    const finalAlpha = Math.round(a * alphaMul * 1000) / 1000;
    return finalAlpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${finalAlpha})`;
  }

  const hex6 = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(resolved);
  if (hex6) {
    const r = Number.parseInt(hex6[1].slice(0, 2), 16);
    const g = Number.parseInt(hex6[1].slice(2, 4), 16);
    const b = Number.parseInt(hex6[1].slice(4, 6), 16);
    const a = hex6[2] ? Number.parseInt(hex6[2], 16) / 255 : 1;
    const finalAlpha = Math.round(a * alphaMul * 1000) / 1000;
    return finalAlpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${finalAlpha})`;
  }

  const rgbMatch = /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*(?:[,/]\s*([0-9.]+%?)\s*)?\)$/i.exec(resolved);
  if (rgbMatch) {
    const parseChannel = (token: string): number => {
      const value = token.endsWith('%') ? (Number(token.slice(0, -1)) * 255) / 100 : Number(token);
      return Math.max(0, Math.min(255, Math.round(value)));
    };
    const r = parseChannel(rgbMatch[1]);
    const g = parseChannel(rgbMatch[2]);
    const b = parseChannel(rgbMatch[3]);
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%') ? Number(rgbMatch[4].slice(0, -1)) / 100 : Number(rgbMatch[4]);
    }
    const finalAlpha = Math.round(clampOpacity(a) * alphaMul * 1000) / 1000;
    return finalAlpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${finalAlpha})`;
  }

  return null;
}

/**
 * 将带任意旋转角的 SVG 椭圆弧（端点参数化）转为 <=90° 的三次贝塞尔段，
 * 避免 DrawingML arcTo 不支持倾斜椭圆角导致旋转弧失真。
 */
function svgEllipticalArcToCubics(
  x1: number,
  y1: number,
  rawRx: number,
  rawRy: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
): RawSegment[] {
  if (Math.hypot(x2 - x1, y2 - y1) <= 1e-9) return [];
  let rx = Math.abs(rawRx);
  let ry = Math.abs(rawRy);
  if (rx <= 1e-9 || ry <= 1e-9) return [{ type: 'line', x: x2, y: y2 }];

  const phi = ((xAxisRotationDeg % 360) * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  // W3C SVG 1.1 Appendix F.6.5：先变换到椭圆局部坐标系求圆心
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = rx2 * y1pSq + ry2 * x1pSq;
  const sign = largeArcFlag === sweepFlag ? -1 : 1;
  const coef = den > 1e-12 ? sign * Math.sqrt(num / den) : 0;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (coef * -ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angleBetween = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len > 0 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const signAngle = ux * vy - uy * vx < 0 ? -1 : 1;
    return signAngle * Math.acos(ratio);
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const startAngle = angleBetween(1, 0, ux, uy);
  let deltaAngle = angleBetween(ux, uy, vx, vy);
  if (!sweepFlag && deltaAngle > 0) deltaAngle -= Math.PI * 2;
  if (sweepFlag && deltaAngle < 0) deltaAngle += Math.PI * 2;

  const count = Math.max(1, Math.ceil(Math.abs(deltaAngle) / (Math.PI / 2)));
  const step = deltaAngle / count;
  const alpha = (4 / 3) * Math.tan(step / 4);
  const segments: RawSegment[] = [];

  const mapPoint = (ex: number, ey: number): readonly [number, number] => [cx + cosPhi * ex - sinPhi * ey, cy + sinPhi * ex + cosPhi * ey];

  for (let i = 0; i < count; i++) {
    const t0 = startAngle + step * i;
    const t1 = t0 + step;
    const cos0 = Math.cos(t0);
    const sin0 = Math.sin(t0);
    const cos1 = Math.cos(t1);
    const sin1 = Math.sin(t1);

    const [c1x, c1y] = mapPoint(rx * (cos0 - alpha * sin0), ry * (sin0 + alpha * cos0));
    const [c2x, c2y] = mapPoint(rx * (cos1 + alpha * sin1), ry * (sin1 - alpha * cos1));
    const [endX, endY] = i === count - 1 ? [x2, y2] : mapPoint(rx * cos1, ry * sin1);
    segments.push({ type: 'cubic', x1: c1x, y1: c1y, x2: c2x, y2: c2y, x: endX, y: endY });
  }
  return segments;
}

/**
 * 专用字符级 SVG path 扫描器：正确处理紧凑弧标志（如 a5 5 0 0110 0）与无空格连写小数（如 .5.5）。
 */
export function parseSvgPathData(d: string): RawSegment[] {
  const segments: RawSegment[] = [];
  let index = 0;
  const length = d.length;

  const skipSeparators = (): void => {
    while (index < length && (d[index] === ' ' || d[index] === '\t' || d[index] === '\r' || d[index] === '\n' || d[index] === ',')) {
      index++;
    }
  };

  const peekCommand = (): string | null => {
    skipSeparators();
    if (index >= length) return null;
    const ch = d[index];
    return /[MmLlHhVvCcSsQqTtAaZz]/.test(ch) ? ch : null;
  };

  const hasMoreNumbers = (): boolean => {
    skipSeparators();
    if (index >= length) return false;
    return /[-+.\d]/.test(d[index]);
  };

  const readNumber = (cmd: string): number => {
    skipSeparators();
    const start = index;
    if (index < length && (d[index] === '+' || d[index] === '-')) index++;
    let hasDigits = false;
    while (index < length && d[index] >= '0' && d[index] <= '9') {
      index++;
      hasDigits = true;
    }
    if (index < length && d[index] === '.') {
      index++;
      while (index < length && d[index] >= '0' && d[index] <= '9') {
        index++;
        hasDigits = true;
      }
    }
    if (!hasDigits) {
      throw new AgentMcpError('invalid-svg', `SVG path 命令 ${cmd} 在偏移 ${start} 处缺少有效数字`);
    }
    if (index < length && (d[index] === 'e' || d[index] === 'E')) {
      const expStart = index;
      index++;
      if (index < length && (d[index] === '+' || d[index] === '-')) index++;
      let expDigits = false;
      while (index < length && d[index] >= '0' && d[index] <= '9') {
        index++;
        expDigits = true;
      }
      if (!expDigits) index = expStart;
    }
    const value = Number(d.slice(start, index));
    if (!Number.isFinite(value)) {
      throw new AgentMcpError('invalid-svg', `SVG path 命令 ${cmd} 出现非有限数值`);
    }
    return value;
  };

  const readFlag = (cmd: string): number => {
    skipSeparators();
    if (index >= length || (d[index] !== '0' && d[index] !== '1')) {
      throw new AgentMcpError('invalid-svg', `SVG path 弧命令 ${cmd} 在偏移 ${index} 处标志位必须是 0 或 1`);
    }
    return d[index++] === '1' ? 1 : 0;
  };

  let command = '';
  let prevCommand = '';
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCubicCtrl: readonly [number, number] | null = null;
  let lastQuadCtrl: readonly [number, number] | null = null;

  while (true) {
    const nextCmd = peekCommand();
    if (nextCmd) {
      command = nextCmd;
      index++;
    } else if (!command || !hasMoreNumbers()) {
      skipSeparators();
      if (index < length) {
        throw new AgentMcpError('invalid-svg', `SVG path 在偏移 ${index} 处包含无法识别的字符：${d[index]}`);
      }
      break;
    }

    const upper = command.toUpperCase();
    const rel = command !== upper;

    if (upper === 'Z') {
      segments.push({ type: 'close' });
      cx = startX;
      cy = startY;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      prevCommand = upper;
      command = '';
      continue;
    }

    if (upper === 'M') {
      const x = readNumber(command) + (rel ? cx : 0);
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push({ type: 'move', x, y });
      cx = x;
      cy = y;
      startX = x;
      startY = y;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      prevCommand = upper;
      // SVG 规范：M/m 后续隐式坐标对按 L/l 处理
      command = rel ? 'l' : 'L';
      continue;
    }

    if (upper === 'L') {
      const x = readNumber(command) + (rel ? cx : 0);
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push({ type: 'line', x, y });
      cx = x;
      cy = y;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      prevCommand = upper;
      continue;
    }

    if (upper === 'H') {
      const x = readNumber(command) + (rel ? cx : 0);
      segments.push({ type: 'line', x, y: cy });
      cx = x;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      prevCommand = upper;
      continue;
    }

    if (upper === 'V') {
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push({ type: 'line', x: cx, y });
      cy = y;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      prevCommand = upper;
      continue;
    }

    if (upper === 'C') {
      const x1 = readNumber(command) + (rel ? cx : 0);
      const y1 = readNumber(command) + (rel ? cy : 0);
      const x2 = readNumber(command) + (rel ? cx : 0);
      const y2 = readNumber(command) + (rel ? cy : 0);
      const x = readNumber(command) + (rel ? cx : 0);
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push({ type: 'cubic', x1, y1, x2, y2, x, y });
      cx = x;
      cy = y;
      lastCubicCtrl = [x2, y2];
      lastQuadCtrl = null;
      prevCommand = upper;
      continue;
    }

    if (upper === 'S') {
      const x1 = (prevCommand === 'C' || prevCommand === 'S') && lastCubicCtrl ? 2 * cx - lastCubicCtrl[0] : cx;
      const y1 = (prevCommand === 'C' || prevCommand === 'S') && lastCubicCtrl ? 2 * cy - lastCubicCtrl[1] : cy;
      const x2 = readNumber(command) + (rel ? cx : 0);
      const y2 = readNumber(command) + (rel ? cy : 0);
      const x = readNumber(command) + (rel ? cx : 0);
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push({ type: 'cubic', x1, y1, x2, y2, x, y });
      cx = x;
      cy = y;
      lastCubicCtrl = [x2, y2];
      lastQuadCtrl = null;
      prevCommand = upper;
      continue;
    }

    if (upper === 'Q') {
      const x1 = readNumber(command) + (rel ? cx : 0);
      const y1 = readNumber(command) + (rel ? cy : 0);
      const x = readNumber(command) + (rel ? cx : 0);
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push({ type: 'quadratic', x1, y1, x, y });
      cx = x;
      cy = y;
      lastQuadCtrl = [x1, y1];
      lastCubicCtrl = null;
      prevCommand = upper;
      continue;
    }

    if (upper === 'T') {
      const x1: number = (prevCommand === 'Q' || prevCommand === 'T') && lastQuadCtrl ? 2 * cx - lastQuadCtrl[0] : cx;
      const y1: number = (prevCommand === 'Q' || prevCommand === 'T') && lastQuadCtrl ? 2 * cy - lastQuadCtrl[1] : cy;
      const x = readNumber(command) + (rel ? cx : 0);
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push({ type: 'quadratic', x1, y1, x, y });
      cx = x;
      cy = y;
      lastQuadCtrl = [x1, y1];
      lastCubicCtrl = null;
      prevCommand = upper;
      continue;
    }

    if (upper === 'A') {
      const rx = readNumber(command);
      const ry = readNumber(command);
      const rot = readNumber(command);
      const largeArc = readFlag(command);
      const sweep = readFlag(command);
      const x = readNumber(command) + (rel ? cx : 0);
      const y = readNumber(command) + (rel ? cy : 0);
      segments.push(...svgEllipticalArcToCubics(cx, cy, rx, ry, rot, largeArc, sweep, x, y));
      cx = x;
      cy = y;
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      prevCommand = upper;
      continue;
    }

    throw new AgentMcpError('invalid-svg', `不支持的 SVG path 命令：${command}`);
  }

  return segments;
}

function ellipseSegments(cx: number, cy: number, rx: number, ry: number): RawSegment[] {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return [
    { type: 'move', x: cx + rx, y: cy },
    { type: 'cubic', x1: cx + rx, y1: cy + ky, x2: cx + kx, y2: cy + ry, x: cx, y: cy + ry },
    { type: 'cubic', x1: cx - kx, y1: cy + ry, x2: cx - rx, y2: cy + ky, x: cx - rx, y: cy },
    { type: 'cubic', x1: cx - rx, y1: cy - ky, x2: cx - kx, y2: cy - ry, x: cx, y: cy - ry },
    { type: 'cubic', x1: cx + kx, y1: cy - ry, x2: cx + rx, y2: cy - ky, x: cx + rx, y: cy },
    { type: 'close' },
  ];
}

function rectSegments(x: number, y: number, w: number, h: number, rawRx: number | undefined, rawRy: number | undefined): RawSegment[] {
  if (w <= 0 || h <= 0) return [];
  let rx = rawRx !== undefined && rawRx > 0 ? rawRx : 0;
  let ry = rawRy !== undefined && rawRy > 0 ? rawRy : 0;
  if (rx > 0 && rawRy === undefined) ry = rx;
  if (ry > 0 && rawRx === undefined) rx = ry;
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);
  if (rx <= 1e-9 || ry <= 1e-9) {
    return [
      { type: 'move', x, y },
      { type: 'line', x: x + w, y },
      { type: 'line', x: x + w, y: y + h },
      { type: 'line', x, y: y + h },
      { type: 'close' },
    ];
  }
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return [
    { type: 'move', x: x + rx, y },
    { type: 'line', x: x + w - rx, y },
    { type: 'cubic', x1: x + w - rx + kx, y1: y, x2: x + w, y2: y + ry - ky, x: x + w, y: y + ry },
    { type: 'line', x: x + w, y: y + h - ry },
    { type: 'cubic', x1: x + w, y1: y + h - ry + ky, x2: x + w - rx + kx, y2: y + h, x: x + w - rx, y: y + h },
    { type: 'line', x: x + rx, y: y + h },
    { type: 'cubic', x1: x + rx - kx, y1: y + h, x2: x, y2: y + h - ry + ky, x: x, y: y + h - ry },
    { type: 'line', x, y: y + ry },
    { type: 'cubic', x1: x, y1: y + ry - ky, x2: x + rx - kx, y2: y, x: x + rx, y },
    { type: 'close' },
  ];
}

function parsePointsList(raw: string | undefined, closed: boolean): RawSegment[] {
  if (!raw?.trim()) return [];
  const nums = (raw.match(/[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
  if (nums.length < 4 || nums.some((n) => !Number.isFinite(n))) return [];
  const segments: RawSegment[] = [{ type: 'move', x: nums[0], y: nums[1] }];
  for (let i = 2; i + 1 < nums.length; i += 2) {
    segments.push({ type: 'line', x: nums[i], y: nums[i + 1] });
  }
  if (closed) segments.push({ type: 'close' });
  return segments;
}

function transformSegments(segments: readonly RawSegment[], matrix: Matrix2D): RawSegment[] {
  if (matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1 && matrix[4] === 0 && matrix[5] === 0) {
    return [...segments];
  }
  return segments.map((seg): RawSegment => {
    if (seg.type === 'close') return seg;
    if (seg.type === 'move' || seg.type === 'line') {
      const [x, y] = applyMatrix(matrix, seg.x, seg.y);
      return { type: seg.type, x, y };
    }
    if (seg.type === 'quadratic') {
      const [x1, y1] = applyMatrix(matrix, seg.x1, seg.y1);
      const [x, y] = applyMatrix(matrix, seg.x, seg.y);
      return { type: 'quadratic', x1, y1, x, y };
    }
    const [x1, y1] = applyMatrix(matrix, seg.x1, seg.y1);
    const [x2, y2] = applyMatrix(matrix, seg.x2, seg.y2);
    const [x, y] = applyMatrix(matrix, seg.x, seg.y);
    return { type: 'cubic', x1, y1, x2, y2, x, y };
  });
}

function parseViewBox(root: XmlElement): SvgViewBox {
  const rawVb = getAttr(root, 'viewBox');
  if (rawVb) {
    const nums = (rawVb.match(/[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      return { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
    }
    throw new AgentMcpError('invalid-svg', `SVG viewBox 无效：${rawVb}`);
  }
  const width = parseLength(getAttr(root, 'width'), 0);
  const height = parseLength(getAttr(root, 'height'), 0);
  if (width > 0 && height > 0) return { x: 0, y: 0, width, height };
  throw new AgentMcpError('invalid-svg', 'SVG 必须声明正数 viewBox 或 width/height');
}

function sanitizeSvgMarkup(svg: string): string {
  if (typeof svg !== 'string' || !svg.trim()) {
    throw new AgentMcpError('invalid-svg', 'SVG 内容必须是非空字符串');
  }
  const stripped = svg.replace(/^\uFEFF/, '').trim();
  if (/<!ENTITY\b/i.test(stripped)) {
    throw new AgentMcpError('invalid-svg', '拒绝包含 XML 实体定义的 SVG 输入');
  }
  return stripped.replace(/<!DOCTYPE[^>]*>/gi, '').trim();
}

function resolveStyle(element: XmlElement, parent: InheritedStyle): InheritedStyle | null {
  const inline = parseStyleMap(getAttr(element, 'style'));
  const prop = (name: string): string | undefined => inline[name] ?? getAttr(element, name);

  if (prop('display')?.trim().toLowerCase() === 'none' || prop('visibility')?.trim().toLowerCase() === 'hidden') {
    return null;
  }

  const capRaw = prop('stroke-linecap')?.trim().toLowerCase();
  const strokeLinecap = capRaw === 'butt' || capRaw === 'round' || capRaw === 'square' ? capRaw : parent.strokeLinecap;
  const joinRaw = prop('stroke-linejoin')?.trim().toLowerCase();
  const strokeLinejoin = joinRaw === 'miter' || joinRaw === 'round' || joinRaw === 'bevel' ? joinRaw : parent.strokeLinejoin;

  const rawSw = prop('stroke-width');
  const strokeWidth = rawSw !== undefined ? Math.max(0, parseLength(rawSw, parent.strokeWidth)) : parent.strokeWidth;
  const opacity = parent.opacity * parseOpacity(prop('opacity'), 1);
  const fillOpacity = parseOpacity(prop('fill-opacity'), parent.fillOpacity);
  const strokeOpacity = parseOpacity(prop('stroke-opacity'), parent.strokeOpacity);
  const rawFillMode = getAttr(element, 'data-fill-mode');

  return {
    fill: prop('fill') ?? parent.fill,
    stroke: prop('stroke') ?? parent.stroke,
    strokeWidth,
    strokeLinecap,
    strokeLinejoin,
    opacity,
    fillOpacity,
    strokeOpacity,
    color: prop('color') ?? parent.color,
    fillMode: rawFillMode && PATH_FILL_MODES.has(rawFillMode) ? rawFillMode : parent.fillMode,
  };
}

function integerScalar(value: number): CustomGeometryScalar {
  const rounded = Math.round(value) || 0;
  return { expression: String(rounded), value: rounded };
}

/** 根据目标框与纵横比计算 contain / cover 放置矩形。 */
export function fitRectToAspect(target: RectBox, sourceWidth: number, sourceHeight: number, fit: 'contain' | 'cover'): RectBox {
  if (sourceWidth <= 0 || sourceHeight <= 0 || target.w <= 0 || target.h <= 0) return { ...target };
  const sourceRatio = sourceWidth / sourceHeight;
  const targetRatio = target.w / target.h;
  if (fit === 'cover') return { ...target };
  const w = sourceRatio > targetRatio ? target.w : target.h * sourceRatio;
  const h = sourceRatio > targetRatio ? target.w / sourceRatio : target.h;
  return {
    x: target.x + (target.w - w) / 2,
    y: target.y + (target.h - h) / 2,
    w,
    h,
  };
}

/**
 * 将干净的 SVG 矢量文档确定性地转换为 @web-ppt/core 的 CustomGeometry 与填充/描边语义。
 * 所有顶点坐标统一量化到正整数网格，确保保存为 OOXML <a:custGeom> 时全版本 Office 严格合规。
 */
export function parseSvgToCustomGeometry(svg: string, options: SvgVectorOptions = {}): ParsedSvgVector {
  const cleaned = sanitizeSvgMarkup(svg);
  let doc: ReturnType<typeof parseXmlTree>;
  try {
    doc = parseXmlTree(cleaned);
  } catch (error) {
    throw new AgentMcpError('invalid-svg', `SVG XML 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const root = doc.root;
  if (!root || root.localName.toLowerCase() !== 'svg') {
    throw new AgentMcpError('invalid-svg', '根节点必须是 <svg>');
  }

  const viewBox = parseViewBox(root);
  const overrideColor = options.color ? normalizeSvgColor(options.color, '#1f2937') : null;
  if (options.color && !overrideColor) {
    throw new AgentMcpError('invalid-input', `无法解析颜色：${options.color}`);
  }
  const overrideStrokeColor = options.strokeColor ? normalizeSvgColor(options.strokeColor, overrideColor ?? '#1f2937') : null;
  if (options.strokeColor && !overrideStrokeColor) {
    throw new AgentMcpError('invalid-input', `无法解析描边颜色：${options.strokeColor}`);
  }
  if (options.strokeWidth !== undefined && (!Number.isFinite(options.strokeWidth) || options.strokeWidth < 0)) {
    throw new AgentMcpError('invalid-input', `strokeWidth 必须是非负有限数值：${String(options.strokeWidth)}`);
  }

  const defaultCurrentColor = overrideColor ?? overrideStrokeColor ?? '#1f2937';
  const rootStyle = resolveStyle(root, {
    fill: 'black',
    stroke: 'none',
    strokeWidth: 1,
    strokeLinecap: undefined,
    strokeLinejoin: undefined,
    opacity: 1,
    fillOpacity: 1,
    strokeOpacity: 1,
    color: defaultCurrentColor,
    fillMode: undefined,
  });
  if (!rootStyle) {
    throw new AgentMcpError('invalid-svg', 'SVG 根节点被隐藏，没有可转换的可见矢量路径');
  }

  const collected: CollectedPath[] = [];

  const visit = (node: XmlElement, parentStyle: InheritedStyle, parentMatrix: Matrix2D): void => {
    const tag = node.localName.toLowerCase();
    if (SKIPPED_ELEMENTS.has(tag)) return;
    const style = node === root ? parentStyle : resolveStyle(node, parentStyle);
    if (!style) return;
    const matrix = multiplyMatrix(parentMatrix, parseTransform(getAttr(node, 'transform')));

    if (tag === 'svg' || tag === 'g' || tag === 'a') {
      for (const child of xmlElementChildren(node)) {
        visit(child, style, matrix);
      }
      return;
    }

    let rawSegments: RawSegment[] = [];
    let forceNoFill = false;

    if (tag === 'path') {
      const d = getAttr(node, 'd');
      if (d?.trim()) rawSegments = parseSvgPathData(d);
    } else if (tag === 'rect') {
      const x = parseLength(getAttr(node, 'x'), 0);
      const y = parseLength(getAttr(node, 'y'), 0);
      const w = parseLength(getAttr(node, 'width'), 0);
      const h = parseLength(getAttr(node, 'height'), 0);
      const rxAttr = getAttr(node, 'rx');
      const ryAttr = getAttr(node, 'ry');
      rawSegments = rectSegments(
        x,
        y,
        w,
        h,
        rxAttr !== undefined ? parseLength(rxAttr, 0) : undefined,
        ryAttr !== undefined ? parseLength(ryAttr, 0) : undefined,
      );
    } else if (tag === 'circle') {
      const cx = parseLength(getAttr(node, 'cx'), 0);
      const cy = parseLength(getAttr(node, 'cy'), 0);
      const r = parseLength(getAttr(node, 'r'), 0);
      if (r > 0) rawSegments = ellipseSegments(cx, cy, r, r);
    } else if (tag === 'ellipse') {
      const cx = parseLength(getAttr(node, 'cx'), 0);
      const cy = parseLength(getAttr(node, 'cy'), 0);
      const rx = parseLength(getAttr(node, 'rx'), 0);
      const ry = parseLength(getAttr(node, 'ry'), 0);
      if (rx > 0 && ry > 0) rawSegments = ellipseSegments(cx, cy, rx, ry);
    } else if (tag === 'line') {
      const x1 = parseLength(getAttr(node, 'x1'), 0);
      const y1 = parseLength(getAttr(node, 'y1'), 0);
      const x2 = parseLength(getAttr(node, 'x2'), 0);
      const y2 = parseLength(getAttr(node, 'y2'), 0);
      rawSegments = [
        { type: 'move', x: x1, y: y1 },
        { type: 'line', x: x2, y: y2 },
      ];
      forceNoFill = true;
    } else if (tag === 'polyline') {
      rawSegments = parsePointsList(getAttr(node, 'points'), false);
    } else if (tag === 'polygon') {
      rawSegments = parsePointsList(getAttr(node, 'points'), true);
    } else {
      return;
    }

    if (!rawSegments.length) return;
    const activeCurrentColor = overrideColor ?? normalizeSvgColor(style.color, defaultCurrentColor) ?? defaultCurrentColor;
    const fillColor = forceNoFill ? null : normalizeSvgColor(style.fill, activeCurrentColor, style.opacity * style.fillOpacity);
    const strokeColor =
      style.strokeWidth > 0 ? normalizeSvgColor(style.stroke, activeCurrentColor, style.opacity * style.strokeOpacity) : null;
    const hasFill = fillColor !== null;
    const hasStroke = strokeColor !== null && style.strokeWidth > 0;
    // 跳过完全不可见的透明占位框（如部分图标库的 <rect fill="none" stroke="none"/>）
    if (!hasFill && !hasStroke) return;

    const fillMode = hasFill ? (style.fillMode ?? 'norm') : 'none';
    collected.push({
      segments: transformSegments(rawSegments, matrix),
      fillMode,
      stroke: hasStroke,
      fillColor,
      strokeColor,
      strokeWidth: style.strokeWidth,
      cap: style.strokeLinecap,
      join: style.strokeLinejoin,
    });
  };

  visit(root, rootStyle, IDENTITY_MATRIX);

  if (!collected.length) {
    throw new AgentMcpError('invalid-svg', 'SVG 中未找到可转换的可见矢量图形');
  }

  // 整数坐标空间映射：当要求 contain 且目标盒比例与 viewBox 不同时，在路径坐标系内居中留白以保持元素外框不变
  const coordScale = options.coordScale ?? Math.max(1, Math.round(TARGET_GRID_EXTENT / Math.max(viewBox.width, viewBox.height)));
  let gridWidth = Math.max(1, Math.round(viewBox.width * coordScale));
  let gridHeight = Math.max(1, Math.round(viewBox.height * coordScale));
  let offsetX = 0;
  let offsetY = 0;

  if (options.fit === 'contain' && options.targetSize && options.targetSize.width > 0 && options.targetSize.height > 0) {
    const vbRatio = viewBox.width / viewBox.height;
    const targetRatio = options.targetSize.width / options.targetSize.height;
    if (Math.abs(vbRatio - targetRatio) > 1e-4) {
      if (targetRatio > vbRatio) {
        const expandedWidth = Math.max(gridWidth, Math.round(gridHeight * targetRatio));
        offsetX = (expandedWidth - gridWidth) / 2;
        gridWidth = expandedWidth;
      } else {
        const expandedHeight = Math.max(gridHeight, Math.round(gridWidth / targetRatio));
        offsetY = (expandedHeight - gridHeight) / 2;
        gridHeight = expandedHeight;
      }
    }
  }

  const mapX = (x: number): CustomGeometryScalar => integerScalar((x - viewBox.x) * coordScale + offsetX);
  const mapY = (y: number): CustomGeometryScalar => integerScalar((y - viewBox.y) * coordScale + offsetY);

  const paths: CustomGeometryPath[] = [];
  for (const item of collected) {
    const pathId = `p${paths.length}`;
    const commands: CustomGeometryCommand[] = [];
    let closed = false;

    const makePoint = (x: number, y: number, role: 'anchor' | 'control', id: string): CustomGeometryPoint => ({
      id,
      role,
      x: mapX(x),
      y: mapY(y),
    });

    item.segments.forEach((seg, segIndex) => {
      const cmdId = `${pathId}-c${commands.length}`;
      if (seg.type === 'close') {
        // 连续重复的 Z 不需要写出冗余的 close 命令
        const prevSeg = item.segments[segIndex - 1];
        if (prevSeg?.type === 'close') return;
        if (segIndex === item.segments.length - 1 || item.segments.slice(segIndex + 1).every((rest) => rest.type === 'close')) {
          closed = true;
        } else {
          commands.push({ id: cmdId, type: 'close', points: [] });
        }
        return;
      }
      if (seg.type === 'move') {
        commands.push({ id: cmdId, type: 'move', points: [makePoint(seg.x, seg.y, 'anchor', `${cmdId}-a`)] });
        return;
      }
      if (seg.type === 'line') {
        commands.push({ id: cmdId, type: 'line', points: [makePoint(seg.x, seg.y, 'anchor', `${cmdId}-a`)] });
        return;
      }
      if (seg.type === 'quadratic') {
        commands.push({
          id: cmdId,
          type: 'quadratic',
          points: [makePoint(seg.x1, seg.y1, 'control', `${cmdId}-c0`), makePoint(seg.x, seg.y, 'anchor', `${cmdId}-a`)],
        });
        return;
      }
      commands.push({
        id: cmdId,
        type: 'cubic',
        points: [
          makePoint(seg.x1, seg.y1, 'control', `${cmdId}-c0`),
          makePoint(seg.x2, seg.y2, 'control', `${cmdId}-c1`),
          makePoint(seg.x, seg.y, 'anchor', `${cmdId}-a`),
        ],
      });
    });

    if (!commands.length) continue;
    paths.push({
      id: pathId,
      width: gridWidth,
      height: gridHeight,
      fill: item.fillMode,
      stroke: item.stroke,
      extrusionOk: false,
      closed,
      commands,
    });
  }

  if (!paths.length) {
    throw new AgentMcpError('invalid-svg', 'SVG 未生成有效路径命令');
  }

  const geometry: CustomGeometry = {
    adjustments: options.preserveGuides ? [...options.preserveGuides.adjustments] : [],
    guides: options.preserveGuides ? [...options.preserveGuides.guides] : [],
    paths,
  };
  assertCustomGeometry(geometry, 'SvgCustomGeometry');

  const firstFillPath = collected.find((item) => item.fillMode !== 'none');
  const firstStrokePath = collected.find((item) => item.stroke);
  const hasFill = firstFillPath !== undefined;
  const hasStroke = firstStrokePath !== undefined;

  const fillColor = overrideColor ?? firstFillPath?.fillColor ?? null;
  const fill: VectorFill = hasFill && fillColor ? { type: 'solid', color: fillColor } : { type: 'none' };

  let stroke: Stroke | { readonly type: 'none' } = { type: 'none' };
  if (hasStroke && firstStrokePath) {
    const resolvedStrokeColor = overrideStrokeColor ?? overrideColor ?? firstStrokePath.strokeColor ?? defaultCurrentColor;
    let resolvedStrokeWidth = options.strokeWidth;
    if (resolvedStrokeWidth === undefined) {
      const scaleFactor = options.targetSize
        ? Math.min(options.targetSize.width / viewBox.width, options.targetSize.height / viewBox.height)
        : 1;
      resolvedStrokeWidth = Math.max(0.75, Math.round(firstStrokePath.strokeWidth * scaleFactor * 100) / 100);
    }
    stroke = {
      color: resolvedStrokeColor,
      width: resolvedStrokeWidth,
      dash: null,
      cap: firstStrokePath.cap ?? 'round',
      join: firstStrokePath.join ?? 'round',
    };
  }

  return {
    viewBox,
    geometry,
    fill,
    stroke,
    hasFill,
    hasStroke,
    pathCount: paths.length,
  };
}

/** 为已有形状生成可直接喂给 Editor.exec 的原位更新命令序列（ConvertToCustomGeometry / SetGeometry / SetFill / SetStroke）。 */
export function buildSvgUpdateCommands(
  elementId: ElementId,
  parsed: ParsedSvgVector,
  options: { readonly convertFromPreset?: boolean; readonly name?: string } = {},
): Command[] {
  const commands: Command[] = [];
  if (options.convertFromPreset) {
    commands.push({ type: 'ConvertToCustomGeometry', id: elementId });
  }
  commands.push(
    { type: 'SetGeometry', id: elementId, geometry: parsed.geometry },
    { type: 'SetFill', id: elementId, fill: parsed.fill },
    { type: 'SetStroke', id: elementId, stroke: parsed.stroke },
  );
  if (options.name !== undefined) {
    commands.push({ type: 'SetName', id: elementId, name: options.name });
  }
  return commands;
}

/** 为新建矢量形状构造两阶段原生命令：先 AddShape 获取分配的 ID，再应用几何、填色、描边与语义名。 */
export function buildSvgCreateCommands(
  slideId: SlideId,
  rect: RectBox,
  parsed: ParsedSvgVector,
  options: { readonly name?: string } = {},
): {
  readonly addCommand: AddShapeCommand;
  readonly applyCommands: (elementId: ElementId) => Command[];
} {
  return {
    addCommand: {
      type: 'AddShape',
      slideId,
      preset: 'rect',
      rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
    },
    applyCommands: (elementId: ElementId) =>
      buildSvgUpdateCommands(elementId, parsed, {
        convertFromPreset: true,
        ...(options.name !== undefined ? { name: options.name } : {}),
      }),
  };
}

/** 一步将 SVG 矢量写入指定页面为可编辑原生自由形状，支持随主题换色与跨端 Office 往返。 */
export function insertSvgVectorShape(editor: Editor, options: InsertSvgShapeOptions): InsertSvgShapeResult {
  const parsed = parseSvgToCustomGeometry(options.svg, {
    color: options.color,
    strokeColor: options.strokeColor,
    strokeWidth: options.strokeWidth,
    fit: options.fit ?? 'contain',
    targetSize: { width: options.rect.w, height: options.rect.h },
    coordScale: options.coordScale,
  });
  const plan = buildSvgCreateCommands(options.slideId, options.rect, parsed, { name: options.name });
  const before = new Set(editor.doc.slides[options.slideId]?.children ?? []);
  editor.exec(plan.addCommand);
  const elementId = editor.doc.slides[options.slideId]?.children.find((id) => !before.has(id));
  if (!elementId) {
    throw new AgentMcpError('command-failed', `页面 ${options.slideId} 新增 SVG 矢量形状后未获取到元素 ID`);
  }
  const apply = plan.applyCommands(elementId);
  editor.exec(...apply);
  return {
    elementId,
    rect: { ...options.rect },
    parsed,
    commands: [plan.addCommand, ...apply],
  };
}
