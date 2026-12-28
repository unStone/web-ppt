import { textRunDirectFlags, TEXT_RUN_DIRECT_BITS } from '../edit-metadata';
import { TEXT_STRIKE_STYLES, TEXT_UNDERLINE_STYLES } from '../types';
import type {
  Paragraph,
  ParagraphTabStop,
  TextBody,
  TextCapsStyle,
  TextRun,
  TextStrikeStyle,
  TextUnderlineStyle,
  TextWarp,
} from '../types';
import type { TextRunDirectFlags } from '../edit-metadata';
import { attr, boolAttr, emu, kid, kids, numAttr, pt100 } from '../xml';
import { ColorCtx, childColor, parseCssRgb } from './color';
import { mathPlainText, parseOmml } from './omml';
import { mergeParagraphProps, resolveParagraphLevel } from './paragraph-props';
import { materializeParagraph } from './text-materialization';
import { directTextBodyProperties, parseTextBodyLayout } from './text-body';
import { finalizeRun } from './text-run';
import { textGenerationProperties, textOutlineGradient, mathGenerationIssues } from './text-generation';

export { finalizeRun } from './text-run';

/**
 * 文本样式继承链：
 * 文档默认(defaultTextStyle) ← 母版 txStyles ← 母版占位符 lstStyle ← 版式占位符 lstStyle ← 形状 lstStyle ← 段落 pPr ← run rPr
 */

export type Bullet =
  | { kind: 'none' }
  | { kind: 'char'; char: string; font: string | null }
  | { kind: 'auto'; scheme: string; startAt: number }
  | { kind: 'image'; rid: string; src?: string | null; resolve?: () => string | null };

export interface RunProps {
  sz?: number;
  b?: boolean;
  i?: boolean;
  u?: TextUnderlineStyle;
  uColor?: string | null;
  strike?: TextStrikeStyle;
  color?: string;
  gradient?: string | null;
  gradientFill?: TextRun['gradientFill'];
  shadow?: TextRun['shadow'];
  shadowEffect?: TextRun['shadowEffect'];
  generationIssues?: readonly string[];
  latin?: string;
  ea?: string;
  /** 复杂脚本字体（阿拉伯语 / 希伯来语 / 泰语 / 天城文等），缺失会导致回退到拉丁字体 */
  cs?: string;
  baseline?: number;
  spc?: number;
  caps?: TextCapsStyle;
  outline?: TextRun['outline'];
  highlight?: string | null;
  link?: string;
}

export interface ParaProps {
  lvl?: number;
  algn?: string;
  marL?: number;
  indent?: number;
  bullet?: Bullet;
  buColor?: string | null;
  buFont?: string | null;
  buSizePct?: number | null;
  buSizePts?: number;
  lnPct?: number;
  lnPx?: number;
  spcBef?: number;
  spcBefPct?: number;
  spcAft?: number;
  spcAftPct?: number;
  rtl?: boolean;
  tabs?: ParagraphTabStop[];
  defTabSz?: number;
  rp: RunProps;
}

export interface LevelStyles {
  def?: ParaProps;
  lvls: (ParaProps | undefined)[];
}

export interface ThemeFonts {
  major: { latin: string | null; ea: string | null; cs?: string | null };
  minor: { latin: string | null; ea: string | null; cs?: string | null };
}

export interface TextEnv {
  ctx: ColorCtx;
  fonts: ThemeFonts;
  chain: LevelStyles[];
  defaultColor?: string | null;
  slideNum: number;
  /** bodyPr 继承回退：版式 → 母版 */
  bodyPrFallbacks?: (Element | null)[];
  /** relId → 超链接 URL 或 slide:<n> */
  resolveLink?: (rid: string, action: string | null) => string | null;
  /** relId → 图片 blob URL（图片项目符号） */
  resolveImage?: (rid: string) => string | null;
  /** 页脚 / 日期占位符文本 */
  footerText?: string;
  dateText?: string;
  /** 编辑模式才保留继承格式元数据，普通解析与渲染零增量。 */
  edit?: boolean;
}

