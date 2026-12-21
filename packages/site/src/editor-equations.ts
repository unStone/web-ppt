import type { Editor } from '@web-ppt/edit-core';
import {
  createEquationEditor,
  formatEquation,
  parseEquation,
  EquationError,
  mathRuns,
  type EquationFormat,
} from '@web-ppt/edit-core/equations';
import { setText, t } from './i18n/runtime';
import { moveLanguageControl } from './i18n/controls';

async function png(svg: string) {
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-unavailable');
  ctx.drawImage(image, 0, 0);
  const uri = canvas.toDataURL('image/png');
  return Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (char) => char.charCodeAt(0));
}
export function equationPanel(editor: Editor, slideId: string, signal: AbortSignal, valid: () => boolean) {
  if (document.querySelector('#equationDialog')) return;
  const selection = editor.selection;
  const id =
    selection.kind === 'elements' && selection.ids.length === 1
      ? selection.ids[0]
      : selection.kind === 'text' && !selection.cell
        ? selection.id
        : undefined;
  const element = id ? editor.effectiveElement(id) : undefined;
  const text = element?.kind === 'shape' ? element.text : null;
  const formulas = text ? mathRuns(text) : [];
  const dialog = document.createElement('dialog');
  dialog.id = 'equationDialog';
  dialog.setAttribute('aria-labelledby', 'eqTitle');
  dialog.innerHTML = `<style>
 #equationDialog{width:min(580px,90vw);padding:22px;border:0;border-radius:16px;color:#1d2938}
 #equationDialog::backdrop{background:#1a283d66}
 #equationDialog :is(header,footer,section){display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
 #equationDialog header{justify-content:space-between}
 #equationDialog h2{font-size:18px;margin:0}
 #equationDialog :is(button,select){background:#fff;border:1px solid #d5ddeb;border-radius:6px;padding:6px 9px;cursor:pointer}
 #equationDialog :is(button,select):hover{background:#f0f5ff}
 #equationDialog textarea{display:block;box-sizing:border-box;width:100%;border:1px solid #b9c8df;padding:14px;border-radius:9px;margin:12px 0;font:17px/1.5 monospace}
 #equationDialog footer{justify-content:end;margin:0}
 #equationDialog footer button:last-child{background:#c64616;color:white}
 #equationDialog output{color:#aa320d;margin-right:auto;font-size:13px;overflow-wrap:anywhere}
 </style><header><h2 id="eqTitle"></h2></header><section><select name="destination"></select><select name="format"><option value="unicode">UnicodeMath</option><option value="latex">LaTeX</option></select></section><section data-structures></section><section data-symbols></section><textarea rows="4"></textarea><footer><output role="alert"></output><button type="button"></button><button type="button" data-apply></button></footer>`;
  setText(dialog.querySelector('h2')!, '公式');
  const destination = dialog.querySelector<HTMLSelectElement>('[name=destination]')!,
    format = dialog.querySelector<HTMLSelectElement>('[name=format]')!,
    input = dialog.querySelector('textarea')!,
    error = dialog.querySelector('output')!,
    cancel = dialog.querySelector('button')!,
    apply = dialog.querySelector<HTMLButtonElement>('[data-apply]')!;
  destination.add(new Option(t('独立公式框'), 'box'));
  if (text) destination.add(new Option(t('行内插入'), 'inline'));
  for (const i of formulas.keys()) destination.add(new Option(t('替换公式 {index}', { index: i + 1 }), String(i)));
  destination.value = formulas.length ? '0' : text ? 'inline' : 'box';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    restore();
    dialog.close();
    dialog.remove();
  };
  const api = createEquationEditor(editor, async (svg) => {
    const bytes = await png(svg);
    if (closed || !valid()) throw new DOMException('cancelled', 'AbortError');
    return bytes;
  });
  const report = (err: unknown) => {
    if (closed) return;
    if (err instanceof EquationError) {
      setText(error, err.reason === 'invalid-equation' ? '公式第 {position} 个字符有误' : '公式结构无法无损转换（位置 {position}）', {
        position: err.offset + 1,
      });
      input.focus();
      input.setSelectionRange(err.offset, err.offset + 1);
    } else setText(error, '对象操作失败：{detail}', { detail: err instanceof Error ? err.message : String(err) });
  };
  const structures = [
    ['分式', '(a)/(b)', '\\frac{a}{b}'],
    ['根式', '√(x)', '\\sqrt{x}'],
    ['上下标', 'x_(i)^(2)', 'x_{i}^{2}'],
    ['求和', '∑_(i=1)^(n)▒(x_i)', '\\sum_{i=1}^{n}{x_i}'],
    ['矩阵', '■(a&b@c&d)', '\\begin{matrix}a&b\\\\c&d\\end{matrix}'],
  ] as const;
  const insert = (value: string) => {
    input.setRangeText(value, input.selectionStart, input.selectionEnd, 'end');
    input.focus();
  };
  for (const [name, unicode, latex] of structures) {
    const b = document.createElement('button');
    b.type = 'button';
    setText(b, name);
    b.onclick = () => insert(format.value === 'latex' ? latex : unicode);
    dialog.querySelector('[data-structures]')!.append(b);
  }
  for (const symbol of ['α', 'β', 'γ', 'π', 'θ', 'Δ', '∞', '±', '×', '÷', '≤', '≥', '≠', '≈', '→', '∈']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = symbol;
    b.onclick = () => insert(symbol);
    dialog.querySelector('[data-symbols]')!.append(b);
  }
  const load = () => {
    error.textContent = '';
    input.value = '';
    input.readOnly = false;
    apply.disabled = false;
    const f = formulas[Number(destination.value)];
    setText(apply, f ? '更新公式' : '插入公式');
    if (!f) return;
    try {
      input.value = formatEquation(f.math, format.value as EquationFormat);
    } catch (err) {
      input.readOnly = true;
      apply.disabled = true;
      report(err);
    }
  };
  let previous: EquationFormat = 'unicode';
  format.onchange = () => {
    try {
      const next = format.value as EquationFormat;
      if (input.value) input.value = formatEquation(parseEquation(input.value, previous), next);
      previous = next;
      error.textContent = '';
    } catch (err) {
      format.value = previous;
      report(err);
    }
  };
  destination.onchange = load;
  load();
  setText(cancel, '取消');
  cancel.onclick = close;
  apply.onclick = async () => {
    if (!valid()) return close();
    apply.disabled = true;
    const src = input.value,
      mode = format.value as EquationFormat;
    try {
      const existing = formulas[Number(destination.value)];
      if (existing && id) await api.replace(id, existing.p, existing.r, src, mode);
      else if (destination.value === 'inline' && id && text) {
        const p = text.paragraphs.length - 1,
          r = Math.max(0, text.paragraphs[p].runs.length - 1),
          run = text.paragraphs[p].runs[r];
        await api.insert(
          id,
          selection.kind === 'text' ? selection.focus : { p, r, off: run?.math ? 1 : (run?.text.length ?? 0) },
          src,
          mode,
        );
      } else {
        const { width, height } = editor.doc.meta;
        await api.add(slideId, src, mode, { x: width * 0.2, y: height * 0.38, w: width * 0.6, h: height * 0.24 });
      }
      close();
    } catch (err) {
      report(err);
      apply.disabled = false;
    }
  };
  document.body.append(dialog);
  const restore = moveLanguageControl(dialog.querySelector('header')!);
  signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  dialog.showModal();
  input.focus();
}
