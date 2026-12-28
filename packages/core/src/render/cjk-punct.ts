/**
 * CJK 标点挤压。
 *
 * 汉字和全角标点都占一个字宽的方格，但标点的墨迹只占半格：`，` `。` 的墨在
 * 左半格，`（` `《` 的墨在右半格，另外半格是空的。一行放不下时，PowerPoint
 * 会把这些空半格挤掉再排。
 *
 * 这件事的分量比听上去大。实测一份小学课件里「数一数，画一画。」这类标题
 * 出现 9 次，每次都是：可用 354px、按全角要 370px、挤压后 323px。文件里那些
 * 文本框都带 `spAutoFit`，框高是 PowerPoint 按**一行**算完写进去的——等于文件
 * 自己作证 PowerPoint 排的是一行。不挤压就会多断出一行，整页版式跟着塌。
 *
 * 换字体救不了：所有中文字体的方格一样大，黑体、PingFang、思源黑体量出来
 * 完全相同。这也是为什么字体替换对这类问题毫无帮助。
 *
 * 规则取「放不下才挤」：放得下时保持全角。PowerPoint 的完整标点挤压规则
 * （连续标点、行首行尾各有不同处理）比这复杂，但那些差异只影响标点周围的
 * 空隙，而**断行位置**是版式塌不塌的关键，先把这一条做对。
 *
 * 完整规则由 squeezePlan 落地：断行判定仍按全角（与 PowerPoint 断行基线一致），
 * 成行后无条件收掉三类空半格——行首起始标点的左半格、行尾句读的右半格、
 * 连续标点对的相邻侧；「放不下才挤」则整行全量启用。三类无条件挤压只改变
 * 行的有效宽度与逐字位置，不参与断行判定。
 */

/** 墨在左半格，可挤掉右半格：句读与各类收尾符号 */
// U+2018/2019 也用于英语引号和缩写；无上下文时不能按全角收掉半个 em。
// U+201C/201D 与西文弯引号共用码位，仅在含全角 CJK 字符的上下文中参与挤压。
const CLOSING = /[、。，．：；！？」』】〕）》〉｝］]/;
/** 墨在右半格，可挤掉左半格：各类起始符号 */
const OPENING = /[「『【〔（《〈｛［]/;
const QUOTE_CLOSING = '”';
const QUOTE_OPENING = '“';

/** 起始符号（墨在右半格），挤压时它自己左移；其余可挤符号是后面的字左移 */
export const isOpening = (ch: string): boolean => OPENING.test(ch) || ch === QUOTE_OPENING;

/** 是否包含占满一整格的全角 CJK 字符。 */
export function hasFullWidth(text: string): boolean {
  for (const ch of text) if (isFullWidth(ch)) return true;
  return false;
}

/** 可挤压的宽度，单位是 em；不可挤压返回 0 */
export function squeezeEm(ch: string, allowQuotes = true): number {
  if (CLOSING.test(ch) || OPENING.test(ch)) return 0.5;
  if (allowQuotes && (ch === QUOTE_CLOSING || ch === QUOTE_OPENING)) return 0.5;
  return 0;
}

/** 一段文字全部挤压后能省下多少 em */
export function squeezeTotal(text: string, allowQuotes = true): number {
  let n = 0;
  for (const ch of text) n += squeezeEm(ch, allowQuotes);
  return n;
}

/** 一行字符的挤压位移计划，单位 em */
export interface SqueezePlan {
  /** dx[i]：第 i 个字符相对前位置的左移量（负值）；起始标点自己左移，其余让后继左移 */
  dx: number[];
  /** amount[i]：第 i 个字符被挤掉的宽度；行内各段字号不同时按各自字号换算 */
  amount: number[];
  /** 该行总共收窄的宽度（Σ amount）；行尾句读没有后继字符，只计入不产生 dx */
  total: number;
}

/**
 * 按「行」的视角计算挤压：行首行尾与连续标点都是跨 run 的整行性质，
 * 必须把整行字符拼起来判定，按段切开就会漏掉段边界上的对。
 *
 * forceAll 为「放不下才挤」的全量开关；false 时仍无条件收三类——
 * 行首起始标点、行尾句读、与前一个可挤标点相邻的标点。
 */
export function squeezePlan(chars: readonly string[], forceAll: boolean): SqueezePlan {
  const n = chars.length;
  const dx = new Array<number>(n).fill(0);
  const amount = new Array<number>(n).fill(0);
  // U+201C/201D 与西文共享码位；纯西文行不可按全角标点收掉半个 em。
  const allowQuotes = chars.some(isFullWidth);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const em = squeezeEm(chars[i], allowQuotes);
    if (!em) continue;
    const forced =
      forceAll
      || (i === 0 && isOpening(chars[i]))
      || (i === n - 1 && !isOpening(chars[i]))
      || (i > 0 && squeezeEm(chars[i - 1], allowQuotes) > 0);
    if (!forced) continue;
    amount[i] = em;
    total += em;
    if (isOpening(chars[i])) dx[i] -= em;
    else if (i + 1 < n) dx[i + 1] -= em;
  }
  return { dx, amount, total };
}

/**
 * 是否是占满一个字宽的全角字符（汉字、假名、全角标点、CJK 符号）。
 * 量不到字时的回退估算要用它——把中文按半角算会窄掉将近一半。
 */
export function isFullWidth(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (
    (c >= 0x1100 && c <= 0x115f) // 韩文字母
    || (c >= 0x2e80 && c <= 0x303e) // CJK 部首、假名标点、CJK 符号
    || (c >= 0x3041 && c <= 0x33ff) // 假名、注音、兼容符号
    || (c >= 0x3400 && c <= 0x4dbf) // 扩展 A
    || (c >= 0x4e00 && c <= 0x9fff) // 统一汉字
    || (c >= 0xa000 && c <= 0xa4cf) // 彝文
    || (c >= 0xac00 && c <= 0xd7a3) // 韩文音节
    || (c >= 0xf900 && c <= 0xfaff) // 兼容汉字
    || (c >= 0xfe30 && c <= 0xfe6f) // 竖排 / 小写变体
    || (c >= 0xff00 && c <= 0xff60) // 全角 ASCII 与标点
    || (c >= 0xffe0 && c <= 0xffe6) // 全角货币符号
    || (c >= 0x20000 && c <= 0x3fffd)
  ); // 扩展 B 及以后
}