const HYPERLINK_COLOR_NS = 'http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor';
const lstStyleImageResolvers = new WeakMap<Element, (rid: string) => string | null>();

/** 为跨部件继承的 lstStyle（母版 / 版式占位符）绑定所属部件的图片关系解析器，避免误查幻灯片 rels。 */
export function bindLstStyleImageResolver(el: Element | null, resolveImage: ((rid: string) => string | null) | undefined): void {
  if (el && resolveImage) lstStyleImageResolvers.set(el, resolveImage);
}

function schemeColor(name: string, ctx: ColorCtx): string | null {
  const mapped = ctx.clrMap[name] ?? name;
  const raw = ctx.theme[mapped] ?? ctx.theme[name];
  if (!raw) return null;
  const [r, g, b] = parseCssRgb(raw);
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}

/** `[MS-ODRAWXML]` a:hlinkClick/a:extLst/a:ext/ahyp:hlinkClr@val：仅 "tx" 保留文字原色，默认用主题 hlink 色。 */
function hyperlinkColorMode(hlink: Element): string | null {
  for (const ext of kids(kid(hlink, 'extLst'), 'ext')) {
    const node = kid(ext, 'hlinkClr');
    if (node && (!node.namespaceURI || node.namespaceURI === HYPERLINK_COLOR_NS)) {
      return attr(node, 'val');
    }
  }
  return null;
}

export function extractLstStyle(
  el: Element | null,
  ctx: ColorCtx,
  fonts: ThemeFonts,
  resolveImage?: (rid: string) => string | null,
): LevelStyles {
  const out: LevelStyles = { lvls: [] };
  if (!el) return out;
  const resolver = resolveImage ?? lstStyleImageResolvers.get(el);
  const def = kid(el, 'defPPr');
  if (def) out.def = parseParaProps(def, ctx, fonts, resolver);
  for (let i = 1; i <= 9; i++) {
    const lvl = kid(el, `lvl${i}pPr`);
    if (lvl) out.lvls[i - 1] = parseParaProps(lvl, ctx, fonts, resolver);
  }
  return out;
}

export function parseParaProps(
  pPr: Element | null,
  ctx: ColorCtx,
  fonts: ThemeFonts,
  resolveImage?: (rid: string) => string | null,
): ParaProps {
  return parseParaPropsDetailed(pPr, ctx, fonts, resolveImage).props;
}

