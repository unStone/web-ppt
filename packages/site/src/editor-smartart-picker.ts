import type { Editor } from '@web-ppt/edit-core';
import { SMART_ART_LAYOUTS, createSmartArtEditor } from '@web-ppt/edit-core/smartart';
import { layoutNames } from './editor-smartart-data';
import { setText, t } from './i18n/runtime';
import { moveLanguageControl } from './i18n/controls';

export function chooseSmartArt(editor: Editor, slideId: string, signal: AbortSignal, valid: () => boolean, openInspector: () => void) {
  if (document.querySelector('#smartArtPicker')) return;
  const api = createSmartArtEditor(editor);
  const selection = editor.selection;
  const id = selection.kind === 'elements' && selection.ids.length === 1 ? selection.ids[0] : undefined;
  const source = id ? editor.effectiveElement(id) : undefined;
  const dialog = document.createElement('dialog');
  dialog.id = 'smartArtPicker';
  dialog.setAttribute('aria-labelledby', 'smartArtTitle');
  dialog.innerHTML = `<style>
 #smartArtPicker{width:min(460px,88vw);border:1px solid #dde1eb;border-radius:16px;padding:22px;color:#1d2535;background:white}
 #smartArtPicker::backdrop{background:#0e1c344d}
 #smartArtPicker header{display:flex;justify-content:space-between;align-items:center;margin-bottom:18px}
 #smartArtPicker h2{font-size:17px;margin:0}
 #smartArtPicker section{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));margin:18px 0}
 #smartArtPicker section button{display:grid;gap:5px;place-items:center;background:#f5f7fb;border:1px solid #e1e5ed;padding:12px 6px;border-radius:8px;color:#192946;cursor:pointer}
 #smartArtPicker section button:is(:hover,:focus){border-color:#3667ca;background:#edf3ff}
 #smartArtPicker svg{height:40px;fill:#396bc9}
 #smartArtPicker footer{text-align:right}
 #smartArtPicker output{color:#ab2929}
 </style><header><h2 id="smartArtTitle"></h2></header><label><input type="checkbox"><span></span></label><section></section><output role="alert"></output><footer><button type="button"></button></footer>`;
  setText(dialog.querySelector('h2')!, '选择 SmartArt 布局');
  const convert = dialog.querySelector('input')!;
  convert.disabled = source?.kind !== 'shape' || !source.text?.paragraphs.some((p) => p.runs.some((r) => r.text.trim()));
  setText(dialog.querySelector('span')!, '转换为 SmartArt');
  const cancel = dialog.querySelector('footer button')!;
  setText(cancel, '取消');
  const { width, height } = editor.doc.meta;
  const charts = {
    list: 'M4 3h54v8H4z M4 16h54v8H4z M4 29h54v8H4z',
    process: 'M0 10h14l6 10-6 10H0l6-10z M21 10h14l6 10-6 10H21l6-10z M42 10h14l6 10-6 10H42l6-10z',
    cycle: 'M24 1h14v11H24z M46 15h14v11H46z M24 29h14v11H24z M2 15h14v11H2z',
    hierarchy: 'M21 1h20v11H21z M30 12h2v8h-2z M10 19h42v2H10z M10 20h2v8h-2z M50 20h2v8h-2z M1 28h20v11H1z M41 28h20v11H41z',
    relationship: 'M21 10h20v20H21z M2 2h14v11H2z M46 2h14v11H46z M2 27h14v11H2z M46 27h14v11H46z',
    matrix: 'M5 2h24v16H5z M33 2h24v16H33z M5 22h24v16H5z M33 22h24v16H33z',
    pyramid: 'M31 1l8 10H23z M21 14h20l8 10H13z M11 27h40l9 11H2z',
  };
  const close = () => {
    if (!dialog.isConnected) return;
    signal.removeEventListener('abort', close);
    restore();
    dialog.close();
    dialog.remove();
  };
  for (const layout of SMART_ART_LAYOUTS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.layout = layout;
    button.innerHTML = `<svg viewBox="0 0 62 40" aria-hidden="true"><path d="${charts[layout]}"/></svg><span></span>`;
    setText(button.querySelector('span')!, layoutNames[layout]);
    button.onclick = () => {
      if (!valid()) return close();
      try {
        if (convert.checked && id) api.convert(id, layout);
        else
          api.add({
            slideId,
            layout,
            rect: { x: width * 0.12, y: height * 0.16, w: width * 0.76, h: height * 0.68 },
            nodes: [1, 2, 3, 4].map((i) => ({
              id: String(i),
              text: t('新节点') + ' ' + i,
              parentId: layout === 'hierarchy' && i > 1 ? '1' : null,
            })),
          });
        close();
        openInspector();
      } catch (error) {
        setText(dialog.querySelector('output')!, 'SmartArt 修改失败：{detail}', {
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    };
    dialog.querySelector('section')!.append(button);
  }
  document.body.append(dialog);
  const restore = moveLanguageControl(dialog.querySelector('header')!);
  cancel.addEventListener('click', close);
  signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  dialog.showModal();
}
