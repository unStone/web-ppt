import type { SlideId } from '@web-ppt/edit-core';
import type { EditorSession } from '@web-ppt/editor';
import { Viewer } from '@web-ppt/viewer-core';

export type ReadingLanguage = 'zh' | 'en';

export interface ReadingViewLabels {
  readonly heading: string;
  readonly previous: string;
  readonly next: string;
  readonly exit: string;
  readonly pageIndicator: (current: number, total: number) => string;
  readonly animationIndicator: (done: number, total: number) => string;
  readonly hiddenSlide: string;
  readonly empty: string;
}

const DEFAULT_LABELS: Readonly<Record<ReadingLanguage, ReadingViewLabels>> = {
  zh: {
    heading: '阅读视图',
    previous: '上一页',
    next: '下一页',
    exit: '退出阅读',
    pageIndicator: (current, total) => `${current} / ${total}`,
    animationIndicator: (done, total) => `动画 ${done}/${total}`,
    hiddenSlide: '隐藏页',
    empty: '当前没有可阅读的幻灯片',
  },
  en: {
    heading: 'Reading View',
    previous: 'Previous',
    next: 'Next',
    exit: 'Exit Reading',
    pageIndicator: (current, total) => `${current} / ${total}`,
    animationIndicator: (done, total) => `Anim ${done}/${total}`,
    hiddenSlide: 'Hidden',
    empty: 'No slides available to read',
  },
};

export interface ReadingViewExitInfo {
  readonly initialSlideId: SlideId | null;
  readonly currentSlideId: SlideId | null;
  readonly currentIndex: number;
}

export interface ReadingViewHost {
  readonly session: EditorSession;
  readonly initialSlideId: SlideId | null;
  readonly lang?: ReadingLanguage;
  readonly labels?: Partial<ReadingViewLabels>;
  readonly onExit: (info: ReadingViewExitInfo) => void;
  readonly onSlideChange?: (slideId: SlideId, index: number) => void;
  readonly onError?: (error: unknown) => void;
  readonly signal?: AbortSignal;
}

export interface ReadingViewController {
  readonly index: number;
  readonly count: number;
  next(): void;
  prev(): void;
  goTo(index: number): void;
  setLang(lang: ReadingLanguage): void;
  destroy(): void;
}

const STYLE_ATTR = 'data-web-ppt-reading-view-style';
const SWIPE_THRESHOLD_PX = 48;

const READING_CSS = `
.wpt-reading{display:flex;flex-direction:column;height:100%;min-height:0;background:#111827;color:#f8fafc;outline:none}
.wpt-reading-canvas{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:18px 24px;overflow:hidden;touch-action:pan-y}
.wpt-reading-stage{position:relative;max-width:100%;max-height:100%;width:100%;height:100%;display:flex;align-items:center;justify-content:center}
.wpt-reading-stage>svg,.wpt-reading-stage .ppt-slide{max-width:100%;max-height:100%;box-shadow:0 20px 56px rgba(0,0,0,.45)}
.wpt-reading-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 16px;background:#1d2636;border-top:1px solid rgba(148,163,184,.2);flex-shrink:0;font-size:13px}
.wpt-reading-group{display:flex;align-items:center;gap:8px}
.wpt-reading-bar button{border:1px solid rgba(148,163,184,.35);background:rgba(255,255,255,.06);color:#f8fafc;border-radius:7px;padding:5px 11px;font-size:13px;cursor:pointer}
.wpt-reading-bar button:hover:not(:disabled){background:rgba(255,255,255,.15)}
.wpt-reading-bar button:disabled{opacity:.4;cursor:not-allowed}
.wpt-reading-meta{display:flex;align-items:center;gap:10px;color:#cbd5e1}
.wpt-reading-badge{padding:2px 7px;border-radius:999px;background:rgba(148,163,184,.22);color:#e2e8f0;font-size:11px}
.wpt-reading-empty{color:#cbd5e1;font-size:14px}
@media (max-width:680px){.wpt-reading-canvas{padding:8px}.wpt-reading-bar{padding:8px 10px}}
`;

function detectLanguage(doc: Document, preferred?: ReadingLanguage): ReadingLanguage {
  if (preferred) return preferred;
  return /^en(?:-|_|$)/i.test(doc.documentElement.lang) ? 'en' : 'zh';
}

