import type { ShowSettings } from '../types';
import { attr, kid, kids, numAttr } from '../xml';
import type { Rels } from './slide-inheritance';

export function parseShow(root: Element, rels: Rels, pages: string[], props: Element | null): ShowSettings | undefined {
  const list = kid(root, 'custShowLst'),
    show = kid(props, 'showPr');
  if (!list && !show) return undefined;
  const index = new Map(pages.map((key, i) => [key, i]));
  const customShows = kids(list, 'custShow').map((n) => {
    const id = numAttr(n, 'id'),
      name = attr(n, 'name');
    if (id === null || !name) throw new Error('自定义放映缺少身份或名称');
    const order = kids(kid(n, 'sldLst'), 'sld').map((page) => {
      const rid = attr(page, 'r:id'),
        pos = rid ? index.get(rels[rid]?.target) : undefined;
      if (pos === undefined) throw new Error('自定义放映引用缺失页面：' + rid);
      return pos;
    });
    return { id, name, pages: order };
  });
  const range = kid(show, 'sldRg'),
    custom = kid(show, 'custShow');
  const bool = (key: string, defaultValue: boolean) => {
    const raw = attr(show, key);
    return raw === null ? defaultValue : raw === '1' || raw === 'true' || raw === 'on';
  };
  const color = (n: Element | null, defaultValue: string) => {
    const value = attr(kid(n, 'srgbClr'), 'val');
    if (value !== null && !/^[0-9a-f]{6}$/i.test(value)) throw new Error('放映颜色无效：' + value);
    return value ? '#' + value.toLowerCase() : defaultValue;
  };
  const laser = kids(kid(show, 'extLst'), 'ext')
    .map((n) => kid(n, 'laserClr'))
    .find(Boolean);
  return {
    mode: kid(show, 'kiosk') ? 'kiosk' : kid(show, 'browse') ? 'browse' : 'present',
    loop: bool('loop', false),
    useTimings: bool('useTimings', true),
    showAnimation: bool('showAnimation', true),
    showNarration: bool('showNarration', false),
    penColor: color(kid(show, 'penClr'), '#ff0000'),
    laserColor: color(laser ?? null, '#ff0000'),
    range: custom
      ? { custom: numAttr(custom, 'id')! }
      : range
        ? { start: numAttr(range, 'st')! - 1, end: numAttr(range, 'end')! - 1 }
        : 'all',
    customShows,
  };
}
