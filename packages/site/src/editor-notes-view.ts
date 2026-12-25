import { renderSlideToSvg } from '@web-ppt/core';
import { querySlideNotes, toSlide } from '@web-ppt/edit-core';
import type { SlideId } from '@web-ppt/edit-core';
import type { EditorSession } from '@web-ppt/editor';

export type NotesLanguage = 'zh' | 'en';

export interface NotesViewLabels {
  readonly heading: string;
  readonly previousSlide: string;
  readonly nextSlide: string;
  readonly pageIndicator: (current: number, total: number) => string;
  readonly notesLabel: string;
  readonly notesPlaceholder: string;
  readonly saveButton: string;
  readonly statusSynced: string;
  readonly statusDirty: string;
  readonly statusReadonly: string;
  readonly statusSaved: string;
  readonly saveError: (detail: string) => string;
}

const DEFAULT_LABELS: Readonly<Record<NotesLanguage, NotesViewLabels>> = {
  zh: {
    heading: '备注页视图',
    previousSlide: '上一页',
    nextSlide: '下一页',
    pageIndicator: (current, total) => `${current} / ${total}`,
    notesLabel: '演讲者备注',
    notesPlaceholder: '在此输入当前页的演讲者备注（失焦或按 Ctrl/Cmd+Enter 自动保存）',
    saveButton: '保存备注',
    statusSynced: '已同步',
    statusDirty: '有未保存修改',
    statusReadonly: '只读预览',
    statusSaved: '备注已保存',
    saveError: (detail) => `备注保存失败：${detail}`,
  },
  en: {
    heading: 'Notes Page View',
    previousSlide: 'Previous Slide',
    nextSlide: 'Next Slide',
    pageIndicator: (current, total) => `${current} / ${total}`,
    notesLabel: 'Speaker Notes',
    notesPlaceholder: 'Type speaker notes for this slide (auto-saves on blur or Ctrl/Cmd+Enter)',
    saveButton: 'Save Notes',
    statusSynced: 'Synced',
    statusDirty: 'Unsaved changes',
    statusReadonly: 'Read-only',
    statusSaved: 'Notes saved',
    saveError: (detail) => `Failed to save notes: ${detail}`,
  },
};

export interface NotesViewSnapshot {
  readonly session: EditorSession | null;
  readonly slideId: SlideId | null;
  readonly writable: boolean;
}

export interface NotesViewHost {
  snapshot(): NotesViewSnapshot;
  showSlide(slideId: SlideId): void;
  readonly lang?: NotesLanguage;
  readonly labels?: Partial<NotesViewLabels>;
  readonly onError?: (error: unknown) => void;
  readonly signal?: AbortSignal;
}

export interface NotesViewController {
  sync(): void;
  flush(): void;
  setLang(lang: NotesLanguage): void;
  destroy(): void;
}

const STYLE_ATTR = 'data-web-ppt-notes-view-style';