export function parseParaPropsDetailed(
  pPr: Element | null,
  ctx: ColorCtx,
  fonts: ThemeFonts,
  resolveImage?: (rid: string) => string | null,
): { props: ParaProps; directRun: TextRunDirectFlags } {
  const out: ParaProps = { rp: {} };
  if (!pPr) return { props: out, directRun: textRunDirectFlags(0) };
  const lvl = numAttr(pPr, 'lvl');
  if (lvl !== null) out.lvl = lvl;
  const algn = attr(pPr, 'algn');
  if (algn) out.algn = algn;
  const marL = numAttr(pPr, 'marL');
  if (marL !== null) out.marL = emu(marL);
  const indent = numAttr(pPr, 'indent');
  if (indent !== null) out.indent = emu(indent);
  if (attr(pPr, 'rtl') !== null) out.rtl = boolAttr(pPr, 'rtl');
  const defTabSz = numAttr(pPr, 'defTabSz');
  if (defTabSz !== null && defTabSz > 0) out.defTabSz = emu(defTabSz);
  const tabLst = kid(pPr, 'tabLst');
  if (tabLst) {
    // ECMA-376 §21.1.2.2.14：本层 <a:tabLst> 整表替换继承制表位，空 <a:tabLst/> 必须清空继承表。
    out.tabs = kids(tabLst, 'tab')
      .map((tab): ParagraphTabStop => {
        const algnRaw = attr(tab, 'algn');
        const align: ParagraphTabStop['align'] = algnRaw === 'ctr' || algnRaw === 'r' || algnRaw === 'dec' ? algnRaw : 'l';
        return { pos: emu(numAttr(tab, 'pos') ?? 0), align };
      })
      .sort((a, b) => a.pos - b.pos);
  }

  const lnSpc = kid(pPr, 'lnSpc');
  const lnPct = numAttr(kid(lnSpc, 'spcPct'), 'val');
  if (lnPct !== null) out.lnPct = lnPct / 100000;
  const lnPts = numAttr(kid(lnSpc, 'spcPts'), 'val');
  if (lnPts !== null) out.lnPx = pt100(lnPts);
  const spcBef = kid(pPr, 'spcBef');
  // spcPts / spcPct 属于同一 OOXML choice；同层畸形共存时只保留一种，避免 mergeParagraphProps 互删清零。
  const befPts = numAttr(kid(spcBef, 'spcPts'), 'val');
  if (befPts !== null) out.spcBef = Math.max(0, pt100(befPts));
  else {
    const befPct = numAttr(kid(spcBef, 'spcPct'), 'val');
    if (befPct !== null) out.spcBefPct = Math.max(0, befPct / 100000);
  }
  const spcAft = kid(pPr, 'spcAft');
  const aftPts = numAttr(kid(spcAft, 'spcPts'), 'val');
  if (aftPts !== null) out.spcAft = Math.max(0, pt100(aftPts));
  else {
    const aftPct = numAttr(kid(spcAft, 'spcPct'), 'val');
    if (aftPct !== null) out.spcAftPct = Math.max(0, aftPct / 100000);
  }

  if (kid(pPr, 'buNone')) out.bullet = { kind: 'none' };
  const buChar = kid(pPr, 'buChar');
  if (buChar) out.bullet = { kind: 'char', char: attr(buChar, 'char') ?? '•', font: attr(kid(pPr, 'buFont'), 'typeface') };
  const buAuto = kid(pPr, 'buAutoNum');
  if (buAuto) {
    out.bullet = {
      kind: 'auto',
      scheme: attr(buAuto, 'type') ?? 'arabicPeriod',
      startAt: numAttr(buAuto, 'startAt') ?? 1,
    };
  }
  const buBlip = kid(kid(pPr, 'buBlip'), 'blip');
  if (buBlip) {
    const rid = attr(buBlip, 'r:embed');
    // 惰性按来源部件解析图片：避免母版未使用的级别提前分配 defer asset 令牌或触发无关 part 读取。
    if (rid) out.bullet = resolveImage ? { kind: 'image', rid, resolve: () => resolveImage(rid) } : { kind: 'image', rid };
  }
  const buClr = kid(pPr, 'buClr');
  if (buClr) out.buColor = childColor(buClr, ctx) ?? null;
  else if (kid(pPr, 'buClrTx')) out.buColor = null;
  const buFont = kid(pPr, 'buFont');
  if (buFont) out.buFont = attr(buFont, 'typeface');
  else if (kid(pPr, 'buFontTx')) out.buFont = null;
  const buSz = numAttr(kid(pPr, 'buSzPct'), 'val');
  if (buSz !== null) out.buSizePct = buSz / 100000;
  else {
    const buSzPts = numAttr(kid(pPr, 'buSzPts'), 'val');
    if (buSzPts !== null) out.buSizePts = pt100(buSzPts);
    else if (kid(pPr, 'buSzTx')) out.buSizePct = null;
  }

  const defRPr = kid(pPr, 'defRPr');
  const parsedRun = parseRunPropsDetailed(defRPr, ctx, fonts);
  out.rp = parsedRun.props;
  return { props: out, directRun: parsedRun.direct };
}

export function parseRunProps(rPr: Element | null, ctx: ColorCtx, fonts: ThemeFonts): RunProps {
  return parseRunPropsDetailed(rPr, ctx, fonts).props;
}

