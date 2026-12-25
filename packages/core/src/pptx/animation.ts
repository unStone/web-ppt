import type { AnimStep, InteractiveSequence, Transition, TransitionType } from '../types';
import { resolveAnimationEffect } from '../animation-effects';
import { transitionDefaultDirection } from '../transition';
import { attr, kid, kids, numAttr } from '../xml';
import { MC_NAMESPACE as MARKUP_COMPATIBILITY_NS, selectAlternateContent } from './markup-compatibility';
import { MAX_TIMING_NODES, selectSlideTiming, timingHasUnsupportedContent } from './animation-timing';

/**
 * 幻灯片切换（p:transition）与元素动画（p:timing）解析。
 *
 * p:timing 的时间节点树非常深，但对预览而言只需要三件事：
 * 目标形状、效果类别、时序关系。因此这里做深度优先遍历，
 * 抓取主序列里所有带 presetClass 的 p:cTn 节点，其余结构忽略；
 * nodeType="interactiveSeq" 的交互序列由点击触发形状启动，单独解析，不进主序列。
 */

const SPEED_MS: Record<string, number> = { slow: 1000, med: 750, fast: 500 };
const PRESENTATIONML_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const PRESENTATIONML_STRICT_NS = 'http://purl.oclc.org/ooxml/presentationml/main';
const PRESENTATIONML_NAMESPACES = new Set([PRESENTATIONML_NS, PRESENTATIONML_STRICT_NS]);
const POWERPOINT_2010_NS = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
const POWERPOINT_2015_NS = 'http://schemas.microsoft.com/office/powerpoint/2015/09/main';
const SUPPORTED_TRANSITION_NAMESPACES = new Set([POWERPOINT_2010_NS, POWERPOINT_2015_NS]);

const TRANSITION_TAGS: Record<string, TransitionType> = {
  fade: 'fade',
  cut: 'cut',
  push: 'push',
  pull: 'pull',
  cover: 'cover',
  wipe: 'wipe',
  split: 'split',
  zoom: 'zoom',
  dissolve: 'dissolve',
  checker: 'checker',
  blinds: 'blinds',
  comb: 'comb',
  wheel: 'wheel',
  circle: 'circle',
  diamond: 'diamond',
  plus: 'plus',
  wedge: 'wedge',
  newsflash: 'newsflash',
  randomBar: 'randomBar',
  strips: 'strips',
  random: 'dissolve',
  fadeThroughBlack: 'fade',
  // p14（PowerPoint 2010+）与 p159（morph）扩展。
  // findTransition 会钻进 mc:AlternateContent 的 Choice；expanded name 仍需校验，
  // 否则 mc:Ignorable 外部节点与 p:fade 同名时会被误当成标准效果。
  vortex: 'vortex',
  switch: 'switch',
  flip: 'flip',
  ripple: 'ripple',
  honeycomb: 'honeycomb',
  glitter: 'glitter',
  warp: 'warp',
  flythrough: 'flythrough',
  flash: 'flash',
  shred: 'shred',
  reveal: 'reveal',
  wheelReverse: 'wheelReverse',
  ferris: 'ferris',
  gallery: 'gallery',
  conveyor: 'conveyor',
  pan: 'pan',
  doors: 'doors',
  window: 'window',
  prism: 'prism',
  morph: 'morph',
};

const EXTENDED_TRANSITION_TAGS = new Set([
  'vortex',
  'switch',
  'flip',
  'ripple',
  'honeycomb',
  'glitter',
  'warp',
  'flythrough',
  'flash',
  'shred',
  'reveal',
  'wheelReverse',
  'ferris',
  'gallery',
  'conveyor',
  'pan',
  'doors',
  'window',
  'prism',
]);

function transitionType(element: Element): TransitionType | undefined {
  const mapped = TRANSITION_TAGS[element.localName];
  if (!mapped) return undefined;
  const namespace = element.namespaceURI;
  if (element.localName === 'morph') return namespace === POWERPOINT_2015_NS ? mapped : undefined;
  if (EXTENDED_TRANSITION_TAGS.has(element.localName)) {
    return namespace === POWERPOINT_2010_NS ? mapped : undefined;
  }
  return namespace !== null && PRESENTATIONML_NAMESPACES.has(namespace) ? mapped : undefined;
}