function resolveLabels(lang: ReadingLanguage, overrides?: Partial<ReadingViewLabels>): ReadingViewLabels {
  return { ...DEFAULT_LABELS[lang], ...overrides };
}

function ensureStyle(doc: Document): void {
  if (!doc.head || doc.head.querySelector(`style[${STYLE_ATTR}]`)) return;
  const style = doc.createElement('style');
  style.setAttribute(STYLE_ATTR, '');
  style.textContent = READING_CSS;
  doc.head.append(style);
}

function isStageAdvanceTarget(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null;
  if (!element) return false;
  return !element.closest('a[href],button,input,select,textarea,audio,video,[data-media-toggle],[data-slide],[data-ppt-trigger]');
}

/** 窗口内阅读视图：复用 Viewer 状态机，不劫持浏览器全屏，退出时彻底释放资源。 */
export function createReadingView(container: HTMLElement, host: ReadingViewHost): ReadingViewController {
  const doc = container.ownerDocument;
  ensureStyle(doc);
  const controller = new AbortController();
  const { signal } = controller;
  host.signal?.addEventListener('abort', () => controller.abort(), { once: true, signal });
  if (host.signal?.aborted) controller.abort();

  let lang = detectLanguage(doc, host.lang);
  let labels = resolveLabels(lang, host.labels);
  let disposed = false;
  let viewer: Viewer | null = null;
  let swipeStart: { x: number; y: number } | null = null;

  const slideOrder = [...host.session.editor.doc.slideOrder];
  const initialIndex = host.initialSlideId ? Math.max(0, slideOrder.indexOf(host.initialSlideId)) : 0;

  const root = doc.createElement('section');
  root.className = 'wpt-reading';
  root.dataset.editorView = 'reading';
  root.tabIndex = -1;
  root.setAttribute('aria-label', labels.heading);

  const canvas = doc.createElement('div');
  canvas.className = 'wpt-reading-canvas';
  const stage = doc.createElement('div');
  stage.className = 'wpt-reading-stage';
  stage.dataset.readingStage = '';
  canvas.append(stage);

  const bar = doc.createElement('footer');
  bar.className = 'wpt-reading-bar';
  const navGroup = doc.createElement('div');
  navGroup.className = 'wpt-reading-group';
  const prevButton = doc.createElement('button');
  prevButton.type = 'button';
  prevButton.dataset.readingPrev = '';
  const nextButton = doc.createElement('button');
  nextButton.type = 'button';
  nextButton.dataset.readingNext = '';
  navGroup.append(prevButton, nextButton);

  const meta = doc.createElement('div');
  meta.className = 'wpt-reading-meta';
  const pageText = doc.createElement('span');
  pageText.dataset.readingPage = '';
  const animText = doc.createElement('span');
  animText.dataset.readingAnim = '';
  const hiddenBadge = doc.createElement('span');
  hiddenBadge.className = 'wpt-reading-badge';
  hiddenBadge.hidden = true;
  meta.append(pageText, animText, hiddenBadge);

  const exitButton = doc.createElement('button');
  exitButton.type = 'button';
  exitButton.dataset.readingExit = '';
  bar.append(navGroup, meta, exitButton);

  root.append(canvas, bar);
  container.replaceChildren(root);

  const currentSlideId = (): SlideId | null => {
    if (!viewer) return host.initialSlideId;
    return slideOrder[viewer.index] ?? null;
  };

  const syncBar = (): void => {
    if (disposed) return;
    root.setAttribute('aria-label', labels.heading);
    prevButton.textContent = labels.previous;
    nextButton.textContent = labels.next;
    exitButton.textContent = labels.exit;
    hiddenBadge.textContent = labels.hiddenSlide;
    if (!viewer) {
      prevButton.disabled = true;
      nextButton.disabled = true;
      pageText.textContent = '0 / 0';
      animText.textContent = '';
      hiddenBadge.hidden = true;
      return;
    }
    const index = viewer.index;
    const count = viewer.count;
    pageText.textContent = labels.pageIndicator(index + 1, count);
    prevButton.disabled = index <= 0 && viewer.animationDone <= 0;
    nextButton.disabled = index >= count - 1 && !viewer.hasPendingAnimation;
    animText.textContent = viewer.animationTotal ? labels.animationIndicator(viewer.animationDone, viewer.animationTotal) : '';
    hiddenBadge.hidden = !viewer.slide.hidden;
  };

  const presentation = host.session.toPresentation();
  if (presentation.slides.length) {
    try {
      viewer = new Viewer(stage, presentation, {
        index: Math.min(initialIndex, presentation.slides.length - 1),
        animate: true,
        autoAdvance: false,
        // 保持编辑页索引一一对应，便于查看并准确退出返回原编辑页。
        skipHidden: false,
        textMode: 'auto',
      });
      stage.style.aspectRatio = `${presentation.width} / ${presentation.height}`;
      viewer.onChange = (index) => {
        if (disposed) return;
        syncBar();
        const id = slideOrder[index];
        if (id) host.onSlideChange?.(id, index);
      };
      viewer.onAnimStep = () => {
        if (!disposed) syncBar();
      };
    } catch (error) {
      host.onError?.(error);
    }
  } else {
    const empty = doc.createElement('p');
    empty.className = 'wpt-reading-empty';
    empty.textContent = labels.empty;
    stage.append(empty);
  }

  const exitReading = (): void => {
    if (disposed) return;
    const info: ReadingViewExitInfo = {
      initialSlideId: host.initialSlideId,
      currentSlideId: currentSlideId(),
      currentIndex: viewer?.index ?? 0,
    };
    host.onExit(info);
  };

  prevButton.addEventListener(
    'click',
    () => {
      viewer?.prev();
      syncBar();
    },
    { signal },
  );
  nextButton.addEventListener(
    'click',
    () => {
      viewer?.next();
      syncBar();
    },
    { signal },
  );
  exitButton.addEventListener('click', exitReading, { signal });

  stage.addEventListener(
    'click',
    (event) => {
      if (!viewer || !isStageAdvanceTarget(event.target)) return;
      viewer.next();
      syncBar();
    },
    { signal },
  );

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      swipeStart = { x: event.clientX, y: event.clientY };
    },
    { signal },
  );

  canvas.addEventListener(
    'pointerup',
    (event) => {
      if (!swipeStart || !viewer) return;
      const dx = event.clientX - swipeStart.x;
      const dy = event.clientY - swipeStart.y;
      swipeStart = null;
      if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy)) return;
      if (dx < 0) viewer.next();
      else viewer.prev();
      syncBar();
    },
    { signal },
  );

  canvas.addEventListener(
    'pointercancel',
    () => {
      swipeStart = null;
    },
    { signal },
  );

  doc.addEventListener(
    'keydown',
    (event) => {
      if (disposed) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        exitReading();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input,select,textarea,[contenteditable]')) return;
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
          event.preventDefault();
          viewer?.next();
          syncBar();
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
        case 'PageUp':
        case 'Backspace':
          event.preventDefault();
          viewer?.prev();
          syncBar();
          break;
        case 'Home':
          event.preventDefault();
          viewer?.goTo(0);
          syncBar();
          break;
        case 'End':
          event.preventDefault();
          if (viewer && viewer.count > 0) viewer.goTo(viewer.count - 1);
          syncBar();
          break;
        case 'Enter':
          event.preventDefault();
          viewer?.finishAnimations();
          syncBar();
          break;
      }
    },
    { capture: true, signal },
  );

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    controller.abort();
    if (viewer) {
      viewer.onChange = null;
      viewer.onAnimStep = null;
      viewer.destroy();
      viewer = null;
    }
    root.remove();
  };

  signal.addEventListener('abort', cleanup, { once: true });

  syncBar();
  root.focus({ preventScroll: true });

  return {
    get index() {
      return viewer?.index ?? 0;
    },
    get count() {
      return viewer?.count ?? 0;
    },
    next() {
      if (!disposed) {
        viewer?.next();
        syncBar();
      }
    },
    prev() {
      if (!disposed) {
        viewer?.prev();
        syncBar();
      }
    },
    goTo(index: number) {
      if (!disposed && viewer) {
        viewer.goTo(index);
        syncBar();
      }
    },
    setLang(next: ReadingLanguage) {
      if (disposed) return;
      lang = next;
      labels = resolveLabels(lang, host.labels);
      syncBar();
    },
    destroy: cleanup,
  };
}