export function parseRunPropsDetailed(
  rPr: Element | null,
  ctx: ColorCtx,
  fonts: ThemeFonts,
): { props: RunProps; direct: TextRunDirectFlags } {
  const out: RunProps = {};
  let bits = 0;
  if (!rPr) return { props: out, direct: textRunDirectFlags(bits) };
  const sz = numAttr(rPr, 'sz');
  if (sz !== null) {
    out.sz = sz;
    bits |= TEXT_RUN_DIRECT_BITS.size;
  }
  if (attr(rPr, 'b') !== null) {
    out.b = boolAttr(rPr, 'b');
    bits |= TEXT_RUN_DIRECT_BITS.b;
  }
  if (attr(rPr, 'i') !== null) {
    out.i = boolAttr(rPr, 'i');
    bits |= TEXT_RUN_DIRECT_BITS.i;
  }
  const u = attr(rPr, 'u');
  if (u !== null) {
    out.u = (TEXT_UNDERLINE_STYLES as readonly string[]).includes(u) ? (u as TextUnderlineStyle) : 'sng';
    bits |= TEXT_RUN_DIRECT_BITS.u;
  }
  const strike = attr(rPr, 'strike');
  if (strike !== null) {
    out.strike = (TEXT_STRIKE_STYLES as readonly string[]).includes(strike) ? (strike as TextStrikeStyle) : 'sngStrike';
    bits |= TEXT_RUN_DIRECT_BITS.strike;
  }
  const baseline = numAttr(rPr, 'baseline');
  if (baseline !== null) {
    out.baseline = baseline / 1000;
    bits |= TEXT_RUN_DIRECT_BITS.baseline;
  }
  const spc = numAttr(rPr, 'spc');
  if (spc !== null) {
    out.spc = pt100(spc);
    bits |= TEXT_RUN_DIRECT_BITS.spacing;
  }
  const cap = attr(rPr, 'cap');
  if (cap) {
    out.caps = cap === 'all' ? 'all' : cap === 'small' ? 'small' : 'none';
    bits |= TEXT_RUN_DIRECT_BITS.caps;
  }

  const solidFill = kid(rPr, 'solidFill');
  const color = childColor(solidFill, ctx);
  if (color) out.color = color;
  if (solidFill) out.gradient = null;
  const grad = kid(rPr, 'gradFill');
  if (grad) {
    const stops = kids(kid(grad, 'gsLst'), 'gs')
      .map((gs) => ({ pos: (numAttr(gs, 'pos') ?? 0) / 100000, color: childColor(gs, ctx) ?? '#000' }))
      .sort((a, b) => a.pos - b.pos);
    if (stops.length) {
      const lin = kid(grad, 'lin');
      const deg = lin ? (numAttr(lin, 'ang') ?? 0) / 60000 + 90 : 180;
      out.gradient = `linear-gradient(${Math.round(deg)}deg,${stops.map((s) => `${s.color} ${Math.round(s.pos * 100)}%`).join(',')})`;
      if (!out.color) out.color = stops[0].color;
    }
  }
  if (kid(rPr, 'noFill')) {
    out.color = 'transparent';
    out.gradient = null;
  }
  if (solidFill || grad || ['noFill', 'blipFill', 'pattFill', 'grpFill'].some((name) => !!kid(rPr, name))) {
    bits |= TEXT_RUN_DIRECT_BITS.color | TEXT_RUN_DIRECT_BITS.gradient;
  }
  if (!solidFill && !grad && ['blipFill', 'pattFill', 'grpFill'].some((name) => !!kid(rPr, name))) {
    out.color = 'transparent';
    out.gradient = null;
  }
  const uFill = childColor(kid(rPr, 'uFill'), ctx) ?? childColor(kid(kid(rPr, 'uFill'), 'solidFill'), ctx);
  if (uFill) out.uColor = uFill;
  if (kid(rPr, 'uFillTx') || (kid(rPr, 'uFill') && !uFill)) out.uColor = null;
  if (kid(rPr, 'uFillTx') || kid(rPr, 'uFill')) bits |= TEXT_RUN_DIRECT_BITS.underlineColor;
  const highlight = kid(rPr, 'highlight');
  if (highlight) out.highlight = childColor(highlight, ctx) ?? null;
  if (highlight) bits |= TEXT_RUN_DIRECT_BITS.highlight;

  const ln = kid(rPr, 'ln');
  if (kid(ln, 'noFill')) out.outline = null;
  else if (ln) {
    const width = emu(numAttr(ln, 'w') ?? 9525);
    const lc = childColor(kid(ln, 'solidFill'), ctx);
    const lineGradient = kid(ln, 'gradFill');
    const gradientFill = !lc && lineGradient ? textOutlineGradient(lineGradient, ctx) : null;
    if (lc) out.outline = { color: lc, width };
    else if (gradientFill) out.outline = { color: gradientFill.stops[0].color, width, gradientFill };
    else out.outline = null;
  }
  if (ln) bits |= TEXT_RUN_DIRECT_BITS.outline;

  const latinNode = kid(rPr, 'latin');
  const latin = resolveFont(attr(latinNode, 'typeface'), fonts);
  if (latin) out.latin = latin;
  if (attr(latinNode, 'typeface') !== null) bits |= TEXT_RUN_DIRECT_BITS.fontLatin;
  const eaNode = kid(rPr, 'ea');
  const ea = resolveFont(attr(eaNode, 'typeface'), fonts);
  if (ea) out.ea = ea;
  if (attr(eaNode, 'typeface') !== null) bits |= TEXT_RUN_DIRECT_BITS.fontEastAsian;
  const csNode = kid(rPr, 'cs');
  const cs = resolveFont(attr(csNode, 'typeface'), fonts);
  if (cs) out.cs = cs;
  if (attr(csNode, 'typeface') !== null) bits |= TEXT_RUN_DIRECT_BITS.fontComplexScript;
  Object.assign(out, textGenerationProperties(rPr, ctx));
  return { props: out, direct: textRunDirectFlags(bits) };
}

