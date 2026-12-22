// 预设参数和模板记号依据 office-kit/pptx 18b7e75，MIT © 2026 Yuichiro Yamashita。
import { ANIMATION_PRESET_TEMPLATES as templates, ANIMATION_TEMPLATE_ABBREVIATIONS as abbreviations } from './templates';
import { parseXmlTree, xmlElementChildren, findXmlDescendant, setXmlAttribute, type XmlElement } from '../xml';

export type GalleryEffect = keyof typeof templates;
export const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
export const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const attr = (node: XmlElement | undefined, key: string) =>
  node?.attributes.find((a) => !a.namespaceUri && a.localName === key)?.value;
export const find = (node: XmlElement, key: string) => findXmlDescendant(node, { namespaceUri: P, localName: key }) ?? undefined;
export const children = (node: XmlElement, key: string) => xmlElementChildren(node, { namespaceUri: P, localName: key });
const edges = ['bottom', 'left', 'top', 'right'];
const corners = ['bottomLeft', 'bottomRight', 'topLeft', 'topRight'];
const masks: Record<string, number> = {
  top: 1,
  right: 2,
  bottom: 4,
  left: 8,
  topLeft: 9,
  topRight: 3,
  bottomLeft: 12,
  bottomRight: 6,
  vertical: 5,
  horizontal: 10,
  in: 16,
  out: 32,
};
const words: Record<string, string> = {
  top: 'up',
  bottom: 'down',
  left: 'left',
  right: 'right',
  topLeft: 'upLeft',
  topRight: 'upRight',
  bottomLeft: 'downLeft',
  bottomRight: 'downRight',
};
const opposite: Record<string, string> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const shapes: Record<string, number> = { circle: 6, box: 4, diamond: 8, plus: 13 };
const family = (name: GalleryEffect) => name.replace(/(In|Out)$/, '');
function optionValues(name: GalleryEffect) {
  switch (family(name)) {
    case 'fly':
      return [...edges, ...corners];
    case 'peek':
    case 'wipe':
      return edges;
    case 'strips':
      return corners;
    case 'wheel':
      return ['1', '2', '3', '4', '8'];
    case 'blinds':
    case 'checkerboard':
    case 'randomBars':
      return ['horizontal', 'vertical'];
    case 'split':
      return ['in-vertical', 'in-horizontal', 'out-vertical', 'out-horizontal'];
    case 'shape':
      return (name === 'shapeIn' ? ['in', 'out'] : ['out', 'in']).flatMap((dir) => Object.keys(shapes).map((shape) => dir + '-' + shape));
    default:
      return [];
  }
}
function optionCode(name: GalleryEffect, value: string) {
  const [first, second] = value.split('-');
  return { value, presetId: shapes[second] ?? templates[name][1], subtype: (masks[first] ?? Number(first)) + (masks[second] ?? 0) };
}
export function parameters(name: GalleryEffect, value: string | undefined) {
  const [presetClass, id, subtype] = templates[name];
  const options = optionValues(name);
  if (value !== undefined && !options.includes(value)) throw new RangeError(`动画 ${name} 不支持选项 ${value}`);
  const v = value ?? options[0];
  const code = v ? optionCode(name, v) : { presetId: id, subtype };
  const enter = presetClass === 'entr';
  const values: Record<string, string> = {};
  if (v) {
    const [first, second] = v.split('-');
    const own = enter ? '#' : '';
    switch (family(name)) {
      case 'fly':
        for (const [axis, size, near, far] of [
          ['x', 'w', 8, 2],
          ['y', 'h', 1, 4],
        ] as const) {
          const at = own + 'ppt_' + axis,
            half = own + 'ppt_' + size + '/2';
          const away = masks[v] & near ? '0-' + half : masks[v] & far ? '1+' + half : at;
          values[axis.toUpperCase() + '0'] = enter ? away : at;
          values[axis.toUpperCase() + '1'] = enter ? at : away;
        }
        break;
      case 'peek': {
        const x = v === 'left' || v === 'right';
        const axis = x ? 'ppt_x' : 'ppt_y';
        const at = '#' + axis,
          away = at + (v === 'bottom' || v === 'right' ? '+' : '-') + (x ? '#ppt_w' : '#ppt_h') + '*1.125000';
        Object.assign(values, { A: axis, P0: enter ? away : at, P1: enter ? at : away, F: 'wipe(' + words[enter ? opposite[v] : v] + ')' });
        break;
      }
      case 'shape':
        values.F = second + '(' + first + ')';
        break;
      case 'split':
        values.F = 'barn(' + first + second[0].toUpperCase() + second.slice(1) + ')';
        break;
      case 'checkerboard':
        values.F = 'checkerboard(' + (v === 'horizontal' ? 'across' : 'down') + ')';
        break;
      case 'randomBars':
        values.F = 'randombar(' + v + ')';
        break;
      default:
        values.F = family(name) + '(' + (words[v] ?? v) + ')';
    }
  }
  return { presetClass, ...code, values };
}
function expand(body: string) {
  let markup = body;
  for (let i = abbreviations.length - 1; i >= 0; i--) markup = markup.split('~' + String.fromCharCode(97 + i)).join(abbreviations[i]);
  return markup
    .replace(/\^(\w+)\^/g, '<stCondLst><cond delay="$1"/></stCondLst>')
    .replace(/@([^@]*)@/g, '<attrNameLst><attrName>$1</attrName></attrNameLst>')
    .replace(/\[(\d+)!([^\]]*)\]/g, '<tav tm="$1"><val><fltVal val="$2"/></val></tav>')
    .replace(/\[(\d+)\|([^\]]*)\]/g, '<tav tm="$1"><val><strVal val="$2"/></val></tav>')
    .replace(/<(\/?)([A-Za-z]+)(?=[\s/>])/g, '<$1p:$2');
}
export function nativeBody(name: GalleryEffect, option: string | undefined, target: string, duration?: number) {
  const { values } = parameters(name, option);
  const content = expand(templates[name][5]).replace(/\{(\w+)\}/g, (_, key: string) => {
    if (key === 'T') return target;
    if (!(key in values)) throw new Error('动画模板缺少参数 ' + key);
    return values[key];
  });
  const root = parseXmlTree(`<p:cTn xmlns:p="${P}" xmlns:a="${A}">${content}</p:cTn>`).root;
  const times = xmlElementChildren(find(root, 'childTnLst')!).map((behavior) => {
    const time = find(behavior, 'cTn')!;
    const cond = find(time, 'cond');
    const visibility =
      behavior.localName === 'set' && find(behavior, 'attrName')?.children.some((n) => n.type === 'text' && n.value === 'style.visibility');
    const dur = Number(attr(time, 'dur')),
      delay = Number(attr(cond, 'delay') ?? 0);
    return { time, cond, visibility, dur, delay, end: delay + dur * (attr(time, 'autoRev') === '1' ? 2 : 1) };
  });
  const total = Math.max(0, ...times.filter((t) => !t.visibility && Number.isFinite(t.end)).map((t) => t.end));
  if (duration && duration !== total && total > 0) {
    for (const { time, cond, visibility, dur, delay } of times) {
      if (visibility) {
        if (cond && delay === total - 1) setXmlAttribute(cond, 'delay', String(duration - 1));
      } else {
        setXmlAttribute(time, 'dur', String(Math.max(1, Math.round((dur * duration) / total))));
        if (cond) setXmlAttribute(cond, 'delay', String(Math.round((delay * duration) / total)));
      }
    }
  }
  return { root, total };
}
export const animationPresets = (Object.keys(templates) as GalleryEffect[]).map((name) => {
  const [presetClass, presetId, subtype, attrs, build] = templates[name];
  const options = optionValues(name).map((v) => optionCode(name, v));
  const total = nativeBody(name, undefined, '<p:tgtEl><p:spTgt spid="1"/></p:tgtEl>').total;
  return { name, presetClass, presetId, subtype, attrs, build, options, durationMs: total || 1, timed: total > 0 };
});