function numberAttribute(element: Element, localName: string, namespaceURI: string | null): number | null {
  const attribute = Array.from(element.attributes).find(
    (candidate) => candidate.localName === localName && candidate.namespaceURI === namespaceURI,
  );
  if (!attribute || attribute.value === '') return null;
  const value = Number(attribute.value);
  return Number.isFinite(value) ? value : null;
}

function childByName(parent: Element | null, namespaceURI: string | ReadonlySet<string>, localName: string): Element | null {
  if (!parent) return null;
  for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
    const matches =
      typeof namespaceURI === 'string'
        ? child.namespaceURI === namespaceURI
        : child.namespaceURI !== null && namespaceURI.has(child.namespaceURI);
    if (matches && child.localName === localName) return child;
  }
  return null;
}

function childrenByName(parent: Element | null, namespaceURI: string, localName: string): Element[] {
  const found: Element[] = [];
  if (!parent) return found;
  for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
    if (child.namespaceURI === namespaceURI && child.localName === localName) found.push(child);
  }
  return found;
}

export function parseTransition(root: Element | null): Transition | undefined {
  // p:transition 可能在 p:sld 直属，也可能在 mc:AlternateContent 里的 p14 变体
  const el = findTransition(root);
  if (!el) return undefined;

  let type: TransitionType = 'none';
  let dir: string | undefined;
  let morphBy: Transition['morphBy'];
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    const mapped = transitionType(c);
    if (!mapped) continue;
    type = mapped;
    dir = c.getAttribute('dir') ?? c.getAttribute('orient') ?? undefined;
    if (c.localName === 'morph') {
      const opt = c.getAttribute('option');
      morphBy = opt === 'byWord' || opt === 'byChar' ? opt : 'byObject';
    }
    if (c.localName === 'split') {
      const orient = c.getAttribute('orient') ?? 'horz';
      const d = c.getAttribute('dir') ?? 'out';
      dir = `${orient}-${d}`;
    }
    break;
  }

  const exactMs = numberAttribute(el, 'dur', POWERPOINT_2010_NS) ?? numberAttribute(el, 'dur', null);
  const durationMs = type === 'none' ? 0 : (exactMs ?? SPEED_MS[el.getAttribute('spd') ?? 'fast'] ?? 500);
  const advTm = numberAttribute(el, 'advTm', null);
  dir ??= transitionDefaultDirection(type);

  return {
    type,
    dir,
    durationMs: type === 'none' ? 0 : Math.max(80, Math.min(5000, durationMs)),
    advanceAfterMs: advTm !== null && advTm !== undefined ? advTm : undefined,
    morphBy,
  };
}

function findTransition(root: Element | null): Element | null {
  if (!root) return null;
  const direct = childByName(root, PRESENTATIONML_NAMESPACES, 'transition');
  if (direct) return direct;
  for (const alternate of childrenByName(root, MARKUP_COMPATIBILITY_NS, 'AlternateContent')) {
    // MCE 先原子选择一个分支，再解释其内容；不能因所选 Choice 无 transition 改投 Fallback。
    const selected = selectAlternateContent(alternate, SUPPORTED_TRANSITION_NAMESPACES);
    const transition = childByName(selected, PRESENTATIONML_NAMESPACES, 'transition');
    if (transition) return transition;
  }
  return null;
}

// ---------------- 元素动画 ----------------

const CLASS_KIND: Record<string, AnimStep['kind']> = {
  entr: 'entrance',
  exit: 'exit',
  emph: 'emphasis',
  path: 'motion',
  mediacall: 'emphasis',
  verb: 'emphasis',
};

/** 在节点子树里找第一个 spTgt 的 spid */
/**
 * p:animMotion@path —— 语法源自 VML，与 SVG 的 d 不同：
 * 只有 M / L / C / Z 四个几何命令，外加一个 E 表示「路径结束」；
 * 坐标是幻灯片宽高的比例（0-1），且相对形状**起始中心**而非画布原点。
 *
 * 返回位移折线（px）。顶点是几何，匀速由播放层的关键帧 offset 表达；
 * 预先重采样会切掉尖角，也会让“保存后重开”改变用户输入的路径。
 */