function resolveFont(tf: string | null, fonts: ThemeFonts): string | null {
  if (!tf) return null;
  if (tf === '+mj-lt') return fonts.major.latin;
  if (tf === '+mj-ea') return fonts.major.ea;
  if (tf === '+mj-cs') return fonts.major.cs ?? fonts.major.latin;
  if (tf === '+mn-lt') return fonts.minor.latin;
  if (tf === '+mn-ea') return fonts.minor.ea;
  if (tf === '+mn-cs') return fonts.minor.cs ?? fonts.minor.latin;
  return tf;
}

const mergeRun = (base: RunProps, over: RunProps): RunProps => ({ ...base, ...over });

/** bodyPr/prstTxWarp → TextWarp；avLst 的 fmla 形如 "val 5400000" */
function parseWarp(bodyPrs: (Element | null)[]): TextWarp | undefined {
  for (const b of bodyPrs) {
    const el = kid(b, 'prstTxWarp');
    if (!el) continue;
    const preset = attr(el, 'prst');
    if (!preset || preset === 'textNoShape') return undefined;
    const adj: Record<string, number> = {};
    const generationIssues: string[] = [];
    for (const gd of kids(kid(el, 'avLst'), 'gd')) {
      const name = attr(gd, 'name');
      const formula = attr(gd, 'fmla') ?? '';
      const v = Number(formula.replace(/^val\s+/, ''));
      if (name && Number.isFinite(v)) adj[name] = v;
      if (!name || !/^val\s+-?\d+$/.test(formula) || !Number.isSafeInteger(v)) {
        generationIssues.push(`艺术字调整值 ${name ?? '(无名)'}：${formula}`);
      }
    }
    return { preset, adj, ...(generationIssues.length ? { generationIssues } : {}) };
  }
  return undefined;
}

