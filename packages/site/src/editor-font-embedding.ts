import type { EditorSession } from '@web-ppt/editor';
import { createFontEmbeddingEditor } from '@web-ppt/edit-core/font-embedding';
import { createFontProvider } from '@web-ppt/fonts/glyphs';
import { setText, setMessage } from './i18n/runtime';
import { message } from './i18n/message';
import { fontProblemMessage } from './editor-font-labels';

export function setupFontEmbedding(
  session: EditorSession,
  dialog: HTMLDialogElement,
  signal: AbortSignal,
  run: (task: () => Promise<void>) => Promise<void>,
) {
  const api = createFontEmbeddingEditor(session.editor);
  const get = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#' + id)!;
  const embed = get<HTMLInputElement>('embedFont'),
    subset = get<HTMLInputElement>('embedSubset');
  const status = get('fontStatus'),
    details = get('fontLicense'),
    list = get('fontEmbeddingList');
  const writable = !session.editor.doc.meta.readonly && session.editor.doc.meta.source === 'pptx';
  const file = get<HTMLInputElement>('fontFile');
  const permission = (type: number) => (type & 4 ? message('仅预览与打印') : type & 8 ? message('允许编辑') : message('允许安装'));
  const slot = (bold: boolean, italic: boolean) =>
    bold ? (italic ? message('粗斜体字形') : message('粗体字形')) : italic ? message('斜体字形') : message('常规字形');
  function refresh() {
    list.replaceChildren();
    for (const face of api.list()) {
      const row = document.createElement('li');
      const label = document.createElement('span');
      setText(label, '{family} · {license} · {extent}', {
        family: face.family,
        license: permission(face.fsType),
        extent: face.subset ? message('已用字符') : message('完整字体'),
      });
      row.append(label);
      for (const style of face.styles) {
        const part = document.createElement('small');
        setMessage(part, slot(style.bold, style.italic));
        row.append(part);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button';
      remove.disabled = !writable;
      setText(remove, '移除嵌入');
      remove.onclick = () =>
        void run(async () => {
          api.remove(face.hash);
          refresh();
          setText(status, '已移除嵌入字体，保存后生效');
        });
      row.append(remove);
      list.append(row);
    }
    list.hidden = !list.childElementCount;
  }
  function sync() {
    embed.disabled = !writable;
    subset.disabled = !embed.checked;
    setText(get('applyFontFile'), embed.checked ? '嵌入文稿' : '加载并应用字体');
  }
  embed.addEventListener('change', sync, { signal });
  async function inspect(bytes: Uint8Array) {
    const provider = createFontProvider();
    try {
      const result = await provider.register({ id: 'local', origin: 'explicit', bytes }, { purpose: 'view-print', signal });
      if (!result.ok) return result;
      const info = result.value;
      if (!signal.aborted)
        setText(details, '{family} · {style} · {license} · {subset}', {
          family: info.family,
          style: slot(info.weight >= 600, info.italic),
          license: permission(info.fsType),
          subset: info.embedding.subsetAllowed ? message('允许子集化') : message('需要完整字体'),
        });
      return result;
    } finally {
      provider.dispose();
    }
  }
  file.addEventListener(
    'change',
    () => {
      const selected = file.files?.[0];
      setMessage(details, '');
      if (!selected?.size || selected.size > 32 * 1024 * 1024) return;
      void run(async () => {
        const bytes = new Uint8Array(await selected.arrayBuffer());
        if (signal.aborted || file.files?.[0] !== selected) return;
        const result = await inspect(bytes);
        if (signal.aborted) return;
        if (!result.ok) setMessage(details, fontProblemMessage(result.reason));
        setMessage(status, '');
      });
    },
    { signal },
  );
  sync();
  return {
    refresh,
    sync,
    async embed(bytes: Uint8Array, family: string) {
      const inspected = await inspect(bytes);
      if (signal.aborted) return;
      if (!inspected.ok) {
        setMessage(status, '');
        setMessage(get('fontError'), fontProblemMessage(inspected.reason));
        return;
      }
      const info = inspected.value;
      if (subset.checked && !info.embedding.subsetAllowed) {
        setMessage(status, '');
        setMessage(get('fontError'), fontProblemMessage('subset-not-permitted'));
        return;
      }
      const subsetter = subset.checked ? await (await import('./export-fonts')).subsetter() : undefined;
      signal.throwIfAborted();
      try {
        await api.embed(
          { family: family || info.family, bytes, mime: 'font/ttf', styles: [{ bold: info.weight >= 600, italic: info.italic }] },
          subsetter,
          signal,
        );
      } catch (error) {
        if (signal.aborted) return;
        const detail = error instanceof Error ? error.message : String(error);
        setMessage(status, '');
        if (detail === 'font-not-used') setText(get('fontError'), '文稿未使用该字体，请检查家族名或嵌入完整字体');
        else if (detail.endsWith('-conflict')) setText(get('fontError'), '已有字体占用此样式，请先移除原嵌入');
        else throw error;
        return;
      }
      if (signal.aborted) return;
      refresh();
      setText(status, '已登记嵌入字体，保存后生效');
      return info;
    },
  };
}