const NOTES_CSS = `
.wpt-notes{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--canvas,#dfe3e9);color:var(--ink,#172033)}
.wpt-notes-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 18px;background:var(--panel,#fff);border-bottom:1px solid var(--line,#dfe3e8);flex-shrink:0}
.wpt-notes-nav{display:flex;align-items:center;gap:8px}
.wpt-notes-nav button,.wpt-notes-save{border:1px solid var(--line,#dfe3e8);background:#fff;color:var(--ink,#172033);border-radius:7px;padding:5px 11px;font-size:13px;cursor:pointer}
.wpt-notes-save{background:var(--primary,#c2410c);border-color:var(--primary,#c2410c);color:#fff}
.wpt-notes-nav button:disabled,.wpt-notes-save:disabled{opacity:.45;cursor:not-allowed}
.wpt-notes-page{font-size:13px;font-weight:600;min-width:56px;text-align:center}
.wpt-notes-status{font-size:12px;color:var(--muted,#697386)}
.wpt-notes-status[data-tone="dirty"]{color:#b45309}
.wpt-notes-status[data-tone="error"]{color:#b91c1c}
.wpt-notes-scroll{flex:1;overflow:auto;padding:20px;display:flex;justify-content:center;align-items:flex-start}
.wpt-notes-sheet{width:min(760px,100%);background:#fff;border:1px solid var(--line,#dfe3e8);border-radius:12px;box-shadow:var(--panel-shadow,0 10px 30px rgba(15,23,42,.08));padding:22px;display:flex;flex-direction:column;gap:18px}
.wpt-notes-preview{width:100%;border:1px solid var(--line,#dfe3e8);border-radius:8px;overflow:hidden;background:#fff;display:grid;place-items:center}
.wpt-notes-preview>svg{display:block;width:100%;height:auto}
.wpt-notes-editor-wrap{display:flex;flex-direction:column;gap:8px}
.wpt-notes-editor-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.wpt-notes-editor-head label{font-size:13px;font-weight:600}
.wpt-notes-textarea{width:100%;min-height:220px;resize:vertical;border:1px solid var(--line,#dfe3e8);border-radius:8px;padding:12px 14px;font-size:14px;line-height:1.6;color:var(--ink,#172033);background:var(--panel-subtle,#f7f8fa)}
.wpt-notes-textarea:focus{background:#fff;border-color:var(--focus,#3b82f6);outline:none}
.wpt-notes-textarea:read-only{color:var(--muted,#697386);cursor:default}
@media (max-width:680px){.wpt-notes-scroll{padding:10px}.wpt-notes-sheet{padding:14px}.wpt-notes-textarea{min-height:160px}}
`;

function detectLanguage(doc: Document, preferred?: NotesLanguage): NotesLanguage {
  if (preferred) return preferred;
  return /^en(?:-|_|$)/i.test(doc.documentElement.lang) ? 'en' : 'zh';
}

function resolveLabels(lang: NotesLanguage, overrides?: Partial<NotesViewLabels>): NotesViewLabels {
  return { ...DEFAULT_LABELS[lang], ...overrides };
}

function ensureStyle(doc: Document): void {
  if (!doc.head || doc.head.querySelector(`style[${STYLE_ATTR}]`)) return;
  const style = doc.createElement('style');
  style.setAttribute(STYLE_ATTR, '');
  style.textContent = NOTES_CSS;
  doc.head.append(style);
}