export function parseTextBody(txBody: Element | null, env: TextEnv, includeEmpty = false): TextBody | null {
  if (!txBody) return null;
  const bodyPr = kid(txBody, 'bodyPr');
  const bodyPrs = [bodyPr, ...(env.bodyPrFallbacks ?? [])];
  const layout = parseTextBodyLayout(bodyPrs);
  const hasBodyFallback = (env.bodyPrFallbacks ?? []).some(Boolean);
  // 普通预览是热路径；只有编辑清除直设时才需要单独求一次回退值。
  const inheritedLayout = env.edit && hasBodyFallback ? parseTextBodyLayout(bodyPrs.slice(1)) : undefined;

  const counters: number[] = [];
  const paragraphs: Paragraph[] = [];
  let hasContent = false;

  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const lvl = numAttr(pPr, 'lvl') ?? 0;
    const inherited = resolveParagraphLevel(env.chain, lvl);
    const parsedParagraph = parseParaPropsDetailed(pPr, env.ctx, env.fonts, env.resolveImage);
    const direct = parsedParagraph.props;
    const merged = mergeParagraphProps(inherited, direct);

    const runs: TextRun[] = [];
    let firstRunPreHlinkColor: string | null = null;
    const collectRuns = (parent: Element, depth: number): void => {
      for (let node = parent.firstElementChild; node; node = node.nextElementSibling) {
        if (node.localName === 'r' || node.localName === 'fld') {
          const rPr = kid(node, 'rPr');
          const parsedRun = parseRunPropsDetailed(rPr, env.ctx, env.fonts);
          const rp = mergeRun(merged.rp, parsedRun.props);
          const hlink = kid(rPr, 'hlinkClick');
          let readonlyLink = false;
          let inheritedRp = merged.rp;
          if (hlink && env.resolveLink) {
            const url = env.resolveLink(attr(hlink, 'r:id') ?? '', attr(hlink, 'action'));
            if (url) {
              rp.link = url;
              // 仅 ahyp:hlinkClr@val="tx" 保留文字原色；否则强制走主题 hlink 色，并按 rPr 未显式设 u 时补单下划线。
              // 不改动 parsedRun.direct 掩码位，避免编辑态把隐式链接样式误判为用户直设。
              const hlinkColor = hyperlinkColorMode(hlink) === 'tx' ? null : schemeColor('hlink', env.ctx);
              if (hlinkColor) {
                if (runs.length === 0) {
                  // 未显式设 buClr 时，项目符号颜色跟随首 run 应用超链接色之前的文字原色（PowerPoint 行为）。
                  firstRunPreHlinkColor = rp.color ?? env.defaultColor ?? 'rgb(0,0,0)';
                }
                rp.color = hlinkColor;
                rp.gradient = null;
                if (rp.gradientFill !== undefined) rp.gradientFill = null;
              }
              if (!(parsedRun.direct & TEXT_RUN_DIRECT_BITS.u)) rp.u = 'sng';
              if (env.edit) {
                inheritedRp = {
                  ...merged.rp,
                  ...(hlinkColor
                    ? {
                        color: hlinkColor,
                        gradient: null,
                        ...(merged.rp.gradientFill !== undefined ? { gradientFill: null } : {}),
                      }
                    : {}),
                  u: 'sng',
                };
              }
            } else readonlyLink = true;
          }
          let text = kid(node, 't')?.textContent ?? '';
          if (node.localName === 'fld' && !text) text = fieldText(attr(node, 'type'), env);
          const run = finalizeRun(text, rp, env, inheritedRp, parsedRun.direct);
          if (env.edit && readonlyLink && run.editInfo) run.editInfo = { ...run.editInfo, readonlyLink: true };
          runs.push(node.localName === 'fld' ? { ...run, field: attr(node, 'type') ?? 'unknown' } : run);
          if (text.trim()) hasContent = true;
        } else if (node.localName === 'br') {
          // a:br 自带 rPr；忽略它会让带格式硬换行保存重开后退回段落默认字符格式。
          const rPr = kid(node, 'rPr');
          const parsedRun = parseRunPropsDetailed(rPr, env.ctx, env.fonts);
          const rp = mergeRun(merged.rp, parsedRun.props);
          runs.push(finalizeRun('\n', rp, env, merged.rp, parsedRun.direct));
        } else if (node.localName === 'm' && node.namespaceURI === 'http://schemas.microsoft.com/office/drawing/2010/main') {
          if (depth > 0) collectRuns(node, depth - 1);
        } else if (node.localName === 'AlternateContent') {
          // mc:AlternateContent 里 Choice 是新版内容、Fallback 是兼容内容，取其一即可
          const branch = kid(node, 'Choice') ?? kid(node, 'Fallback');
          if (branch && depth > 0) collectRuns(branch, depth - 1);
        } else if (node.localName === 'oMathPara' || node.localName === 'oMath') {
          // OMML：解析成格式无关的公式树，排版交给渲染层（排版要测文本宽度）。
          // text 字段保留线性文本，搜索与纯文本导出仍然可用。
          const math = parseOmml(node);
          const text = math.length ? mathPlainText(math) : mathText(node);
          const issues = mathGenerationIssues(node);
          if (math.length || text || issues.length) {
            const run = finalizeRun(text, { ...merged.rp, i: true }, env, merged.rp);
            if (math.length) run.math = math;
            if (issues.length) run.generationIssues = [...(run.generationIssues ?? []), ...issues];
            runs.push(run);
            hasContent = true;
          }
        } else if (depth > 0 && (node.localName === 'Choice' || node.localName === 'Fallback')) {
          collectRuns(node, depth - 1);
        }
      }
    };
    collectRuns(p, 4);
    if (runs.length === 0) {
      const endRPr = kid(p, 'endParaRPr');
      const parsedRun = parseRunPropsDetailed(endRPr, env.ctx, env.fonts);
      runs.push(finalizeRun('', mergeRun(merged.rp, parsedRun.props), env, merged.rp, parsedRun.direct));
    }

    paragraphs.push(
      materializeParagraph({
        lvl,
        resolved: merged,
        inherited,
        direct,
        directRun: parsedParagraph.directRun,
        runs,
        counters,
        lnSpcReduction: layout.lnSpcReduction ?? 0,
        env,
        suppressEmptyBullet: !includeEmpty,
        firstRunPreHlinkColor,
      }),
    );
  }

  // 编辑解析必须保留空段落及 endParaRPr 的格式入口；普通查看仍把它收敛成 null，避免空形状生成 DOM。
  if (!hasContent && !includeEmpty) return null;
  return {
    ...layout,
    paragraphs,
    warp: parseWarp(bodyPrs),
    ...(env.edit
      ? {
          editInfo: {
            direct: directTextBodyProperties(bodyPr),
            ...(inheritedLayout ? { inherited: inheritedLayout } : {}),
          },
        }
      : {}),
  };
}

/** 取 OMML 子树里的线性文本（m:t 节点），保留必要的分隔 */
function mathText(el: Element): string {
  const parts: string[] = [];
  const walk = (n: Element, depth: number): void => {
    for (let c = n.firstElementChild; c; c = c.nextElementSibling) {
      if (c.localName === 't') parts.push(c.textContent ?? '');
      else if (depth > 0) walk(c, depth - 1);
    }
  };
  walk(el, 12);
  return parts.join('').trim();
}

function fieldText(type: string | null, env: TextEnv): string {
  if (!type) return '';
  if (type === 'slidenum') return String(env.slideNum);
  if (type.startsWith('datetime')) return env.dateText ?? new Date().toLocaleDateString();
  if (type === 'footer') return env.footerText ?? '';
  return '';
}
