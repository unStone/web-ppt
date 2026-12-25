import type { Selection, SlideId } from '@web-ppt/edit-core';
import type { EditorSession, SlideEditor } from '@web-ppt/editor';
import { createNotesView, type NotesLanguage, type NotesViewController, type NotesViewLabels } from './editor-notes-view';
import { createOutlineView, type OutlineLanguage, type OutlineViewController, type OutlineViewLabels } from './editor-outline-view';
import { createReadingView, type ReadingLanguage, type ReadingViewController, type ReadingViewLabels } from './editor-reading-view';

export type EditorViewMode = 'normal' | 'outline' | 'notes' | 'reading';
export type EditorViewLanguage = OutlineLanguage & NotesLanguage & ReadingLanguage;

export interface EditorViewSwitcherSnapshot {
  readonly session: EditorSession | null;
  readonly view: SlideEditor | null;
  readonly writable: boolean;
  readonly slideId?: SlideId | null;
}

export interface EditorViewSwitcherLabels {
  readonly outline?: Partial<OutlineViewLabels>;
  readonly notes?: Partial<NotesViewLabels>;
  readonly reading?: Partial<ReadingViewLabels>;
}

export interface EditorViewSwitcherHost {
  /** 普通编辑视图容器（如 `#canvasViewport`），切入其他视图时互斥隐藏。 */
  readonly normalElement: HTMLElement;
  /** 非普通视图的挂载容器；若未提供则自动在 normalElement 的父节点下按需创建独立兄弟节点。 */
  readonly viewContainer?: HTMLElement;
  snapshot(): EditorViewSwitcherSnapshot;
  showSlide(slideId: SlideId): void;
  readonly lang?: EditorViewLanguage;
  readonly labels?: EditorViewSwitcherLabels;
  readonly onModeChange?: (mode: EditorViewMode, previous: EditorViewMode) => void;
  readonly onError?: (error: unknown) => void;
  readonly signal?: AbortSignal;
}

export interface EditorViewSwitcher {
  readonly mode: EditorViewMode;
  setMode(mode: EditorViewMode): void;
  sync(): void;
  flush(): void;
  reset(): void;
  setLang(lang: EditorViewLanguage): void;
  destroy(): void;
}

interface NormalStateSnapshot {
  readonly session: EditorSession;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly selection: Selection;
  readonly slideId: SlideId | null;
}

function detectLanguage(doc: Document, preferred?: EditorViewLanguage): EditorViewLanguage {
  if (preferred) return preferred;
  return /^en(?:-|_|$)/i.test(doc.documentElement.lang) ? 'en' : 'zh';
}

function canRestoreSelection(session: EditorSession, selection: Selection): boolean {
  const { doc } = session.editor;
  if (selection.kind === 'none') return true;
  if (selection.kind === 'elements') {
    if (selection.enteredGroup && !doc.elements[selection.enteredGroup]) return false;
    return selection.ids.length > 0 && selection.ids.every((id) => !!doc.elements[id]);
  }
  return !!doc.elements[selection.id];
}

