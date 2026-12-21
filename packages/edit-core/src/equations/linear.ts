import type { MathNode } from '@web-ppt/core';
import { parse } from './generated-grammar.js';

export type EquationFormat = 'unicode' | 'latex';
export class EquationError extends Error {
  constructor(
    readonly reason: 'invalid-equation' | 'irreversible-equation',
    readonly offset: number,
    detail: string,
  ) {
    super(reason + ' @' + offset + ' ' + detail);
  }
}
function formatName(format: EquationFormat) {
  if (format !== 'unicode' && format !== 'latex') throw new EquationError('invalid-equation', 0, '格式必须为 unicode 或 latex');
}
export function parseEquation(source: string, format: EquationFormat): MathNode[] {
  formatName(format);
  if (typeof source !== 'string' || source.length > 16384)
    throw new EquationError('invalid-equation', 0, '公式必须为至多 16384 字符的字符串');
  const invalid = source.search(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u);
  if (invalid >= 0) throw new EquationError('invalid-equation', invalid, '非法字符');
  try {
    return parse(source, { format }) as MathNode[];
  } catch (error) {
    const offset = (error as { location?: { start: { offset: number } } }).location?.start.offset ?? 0;
    throw new EquationError('invalid-equation', offset, error instanceof Error ? error.message : String(error));
  }
}
const unsupported = (value: string): never => {
  throw new EquationError('irreversible-equation', 0, '无法无损转换 ' + value);
};
export function formatEquation(nodes: readonly MathNode[], format: EquationFormat): string {
  formatName(format);
  const tex = format === 'latex';
  const seq = (items: readonly MathNode[]): string => items.map(node).join('');
  const group = (items: readonly MathNode[]) => (tex ? '{' + seq(items) + '}' : '(' + seq(items) + ')');
  const sub = (items?: readonly MathNode[]) => (items?.length ? '_' + group(items) : '');
  const sup = (items?: readonly MathNode[]) => (items?.length ? '^' + group(items) : '');
  function node(n: MathNode): string {
    switch (n.kind) {
      case 'run': {
        if (n.sty === undefined && n.text === ' ') return tex ? '\\,' : n.text;
        if (!n.text || /[{}]/u.test(n.text)) return unsupported(n.text);
        const natural = /^[0-9+−=·∞→]$/u.test(n.text) ? 'p' : 'i';
        if (n.sty === natural && n.text.length === 1 && !/[\\()[\]^_/&@,"\s▒〖〗■█√∑∏∫|]/u.test(n.text)) return n.text;
        if (!tex && n.sty === 'p' && !n.text.includes('"')) return '"' + n.text + '"';
        return '\\' + { i: 'mathit', p: 'mathrm', b: 'mathbf', bi: 'boldsymbol' }[n.sty ?? 'i'] + '{' + n.text + '}';
      }
      case 'frac':
        if (n.type === 'noBar' && tex) return '\\binom' + group(n.num) + group(n.den);
        if (n.type && n.type !== 'bar') return unsupported(n.type);
        return (tex ? '\\frac' : '') + group(n.num) + (tex ? '' : '/') + group(n.den);
      case 'script':
        return '{' + seq(n.base) + '}' + sub(n.sub) + sup(n.sup);
      case 'rad':
        return tex
          ? '\\sqrt' + (n.deg.length ? '[' + seq(n.deg) + ']' : '') + group(n.base)
          : '√(' + (n.deg.length ? seq(n.deg) + '&' : '') + seq(n.base) + ')';
      case 'nary': {
        const op = ({ '∫': 'int', '∑': 'sum', '∏': 'prod' } as Record<string, string>)[n.chr];
        if (!op || n.underOver === (op === 'int')) return unsupported(n.chr);
        return (tex ? '\\' + op : n.chr) + sub(n.sub) + sup(n.sup) + (tex ? '' : '▒') + group(n.base);
      }
      case 'delim':
        if (n.sep !== ',') return unsupported(n.sep);
        return (tex ? '\\left' : '〖') + n.beg + n.items.map(seq).join(',') + (tex ? '\\right' : '〗') + n.end;
      case 'matrix':
        return (
          (tex ? '\\begin{matrix}' : '■(')
          + n.rows.map((row) => row.map(seq).join('&')).join(tex ? '\\\\' : '@')
          + (tex ? '\\end{matrix}' : ')')
        );
      case 'stack':
        return (tex ? '\\begin{aligned}' : '█(') + n.rows.map(seq).join(tex ? '\\\\' : '@') + (tex ? '\\end{aligned}' : ')');
      case 'acc': {
        const cmd = ({ '⃗': 'vec', '̂': 'hat', '̃': 'tilde', '̅': n.below ? 'underline' : 'bar' } as Record<string, string>)[n.chr];
        if (!cmd) return unsupported(n.chr);
        return '\\' + cmd + group(n.base);
      }
      case 'lim':
        if (n.base.length !== 1 || n.base[0].kind !== 'run' || n.base[0].text !== 'lim') return unsupported('lim');
        return (tex ? '\\lim' : 'lim') + (n.below ? '_' : '^') + group(n.limit);
      default:
        return unsupported('MathNode');
    }
  }
  const result = seq(nodes);
  const canonical = (value: unknown): string =>
    JSON.stringify(value, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v,
    );
  if (canonical(parseEquation(result, format)) !== canonical(nodes)) return unsupported('OMML');
  return result;
}
