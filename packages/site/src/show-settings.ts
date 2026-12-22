import type { Editor } from '@web-ppt/edit-core';
import type { ShowSettings } from '@web-ppt/core';
import { createShowEditor } from '@web-ppt/edit-core/show';
import { setText, t } from './i18n/runtime';
import { moveLanguageControl } from './i18n/controls';
import type { SiteNotice } from './i18n/message';
import { runPresentation } from './show-stage';
import type { EditorSession } from '@web-ppt/editor';

export function showSettings(session: EditorSession, current: string, signal: AbortSignal, valid: () => boolean, notice: SiteNotice) {
  if (document.querySelector('#showSettings,#showStage')) return;
  const editor: Editor = session.editor,
    api = createShowEditor(editor);
  const options = api.query(),
    count = editor.doc.slideOrder.length;
  const dialog = document.createElement('dialog');
  dialog.id = 'showSettings';
  dialog.innerHTML = `<style>
 #showSettings{width:min(610px,92vw);padding:22px;border:0;border-radius:14px;color:#172843}
 #showSettings::backdrop{background:#10172a66}
 #showSettings header,#showSettings section,#showSettings footer{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
 #showSettings header{justify-content:space-between}
 #showSettings h2{font-size:18px;margin:0}
 #showSettings section label{font-size:13px;display:flex;gap:6px;align-items:center}
 #showSettings button,#showSettings select,#showSettings input:not([type=checkbox]){padding:7px;border-radius:6px;background:white;color:#1b304a;border:1px solid #d4dfed}
 #showSettings input[type=number]{width:70px}
 #showSettings button{cursor:pointer}
 #showSettings input[type=color]{padding:0!important}
 #showSettings button:hover{border-color:#c1410c}
 #showSettings [data-launch=presenter]{background:#bd3a0e;color:white}
 #showSettings output{color:#a32420;font-size:13px}
 </style><header><h2></h2></header><section data-options></section><section data-range></section><section data-custom></section><section data-ink></section><footer></footer><output role="alert"></output>`;
  setText(dialog.querySelector('h2')!, '设置放映');
  const section = (key: string) => dialog.querySelector<HTMLElement>('[data-' + key + ']')!;
  const controls = section('options'),
    scope = section('range'),
    custom = section('custom'),
    ink = section('ink'),
    footer = dialog.querySelector('footer')!,
    output = dialog.querySelector('output')!;
  const mode = document.createElement('select');
  mode.name = 'mode';
  for (const [value, label] of [
    ['present', '演讲者放映'],
    ['browse', '窗口放映'],
    ['kiosk', '展台放映'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = value;
    setText(opt, label);
    mode.add(opt);
  }
  mode.value = options.mode;
  controls.append(mode);
  function field(
    root: HTMLElement,
    key: string,
    label:
      | '循环放映'
      | '使用计时'
      | '播放元素动画'
      | '播放旁白'
      | '起始页'
      | '结束页'
      | '画笔颜色'
      | '激光颜色'
      | '放映名称'
      | '页序（逗号分隔）',
    value: boolean | number | string,
    type: string,
  ) {
    const l = document.createElement('label'),
      span = document.createElement('span'),
      input = document.createElement('input');
    input.type = type;
    input.name = key;
    setText(span, label);
    if (typeof value === 'boolean') input.checked = value;
    else input.value = String(value);
    if (type === 'number') {
      input.min = '1';
      input.max = String(count);
    }
    l.append(span, input);
    root.append(l);
    return input;
  }
  const loop = field(controls, 'loop', '循环放映', options.loop, 'checkbox');
  const timers = field(controls, 'timers', '使用计时', options.useTimings, 'checkbox');
  const animations = field(controls, 'animation', '播放元素动画', options.showAnimation, 'checkbox');
  const narration = field(controls, 'narration', '播放旁白', options.showNarration, 'checkbox');
  const range = document.createElement('select');
  range.name = 'range';
  scope.append(range);
  const first = field(
    scope,
    'first',
    '起始页',
    options.range !== 'all' && 'start' in options.range ? options.range.start + 1 : 1,
    'number',
  );
  const last = field(scope, 'last', '结束页', options.range !== 'all' && 'end' in options.range ? options.range.end + 1 : count, 'number');
  const pen = field(ink, 'pen', '画笔颜色', options.penColor, 'color');
  const laser = field(ink, 'laser', '激光颜色', options.laserColor, 'color');
  const name = field(custom, 'name', '放映名称', '', 'text'),
    pages = field(custom, 'pages', '页序（逗号分隔）', '', 'text');
  const shows = structuredClone(options.customShows);
  function list(key: string) {
    range.replaceChildren(new Option(t('全部幻灯片'), 'all'), new Option(t('指定范围'), 'range'));
    for (const show of shows) range.add(new Option(show.name, String(show.id)));
    range.value = key;
    select();
  }
  function select() {
    const show = shows.find((s) => String(s.id) === range.value);
    name.value = show?.name ?? '';
    pages.value = show?.pages.map((n) => n + 1).join(',') ?? '';
    first.disabled = last.disabled = range.value !== 'range';
  }
  range.onchange = select;
  list(options.range === 'all' ? 'all' : 'custom' in options.range ? String(options.range.custom) : 'range');
  const close = () => {
    if (!dialog.isConnected) return;
    signal.removeEventListener('abort', close);
    restore();
    dialog.close();
    dialog.remove();
  };
  function button(
    host: HTMLElement,
    key: string,
    label:
      | '添加自定义放映'
      | '修改自定义放映'
      | '移除自定义放映'
      | '保存设置'
      | '开始放映'
      | '演讲者视图'
      | '排练计时'
      | '绘图工具'
      | '取消',
    action: () => void,
  ) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.launch = key;
    setText(b, label);
    b.onclick = () => {
      if (!valid()) return close();
      try {
        output.textContent = '';
        action();
      } catch (err) {
        setText(output, '对象操作失败：{detail}', { detail: err instanceof Error ? err.message : String(err) });
      }
    };
    host.append(b);
  }
  const saveList = (add: boolean) => {
    const id = add ? shows.length : Number(range.value);
    const show = { id, name: name.value.trim(), pages: pages.value.split(/[,，]/).map((n) => Number(n.trim()) - 1) };
    if (
      !Number.isInteger(id)
      || !show.name
      || shows.some((s) => s.id !== id && s.name === show.name)
      || show.pages.some((n) => !Number.isInteger(n) || n < 0 || n >= count)
    )
      throw new Error(t('自定义放映名称或页序无效'));
    if (add) shows.push(show);
    else shows[shows.findIndex((s) => s.id === id)] = show;
    list(String(id));
  };
  button(custom, 'add', '添加自定义放映', () => saveList(true));
  button(custom, 'update', '修改自定义放映', () => saveList(false));
  button(custom, 'remove', '移除自定义放映', () => {
    const index = shows.findIndex((s) => String(s.id) === range.value);
    if (index >= 0) {
      shows.splice(index, 1);
      shows.forEach((show, id) => {
        show.id = id;
      });
      list('all');
    }
  });
  function read(): ShowSettings {
    return {
      mode: mode.value as ShowSettings['mode'],
      loop: loop.checked,
      useTimings: timers.checked,
      showAnimation: animations.checked,
      showNarration: narration.checked,
      penColor: pen.value,
      laserColor: laser.value,
      customShows: shows,
      range:
        range.value === 'all'
          ? 'all'
          : range.value === 'range'
            ? { start: first.valueAsNumber - 1, end: last.valueAsNumber - 1 }
            : { custom: Number(range.value) },
    };
  }
  button(footer, 'cancel', '取消', close);
  button(footer, 'save', '保存设置', () => {
    api.set(read());
    close();
  });
  for (const [key, label] of [
    ['draw', '绘图工具'],
    ['rehearse', '排练计时'],
    ['play', '开始放映'],
    ['presenter', '演讲者视图'],
  ] as const) {
    button(footer, key, label, () => {
      const show = read();
      if (JSON.stringify(show) !== JSON.stringify(options)) api.set(show);
      close();
      runPresentation(session, current, key, signal, notice);
    });
  }
  document.body.append(dialog);
  const restore = moveLanguageControl(dialog.querySelector('header')!);
  signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  dialog.showModal();
}