export function parseMotionPath(
  path: string,
  slideW: number,
  slideH: number,
  maxPoints = 256,
  segments?: AnimStep['motionSegments'],
): [number, number][] | undefined {
  const tokens = path.match(/[MLCZEmlcze]|-?\d*\.?\d+(?:[eE][-+]?\d+)?/g);
  if (!tokens) return undefined;

  const pts: [number, number][] = [];
  let cur: [number, number] = [0, 0];
  let startPt: [number, number] = [0, 0];
  let i = 0;
  const num = (): number => {
    const v = Number(tokens[i++]);
    return Number.isFinite(v) ? v : 0;
  };
  const push = (p: [number, number]): void => {
    pts.push(p);
    cur = p;
  };

  while (i < tokens.length) {
    const cmd = tokens[i++];
    switch (cmd) {
      case 'M':
      case 'm': {
        const p: [number, number] = [num(), num()];
        startPt = p;
        if (segments) segments.length = 0;
        pts.length = 0;
        push(p);
        break;
      }
      case 'L':
      case 'l':
        push([num(), num()]);
        segments?.push({ kind: 'line', x: (cur[0] - startPt[0]) * slideW, y: (cur[1] - startPt[1]) * slideH });
        break;
      case 'C':
      case 'c': {
        const [x1, y1, x2, y2, x, y] = [num(), num(), num(), num(), num(), num()];
        const [x0, y0] = cur;
        const [ox, oy] = startPt;
        segments?.push({
          kind: 'cubic',
          x1: (x1 - ox) * slideW,
          y1: (y1 - oy) * slideH,
          x2: (x2 - ox) * slideW,
          y2: (y2 - oy) * slideH,
          x: (x - ox) * slideW,
          y: (y - oy) * slideH,
        });
        // 固定 16 段折线化：运动路径的曲率很低，再细也看不出差别
        for (let k = 1; k <= 16; k++) {
          const t = k / 16,
            u = 1 - t;
          pts.push([
            u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
            u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y,
          ]);
        }
        cur = [x, y];
        break;
      }
      case 'Z':
      case 'z':
        push([startPt[0], startPt[1]]);
        segments?.push({ kind: 'line', x: 0, y: 0 });
        break;
      default:
        // E（结束）与任何未知命令都终止解析；散落的数字被 num() 吃掉
        i = tokens.length;
    }
  }

  if (pts.length < 2) return undefined;

  // 换算成 px 并以首点为原点——路径描述的是位移，不是绝对坐标
  const [ox, oy] = pts[0];
  const abs = pts.map(([x, y]): [number, number] => [(x - ox) * slideW, (y - oy) * slideH]);

  if (abs.length <= maxPoints) return abs;

  // 极端来源路径只为守住内存上界而降采样；常规折线及编辑器写回始终保留顶点。
  const seg: number[] = [0];
  for (let k = 1; k < abs.length; k++) {
    seg.push(seg[k - 1] + Math.hypot(abs[k][0] - abs[k - 1][0], abs[k][1] - abs[k - 1][1]));
  }
  const total = seg[seg.length - 1];
  if (!(total > 0)) return undefined;

  const out: [number, number][] = [];
  let j = 1;
  for (let k = 0; k < maxPoints; k++) {
    const want = (total * k) / (maxPoints - 1);
    while (j < seg.length - 1 && seg[j] < want) j++;
    const span = seg[j] - seg[j - 1];
    const t = span > 0 ? (want - seg[j - 1]) / span : 0;
    out.push([abs[j - 1][0] + (abs[j][0] - abs[j - 1][0]) * t, abs[j - 1][1] + (abs[j][1] - abs[j - 1][1]) * t]);
  }
  return out;
}

/** 子树里第一个带 path 的 p:animMotion */
function findMotion(el: Element, depth = 8): string | null {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === 'animMotion') {
      const p = attr(c, 'path');
      if (p) return p;
    }
    if (depth > 0) {
      const hit = findMotion(c, depth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

function findTargetId(el: Element, depth = 8): number | null {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === 'spTgt') {
      const id = numAttr(c, 'spid');
      if (id !== null) return id;
    }
    if (depth > 0) {
      const hit = findTargetId(c, depth - 1);
      if (hit !== null) return hit;
    }
  }
  return null;
}

