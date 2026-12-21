import type { EditorSession } from '@web-ppt/editor';
import { querySelectionPane } from '@web-ppt/edit-core';
import { displayName } from './editor-pane-labels';
import type { MergeOperation, ShapeMerger } from '@web-ppt/edit-core/merge';
import { message, type SiteNotice } from './i18n/message';
import { setText, setMessage } from './i18n/runtime';

interface MergeContext {
  view: { slideId: string } | null;
  session: EditorSession | null;
  writable: boolean;
  requestSignal?: AbortSignal;
}
export function bindMergeTools(element: HTMLElement, context: () => MergeContext, notice: SiteNotice, signal: AbortSignal) {
  const section = element.querySelector<HTMLElement>('#mergeInspector')!;
  const primary = section.querySelector('select')!,
    help = section.querySelector('output')!;
  const buttons = [...section.querySelectorAll('button')];
  let engine: ShapeMerger | undefined,
    loading = false,
    generation = 0,
    selected: string[] = [],
    owner: EditorSession | null = null;
  function sync() {
    const { session, writable, view } = context(),
      selection = session?.editor.selection;
    const ids = selection?.kind === 'elements' ? [...selection.ids] : [];
    if (owner !== session || ids.join('\n') !== selected.join('\n')) {
      const prior = owner === session ? primary.value : '';
      owner = session;
      selected = ids;
      generation++;
      const pane = session && view && ids.length ? querySelectionPane(session.editor.doc, view.slideId) : [];
      primary.replaceChildren(
        ...ids.map((id) => {
          const position = pane.findIndex((item) => item.id === id);
          const option = new Option('', id);
          setMessage(option, position < 0 ? id : displayName(pane[position], session!.editor.doc.elements[id], position + 1));
          return option;
        }),
      );
      if (ids.includes(prior)) primary.value = prior;
    }
    section.hidden = ids.length < 2;
    if (section.hidden) for (const button of buttons) button.disabled = true;
    if (section.hidden) return false;
    const records = ids.map((id) => session!.editor.doc.elements[id]);
    const invalid =
      !writable
      || records.some(
        (r) =>
          !r
          || r.meta.locked
          || r.meta.moveLocked
          || r.meta.ph
          || r.meta.editable !== 'full'
          || r.parent !== records[0].parent
          || (r.src.kind !== 'image' && r.src.kind !== 'shape')
          || (r.src.kind === 'image' && !!r.src.media),
      );
    primary.disabled = invalid || loading;
    for (const button of buttons) button.disabled = primary.disabled;
    setText(
      help,
      invalid ? '请选择同一层级且未锁定的形状或图片' : loading ? '正在计算形状…' : '保留首选对象的样式和文字，剪除时从它减去其他对象',
    );
    return true;
  }
  for (const button of buttons)
    button.addEventListener(
      'click',
      async () => {
        const { session, writable, requestSignal } = context();
        if (!session || !writable || loading || button.disabled || signal.aborted) return;
        const attempt = generation,
          first = primary.value;
        const ids = [first, ...selected.filter((id) => id !== first)];
        let stale = false;
        const unsubscribe = session.editor.subscribe(() => {
          stale = true;
        });
        loading = true;
        sync();
        try {
          if (!engine) engine = await (await import('@web-ppt/edit-core/merge')).createShapeMerger();
          if (signal.aborted || requestSignal?.aborted || session.disposed || context().session !== session) return;
          if (!context().writable || attempt !== generation || stale) {
            notice(message('选区或文稿已变化，请重新合并'));
            return;
          }
          const results = engine.apply(session.editor, ids, button.dataset.merge as MergeOperation);
          notice(message('已合并为 {count} 个对象', { count: results.length }), 'success');
        } catch (error) {
          if (signal.aborted || session.disposed || context().session !== session) return;
          const detail = error instanceof Error ? error.message : String(error);
          const value = detail === 'merge-empty' ? message('结果为空，已保留原对象') : message('合并形状失败：{detail}', { detail });
          setMessage(help, value);
          notice(value, 'error');
        } finally {
          unsubscribe();
          loading = false;
          if (!signal.aborted) sync();
        }
      },
      { signal },
    );
  return {
    sync,
    reset() {
      owner = null;
      generation++;
      selected = [];
      section.hidden = true;
      primary.replaceChildren();
    },
  };
}
