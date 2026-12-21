import { renderElementToSvg, type MathNode, type ShapeElement, type TextBody } from '@web-ppt/core';
import type { ElementRecord, TextOverride, TextMark } from '../types';
import type { TextPosition } from '../commands/types';
import { flattenTextBody, textBodyFromOverride } from '../text-model';
import { textPositionOffset } from '../text-selection';
import { TEXT_ATOM } from '../text-position';
import { DEFAULT_RUN } from '../run-style';
import { formatEquation, parseEquation, type EquationFormat } from './linear';

export interface EquationInput {
  at: TextPosition;
  replace: boolean;
  source: string;
  format: EquationFormat;
}
export type Flat = Extract<TextOverride, { kind: 'flat' }>;
export function insertMath(record: ElementRecord, shape: ShapeElement, input: EquationInput): Flat {
  const { at, replace, source, format } = input;
  const tree = parseEquation(source, format);
  const body = shape.text ?? record.meta.textTemplate;
  if (!body) throw new Error('目标缺少可编辑文本');
  const flat = record.ovr.text?.kind === 'flat' ? record.ovr.text : flattenTextBody(body);
  const p = flat.paragraphs[at.p];
  if (!p) throw new Error('公式目标段落不存在');
  const from = textPositionOffset(p, at),
    end = from + Number(replace);
  const mark = p.marks[at.r];
  if (replace && (!mark?.props.math || at.off !== 0)) throw new Error('目标位置不是公式原子');
  const { field: _field, math: _math, link: _link, ...props } = mark?.props ?? DEFAULT_RUN;
  const marks: TextMark[] = [];
  for (const m of p.marks) if (m.from < from) marks.push({ ...m, to: Math.min(m.to, from) });
  const atomText = formatEquation(tree, format);
  marks.push({ from, to: from + 1, props: { ...props, i: true, math: tree }, atomText });
  const shift = 1 - Number(replace);
  for (const m of p.marks) if (m.to > end) marks.push({ ...m, from: Math.max(m.from, end) + shift, to: m.to + shift });
  return {
    ...flat,
    paragraphs: flat.paragraphs.map((para, index) =>
      index !== at.p ? para : { ...p, marks, text: p.text.slice(0, from) + TEXT_ATOM + p.text.slice(end) },
    ),
  };
}
export function preview(shape: ShapeElement, flat: Flat) {
  const text = textBodyFromOverride(flat, shape.text);
  const { w, h } = shape;
  const rendered = renderElementToSvg(
    { ...shape, text, x: 0, y: 0, rot: 0, flipH: false, flipV: false },
    { textMode: 'svg', idPrefix: 'equation' },
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Math.ceil(w * 2)}" height="${Math.ceil(h * 2)}" viewBox="0 0 ${w} ${h}"><defs>${rendered.defs}</defs>${rendered.markup}</svg>`;
}
export function mathRuns(text: TextBody) {
  const runs: { p: number; r: number; math: MathNode[] }[] = [];
  text.paragraphs.forEach((para, p) =>
    para.runs.forEach((run, r) => {
      if (run.math) runs.push({ p, r, math: run.math });
    }),
  );
  return runs;
}
