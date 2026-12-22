import type { SlideElement, TextBody, Fill, Stroke, Presentation, Slide } from '@web-ppt/core';
import { staticHidden } from '@web-ppt/core';
import type { Rect } from './masters';
export type PrintColor = 'color' | 'gray' | 'bw';
function color(value: string, mode: PrintColor) {
  if (mode === 'color') return value;
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  const group = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\)/.exec(value);
  const rgb = hex ? [0, 2, 4].map((i) => Number.parseInt(hex[1].slice(i, i + 2), 16)) : group ? group.slice(1, 4).map(Number) : null;
  if (!rgb) return value;
  const y = Math.round(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
  const tone = mode === 'gray' ? y : y >= 128 ? 255 : 0;
  return group?.[4] ? `rgba(${tone},${tone},${tone},${group[4]})` : `rgb(${tone},${tone},${tone})`;
}
function appearance(scale: number, mode: PrintColor, hidden: Set<number>) {
  let colorLayer = false;
  function paint(fill: Fill | null | undefined) {
    if (!fill) return;
    if (fill.type === 'image') {
      colorLayer = true;
      if (fill.tile) {
        for (const key of ['sourceWidth', 'sourceHeight', 'tx', 'ty'] as const) if (fill.tile[key] !== undefined) fill.tile[key] *= scale;
      }
    }
    if (fill.type === 'gradient' && mode === 'bw') colorLayer = true;
    if (fill.type === 'solid') fill.color = color(fill.color, mode);
    if (fill.type === 'gradient') for (const stop of fill.stops) stop.color = color(stop.color, mode);
    if (fill.type === 'pattern') {
      fill.fg = color(fill.fg, mode);
      fill.bg = color(fill.bg, mode);
    }
  }
  function stroke(line: Stroke | null | undefined) {
    if (!line) return;
    line.width *= scale;
    line.color = color(line.color, mode);
  }
  function text(body: TextBody | null) {
    if (!body) return;
    body.insets = body.insets.map((n) => n * scale) as TextBody['insets'];
    if (body.columnGap) body.columnGap *= scale;
    for (const p of body.paragraphs) {
      p.indent *= scale;
      p.marL *= scale;
      p.spaceBefore *= scale;
      p.spaceAfter *= scale;
      if (p.bulletColor) p.bulletColor = color(p.bulletColor, mode);
      for (const r of p.runs) {
        r.size *= scale;
        r.color = color(r.color, mode);
        if (r.spacing) r.spacing *= scale;
        if (r.highlight) r.highlight = color(r.highlight, mode);
        if (r.underlineColor) r.underlineColor = color(r.underlineColor, mode);
        if (r.outline) {
          r.outline.width *= scale;
          r.outline.color = color(r.outline.color, mode);
        }
        if (mode !== 'color') {
          delete r.gradient;
          delete r.gradientFill;
          delete r.shadow;
        }
      }
    }
  }
  function visit(list: SlideElement[]): SlideElement[] {
    return list
      .filter((e) => e.id === undefined || !hidden.has(e.id))
      .map((e) => {
        if (e.kind === 'unsupported' && e.preview) colorLayer = true;
        const fx = e.effects;
        if (fx?.shadow) {
          fx.shadow.color = color(fx.shadow.color, mode);
          fx.shadow.dx *= scale;
          fx.shadow.dy *= scale;
          fx.shadow.blur *= scale;
        }
        if (fx?.glow) {
          fx.glow.color = color(fx.glow.color, mode);
          fx.glow.radius *= scale;
        }
        if (fx?.softEdge) fx.softEdge *= scale;
        if (fx?.reflection) fx.reflection.distance *= scale;
        if (e.kind === 'group') e.children = visit(e.children);
        if (e.kind === 'image') {
          if (mode !== 'color') {
            e.filter = [e.filter, 'grayscale(1)', mode === 'bw' ? 'contrast(100000%)' : ''].filter(Boolean).join(' ');
            delete e.duotone;
          }
          stroke(e.stroke);
        }
        if (e.kind === 'shape') {
          paint(e.fill);
          stroke(e.stroke);
          text(e.text);
        }
        if (e.kind === 'table')
          for (const row of e.rows)
            for (const cell of row.cells) {
              text(cell.text);
              paint(cell.fill);
              Object.values(cell.borders ?? {}).forEach(stroke);
              if (cell.margins) cell.margins = cell.margins.map((v) => v * scale) as typeof cell.margins;
            }
        return e;
      });
  }
  return (items: SlideElement[]) => {
    const children = visit(items);
    return { children, ...(colorLayer && mode !== 'color' ? { colorMode: mode } : {}) };
  };
}
export const frame = { rot: 0, flipH: false, flipV: false };
export const stroke = (mode: PrintColor): Stroke => ({
  width: 1,
  color: mode === 'bw' ? '#000000' : '#8993a1',
  dash: null,
  cap: 'butt',
  join: 'round',
});
export function thumbnail(pres: Presentation, slide: Slide, box: Rect, mode: PrintColor, border: boolean, number: number): SlideElement {
  const k = Math.min(box.w / pres.width, box.h / pres.height),
    w = pres.width * k,
    h = pres.height * k;
  const path = `M0 0 H${pres.width} V${pres.height} H0 Z`;
  const elements: SlideElement[] = [
    {
      kind: 'shape',
      ...frame,
      x: 0,
      y: 0,
      w: pres.width,
      h: pres.height,
      path,
      fill: slide.background ?? { type: 'solid', color: '#ffffff' },
      stroke: null,
      text: null,
    },
    ...slide.elements,
  ];
  if (border)
    elements.push({
      kind: 'shape',
      ...frame,
      x: 0,
      y: 0,
      w: pres.width,
      h: pres.height,
      path,
      fill: null,
      stroke: { ...stroke(mode), width: 1 / k },
      text: null,
    });
  return {
    kind: 'group',
    ...frame,
    name: 'Slide ' + number,
    x: box.x + (box.w - w) / 2,
    y: box.y + (box.h - h) / 2,
    w,
    h,
    scaleX: k,
    scaleY: k,
    childX: 0,
    childY: 0,
    ...appearance(k, mode, staticHidden(slide))(structuredClone(elements)),
  };
}