export function createNotesView(container: HTMLElement, host: NotesViewHost): NotesViewController {
  const doc = container.ownerDocument;
  ensureStyle(doc);
  const controller = new AbortController();
  const { signal } = controller;
  host.signal?.addEventListener('abort', () => controller.abort(), { once: true, signal });
  if (host.signal?.aborted) controller.abort();

  let lang = detectLanguage(doc, host.lang);
  let labels = resolveLabels(lang, host.labels);
  let disposed = false;
  let generation = 0;
  let activeSession: EditorSession | null = null;
  let activeSlideId: SlideId | null = null;
  let lastSyncedModelValue = '';
  let dirty = false;

  const root = doc.createElement('section');
  root.className = 'wpt-notes';
  root.dataset.editorView = 'notes';
  root.setAttribute('aria-label', labels.heading);

  const bar = doc.createElement('header');
  bar.className = 'wpt-notes-bar';
  const titleEl = doc.createElement('strong');
  const nav = doc.createElement('div');
  nav.className = 'wpt-notes-nav';
  const prevButton = doc.createElement('button');
  prevButton.type = 'button';
  prevButton.dataset.notesPrev = '';
  const pageText = doc.createElement('span');
  pageText.className = 'wpt-notes-page';
  pageText.dataset.notesPage = '';
  const nextButton = doc.createElement('button');
  nextButton.type = 'button';
  nextButton.dataset.notesNext = '';
  nav.append(prevButton, pageText, nextButton);
  const statusEl = doc.createElement('output');
  statusEl.className = 'wpt-notes-status';
  statusEl.dataset.notesStatus = '';
  bar.append(titleEl, nav, statusEl);

  const scroll = doc.createElement('div');
  scroll.className = 'wpt-notes-scroll';
  const sheet = doc.createElement('div');
  sheet.className = 'wpt-notes-sheet';

  const preview = doc.createElement('figure');
  preview.className = 'wpt-notes-preview';
  preview.dataset.notesPreview = '';

  const editorWrap = doc.createElement('div');
  editorWrap.className = 'wpt-notes-editor-wrap';
  const editorHead = doc.createElement('div');
  editorHead.className = 'wpt-notes-editor-head';
  const textareaLabel = doc.createElement('label');
  const textarea = doc.createElement('textarea');
  textarea.className = 'wpt-notes-textarea';
  textarea.dataset.notesEditor = '';
  textarea.rows = 8;
  const saveButton = doc.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'wpt-notes-save';
  saveButton.dataset.notesSave = '';
  editorHead.append(textareaLabel, saveButton);
  editorWrap.append(editorHead, textarea);

  sheet.append(preview, editorWrap);
  scroll.append(sheet);
  root.append(bar, scroll);
  container.replaceChildren(root);

  const setStatus = (text: string, tone: 'normal' | 'dirty' | 'error' = 'normal'): void => {
    statusEl.textContent = text;
    statusEl.dataset.tone = tone;
  };

  const canWrite = (expectedSession: EditorSession | null, expectedGen: number): boolean => {
    if (disposed || signal.aborted || expectedGen !== generation) return false;
    const snap = host.snapshot();
    return !!expectedSession && snap.session === expectedSession && snap.writable && !expectedSession.editor.doc.meta.readonly;
  };

  const commitFor = (session: EditorSession | null, slideId: SlideId | null, expectedGen: number, showSaved = false): boolean => {
    if (!dirty || !session || !slideId) return false;
    if (!canWrite(session, expectedGen)) return false;
    if (!session.editor.doc.slides[slideId]) {
      dirty = false;
      return false;
    }
    const nextText = textarea.value;
    const currentText = querySlideNotes(session.editor.doc, [slideId]).value;
    if (nextText === currentText) {
      dirty = false;
      lastSyncedModelValue = currentText;
      setStatus(labels.statusSynced);
      saveButton.disabled = true;
      return false;
    }
    try {
      session.editor.exec({ type: 'SetNotes', id: slideId, text: nextText });
      dirty = false;
      lastSyncedModelValue = nextText;
      setStatus(showSaved ? labels.statusSaved : labels.statusSynced);
      saveButton.disabled = true;
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(labels.saveError(detail), 'error');
      host.onError?.(error);
      return false;
    }
  };

  const flush = (): void => {
    commitFor(activeSession, activeSlideId, generation, false);
  };

  const navigate = (offset: -1 | 1): void => {
    const snap = host.snapshot();
    if (!snap.session) return;
    flush();
    const order = snap.session.editor.doc.slideOrder;
    const currentIndex = snap.slideId ? order.indexOf(snap.slideId) : 0;
    const target = order[currentIndex + offset];
    if (target) host.showSlide(target);
  };

  prevButton.addEventListener('click', () => navigate(-1), { signal });
  nextButton.addEventListener('click', () => navigate(1), { signal });
  saveButton.addEventListener(
    'click',
    () => {
      commitFor(activeSession, activeSlideId, generation, true);
    },
    { signal },
  );

  textarea.addEventListener(
    'input',
    () => {
      if (textarea.readOnly) return;
      dirty = textarea.value !== lastSyncedModelValue;
      saveButton.disabled = !dirty;
      setStatus(dirty ? labels.statusDirty : labels.statusSynced, dirty ? 'dirty' : 'normal');
    },
    { signal },
  );

  textarea.addEventListener(
    'blur',
    () => {
      commitFor(activeSession, activeSlideId, generation, false);
    },
    { signal },
  );

  textarea.addEventListener(
    'keydown',
    (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        commitFor(activeSession, activeSlideId, generation, true);
      }
    },
    { signal },
  );

  const sync = (): void => {
    if (disposed || signal.aborted) return;
    const snap = host.snapshot();

    if (snap.session !== activeSession) {
      // 文稿切换时旧会话草稿绝不能写到新文稿；直接丢弃旧脏态并推进世代。
      activeSession = snap.session;
      activeSlideId = null;
      dirty = false;
      lastSyncedModelValue = '';
      generation++;
    } else if (snap.slideId !== activeSlideId && activeSlideId && dirty) {
      // 同一文稿切页前自动提交上一页备注，避免用户编辑丢失。
      commitFor(activeSession, activeSlideId, generation, false);
    }

    root.setAttribute('aria-label', labels.heading);
    titleEl.textContent = labels.heading;
    prevButton.textContent = labels.previousSlide;
    nextButton.textContent = labels.nextSlide;
    textareaLabel.textContent = labels.notesLabel;
    textarea.placeholder = labels.notesPlaceholder;
    saveButton.textContent = labels.saveButton;

    const session = snap.session;
    if (!session || !session.editor.doc.slideOrder.length) {
      activeSlideId = null;
      dirty = false;
      lastSyncedModelValue = '';
      preview.replaceChildren();
      textarea.value = '';
      textarea.readOnly = true;
      prevButton.disabled = true;
      nextButton.disabled = true;
      saveButton.disabled = true;
      pageText.textContent = '— / —';
      setStatus(labels.statusReadonly);
      return;
    }

    const order = session.editor.doc.slideOrder;
    const slideId = snap.slideId && session.editor.doc.slides[snap.slideId] ? snap.slideId : order[0];
    const index = order.indexOf(slideId);
    const slideChanged = slideId !== activeSlideId;
    activeSlideId = slideId;

    const writable = snap.writable && !session.editor.doc.meta.readonly && session.editor.doc.meta.source === 'pptx';
    prevButton.disabled = index <= 0;
    nextButton.disabled = index < 0 || index >= order.length - 1;
    pageText.textContent = labels.pageIndicator(index + 1, order.length);

    try {
      const presentation = session.toPresentation();
      const slide = toSlide(session.editor.doc, slideId);
      preview.style.aspectRatio = `${presentation.width} / ${presentation.height}`;
      preview.innerHTML = renderSlideToSvg(presentation, slide, { textMode: 'svg' });
    } catch (error) {
      preview.replaceChildren();
      host.onError?.(error);
    }

    const modelNotes = querySlideNotes(session.editor.doc, [slideId]).value;
    const modelChangedExternally = modelNotes !== lastSyncedModelValue;
    textarea.readOnly = !writable;

    if (slideChanged || !dirty || modelChangedExternally) {
      textarea.value = modelNotes;
      lastSyncedModelValue = modelNotes;
      dirty = false;
    }

    saveButton.disabled = !writable || !dirty;
    if (!writable) setStatus(labels.statusReadonly);
    else if (dirty) setStatus(labels.statusDirty, 'dirty');
    else setStatus(labels.statusSynced);
  };

  const destroy = (): void => {
    if (disposed) return;
    disposed = true;
    generation++;
    activeSession = null;
    activeSlideId = null;
    dirty = false;
    controller.abort();
    root.remove();
  };

  signal.addEventListener(
    'abort',
    () => {
      if (!disposed) {
        disposed = true;
        generation++;
        activeSession = null;
        activeSlideId = null;
        dirty = false;
        root.remove();
      }
    },
    { once: true },
  );

  sync();

  return {
    sync,
    flush,
    setLang(next: NotesLanguage) {
      if (disposed) return;
      lang = next;
      labels = resolveLabels(lang, host.labels);
      sync();
    },
    destroy,
  };
}
