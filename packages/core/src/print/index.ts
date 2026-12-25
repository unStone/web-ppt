import { layoutText, type Presentation, type Slide, type SlideElement, type ShapeElement, type TextBody } from '@web-ppt/core';
import { readPrintMasters, type PrintMasters, type Rect } from './masters';
import { frame, stroke, thumbnail, type PrintColor } from './appearance';
export { readPrintMasters, type PrintMasters, type PrintPlaceholder } from './masters';
export type { PrintColor } from './appearance';

export interface PrintLayoutOptions {
  mode: 'slide' | 'handout' | 'notes' | 'outline';
  count?: 1 | 2 | 3 | 4 | 6 | 9;
  paper?: 'a4' | 'letter' | 'a3';
  orientation?: 'portrait' | 'landscape';
  order?: 'horizontal' | 'vertical';
  frame?: boolean;
  skipHidden?: boolean;
  /** 人类可见页码，起止都包含。 */
  range?: readonly [number, number];
  color?: PrintColor;
  date?: string;
  fonts?: string[];
  masters?: PrintMasters;
}
const paperSizes = { a4: [210, 297], a3: [297, 420], letter: [215.9, 279.4] };
export function layoutPrintPages(source: Presentation, options: PrintLayoutOptions): Presentation {
  const paper = options.paper ?? 'a4',
    mode = options.mode,
    count = mode === 'slide' ? 1 : (options.count ?? 6),
    landscape = options.orientation === 'landscape',
    color = options.color ?? 'color';
  if (
    !['slide', 'handout', 'notes', 'outline'].includes(mode)
    || ![1, 2, 3, 4, 6, 9].includes(count)
    || !Object.prototype.hasOwnProperty.call(paperSizes, paper)
    || !['color', 'gray', 'bw'].includes(color)
    || !['portrait', 'landscape'].includes(options.orientation ?? 'portrait')
    || !['horizontal', 'vertical'].includes(options.order ?? 'horizontal')
  )
    throw new RangeError('invalid-print-layout');
  const [lo, hi] = options.range ?? [1, source.slides.length];
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1 || hi < lo || hi > source.slides.length)
    throw new RangeError('invalid-print-range');
  const jobs = source.slides.flatMap((slide, i) =>
    i + 1 < lo || i + 1 > hi || (options.skipHidden && slide.hidden) ? [] : [{ slide, number: i + 1 }],
  );
  if (!jobs.length) throw new Error('empty-print-range');
  const [short, long] = paperSizes[paper].map((n) => (n * 96) / 25.4);
  const width = landscape ? long : short,
    height = landscape ? short : long;
  const masters = options.masters ?? readPrintMasters(source.package?.parts);
  const placeholders = mode === 'handout' ? masters.handout : mode === 'notes' ? masters.notes : [];
  const region = (r: Rect): Rect => ({ x: r.x * width, y: r.y * height, w: r.w * width, h: r.h * height });
  const margin = 36,
    gap = 16;
  const content =
    mode === 'slide'
      ? { x: margin, y: margin, w: width - 2 * margin, h: height - 2 * margin }
      : { x: margin, y: 64, w: width - 2 * margin, h: height - 128 };
  const slides: Slide[] = [];
  const fonts = options.fonts ?? ['Arial', 'Microsoft YaHei'];
  const text = (s: string, size: number, b = false): TextBody => ({
    anchor: 'top',
    wrap: true,
    insets: [0, 0, 0, 0],
    fontScale: 1,
    paragraphs: [
      {
        align: 'left',
        lvl: 0,
        marL: 0,
        indent: 0,
        bullet: null,
        lineHeight: 1,
        spaceBefore: 0,
        spaceAfter: 0,
        runs: [{ text: s, size, b, i: false, u: false, strike: false, fonts, color: '#000000' }],
      },
    ],
  });
  const label = (s: string, box: Rect, size = 14, b = false): ShapeElement => ({
    kind: 'shape',
    ...frame,
    ...box,
    path: null,
    fill: null,
    stroke: null,
    text: text(s, size, b),
  });
  function page() {
    const elements: SlideElement[] = [];
    const number = slides.length + 1;
    for (const ph of placeholders) {
      const value =
        ph.type === 'sldNum'
          ? String(number)
          : ph.type === 'dt'
            ? (options.date ?? ph.text)
            : ['hdr', 'ftr'].includes(ph.type)
              ? ph.text
              : '';
      if (value) elements.push(label(value, region(ph)));
    }
    if (mode !== 'slide' && !placeholders.length) elements.push(label(String(number), { x: width - 60, y: height - 34, w: 48, h: 24 }, 12));
    slides.push({ elements, background: { type: 'solid', color: '#ffffff' } });
    return elements;
  }
  function flow(lines: { value: string; level: number; title: boolean }[], box: Rect, next: () => SlideElement[]) {
    let elements = next(),
      y = 0;
    for (const { value, level, title } of lines) {
      const size = title ? 20 : 16,
        pad = Math.min(box.w / 2, level * 22),
        w = box.w - pad;
      const wrapped = layoutText(text(value, size, title), w, 100000).lines;
      for (const line of wrapped) {
        const h = Math.max(size * 1.35, line.height + 2);
        if (h > box.h) throw new RangeError('print-text-box-too-small');
        if (y + h > box.h) {
          elements = next();
          y = 0;
        }
        const fragment = line.segments.map((segment) => segment.text).join('');
        const shape = label(fragment, { x: box.x + pad, y: box.y + y, w, h }, size, title);
        shape.text!.wrap = false;
        elements.push(shape);
        y += h;
      }
      y += title ? 10 : 5;
    }
  }
  if (mode === 'handout' || mode === 'slide') {
    const cols = count === 3 ? 1 : count === 1 ? 1 : count === 2 ? (landscape ? 2 : 1) : count === 9 ? 3 : count === 6 && landscape ? 3 : 2;
    const rows = count / cols;
    const cellW = (content.w - gap * (cols - 1)) / cols,
      cellH = (content.h - gap * (rows - 1)) / rows;
    for (let start = 0; start < jobs.length; start += count) {
      const elements = page();
      for (const [i, { slide, number }] of jobs.slice(start, start + count).entries()) {
        const vertical = options.order === 'vertical',
          col = vertical ? Math.floor(i / rows) : i % cols,
          row = vertical ? i % rows : Math.floor(i / cols);
        const x = content.x + col * (cellW + gap),
          y = content.y + row * (cellH + gap),
          w = count === 3 ? (cellW - gap) * 0.54 : cellW;
        elements.push(thumbnail(source, slide, { x, y, w, h: cellH }, color, !!options.frame, number));
        if (count === 3)
          for (let line = 1; line <= 7; line++) {
            const length = cellW - w - gap;
            elements.push({
              kind: 'shape',
              name: 'rule',
              ...frame,
              x: x + w + gap,
              y: y + (cellH * line) / 8,
              w: length,
              h: 0,
              path: 'M0 0 H' + length,
              openGeom: true,
              stroke: stroke(color),
              fill: null,
              text: null,
            });
          }
      }
    }
  } else if (mode === 'notes') {
    const photo = region(placeholders.find((p) => p.type === 'sldImg') ?? { x: 0.1, y: 0.07, w: 0.8, h: 0.39 });
    const body = region(placeholders.find((p) => p.type === 'body') ?? { x: 0.1, y: 0.5, w: 0.8, h: 0.42 });
    for (const { slide, number } of jobs) {
      flow(
        (slide.notes ?? '').split(/\r?\n/).map((value) => ({ value, level: 0, title: false })),
        body,
        () => {
          const elements = page();
          elements.push(thumbnail(source, slide, photo, color, !!options.frame, number));
          return elements;
        },
      );
    }
  } else {
    const lines: { value: string; level: number; title: boolean }[] = [];
    for (const { slide, number } of jobs) {
      const shapes: ShapeElement[] = [];
      const collect = (items: SlideElement[]) => {
        for (const e of items)
          if (e.kind === 'group') collect(e.children);
          else if (e.kind === 'shape' && e.text && !['hdr', 'ftr', 'dt', 'sldNum'].includes(e.editInfo?.placeholder?.type ?? ''))
            shapes.push(e);
      };
      collect(slide.elements);
      const title = shapes.find((s) => ['title', 'ctrTitle'].includes(s.editInfo?.placeholder?.type ?? '')) ?? shapes[0];
      const value = title?.text?.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join(' ') ?? '';
      lines.push({ value: number + '  ' + value, title: true, level: 0 });
      for (const shape of shapes)
        if (shape !== title)
          for (const p of shape.text!.paragraphs) lines.push({ value: p.runs.map((r) => r.text).join(''), title: false, level: p.lvl + 1 });
    }
    flow(lines, content, page);
  }
  return { width, height, slides, source: source.source, embeddedFonts: source.embeddedFonts };
}
