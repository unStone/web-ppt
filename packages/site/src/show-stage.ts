import { renderSlideToSvg, type AnimStep } from '@web-ppt/core';
import type { EditorSession } from '@web-ppt/editor';
import { createInkEditor, type DrawnStroke } from '@web-ppt/edit-core/ink';
import { createShowEditor } from '@web-ppt/edit-core/show';
import { ShowSession, fitInk, type ShowSnapshot } from '@web-ppt/viewer-core/present';
import { playGroup, playTransition, settledDeclaration } from '@web-ppt/viewer-core';
import { setAttributeText, setText, t } from './i18n/runtime';
import { message, type SiteNotice } from './i18n/message';
import type { Message } from './i18n/messages';
import { enableCaptions } from './show-captions';
import { bindPresentFlowControls, jumpAnimationStep, renderStepNotesView } from './present-flow-controls';

const ns = 'http://www.w3.org/2000/svg';
const css = `
.show-screen{position:relative;background:white;overflow:hidden;max-width:100%;max-height:100%;user-select:none}
.show-screen>div,.show-screen>svg{position:absolute;inset:0;width:100%;height:100%}
.show-screen>div>svg{width:100%;height:100%}
.show-screen>svg{pointer-events:none;touch-action:none}
.show-screen>output{position:absolute;bottom:5%;left:8%;right:8%;text-align:center;background:#101827cf;color:white;line-height:1.5;font-size:clamp(16px,2vw,38px)}
.show-screen>output:empty{display:none}
`;
export function runPresentation(
  session: EditorSession,
  current: string,
  mode: 'play' | 'presenter' | 'draw' | 'rehearse',
  signal: AbortSignal,
  notice: SiteNotice,
) {
  const editor = session.editor,
    doc = editor.doc;
  const settings = createShowEditor(editor).query();
  const ink = createInkEditor(editor);
  const draw = mode === 'draw',
    rehearsal = mode === 'rehearse';
  const pres = session.toPresentation();
  const index = doc.slideOrder.indexOf(current);
  if (draw) pres.slides = [{ ...pres.slides[index], hidden: false }];
  pres.show = draw ? { ...settings, showAnimation: false, useTimings: false, range: 'all' } : settings;
  const show = new ShowSession(pres, rehearsal);
  const idFor = (index: number) => (draw ? current : doc.slideOrder[index]);
  const own = new AbortController();
  const dialog = document.createElement('dialog');
  dialog.id = 'showStage';
  dialog.innerHTML = `<style>${css}
 #showStage{box-sizing:border-box;background:#101827;color:white;border:0;max-width:100vw;max-height:100vh;width:100vw;height:100vh;padding:16px}
 #showStage[open]{display:flex;flex-direction:column;gap:12px}
 #showStage header,#showStage footer{display:flex;align-items:center;flex-wrap:wrap;gap:7px}
 #showStage header{justify-content:space-between}
 #showStage section{flex:1;min-height:0;display:flex;gap:16px}
 #showStage article{min-width:0;flex:1;display:grid;place-items:center}
 #showStage aside{width:28%;overflow:auto;padding:14px;background:#1d2b40;border-radius:12px}
 #showStage aside p{white-space:pre-wrap;overflow-wrap:anywhere}
 #showStage aside svg{width:100%;height:auto}
 #showStage button{background:#293a54;border:1px solid #53657d;color:white;cursor:pointer;border-radius:6px;padding:7px}
 #showStage button:is(:hover,[aria-pressed=true]){background:#ba4718}
 #showStage [role=status]{color:#fcd093}
 #showStage [data-prompt]{padding:14px;background:#223752}
 @media(max-width:650px){#showStage section{flex-direction:column}#showStage aside{width:auto;max-height:25vh}}
 </style><header><b></b><span role="status"></span><time></time></header><section><article></article><aside><div></div><strong></strong><p></p></aside></section><footer></footer><div data-prompt hidden><span></span></div>`;
  const header = dialog.querySelector('header')!,
    footer = dialog.querySelector('footer')!,
    aside = dialog.querySelector('aside')!,
    article = dialog.querySelector('article')!,
    status = dialog.querySelector('[role=status]')!,
    prompt = dialog.querySelector<HTMLElement>('[data-prompt]')!;
  aside.hidden = mode !== 'presenter' && !rehearsal;
  const started = performance.now(),
    times = new Map<string, number>(),
    marks = new Map<string, DrawnStroke[]>();
  let entered = started,
    last = show.snapshot(),
    ended = false,
    serial = 0,
    auto = 0,
    tool = draw ? 'pen' : 'pointer',
    caption = '',
    audience: Window | null = null,
    other: ReturnType<typeof screenView> | undefined;
  type Point = { x: number; y: number; pressure?: number };
  let active: Point[] | null = null,
    laser: Point | undefined;
  const strokes = () => marks.get(idFor(last.index)) ?? [];
  function screenView(parent: HTMLElement) {
    const screen = document.createElement('div');
    screen.className = 'show-screen';
    const overlay = document.createElementNS(ns, 'svg');
    overlay.setAttribute('viewBox', '0 0 ' + pres.width + ' ' + pres.height);
    const subtitle = document.createElement('output');
    screen.append(overlay, subtitle);
    parent.append(screen);
    const resize = () => {
      const w = Math.min(parent.clientWidth, (parent.clientHeight * pres.width) / pres.height);
      screen.style.width = w + 'px';
      screen.style.height = (w * pres.height) / pres.width + 'px';
    };
    const observer = new ResizeObserver(resize);
    observer.observe(parent);
    resize();
    let page: HTMLDivElement | undefined,
      position = -1;
    function render(s: ShowSnapshot, batch?: AnimStep[]) {
      const first = position < 0,
        changed = position !== s.position;
      const svg = renderSlideToSvg(pres, pres.slides[s.index], { hiddenElements: s.hidden, media: 'player' });
      const previous = page;
      page = document.createElement('div');
      page.innerHTML = svg;
      screen.insertBefore(page, overlay);
      screen.dataset.page = String(s.index + 1);
      screen.dataset.batch = String(s.done);
      for (const step of s.completed) {
        if (batch?.includes(step)) continue;
        const el = page.querySelector<SVGElement>('[data-el="' + step.target + '"]');
        if (el) Object.assign(el.style, settledDeclaration(step));
      }
      if (previous) {
        if (changed && !first && settings.showAnimation)
          void playTransition(previous, page, pres.slides[s.index].transition).finally(() => previous.remove());
        else previous.remove();
      }
      if (batch)
        void playGroup(page, batch).finished.catch((error) =>
          notice(message('对象操作失败：{detail}', { detail: String(error) }), 'error'),
        );
      position = s.position;
    }
    function paint() {
      overlay.replaceChildren();
      subtitle.textContent = caption;
      overlay.style.pointerEvents = tool === 'pointer' ? 'none' : 'auto';
      for (const stroke of [
        ...strokes(),
        ...(active?.length ? [{ points: active, color: settings.penColor, width: tool === 'highlight' ? 18 : 3 }] : []),
      ]) {
        const path = document.createElementNS(ns, 'polyline');
        path.setAttribute('points', stroke.points.map((p) => p.x + ',' + p.y).join(' '));
        path.setAttribute('stroke', stroke.color);
        path.setAttribute('stroke-width', String(stroke.width));
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        if (stroke.width > 10) path.setAttribute('opacity', '.4');
        overlay.append(path);
      }
      if (laser) {
        const dot = document.createElementNS(ns, 'circle');
        dot.setAttribute('cx', String(laser.x));
        dot.setAttribute('cy', String(laser.y));
        dot.setAttribute('r', '8');
        dot.setAttribute('fill', settings.laserColor);
        overlay.append(dot);
      }
    }
    const point = (e: PointerEvent) => {
      const box = overlay.getBoundingClientRect();
      return {
        x: ((e.clientX - box.left) * pres.width) / box.width,
        y: ((e.clientY - box.top) * pres.height) / box.height,
        pressure: e.pressure,
      };
    };
    const input = (e: PointerEvent) => {
      if (ended) return;
      const p = point(e);
      if (tool === 'laser') laser = p;
      else if (tool === 'eraser' && e.buttons) {
        const distance = (a: Point, b: Point) => {
          const dx = b.x - a.x,
            dy = b.y - a.y,
            k = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(p.x - a.x - k * dx, p.y - a.y - k * dy);
        };
        marks.set(
          idFor(last.index),
          strokes().filter((s) => !s.points.some((q, i) => distance(q, s.points[i - 1] ?? q) < 12 + s.width / 2)),
        );
      } else if (active) active.push(p);
      repaint();
    };
    overlay.onpointerdown = (e) => {
      if (ended) return;
      overlay.setPointerCapture(e.pointerId);
      if (tool === 'pen' || tool === 'highlight') active = [];
      input(e);
    };
    overlay.onpointermove = input;
    overlay.onpointerup = (e) => {
      if (active?.length && !ended) {
        active.push(point(e));
        const color = tool === 'highlight' ? 'rgba(250,204,21,0.45)' : settings.penColor;
        marks.set(idFor(last.index), [
          ...strokes(),
          { id: 'stroke' + ++serial, color, width: tool === 'highlight' ? 18 : 3, points: active },
        ]);
      }
      active = null;
      laser = undefined;
      repaint();
    };
    overlay.onpointercancel = () => {
      active = null;
      laser = undefined;
      repaint();
    };
    overlay.onpointerleave = () => {
      laser = undefined;
      repaint();
    };
    screen.onclick = (e) => {
      if (ended || draw || tool !== 'pointer') return;
      const el = (e.target as Element).closest('[data-el]');
      const id = Number(el?.getAttribute('data-el'));
      if (id && show.state.playInteractive(id)) {
        show.state.settleInteractive(id);
        return;
      }
      if (!(e.target as Element).closest('a,video,audio')) show.next();
    };
    return { render, paint, dispose: () => observer.disconnect() };
  }
  const local = screenView(article);
  function repaint() {
    local.paint();
    other?.paint();
  }
  function keyboard(event: KeyboardEvent) {
    if (ended || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      finish();
      return;
    }
    if (draw) return;
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(event.key)) {
      event.preventDefault();
      show.next();
    }
    if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) {
      event.preventDefault();
      show.prev();
    }
  }
  function detach() {
    other?.dispose();
    other = undefined;
    try {
      if (audience && !audience.closed) audience.close();
    } catch {
      // COOP 隔离或窗口已释放时忽略关闭异常。
    }
    audience = null;
  }
  function openAudience() {
    if (audience && !audience.closed) return;
    detach();
    let child: Window | null = null;
    try {
      child = window.open('', '_blank', 'popup,width=1024,height=650');
    } catch {
      child = null;
    }
    if (!child || child.closed) {
      setText(status, '观众窗口被阻止，请允许弹窗后重试');
      return;
    }
    try {
      // COOP 隔离或严格弹窗策略下访问 child.document 可能抛 SecurityError；统一捕获并优雅降级。
      const doc = child.document;
      if (!doc?.head || !doc.body) throw new Error('audience-document-unavailable');
      audience = child;
      const style = doc.createElement('style');
      style.textContent = css + 'body{margin:0;width:100vw;height:100vh;background:black;display:grid;place-items:center}';
      doc.head.append(style);
      doc.title = t('观众窗口');
      other = screenView(doc.body);
      other.render(last);
      other.paint();
      child.addEventListener('keydown', keyboard, { signal: own.signal });
      child.addEventListener(
        'pagehide',
        () => {
          if (audience !== child) return;
          other?.dispose();
          other = undefined;
          audience = null;
          if (!ended) setText(status, '观众窗口已关闭，可重新打开');
        },
        { once: true },
      );
    } catch {
      other?.dispose();
      other = undefined;
      audience = null;
      try {
        if (!child.closed) child.close();
      } catch {
        // 忽略受隔离窗口的关闭失败。
      }
      setText(status, '观众窗口被阻止，请允许弹窗后重试');
      return;
    }
    const details = (window as Window & { getScreenDetails?: () => Promise<{ screens: Screen[]; currentScreen: Screen }> })
      .getScreenDetails;
    if (!details || !(window.screen as Screen & { isExtended?: boolean }).isExtended) {
      setText(status, '未检测到第二屏，请手动移动观众窗口');
      return;
    }
    void details
      .call(window)
      .then((info) => {
        if (audience !== child || child.closed) return;
        const display = info.screens.find((s) => s !== info.currentScreen) as
          | (Screen & { availLeft: number; availTop: number })
          | undefined;
        if (!display) {
          setText(status, '未检测到第二屏，请手动移动观众窗口');
          return;
        }
        try {
          child.moveTo(display.availLeft, display.availTop);
          child.resizeTo(display.availWidth, display.availHeight);
          status.textContent = '';
        } catch {
          if (audience === child) setText(status, '无法自动移窗，请手动移动观众窗口');
        }
      })
      .catch(() => {
        if (audience === child) setText(status, '无法自动移窗，请手动移动观众窗口');
      });
  }
  function remember() {
    if (!rehearsal) return;
    const now = performance.now(),
      id = idFor(last.index);
    times.set(id, (times.get(id) ?? 0) + Math.max(1, Math.round(now - entered)));
    entered = now;
  }
  const updateClock = () => {
    const elapsed = Math.floor((performance.now() - started) / 1000);
    dialog.querySelector('time')!.textContent =
      Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0') + ' · ' + new Date().toLocaleTimeString();
  };
  updateClock();
  const clock = window.setInterval(updateClock, 500);
  function close() {
    if (own.signal.aborted) return;
    ended = true;
    signal.removeEventListener('abort', close);
    own.abort();
    show.dispose();
    flowControls?.dispose();
    detach();
    local.dispose();
    clearTimeout(auto);
    clearInterval(clock);
    if (mode === 'play' && document.fullscreenElement === document.documentElement) void document.exitFullscreen();
    dialog.close();
    dialog.remove();
  }
  function finish() {
    if (ended) return;
    remember();
    ended = true;
    clearTimeout(auto);
    detach();
    if (!times.size && ![...marks.values()].some((s) => s.length)) return close();
    prompt.hidden = false;
    footer.hidden = true;
    setText(prompt.querySelector('span')!, '是否保留本次墨迹和排练计时？');
  }
  function button(host: HTMLElement, key: string, label: Exclude<Message, `${string}{${string}`>, fn: () => void) {
    const b = document.createElement('button');
    b.dataset.showAction = key;
    setText(b, label);
    b.onclick = () => {
      try {
        fn();
      } catch (error) {
        setText(status, '对象操作失败：{detail}', { detail: error instanceof Error ? error.message : String(error) });
      }
    };
    host.append(b);
    return b;
  }
  button(prompt, 'discard', '放弃记录', close);
  button(prompt, 'keep', '保留记录', () => {
    editor.transaction((tx) => {
      for (const [id, strokes] of marks) if (strokes.length) tx.exec(ink.insertion(id, strokes));
      for (const [id, ms] of times)
        tx.exec({
          type: 'SetTransition',
          id,
          t: { ...(editor.toSlide(id).transition ?? { type: 'none' as const, durationMs: 0 }), advanceAfterMs: ms },
        });
    }, t('保留记录'));
    close();
  });
  let flowControls: ReturnType<typeof bindPresentFlowControls> | undefined;
  if (!draw) {
    button(footer, 'prev', '上一页', () => show.prev());
    button(footer, 'next', '下一页', () => show.next());
    flowControls = bindPresentFlowControls({
      bar: footer,
      target: () => show,
      active: () => !ended,
      copy: { text: setText, attr: setAttributeText },
    });
    button(footer, 'audience', '观众窗口', () => {
      aside.hidden = false;
      openAudience();
    });
  }
  for (const [key, label] of [
    ['pointer', '指针'],
    ['pen', '画笔'],
    ['highlight', '荧光笔'],
    ['eraser', '橡皮擦'],
    ['laser', '激光笔'],
  ] as const) {
    const b = button(footer, key, label, () => {
      tool = key;
      active = null;
      laser = undefined;
      for (const el of footer.querySelectorAll('button[aria-pressed]')) el.setAttribute('aria-pressed', String(el === b));
      repaint();
    });
    b.setAttribute('aria-pressed', String(tool === key));
  }
  if (draw)
    button(footer, 'convert', '墨迹转形状', () => {
      const stroke = strokes()[strokes().length - 1],
        kind = stroke && fitInk(stroke.points);
      if (!kind) return setText(status, '无法识别最后一笔');
      const xs = stroke.points.map((p) => p.x),
        ys = stroke.points.map((p) => p.y);
      const x = Math.min(...xs),
        y = Math.min(...ys);
      editor.exec({
        type: 'AddShape',
        slideId: current,
        preset: kind,
        rect: { x, y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) },
      });
      marks.set(current, strokes().slice(0, -1));
      finish();
    });
  if (!draw)
    enableCaptions(
      footer,
      own.signal,
      (text) => {
        caption = text;
        repaint();
      },
      status,
    );
  button(footer, 'end', '结束放映', finish);
  dialog.oncancel = (e) => {
    e.preventDefault();
    finish();
  };
  signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('keydown', keyboard, { signal: own.signal });
  document.body.append(dialog);
  dialog.showModal();
  if (mode === 'presenter') openAudience();
  if (mode === 'play' && settings.mode === 'present' && document.documentElement.requestFullscreen)
    void document.documentElement.requestFullscreen().catch(() => setText(status, '无法切换全屏，继续窗口放映'));
  show.subscribe((s, batch) => {
    if (ended) return;
    if (s.ended) return finish();
    if (s.position !== last.position) remember();
    last = s;
    active = null;
    laser = undefined;
    header.querySelector('b')!.textContent = s.index + 1 + ' / ' + session.editor.doc.slideOrder.length + ' · ' + s.done + ' / ' + s.total;
    flowControls?.sync();
    const notesContainer = aside.querySelector('p')!;
    const rawNotes = pres.slides[s.index].notes;
    if (!renderStepNotesView(notesContainer, rawNotes, s.done, (step) => void jumpAnimationStep(show, step))) {
      notesContainer.textContent = rawNotes || t('本页无备注');
    }
    aside.querySelector('strong')!.textContent = s.nextAnimation
      ? t('下一步动画') + ' · ' + s.nextAnimation.map((a) => a.effect).join(' · ')
      : t(s.nextIndex === undefined ? '放映末页' : '下一页');
    const preview = aside.querySelector('div')!;
    if (s.nextAnimation) {
      preview.innerHTML = renderSlideToSvg(pres, pres.slides[s.index], { hiddenElements: s.hidden });
      void playGroup(preview, [...s.nextAnimation]).finished.catch((error) =>
        notice(message('对象操作失败：{detail}', { detail: String(error) }), 'error'),
      );
    } else preview.innerHTML = s.nextIndex !== undefined ? renderSlideToSvg(pres, pres.slides[s.nextIndex]) : '';
    local.render(s, batch);
    other?.render(s, batch);
    repaint();
    clearTimeout(auto);
    if (!draw && s.delay !== null) auto = window.setTimeout(() => show.advance(), Math.min(s.delay, 2147483647));
  });
}
