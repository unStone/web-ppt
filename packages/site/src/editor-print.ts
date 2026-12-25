import { layoutPrintPages, readPrintMasters, type PrintLayoutOptions } from '@web-ppt/core/print';
import { presentationToPdf } from '@web-ppt/core/pdf';
import { presentationToPrintableHtml, renderSlideToSvg, type Presentation } from '@web-ppt/core';
import type { DocumentFontService } from './editor-document-fonts';
import { exportVectorPdf, vectorPdfFailure, vectorPdfNotices } from './editor-vector-pdf';
import { setText, setMessage, setAttributeText } from './i18n/runtime';
import { download } from './download';
import { moveLanguageControl } from './i18n/controls';

export function printPanel(
  pres: Presentation,
  name: string,
  parts: Readonly<Record<string, Uint8Array>> | undefined,
  lifetime: AbortSignal | undefined,
  fonts: DocumentFontService | undefined,
): Promise<void> {
  if (lifetime?.aborted) return Promise.resolve();
  const masters = readPrintMasters(parts);
  const families = fonts?.activeFaces().map((face) => face.family);
  const dialog = document.createElement('dialog');
  dialog.id = 'printPanel';
  dialog.setAttribute('aria-labelledby', 'printTitle');
  dialog.innerHTML = `<style>
 #printPanel{width:min(920px,94vw);border:0;border-radius:16px;padding:20px;color:#152844;max-height:92vh}
 #printPanel::backdrop{background:#111b2b70}
 #printPanel header,#printPanel footer,#printPanel nav{display:flex;align-items:center;gap:8px;justify-content:space-between;flex-wrap:wrap}
 #printPanel h2{margin:0;font-size:17px}
 #printPanel section{display:grid;grid-template-columns:minmax(210px,34%) 1fr;gap:24px;margin:16px 0}
 #printPanel label{font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:12px;margin:9px 0}
 #printPanel :is(select,input,button){font:inherit;background:white;border:1px solid #d2dcea;border-radius:7px;padding:6px 9px;max-width:65%;cursor:pointer}
 #printPanel :is(input[type=number]){width:85px}
 #printPanel figure{height:54vh;margin:0;background:#e6ebf2;padding:12px;display:grid;place-items:center}
 #printPanel figure>svg{height:100%;width:100%;max-height:calc(54vh - 24px)}
 #printPanel nav{margin-top:10px}
 #printPanel button[type=submit]{background:#ba451a;color:white}
 #printPanel output{flex:1;font-size:13px;max-height:6em;overflow:auto}
 @media(max-width:650px){#printPanel section{grid-template-columns:auto}#printPanel figure{height:34vh}#printPanel figure>svg{max-height:calc(34vh - 24px)}}
 </style><header><h2 id="printTitle"></h2></header><form toolname="ppt_print_dialog" tooldescription="Configure print layout, handout grid, paper size, orientation, color mode, page range, and output format for the current presentation."><section><div data-settings></div><div><figure></figure><nav><button type="button">‹</button><span></span><button type="button">›</button></nav></div></section><footer><output role="status"></output><button type="button"></button><button type="submit"></button></footer></form>`;
  setText(dialog.querySelector('h2')!, '打印与预览');
  const form = dialog.querySelector('form')!,
    settings = dialog.querySelector('[data-settings]')!,
    status = dialog.querySelector('output')!,
    figure = dialog.querySelector('figure')!;
  const submit = dialog.querySelector<HTMLButtonElement>('[type=submit]')!,
    cancel = dialog.querySelector<HTMLButtonElement>('footer button')!;
  setText(cancel, '关闭');
  type Label = Exclude<import('./i18n/messages').Message, `${string}{${string}`>;
  const PARAM_DESCRIPTIONS: Record<string, string> = {
    mode: 'Print content mode: handout, slide, notes, or outline.',
    count: 'Slides per page when printing handouts (1, 2, 3, 4, 6, or 9).',
    order: 'Handout slide ordering: horizontal or vertical.',
    paper: 'Paper size: a4, a3, or letter.',
    orientation: 'Page orientation: portrait or landscape.',
    color: 'Print color mode: color, gray, or bw.',
    first: '1-based starting slide number.',
    last: '1-based ending slide number.',
    frame: 'Draw a border frame around each printed slide.',
    skipHidden: 'Skip hidden slides when laying out print pages.',
    output: 'Output target: print (browser dialog), html (printable HTML), pdf (image PDF), or vector (searchable PDF).',
  };
  function field<T extends HTMLSelectElement | HTMLInputElement>(key: string, label: Label, control: T) {
    const parent = document.createElement('label'),
      text = document.createElement('span');
    setText(text, label);
    control.name = key;
    if (PARAM_DESCRIPTIONS[key]) control.setAttribute('toolparamdescription', PARAM_DESCRIPTIONS[key]);
    parent.append(text, control);
    settings.append(parent);
    return control;
  }
  function select(key: string, title: Label, items: Record<string, Label>) {
    const control = field(key, title, document.createElement('select'));
    for (const [value, label] of Object.entries(items)) {
      const option = document.createElement('option');
      option.value = value;
      setText(option, label);
      control.add(option);
    }
    return control;
  }
  function input(key: string, label: Label, value: boolean | number) {
    const control = field(key, label, document.createElement('input'));
    if (typeof value === 'boolean') {
      control.type = 'checkbox';
      control.checked = value;
    } else {
      control.type = 'number';
      control.min = '1';
      control.max = String(pres.slides.length);
      control.value = String(value);
    }
    return control;
  }
  const mode = select('mode', '打印内容', { handout: '讲义', slide: '整页幻灯片', notes: '备注页', outline: '大纲' });
  const count = select('count', '每页张数', {});
  for (const n of [1, 2, 3, 4, 6, 9]) count.add(new Option(String(n), String(n)));
  count.value = '6';
  const order = select('order', '排列顺序', { horizontal: '先横后纵', vertical: '先纵后横' });
  const paper = select('paper', '纸张', {});
  for (const k of ['A4', 'A3', 'Letter']) paper.add(new Option(k, k.toLowerCase()));
  const orientation = select('orientation', '纸张方向', { portrait: '纵向页面', landscape: '横向页面' });
  const color = select('color', '打印颜色', { color: '彩色打印', gray: '灰度打印', bw: '黑白打印' });
  const first = input('first', '起始页', 1),
    last = input('last', '结束页', pres.slides.length);
  const frame = input('frame', '幻灯片加框', false),
    skip = input('skipHidden', '跳过隐藏页', true);
  const output = select('output', '输出格式', {
    print: '浏览器打印',
    html: '打印 HTML',
    pdf: 'PDF（图片页面）',
    vector: 'PDF（可搜索文字）',
  });
  let pages: Presentation | undefined,
    index = 0,
    task: AbortController | undefined;
  const [prev, next] = dialog.querySelectorAll<HTMLButtonElement>('nav button');
  setAttributeText(prev, 'aria-label', '上一张打印预览');
  setAttributeText(next, 'aria-label', '下一张打印预览');
  function preview() {
    if (!pages) return;
    index = Math.max(0, Math.min(pages.slides.length - 1, index));
    figure.innerHTML = renderSlideToSvg(pages, pages.slides[index], { textMode: 'svg' });
    prev.disabled = !index;
    next.disabled = index === pages.slides.length - 1;
    dialog.querySelector('nav span')!.textContent = index + 1 + ' / ' + pages.slides.length;
  }
  function sync() {
    setText(submit, output.value === 'print' ? '打印' : output.value === 'html' ? '下载 HTML' : '下载 PDF');
    count.disabled = order.disabled = mode.value !== 'handout';
    frame.disabled = mode.value === 'outline';
    try {
      const opts = {
        mode: mode.value,
        count: Number(count.value),
        order: order.value,
        orientation: orientation.value,
        color: color.value,
        paper: paper.value,
        range: [first.valueAsNumber, last.valueAsNumber],
        frame: frame.checked,
        skipHidden: skip.checked,
        masters,
      } as PrintLayoutOptions;
      pages = layoutPrintPages(pres, { ...opts, fonts: families?.length ? families : undefined });
      index = 0;
      preview();
      setMessage(status, '');
      submit.disabled = false;
    } catch (error) {
      pages = undefined;
      figure.replaceChildren();
      submit.disabled = true;
      prev.disabled = next.disabled = true;
      dialog.querySelector('nav span')!.textContent = '';
      if (error instanceof Error && ['invalid-print-range', 'empty-print-range'].includes(error.message))
        setText(status, '无法排版，请检查页码和隐藏页设置');
      else setText(status, '导出失败：{detail}', { detail: error instanceof Error ? error.message : String(error) });
    }
  }
  prev.onclick = () => {
    index--;
    preview();
  };
  next.onclick = () => {
    index++;
    preview();
  };
  form.onchange = sync;
  document.body.append(dialog);
  const restore = moveLanguageControl(dialog.querySelector('header')!);
  return new Promise<void>((resolve) => {
    const close = () => {
      if (task) {
        task.abort();
        return;
      }
      if (!dialog.isConnected) return;
      lifetime?.removeEventListener('abort', close);
      restore();
      dialog.close();
      dialog.remove();
      resolve();
    };
    dialog.oncancel = (e) => {
      e.preventDefault();
      close();
    };
    cancel.onclick = close;
    lifetime?.addEventListener('abort', close, { once: true });
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!pages || task) return;
      const current = pages;
      task = new AbortController();
      const { signal } = task;
      const busy = [...form.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,select,button')].filter(
        (c) => c !== cancel && !c.disabled,
      );
      busy.forEach((c) => (c.disabled = true));
      setText(cancel, '取消');
      setText(status, '正在导出…');
      const base = name.replace(/\.(pptx|ppt)$/i, '') + '-' + mode.value;
      const options = {
        signal,
        title: name,
        onProgress: ({ completed, total }: { completed: number; total: number }) =>
          setText(status, '正在导出页面 {completed} / {total}…', { completed, total }),
      };
      try {
        if (output.value === 'html' || output.value === 'print') {
          const html = await presentationToPrintableHtml(current);
          signal.throwIfAborted();
          if (output.value === 'html') download(new Blob([html], { type: 'text/html' }), base + '.html');
          else {
            const frame = document.createElement('iframe');
            frame.style.cssText = 'position:fixed;left:-10000px;width:1px;height:1px;border:0';
            frame.sandbox.add('allow-modals', 'allow-same-origin');
            try {
              await new Promise<void>((ok, no) => {
                frame.onload = () => ok();
                frame.onerror = () => no(new Error('print-frame-load'));
                signal.addEventListener('abort', () => no(signal.reason), { once: true });
                frame.srcdoc = html;
                dialog.append(frame);
              });
              signal.throwIfAborted();
              frame.contentWindow!.print();
            } finally {
              frame.remove();
            }
          }
          setText(status, '打印文档已生成');
        } else {
          const result = output.value === 'vector' ? await exportVectorPdf(current, fonts, options) : undefined;
          const blob = result?.blob ?? (await presentationToPdf(current, options));
          signal.throwIfAborted();
          download(blob, base + '.pdf');
          setText(status, 'PDF 已导出');
          if (result)
            for (const notice of vectorPdfNotices(current, result.issues)) {
              const row = document.createElement('div');
              setMessage(row, notice);
              status.append(row);
            }
        }
      } catch (error) {
        if (signal.aborted) setText(status, '导出已取消');
        else if (output.value === 'vector') setMessage(status, vectorPdfFailure(current, error));
        else setText(status, '导出失败：{detail}', { detail: error instanceof Error ? error.message : String(error) });
      } finally {
        task = undefined;
        busy.forEach((c) => (c.disabled = false));
        setText(cancel, '关闭');
        if (lifetime?.aborted) close();
      }
    };
    sync();
    dialog.showModal();
  });
}
