import type { ShowSettings } from '@web-ppt/core';
import type { EditDoc } from '../types';

/** OOXML 按页关系指定自定义放映，重复项需要各自保留。 */
export function projectedShow(doc: EditDoc): ShowSettings | undefined {
  const raw = (doc.extensions?.show as { settings?: string } | undefined)?.settings;
  const source = raw ? (JSON.parse(raw) as { options: ShowSettings; order: string[] }) : doc.meta.sourceShow;
  if (!source) return undefined;
  const { options, order } = source;
  const map = new Map(doc.slideOrder.map((id, i) => [id, i]));
  // 读者会把 showPr 的 id 当成目录下标；先根据来源身份找到条目，再统一按输出顺序编号。
  const index = new Map<number, number>();
  const customShows = options.customShows.map((show, id) => {
    if (index.has(show.id)) throw new Error('自定义放映身份重复');
    index.set(show.id, id);
    return { ...show, id, pages: show.pages.flatMap((i) => map.get(order[i]) ?? []) };
  });
  const { range } = options;
  if (range !== 'all' && 'custom' in range) {
    const custom = index.get(range.custom);
    if (custom === undefined) throw new Error('引用的自定义放映不存在');
    return { ...options, customShows, range: { custom } };
  }
  return { ...options, customShows };
}
