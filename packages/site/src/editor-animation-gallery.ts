import type { Editor } from '@web-ppt/edit-core';
import { createAnimationEditor, animationPresets, type GalleryStep, type GalleryEffect } from '@web-ppt/edit-core/animations';
import type { Message } from './i18n/messages';
import { setText, t } from './i18n/runtime';
import { moveLanguageControl } from './i18n/controls';
import { effects, optionLabels } from './gallery-labels';
import { motionEditor } from './editor-motion-path';
import { message, type SiteNotice } from './i18n/message';

type Label = Exclude<Message, `${string}{${string}`>;
function startPainter(
  editor: Editor,
  slide: string,
  source: string,
  continuous: boolean,
  signal: AbortSignal,
  valid: () => boolean,
  notice: SiteNotice,
) {
  const api = createAnimationEditor(editor);
  if (!api.query(slide).some((s) => s.target === source)) throw new Error(t('当前没有动画'));
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
    unsubscribe();
    signal.removeEventListener('abort', stop);
  };
  let applying = false;
  const unsubscribe = editor.subscribe(() => {
    if (!valid()) return stop();
    if (applying) return;
    const selection = editor.selection;
    if (selection.kind !== 'elements' || selection.ids.length !== 1 || selection.ids[0] === source) return;
    applying = true;
    const dest = selection.ids[0];
    queueMicrotask(() => {
      try {
        if (!valid()) return stop();
        api.paint(slide, source, dest);
        notice(message('动画时间线已更新'), 'success');
        if (!continuous) stop();
      } catch (error) {
        stop();
        notice(message('对象操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
      } finally {
        applying = false;
      }
    });
  });
  signal.addEventListener('abort', stop, { once: true });
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') stop();
    },
    { signal: controller.signal },
  );
  notice(message(continuous ? '按Esc结束动画刷' : '选择其他对象以应用动画'));
}
export function showGallery(editor: Editor, slide: string, signal: AbortSignal, valid: () => boolean, notice: SiteNotice) {
  if (document.querySelector('#animationGallery')) return;
  const api = createAnimationEditor(editor);
  const ids: string[] = [];
  function visit(id: string) {
    const record = editor.doc.elements[id];
    if (record.meta.editable !== 'none') ids.push(id);
    record.children?.forEach(visit);
  }
  editor.doc.slides[slide].children.forEach(visit);
  if (!ids.length) return notice(message('请先插入对象'));
  const name = (id: string) => editor.doc.elements[id].ovr.name ?? editor.doc.elements[id].src.name ?? id;
  let steps = api.query(slide);
  const dialog = document.createElement('dialog');
  dialog.id = 'animationGallery';
  dialog.setAttribute('aria-labelledby', 'galleryTitle');
  dialog.innerHTML = `<style>
 #animationGallery{width:min(800px,92vw);max-height:88vh;overflow:auto;border:none;border-radius:18px;padding:24px;color:#17243d}
 #animationGallery::backdrop{background:#0f172a66}
 #animationGallery header,#animationGallery footer,#animationGallery aside div{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
 #animationGallery header{justify-content:space-between}
 #animationGallery h2{font-size:17px;margin:0}
 #animationGallery .gallery-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(305px,100%),1fr));gap:20px;margin:18px 0}
 #animationGallery .gallery-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
 #animationGallery label{font-size:12px;color:#4f6076;display:grid;gap:4px}
 #animationGallery button,#animationGallery select,#animationGallery input[type=number]{font:inherit;font-size:13px;border:1px solid #d5dfea;min-width:0;border-radius:7px;padding:7px;background:white;color:#1c304b}
 #animationGallery button{cursor:pointer}
 #animationGallery button:hover,#animationGallery button[aria-pressed=true]{background:#fff5ea;border-color:#da6028}
 #animationGallery button.primary{background:#c6410b;color:white}
 #animationGallery aside{margin-top:12px}
 #animationGallery section:has(aside:not([hidden])) ol{max-height:132px}
 #animationGallery aside label{display:flex;align-items:center}
 #animationGallery ol{margin:10px 0;padding:0;list-style:none;max-height:355px;overflow:auto}
 #animationGallery li{display:flex;gap:3px;margin:5px 0}
 #animationGallery li button:first-child{flex:1;text-align:left;overflow-wrap:anywhere}
 #animationGallery output{color:#a9350c;font-size:12px}
 </style><header><h2 id="galleryTitle"></h2></header><div class="gallery-columns"><section><div class="gallery-fields"></div></section><section><strong></strong><ol></ol><aside hidden></aside><output role="status"></output></section></div><footer></footer>`;
  const header = dialog.querySelector('header')!,
    fields = dialog.querySelector('.gallery-fields')!,
    timeline = dialog.querySelector('ol')!,
    status = dialog.querySelector('output')!,
    footer = dialog.querySelector('footer')!,
    panel = dialog.querySelector('aside')!;
  setText(dialog.querySelector('h2')!, '动画库');
  setText(dialog.querySelector('strong')!, '动画窗格');
  const motion = motionEditor(panel);
  function field<T extends HTMLSelectElement | HTMLInputElement>(key: string, title: Label, control: T) {
    const label = document.createElement('label'),
      span = document.createElement('span');
    setText(span, title);
    control.name = key;
    label.append(span, control);
    fields.append(label);
    return control;
  }
  function add(parent: HTMLElement, key: string, title: Label) {
    const option = document.createElement('option');
    option.value = key;
    setText(option, title);
    parent.append(option);
  }
  function select(key: string, title: Label, items: Record<string, Label> = {}) {
    const control = field(key, title, document.createElement('select'));
    for (const [k, v] of Object.entries(items)) add(control, k, v);
    return control;
  }
  function number(key: string, title: Label, min: number, max: number) {
    const control = field(key, title, document.createElement('input'));
    control.type = 'number';
    control.min = String(min);
    control.max = String(max);
    control.value = String(min);
    return control;
  }
  const target = select('target', '选择动画目标');
  const effect = select('effect', '选择动画效果');
  const option = select('option', '效果选项');
  const trigger = select('trigger', '开始方式', { click: '单击时', withPrev: '与上一项同时', afterPrev: '上一项之后' });
  const delay = number('delay', '延迟毫秒', 0, 300000),
    duration = number('duration', '时长 ms', 1, 300000);
  const repeat = number('repeat', '重复次数', 1, 100);
  const clicked = select('triggerTarget', '触发对象', { '': '单击幻灯片' });
  const after = select('after', '播放后', { '': '保持原状', hide: '播放后隐藏', dim: '播放后淡化' });
  const iterate = select('iterate', '文字动画', { '': '按整体', word: '按字词', letter: '按字母' });
  const level = select('level', '段落层级', { '': '按整体' });
  for (let i = 0; i < 9; i++) level.add(new Option(String(i + 1), String(i)));
  for (const id of ids) {
    target.add(new Option(name(id), id));
    clicked.add(new Option(name(id), id));
  }
  if (editor.selection.kind === 'elements' && ids.includes(editor.selection.ids[0])) target.value = editor.selection.ids[0];
  for (const [kind, label] of [
    ['entr', '进入'],
    ['emph', '强调'],
    ['exit', '退出'],
  ] as const) {
    const group = document.createElement('optgroup');
    group.label = t(label);
    for (const preset of animationPresets.filter((p) => p.presetClass === kind)) add(group, preset.name, effects[preset.name]);
    effect.append(group);
  }
  add(effect, 'motion', '运动路径');
  const sync = () => {
    const p = animationPresets.find((p) => p.name === effect.value);
    panel.hidden = !!p;
    option.replaceChildren();
    for (const { value } of p?.options ?? []) {
      const label = optionLabels[value];
      if (label) add(option, value, label as Label);
      else option.add(new Option(value, value));
    }
    option.disabled = !option.options.length;
    duration.disabled = p?.timed === false;
    duration.value = String(p?.durationMs ?? 1000);
  };
  effect.onchange = sync;
  sync();
  let selected = -1;
  const close = () => {
    if (!dialog.isConnected) return;
    signal.removeEventListener('abort', close);
    restore();
    dialog.close();
    dialog.remove();
  };
  const run = (fn: () => void) => {
    if (!valid()) return close();
    try {
      status.textContent = '';
      fn();
    } catch (error) {
      setText(status, '对象操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) });
    }
  };
  function button(parent: HTMLElement, label: Label | undefined, fn: () => void) {
    const b = document.createElement('button');
    b.type = 'button';
    if (label) setText(b, label);
    b.onclick = () => run(fn);
    parent.append(b);
    return b;
  }
  const read = (): GalleryStep => {
    const base = {
      target: target.value,
      trigger: trigger.value as GalleryStep['trigger'],
      delayMs: delay.valueAsNumber,
      durationMs: duration.valueAsNumber,
      ...(repeat.valueAsNumber !== 1 ? { repeat: repeat.valueAsNumber } : {}),
      ...(clicked.value
        ? { triggerTarget: clicked.value, restart: steps.find((s) => s.triggerTarget === clicked.value)?.restart ?? ('always' as const) }
        : {}),
      ...(level.value ? { paragraphLevel: Number(level.value) } : {}),
      ...(iterate.value ? { iterate: iterate.value as 'word' | 'letter' } : {}),
      ...(after.value ? { after: after.value as 'hide' | 'dim' } : {}),
    };
    return effect.value === 'motion'
      ? { ...base, preset: 'motion', ...motion.value() }
      : { ...base, preset: effect.value as GalleryEffect, ...(option.value ? { option: option.value } : {}) };
  };
  const load = (i: number) => {
    const s = steps[i];
    selected = i;
    if (s) {
      target.value = s.target;
      effect.value = s.preset;
      sync();
      if (s.preset === 'motion') motion.load(s.path, !!s.locked);
      else if (s.option) option.value = s.option;
      trigger.value = s.trigger;
      delay.value = String(s.delayMs);
      duration.value = String(s.durationMs);
      repeat.value = String(s.repeat ?? 1);
      clicked.value = s.triggerTarget ?? '';
      after.value = s.after ?? '';
      iterate.value = s.iterate ?? '';
      level.value = String(s.paragraphLevel ?? '');
    }
    render();
  };
  function commit(list: GalleryStep[], index: number) {
    api.set(slide, list);
    steps = api.query(slide);
    load(index);
    const projection = editor.toSlide(slide);
    if (
      [...(projection.animations ?? []), ...(projection.interactiveSequences?.flatMap((s) => s.steps) ?? [])].some((s) => s.fallbackReason)
    )
      setText(status, '动画播放时使用淡入替代');
  }
  const addButton = button(footer, '添加动画', () => commit([...steps, read()], steps.length));
  addButton.className = 'primary';
  const update = button(footer, '更新动画', () =>
    commit(
      steps.map((s, i) => (i === selected ? read() : s)),
      selected,
    ),
  );
  for (const continuous of [false, true])
    button(footer, continuous ? '连续动画刷' : '动画刷', () => {
      startPainter(editor, slide, target.value, continuous, signal, valid, notice);
      close();
    });
  button(footer, '关闭动画窗格', close);
  function render() {
    timeline.replaceChildren();
    update.disabled = selected < 0;
    if (!steps.length) setText(status, '当前没有动画');
    for (const [i, s] of steps.entries()) {
      const li = document.createElement('li');
      const row = button(li, undefined, () => load(i));
      row.setAttribute('aria-pressed', String(i === selected));
      const label = document.createElement('span');
      setText(label, effects[s.preset]);
      row.append(i + 1 + '. ' + name(s.target) + ' · ', label, ' · ' + s.durationMs + ' ms');
      const bar = document.createElement('div');
      bar.style.cssText = `margin-top:6px;height:4px;background:#3975c3;margin-left:${Math.min(50, s.delayMs / 100)}%;width:${Math.min(50, Math.max(3, s.durationMs / 50))}%`;
      row.append(bar);
      const move = (offset: number) => {
        const next = [...steps];
        next.splice(i + offset, 0, ...next.splice(i, 1));
        commit(next, i + offset);
      };
      for (const [symbol, title, action, disabled] of [
        ['↑', '动画上移', () => move(-1), !i],
        ['↓', '动画下移', () => move(1), i === steps.length - 1],
        [
          '×',
          '移除动画',
          () =>
            commit(
              steps.filter((_, j) => j !== i),
              -1,
            ),
          false,
        ],
      ] as const) {
        const b = button(li, undefined, action);
        b.textContent = symbol;
        b.title = t(title);
        b.disabled = disabled;
      }
      timeline.append(li);
    }
  }
  render();
  document.body.append(dialog);
  const restore = moveLanguageControl(header);
  signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  dialog.showModal();
}