/** p:pRg 的 st/end 都含端点。缺一端或颠倒的区间不当成段落动画。 */
function findParagraphRange(el: Element, depth = 8): { start: number; end: number } | undefined {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === 'pRg') {
      const start = numAttr(c, 'st');
      const end = numAttr(c, 'end');
      if (start !== null && end !== null && end >= start) return { start, end };
    }
    if (depth > 0) {
      const hit = findParagraphRange(c, depth - 1);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** 真正承载视觉变化的行为节点；p:set 只是瞬时置位，其 dur=1 不代表动画时长 */
const BEHAVIOR_TAGS = new Set(['animEffect', 'anim', 'animRot', 'animScale', 'animClr', 'animMotion']);

/** 取子树里最能代表动画时长的 dur（毫秒） */
function findDuration(el: Element, depth = 8, inBehavior = false): number | null {
  let best: number | null = null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    const behavior = inBehavior || BEHAVIOR_TAGS.has(c.localName);
    if (c.localName === 'cTn') {
      const raw = attr(c, 'dur');
      if (raw && raw !== 'indefinite') {
        const n = Number(raw);
        // dur<=1 是瞬时置位，不作为动画时长
        if (Number.isFinite(n) && n > 1 && inBehavior) return n;
        if (Number.isFinite(n) && n > 1 && (best === null || n > best)) best = n;
      }
    }
    if (depth > 0) {
      const hit = findDuration(c, depth - 1, behavior);
      if (hit !== null && behavior) return hit;
      if (hit !== null && (best === null || hit > best)) best = hit;
    }
  }
  return best;
}

function findFilter(el: Element, depth = 8): string | null {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === 'animEffect') {
      const f = attr(c, 'filter');
      if (f) return f;
    }
    if (depth > 0) {
      const hit = findFilter(c, depth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

function findScale(el: Element, depth = 8): AnimStep['scale'] {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === 'animScale') {
      const from = kid(c, 'from');
      const to = kid(c, 'to');
      const values = [numAttr(from, 'x'), numAttr(from, 'y'), numAttr(to, 'x'), numAttr(to, 'y')];
      if (values.every((value) => value !== null && Number.isFinite(value))) {
        return {
          fromX: values[0]! / 100000,
          fromY: values[1]! / 100000,
          toX: values[2]! / 100000,
          toY: values[3]! / 100000,
        };
      }
    }
    if (depth > 0) {
      const found = findScale(c, depth - 1);
      if (found) return found;
    }
  }
  return undefined;
}

function findRotation(el: Element, depth = 8): AnimStep['rotation'] {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === 'animRot') {
      const from = numAttr(c, 'from');
      const to = numAttr(c, 'to');
      const by = numAttr(c, 'by');
      if (from !== null || to !== null || by !== null) {
        const start = from ?? 0;
        return { from: start / 60000, to: (to ?? start + (by ?? 0)) / 60000 };
      }
    }
    if (depth > 0) {
      const found = findRotation(c, depth - 1);
      if (found) return found;
    }
  }
  return undefined;
}

/** PowerPoint 的 mediacall 用 p:cmd 表达播放控制，不能退化成视觉强调动画。 */
function findMediaCommand(el: Element, depth = 8): AnimStep['mediaCommand'] | null {
  for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
    if (child.localName === 'cmd') {
      if ((attr(child, 'type') ?? 'call') !== 'call') return null;
      const command = attr(child, 'cmd');
      if (command === 'play' || command === 'pause' || command === 'resume' || command === 'stop' || command === 'togglePause')
        return { action: command };
      const start = /^playFrom\((\d+(?:\.\d+)?)\)$/.exec(command ?? '');
      if (!start) return null;
      const fromSeconds = Number(start[1]);
      return Number.isFinite(fromSeconds) ? { action: 'play', fromSeconds } : null;
    }
    if (depth > 0) {
      const nested = findMediaCommand(child, depth - 1);
      if (nested) return nested;
    }
  }
  return null;
}