export function createEditorViewSwitcher(host: EditorViewSwitcherHost): EditorViewSwitcher {
  const doc = host.normalElement.ownerDocument;
  const controller = new AbortController();
  const { signal } = controller;
  host.signal?.addEventListener('abort', () => controller.abort(), { once: true, signal });
  if (host.signal?.aborted) controller.abort();

  let disposed = false;
  let lang = detectLanguage(doc, host.lang);
  let mode: EditorViewMode = 'normal';
  let activeView: OutlineViewController | NotesViewController | ReadingViewController | null = null;
  let activeSession: EditorSession | null = null;
  let savedNormal: NormalStateSnapshot | null = null;
  let readingReturnSlideId: SlideId | null = null;

  let ownedContainer: HTMLElement | null = null;
  const resolveViewContainer = (): HTMLElement => {
    if (host.viewContainer) return host.viewContainer;
    if (!ownedContainer) {
      ownedContainer = doc.createElement('div');
      ownedContainer.dataset.editorViewHost = '';
      ownedContainer.style.flex = '1';
      ownedContainer.style.minHeight = '0';
      ownedContainer.style.display = 'flex';
      ownedContainer.style.flexDirection = 'column';
      ownedContainer.hidden = true;
      host.normalElement.after(ownedContainer);
    }
    return ownedContainer;
  };

  const currentSlideId = (snap: EditorViewSwitcherSnapshot): SlideId | null => {
    const id = snap.slideId ?? snap.view?.slideId ?? null;
    if (id && snap.session?.editor.doc.slides[id]) return id;
    return snap.session?.editor.doc.slideOrder[0] ?? null;
  };

  const flushActive = (): void => {
    if (activeView && 'flush' in activeView) {
      activeView.flush();
    }
  };

  const teardownActive = (shouldFlush: boolean): void => {
    if (shouldFlush) flushActive();
    if (activeView) {
      activeView.destroy();
      activeView = null;
    }
    const container = host.viewContainer ?? ownedContainer;
    if (container) {
      container.replaceChildren();
      container.hidden = true;
    }
  };

  const captureNormalState = (): void => {
    const snap = host.snapshot();
    if (!snap.session) return;
    savedNormal = {
      session: snap.session,
      scrollLeft: host.normalElement.scrollLeft,
      scrollTop: host.normalElement.scrollTop,
      selection: snap.session.editor.selection,
      slideId: currentSlideId(snap),
    };
  };

  const restoreNormalState = (preferSlideId?: SlideId | null): void => {
    host.normalElement.hidden = false;
    const snap = host.snapshot();
    const saved = savedNormal;
    savedNormal = null;
    if (!snap.session) return;

    const targetSlideId = preferSlideId && snap.session.editor.doc.slides[preferSlideId] ? preferSlideId : null;
    if (targetSlideId && currentSlideId(snap) !== targetSlideId) {
      host.showSlide(targetSlideId);
    }

    if (saved && saved.session === snap.session) {
      host.normalElement.scrollLeft = saved.scrollLeft;
      host.normalElement.scrollTop = saved.scrollTop;
      const activeSlide = currentSlideId(host.snapshot());
      // 仅在同一页且选区目标依然存在时恢复进入前的选区。
      if (activeSlide === saved.slideId && canRestoreSelection(snap.session, saved.selection)) {
        try {
          snap.session.editor.select(saved.selection);
        } catch {
          // 选区在后台发生不兼容变化时安全忽略，保持现有选区。
        }
      }
    }
    snap.view?.element.focus({ preventScroll: true });
  };

  const setMode = (next: EditorViewMode): void => {
    if (disposed || signal.aborted) return;
    if (next === mode) return;
    const snap = host.snapshot();
    if (next !== 'normal' && !snap.session) return;

    const previous = mode;
    if (previous === 'normal') captureNormalState();

    // 切出旧视图前先提交焦点中未落盘的输入并释放旧视图，保证互斥无泄漏。
    teardownActive(true);

    if (next === 'normal') {
      const returnSlide = previous === 'reading' ? readingReturnSlideId : null;
      readingReturnSlideId = null;
      mode = 'normal';
      restoreNormalState(returnSlide);
      host.onModeChange?.(mode, previous);
      return;
    }

    const container = resolveViewContainer();
    host.normalElement.hidden = true;
    container.hidden = false;
    activeSession = snap.session;
    mode = next;

    if (next === 'outline') {
      readingReturnSlideId = null;
      activeView = createOutlineView(container, {
        snapshot: () => {
          const current = host.snapshot();
          return {
            session: current.session,
            slideId: currentSlideId(current),
            writable: current.writable,
          };
        },
        showSlide: host.showSlide,
        lang,
        labels: host.labels?.outline,
        onError: host.onError,
        signal,
      });
    } else if (next === 'notes') {
      readingReturnSlideId = null;
      activeView = createNotesView(container, {
        snapshot: () => {
          const current = host.snapshot();
          return {
            session: current.session,
            slideId: currentSlideId(current),
            writable: current.writable,
          };
        },
        showSlide: host.showSlide,
        lang,
        labels: host.labels?.notes,
        onError: host.onError,
        signal,
      });
    } else {
      const originSlide = currentSlideId(snap);
      readingReturnSlideId = originSlide;
      activeView = createReadingView(container, {
        session: snap.session!,
        initialSlideId: originSlide,
        lang,
        labels: host.labels?.reading,
        onExit: () => {
          if (!disposed && mode === 'reading') setMode('normal');
        },
        onError: host.onError,
        signal,
      });
    }

    host.onModeChange?.(mode, previous);
  };

  const reset = (): void => {
    if (disposed) return;
    const previous = mode;
    // 换文稿或关闭当前文稿时绝不把旧视图的未提交草稿写到新上下文。
    teardownActive(false);
    activeSession = null;
    savedNormal = null;
    readingReturnSlideId = null;
    mode = 'normal';
    host.normalElement.hidden = false;
    if (previous !== 'normal') host.onModeChange?.('normal', previous);
  };

  const sync = (): void => {
    if (disposed || signal.aborted) return;
    const snap = host.snapshot();
    if (mode !== 'normal' && (!snap.session || snap.session !== activeSession)) {
      reset();
      return;
    }
    if (activeView && 'sync' in activeView) {
      activeView.sync();
    }
  };

  const destroy = (): void => {
    if (disposed) return;
    teardownActive(true);
    disposed = true;
    activeSession = null;
    savedNormal = null;
    readingReturnSlideId = null;
    mode = 'normal';
    controller.abort();
    host.normalElement.hidden = false;
    ownedContainer?.remove();
    ownedContainer = null;
  };

  signal.addEventListener(
    'abort',
    () => {
      if (!disposed) {
        teardownActive(false);
        disposed = true;
        activeSession = null;
        savedNormal = null;
        readingReturnSlideId = null;
        mode = 'normal';
        host.normalElement.hidden = false;
        ownedContainer?.remove();
        ownedContainer = null;
      }
    },
    { once: true },
  );

  return {
    get mode() {
      return mode;
    },
    setMode,
    sync,
    flush: flushActive,
    reset,
    setLang(next: EditorViewLanguage) {
      if (disposed) return;
      lang = next;
      activeView?.setLang(next);
    },
    destroy,
  };
}