function startDelay(cTn: Element): number {
  const cond = kid(kid(cTn, 'stCondLst'), 'cond');
  const raw = attr(cond, 'delay');
  if (!raw || raw === 'indefinite') return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

export function parseTiming(timing: Element | null, slideW = 0, slideH = 0): AnimStep[] | undefined {
  return parseTimingDetailed(timing, slideW, slideH).animations;
}

/** timing 树媒体节点（p:audio/p:video 的 cMediaNode）的播放语义；供导出层换算时间轴 */
export interface MediaTiming {
  /** 目标媒体形状的 PowerPoint shape id（cNvPr id） */
  spid: number;
  kind: 'audio' | 'video';
  /** [0,1]，来自 cMediaNode@vol（千分比，默认 80000）；mute 视为 0 */
  volume: number;
  /** cTn@repeatCount="indefinite" */
  loop: boolean;
  /** 与 AnimStep.clickGroup 同一套编号：媒体在文档顺序上跟随最近的效果批次 */
  clickGroup: number;
}

interface ParsedTiming {
  readonly animations?: AnimStep[];
  readonly media?: MediaTiming[];
  /** nodeType="interactiveSeq" 的交互序列；没有时不出现，解析结果与从前逐字段相同 */
  readonly interactive?: InteractiveSequence[];
  readonly readonly: boolean;
}

/**
 * 解析预算按真实 DOM 节点计数；即使来源已经判为只读，也不能再无界扫描宽树。
 * preset 子树仍参与计数，但不会把嵌套 cTn 重复解释成第二个效果。
 */
/** 媒体节点的原始收集：与 preset 序列共用 visit 序号，供分组合并 */
interface RawMediaNode {
  element: Element;
  order: number;
  kind: 'audio' | 'video';
}

/**
 * 主序列外层 par（一个批次）的启动方式。默认等点击（`delay="indefinite"`）；
 * 带 `evt="onBegin"` 且指向 tmRoot / mainSeq 时随幻灯片开始——PowerPoint 把首个效果设为
 * 「与上一动画同时 / 上一动画之后」就写成这样，进页即播。
 * `claimed` 标记这一批的首个效果已经接过它。
 */
interface GroupStart {
  readonly onBegin: boolean;
  readonly delayMs: number;
  claimed: boolean;
}

interface RawPreset {
  element: Element;
  order: number;
  start: GroupStart | null;
}

/** 子节点相对主序列的位置：mainSeq 的 cTn 之下 → 它的 childTnLst → 外层 par */
type SequenceRole = 'none' | 'mainSeq' | 'mainList';

function groupStart(par: Element, beginIds: readonly string[]): GroupStart | null {
  const cTn = kid(par, 'cTn');
  // 效果直挂在主序列下的简写没有外层分组，触发方式只看它自己的 nodeType。
  if (!cTn || attr(cTn, 'presetClass')) return null;
  for (const cond of kids(kid(cTn, 'stCondLst'), 'cond')) {
    if (attr(cond, 'evt') !== 'onBegin') continue;
    const source = attr(kid(cond, 'tn'), 'val');
    if (source === null || !beginIds.includes(source)) continue;
    const raw = attr(cond, 'delay');
    const delay = raw === null ? 0 : Number(raw);
    return { onBegin: true, delayMs: Number.isFinite(delay) ? Math.max(0, delay) : 0, claimed: false };
  }
  return { onBegin: false, delayMs: 0, claimed: false };
}

interface CollectedTimeNodes {
  presets: RawPreset[];
  medias: RawMediaNode[];
  /** 交互序列的时间节点根（cTn[@nodeType="interactiveSeq"]）；子树不在本次遍历里展开 */
  interactive: Element[];
}

/** `insideInteractive` 为真时 `timing` 自身就是交互序列根，照常走进它的子树 */
function presetTimeNodes(timing: Element, insideInteractive = false): CollectedTimeNodes | null {
  const found: RawPreset[] = [];
  const medias: RawMediaNode[] = [];
  const interactive: Element[] = [];
  interface Scope {
    readonly depth: number;
    readonly insidePreset: boolean;
    readonly role: SequenceRole;
    /** 与幻灯片同时开始的祖先时间节点 id（tmRoot、mainSeq） */
    readonly beginIds: readonly string[];
    readonly start: GroupStart | null;
  }
  interface Cursor extends Scope {
    next: Element | null;
  }
  const parents: Cursor[] = [];
  let current: (Scope & { element: Element }) | null = {
    element: timing,
    depth: 0,
    insidePreset: false,
    role: 'none',
    beginIds: [],
    start: null,
  };
  let visited = 0;
  while (current) {
    if (++visited > MAX_TIMING_NODES) return null;
    const element: Element = current.element;
    const name = element.localName;
    // 交互序列由点击触发形状启动，不能混进主序列的点击批次；整棵子树交给 parseInteractiveSequence
    const interactiveRoot = !insideInteractive && name === 'cTn' && attr(element, 'nodeType') === 'interactiveSeq';
    if (interactiveRoot) {
      // 子树不展开也要计入解析预算，否则宽树可以借交互序列绕过上限
      visited += element.getElementsByTagName('*').length;
      if (visited > MAX_TIMING_NODES) return null;
      interactive.push(element);
    }
    const start = current.role === 'mainList' && name === 'par' ? groupStart(element, current.beginIds) : current.start;
    const preset = !interactiveRoot && !current.insidePreset && current.depth <= 25 && name === 'cTn' && !!attr(element, 'presetClass');
    if (preset) found.push({ element, order: visited, start });
    // 媒体节点（p:audio/p:video）不是效果，不进 steps；只收集原始元素供回填播放语义
    if (!interactiveRoot && !current.insidePreset && (name === 'audio' || name === 'video')) {
      medias.push({ element, order: visited, kind: name });
    }
    const nodeType = name === 'cTn' ? attr(element, 'nodeType') : null;
    const id = nodeType === 'tmRoot' || nodeType === 'mainSeq' ? attr(element, 'id') : null;
    const scope: Scope = {
      depth: current.depth + 1,
      insidePreset: current.insidePreset || preset,
      role: nodeType === 'mainSeq' ? 'mainSeq' : current.role === 'mainSeq' && name === 'childTnLst' ? 'mainList' : 'none',
      beginIds: id === null ? current.beginIds : [...current.beginIds, id],
      start,
    };
    const child: Element | null = interactiveRoot ? null : element.firstElementChild;
    if (child) {
      parents.push({ ...scope, next: child.nextElementSibling });
      current = { ...scope, element: child };
      continue;
    }
    current = null;
    while (parents.length && !current) {
      const cursor = parents[parents.length - 1];
      const sibling = cursor.next;
      if (!sibling) {
        parents.pop();
        continue;
      }
      cursor.next = sibling.nextElementSibling;
      current = {
        element: sibling,
        depth: cursor.depth,
        insidePreset: cursor.insidePreset,
        role: cursor.role,
        beginIds: cursor.beginIds,
        start: cursor.start,
      };
    }
  }
  return { presets: found, medias, interactive };
}

/**
 * 交互序列（nodeType="interactiveSeq"）：由点击触发形状启动，效果本身与主序列同构。
 *
 * 触发形状取启动条件（stCondLst 的 onClick）的目标；取不到就整条丢弃——没有触发形状的序列永远不会开始，
 * 混进主序列反而会在任意一次点击时播出。含交互序列的时间树不是规范主序列，保存时原样保留
 * （timingHasUnsupportedContent 判为只读）。序列里不挂在效果下的 p:audio / p:video 节点暂不映射。
 */
function parseInteractiveSequence(root: Element, slideW: number, slideH: number): InteractiveSequence | null {
  const condition = kid(kid(root, 'stCondLst'), 'cond');
  if (attr(condition, 'evt') !== 'onClick') return null;
  // 触发目标是形状、连接线或组合，三者的 id 都落在 SlideElement.id 上；文字范围（txEl）触发不支持
  const targetElement = kid(condition, 'tgtEl');
  const trigger =
    numAttr(kid(targetElement, 'spTgt'), 'spid')
    ?? numAttr(kid(targetElement, 'cxnSpTgt'), 'spid')
    ?? numAttr(kid(targetElement, 'grpSpTgt'), 'spid');
  if (trigger === null) return null;
  const collected = presetTimeNodes(root, true);
  if (!collected) return null;
  const steps: AnimStep[] = [];
  for (const { element } of collected.presets) {
    const step = buildStep(element, slideW, slideH);
    if (step) steps.push(step);
  }
  if (!steps.length) return null;
  // 与主序列同一规则：clickEffect 开新批，其后的 withPrev / afterPrev 归入这一批
  let group = -1;
  for (const step of steps) {
    if (step.trigger === 'click' || group < 0) group++;
    step.clickGroup = group;
  }
  const restart = attr(root, 'restart');
  // schema 的缺省值是 always
  return { trigger, steps, restart: restart === 'whenNotActive' || restart === 'never' ? restart : 'always' };
}

/** 从媒体节点（p:audio/p:video）提取播放语义；结构与 OOXML cMediaNode 对齐 */
function mediaTimingOf(raw: RawMediaNode): MediaTiming | null {
  // p:audio/p:video 直接子元素是 cMediaNode；容错地在浅层子树里找
  const node = kid(raw.element, 'cMediaNode') ?? null;
  if (!node) return null;
  const spid = numAttr(kid(kid(node, 'tgtEl'), 'spTgt'), 'spid');
  if (spid === null) return null;
  const vol = numAttr(node, 'vol') ?? 80000;
  const muted = numAttr(node, 'mute') === 1;
  const cTn = kid(node, 'cTn');
  return {
    spid,
    kind: raw.kind,
    volume: muted ? 0 : Math.max(0, Math.min(1, vol / 100000)),
    loop: attr(cTn, 'repeatCount') === 'indefinite',
    clickGroup: 0,
  };
}

function parseTimingDetailed(timing: Element | null, slideW = 0, slideH = 0): ParsedTiming {
  if (!timing) return { readonly: false };
  const steps: AnimStep[] = [];
  let readonly = timingHasUnsupportedContent(timing);
  const collected = presetTimeNodes(timing);
  if (!collected) return { readonly: true };
  const interactive = collected.interactive
    .map((root) => parseInteractiveSequence(root, slideW, slideH))
    .filter((sequence): sequence is InteractiveSequence => sequence !== null);
  const interactiveField = interactive.length ? { interactive } : {};
  const built: { order: number; step: AnimStep }[] = [];
  for (const { element, order, start } of collected.presets) {
    const step = buildStep(element, slideW, slideH);
    if (!step) {
      readonly = true;
      continue;
    }
    if (start && !start.claimed) {
      // 外层 par 的启动条件才是 PowerPoint 播放引擎的依据，nodeType 只是界面标签；
      // 两者矛盾时以条件为准，onBegin 的延时落在这一批的起点上。
      start.claimed = true;
      if (!start.onBegin) step.trigger = 'click';
      else {
        if (step.trigger === 'click') step.trigger = 'withPrev';
        step.delayMs += start.delayMs;
      }
    }
    built.push({ order, step });
  }

  if (!built.length && !collected.medias.length) return { readonly, ...interactiveField };

  // 按点击批次编号：第一个效果与其后所有 withPrev/afterPrev 归为同一批。
  // 媒体节点与效果按文档顺序合并编号——媒体跟随最近的效果批次，
  // 自身是 clickEffect 头时同样开新批，与幻灯片上的触发顺序一致。
  const medias = collected.medias
    .map((raw) => ({ raw, timing: mediaTimingOf(raw) }))
    .filter((m): m is { raw: RawMediaNode; timing: MediaTiming } => m.timing !== null);
  const merged: { order: number; step?: AnimStep; media?: { raw: RawMediaNode; timing: MediaTiming } }[] = [
    ...built.map((b) => ({ order: b.order, step: b.step })),
    ...medias.filter((m) => m.timing).map((m) => ({ order: m.raw.order, media: m })),
  ].sort((a, b) => a.order - b.order);
  let group = -1;
  const result: MediaTiming[] = [];
  for (const node of merged) {
    // 媒体自身是 clickEffect 头时与效果同样开新批（PowerPoint 里点击触发的声音独立于上一批）
    const startsGroup = node.step
      ? node.step.trigger === 'click' || group < 0
      : group < 0 || attr(kid(kid(node.media!.raw.element, 'cMediaNode'), 'cTn'), 'nodeType') === 'clickEffect';
    if (startsGroup) group++;
    if (node.step) node.step.clickGroup = group;
    else {
      node.media!.timing.clickGroup = group;
      result.push(node.media!.timing);
    }
  }
  steps.push(...merged.filter((n) => n.step).map((n) => n.step!));
  return { animations: steps, media: result, ...interactiveField, readonly };
}

export function parseSlideTiming(root: Element | null, slideW = 0, slideH = 0): ParsedTiming {
  const selected = selectSlideTiming(root);
  const parsed = parseTimingDetailed(selected.timing, slideW, slideH);
  return { ...parsed, readonly: selected.readonly || parsed.readonly };
}

function buildStep(cTn: Element, slideW: number, slideH: number): AnimStep | null {
  const target = findTargetId(cTn);
  if (target === null) return null;

  const presetClass = attr(cTn, 'presetClass') ?? 'entr';
  const mediaCommand = presetClass === 'mediacall' ? findMediaCommand(cTn) : null;
  if (presetClass === 'mediacall' && !mediaCommand) return null;
  const kind = CLASS_KIND[presetClass] ?? 'entrance';
  const presetID = numAttr(cTn, 'presetID') ?? 10;
  const subtype = numAttr(cTn, 'presetSubtype') ?? 0;
  const nodeType = attr(cTn, 'nodeType') ?? 'clickEffect';

  const filter = findFilter(cTn);
  const { effect, dir } = resolveAnimationEffect(presetID, subtype, filter ?? undefined);

  const trigger: AnimStep['trigger'] = nodeType === 'withEffect' ? 'withPrev' : nodeType === 'afterEffect' ? 'afterPrev' : 'click';

  const dur = numAttr(cTn, 'dur') ?? findDuration(cTn) ?? 500;

  // 运动路径优先于 presetID 推出来的效果：路径本身就完整描述了位移
  const rawPath = kind === 'motion' ? findMotion(cTn) : null;
  const segments: NonNullable<AnimStep['motionSegments']> = [];
  const motionPath = rawPath && slideW > 0 && slideH > 0 ? parseMotionPath(rawPath, slideW, slideH, 256, segments) : undefined;
  const paragraphRange = findParagraphRange(cTn);
  const scale = findScale(cTn);
  const rotation = findRotation(cTn);
  const motionLocked = attr(kid(kid(cTn, 'childTnLst'), 'animMotion'), 'pathEditMode') === 'fixed';
  const repeat = (numAttr(cTn, 'repeatCount') ?? 1000) / 1000;
  const unit = attr(kid(cTn, 'iterate'), 'type');
  const after = attr(kid(kid(kid(kid(cTn, 'subTnLst'), 'set'), 'to'), 'strVal'), 'val');
  const level = numAttr(cTn, 'bldLvl');
  const group = numAttr(cTn, 'grpId');
  const emphasis = kind === 'emphasis';
  const nativeEffect = emphasis && presetID === 8 && rotation ? 'spin' : emphasis && presetID === 6 && scale ? 'grow' : effect;
  const unsupported =
    !mediaCommand
    && kind !== 'motion'
    && attr(cTn, 'presetSubtype') !== null
    && (emphasis
      ? ![6, 8, 59, 61, 62].includes(presetID)
      : ![1, 2, 3, 4, 5, 6, 8, 9, 10, 13, 14, 16, 17, 18, 19, 21, 22, 23, 24, 26, 30, 31, 42, 45, 53, 61].includes(presetID));

  return {
    target,
    effect: unsupported ? 'fade' : nativeEffect,
    presetId: presetID,
    presetSubtype: subtype,
    ...(unsupported ? { fallbackReason: 'unsupported-animation-preset' as const } : {}),
    ...(repeat > 1 && Number.isInteger(repeat) && repeat <= 100 ? { repeat } : {}),
    ...(unit === 'lt' ? { iterate: 'letter' as const } : unit === 'wd' ? { iterate: 'word' as const } : {}),
    ...(after === 'hidden' ? { after: 'hide' as const } : after === '0.4' ? { after: 'dim' as const } : {}),
    ...(level !== null && level >= 0 && level <= 8 ? { paragraphLevel: level } : {}),
    ...(group !== null ? { buildGroup: group } : {}),
    ...(motionPath && segments.length <= 255 ? { motionSegments: segments, motionLocked } : {}),
    dir,
    delayMs: startDelay(cTn),
    durationMs: mediaCommand ? Math.max(0, dur) : Math.max(1, Math.min(300000, dur)),
    trigger,
    kind,
    motionPath,
    ...(scale ? { scale } : {}),
    ...(rotation ? { rotation } : {}),
    ...(mediaCommand ? { mediaCommand } : {}),
    ...(paragraphRange ? { paragraphRange } : {}),
  };
}
