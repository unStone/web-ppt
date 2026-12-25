import type { ShapeElement, TextBody } from '@web-ppt/core';
import { effectiveElement, textRunEditLength } from '@web-ppt/edit-core';
import type { EditDoc, Editor, ElementId, SlideId, TextEditOp, TextPosition } from '@web-ppt/edit-core';
import type { EditorSession } from '@web-ppt/editor';

export type OutlineLanguage = 'zh' | 'en';

export interface OutlineLabels {
  readonly heading: string;
  readonly summary: (count: number) => string;
  readonly addSlide: string;
  readonly slideNumber: (index: number) => string;
  readonly hiddenSlide: string;
  readonly titlePlaceholder: string;
  readonly noTitleBox: string;
  readonly bodyPlaceholder: string;
  readonly emptyBody: string;
  readonly formulaReadonly: string;
  readonly readonlyNotice: string;
  readonly promote: string;
  readonly demote: string;
  readonly levelBadge: (level: number) => string;
  readonly commitError: (detail: string) => string;
}

export type OutlineViewLabels = OutlineLabels;

const DEFAULT_LABELS: Readonly<Record<OutlineLanguage, OutlineLabels>> = {
  zh: {
    heading: '大纲视图',
    summary: (count) => `共 ${count} 页`,
    addSlide: '新建幻灯片',
    slideNumber: (index) => `第 ${index} 页`,
    hiddenSlide: '隐藏',
    titlePlaceholder: '输入幻灯片标题（按回车新建一页）',
    noTitleBox: '当前页没有可编辑的标题文本框',
    bodyPlaceholder: '输入正文段落（Tab 降级，Shift+Tab 升级，回车新增段）',
    emptyBody: '无正文段落',
    formulaReadonly: '含公式段落请在普通视图中编辑',
    readonlyNotice: '当前文稿为只读状态，仅可浏览大纲',
    promote: '提升级别',
    demote: '降低级别',
    levelBadge: (level) => `L${level + 1}`,
    commitError: (detail) => `大纲更新失败：${detail}`,
  },
  en: {
    heading: 'Outline View',
    summary: (count) => `${count} ${count === 1 ? 'slide' : 'slides'}`,
    addSlide: 'New Slide',
    slideNumber: (index) => `Slide ${index}`,
    hiddenSlide: 'Hidden',
    titlePlaceholder: 'Enter slide title (Press Enter for a new slide)',
    noTitleBox: 'No editable title text box on this slide',
    bodyPlaceholder: 'Enter body paragraph (Tab to demote, Shift+Tab to promote, Enter for new paragraph)',
    emptyBody: 'No body paragraphs',
    formulaReadonly: 'Paragraph contains a formula; edit it in Normal view',
    readonlyNotice: 'Read-only presentation; outline is view-only',
    promote: 'Promote level',
    demote: 'Demote level',
    levelBadge: (level) => `L${level + 1}`,
    commitError: (detail) => `Outline update failed: ${detail}`,
  },
};

const NON_CONTENT_PLACEHOLDERS = new Set(['hdr', 'ftr', 'dt', 'sldNum']);
const TITLE_PLACEHOLDERS = new Set(['title', 'ctrTitle']);
const MAX_PARAGRAPH_LEVEL = 8;

export interface OutlineParagraphItem {
  readonly elementId: ElementId;
  readonly paragraphIndex: number;
  readonly level: number;
  readonly text: string;
  readonly hasFormula: boolean;
  readonly locked: boolean;
}

export interface OutlineTitleItem {
  readonly elementId: ElementId;
  readonly text: string;
  readonly hasFormula: boolean;
  readonly locked: boolean;
}

export interface OutlineSlideItem {
  readonly slideId: SlideId;
  readonly index: number;
  readonly hidden: boolean;
  readonly title: OutlineTitleItem | null;
  readonly body: readonly OutlineParagraphItem[];
}

export interface OutlineViewSnapshot {
  readonly session: EditorSession | null;
  readonly slideId: SlideId | null;
  readonly writable: boolean;
}

export interface OutlineViewHost {
  snapshot(): OutlineViewSnapshot;
  showSlide(slideId: SlideId): void;
  readonly lang?: OutlineLanguage;
  readonly labels?: Partial<OutlineLabels>;
  readonly onError?: (error: unknown) => void;
  readonly signal?: AbortSignal;
}

export interface OutlineViewController {
  sync(): void;
  flush(): void;
  setLang(lang: OutlineLanguage): void;
  destroy(): void;
}

const STYLE_ATTR = 'data-web-ppt-outline-view-style';

const OUTLINE_CSS = `
.wpt-outline{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--panel-subtle,#f7f8fa);color:var(--ink,#172033)}
.wpt-outline-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 18px;background:var(--panel,#fff);border-bottom:1px solid var(--line,#dfe3e8);flex-shrink:0}
.wpt-outline-bar-meta{display:flex;align-items:center;gap:10px;min-width:0}
.wpt-outline-bar strong{font-size:14px}
.wpt-outline-bar small{color:var(--muted,#697386);font-size:12px}
.wpt-outline-add{border:1px solid var(--line,#dfe3e8);background:var(--panel,#fff);color:var(--ink,#172033);border-radius:7px;padding:6px 12px;font-size:13px;cursor:pointer}
.wpt-outline-add:hover:not(:disabled){border-color:var(--accent,#f05a28);color:var(--accent,#f05a28)}
.wpt-outline-add:disabled{opacity:.45;cursor:not-allowed}
.wpt-outline-notice{margin:8px 18px 0;padding:7px 11px;border-radius:8px;background:#fef3c7;color:#92400e;font-size:12px}
.wpt-outline-list{flex:1;overflow:auto;padding:16px 18px 28px;display:flex;flex-direction:column;gap:12px}
.wpt-outline-slide{background:var(--panel,#fff);border:1px solid var(--line,#dfe3e8);border-radius:10px;padding:12px 14px;box-shadow:0 1px 2px rgba(15,23,42,.04);transition:border-color .12s,box-shadow .12s}
.wpt-outline-slide[data-active="true"]{border-color:var(--accent,#f05a28);box-shadow:0 0 0 2px var(--accent-soft,#fff0ea)}
.wpt-outline-head{display:flex;align-items:center;gap:10px}
.wpt-outline-num{flex-shrink:0;min-width:64px;padding:4px 9px;border:1px solid var(--line,#dfe3e8);border-radius:6px;background:var(--panel-subtle,#f7f8fa);color:var(--ink,#172033);font-size:12px;font-weight:600;cursor:pointer;text-align:center}
.wpt-outline-slide[data-active="true"] .wpt-outline-num{background:var(--accent-soft,#fff0ea);border-color:var(--accent,#f05a28);color:var(--primary,#c2410c)}
.wpt-outline-hidden{flex-shrink:0;padding:2px 6px;border-radius:999px;background:#e2e8f0;color:#475569;font-size:11px}
.wpt-outline-title{flex:1;min-width:0;border:1px solid transparent;border-radius:6px;padding:6px 8px;font-size:15px;font-weight:600;color:var(--ink,#172033);background:transparent}
.wpt-outline-title:hover:not(:read-only){background:var(--panel-subtle,#f7f8fa)}
.wpt-outline-title:focus{background:#fff;border-color:var(--focus,#3b82f6);outline:none}
.wpt-outline-title-empty{flex:1;font-size:13px;color:var(--muted,#697386);padding:6px 8px}
.wpt-outline-body{list-style:none;margin:8px 0 0 24px;padding:0;display:flex;flex-direction:column;gap:4px}
.wpt-outline-para{display:flex;align-items:center;gap:6px}
.wpt-outline-lvl{flex-shrink:0;font-size:11px;color:var(--muted,#697386);min-width:22px;text-align:center}
.wpt-outline-input{flex:1;min-width:0;border:1px solid transparent;border-radius:6px;padding:5px 8px;font-size:13px;color:var(--ink,#172033);background:transparent}
.wpt-outline-input:hover:not(:read-only){background:var(--panel-subtle,#f7f8fa)}
.wpt-outline-input:focus{background:#fff;border-color:var(--focus,#3b82f6);outline:none}
.wpt-outline-input:read-only,.wpt-outline-title:read-only{color:var(--muted,#697386);cursor:default}
.wpt-outline-step{flex-shrink:0;width:24px;height:24px;border:1px solid var(--line,#dfe3e8);border-radius:5px;background:#fff;color:var(--ink,#172033);font-size:12px;line-height:1;cursor:pointer;padding:0}
.wpt-outline-step:disabled{opacity:.35;cursor:not-allowed}
.wpt-outline-empty{margin:6px 0 0 74px;font-size:12px;color:var(--muted,#697386)}
@media (max-width:680px){.wpt-outline-list{padding:10px}.wpt-outline-body{margin-left:8px}}
`;

function detectLanguage(doc: Document, preferred?: OutlineLanguage): OutlineLanguage {
  if (preferred) return preferred;
  return /^en(?:-|_|$)/i.test(doc.documentElement.lang) ? 'en' : 'zh';
}

function resolveLabels(lang: OutlineLanguage, overrides?: Partial<OutlineLabels>): OutlineLabels {
  return { ...DEFAULT_LABELS[lang], ...overrides };
}

function ensureStyle(doc: Document): void {
  if (!doc.head || doc.head.querySelector(`style[${STYLE_ATTR}]`)) return;
  const style = doc.createElement('style');
  style.setAttribute(STYLE_ATTR, '');
  style.textContent = OUTLINE_CSS;
  doc.head.append(style);
}

function isRecordHidden(doc: EditDoc, id: ElementId): boolean {
  let cursor: ElementId | undefined = id;
  while (cursor) {
    const record: EditDoc['elements'][string] | undefined = doc.elements[cursor];
    if (!record) return true;
    if (record.meta.hiddenByUser === true) return true;
    cursor = doc.elements[record.parent] ? record.parent : undefined;
  }
  return false;
}

function isRecordLocked(doc: EditDoc, id: ElementId): boolean {
  let cursor: ElementId | undefined = id;
  while (cursor) {
    const record: EditDoc['elements'][string] | undefined = doc.elements[cursor];
    if (!record) return true;
    if (record.meta.locked === true) return true;
    cursor = doc.elements[record.parent] ? record.parent : undefined;
  }
  return false;
}

function editableTextBody(doc: EditDoc, id: ElementId): { shape: ShapeElement; body: TextBody } | null {
  const record = doc.elements[id];
  if (!record || record.meta.editable !== 'full' || record.src.kind !== 'shape') return null;
  if (isRecordHidden(doc, id)) return null;
  const placeholderType = record.src.editInfo?.placeholder?.type;
  if (placeholderType && NON_CONTENT_PLACEHOLDERS.has(placeholderType)) return null;
  const effective = effectiveElement(doc, id);
  if (effective.kind !== 'shape') return null;
  const body = effective.text ?? record.meta.textTemplate ?? null;
  if (!body) return null;
  return { shape: effective, body };
}

function paragraphPlainText(body: TextBody, index: number): { text: string; hasFormula: boolean } {
  const paragraph = body.paragraphs[index];
  if (!paragraph) return { text: '', hasFormula: false };
  let hasFormula = false;
  const parts: string[] = [];
  for (const run of paragraph.runs) {
    if (run.math?.length) {
      hasFormula = true;
      parts.push('[fx]');
    } else {
      parts.push(run.text);
    }
  }
  return { text: parts.join(''), hasFormula };
}

function collectSlideShapes(doc: EditDoc, ids: readonly ElementId[]): Array<{ id: ElementId; shape: ShapeElement; body: TextBody }> {
  const result: Array<{ id: ElementId; shape: ShapeElement; body: TextBody }> = [];
  const visit = (list: readonly ElementId[]): void => {
    for (const id of list) {
      const record = doc.elements[id];
      if (!record || isRecordHidden(doc, id)) continue;
      if (record.src.kind === 'group' && record.children?.length) {
        visit(record.children);
        continue;
      }
      const resolved = editableTextBody(doc, id);
      if (resolved) result.push({ id, shape: resolved.shape, body: resolved.body });
    }
  };
  visit(ids);
  return result;
}

/** 将整份 EditDoc 投影为确定性的大纲结构，便于视图渲染与自动化验证。 */
export function projectOutline(doc: EditDoc): OutlineSlideItem[] {
  return doc.slideOrder.map((slideId, index) => {
    const slide = doc.slides[slideId];
    const hidden = slide?.ovr.hidden ?? slide?.src.hidden ?? false;
    const shapes = slide ? collectSlideShapes(doc, slide.children) : [];
    const titleCandidate =
      shapes.find((candidate) => TITLE_PLACEHOLDERS.has(candidate.shape.editInfo?.placeholder?.type ?? '')) ?? shapes[0] ?? null;

    let title: OutlineTitleItem | null = null;
    const body: OutlineParagraphItem[] = [];

    if (titleCandidate) {
      const locked = isRecordLocked(doc, titleCandidate.id);
      const first = paragraphPlainText(titleCandidate.body, 0);
      title = {
        elementId: titleCandidate.id,
        text: first.text,
        hasFormula: first.hasFormula,
        locked,
      };
      // 标题框中的后续段落保留在正文列表里，避免多段标题框截断不可见。
      for (let p = 1; p < titleCandidate.body.paragraphs.length; p++) {
        const info = paragraphPlainText(titleCandidate.body, p);
        body.push({
          elementId: titleCandidate.id,
          paragraphIndex: p,
          level: titleCandidate.body.paragraphs[p].lvl,
          text: info.text,
          hasFormula: info.hasFormula,
          locked,
        });
      }
    }

    for (const candidate of shapes) {
      if (candidate === titleCandidate) continue;
      const locked = isRecordLocked(doc, candidate.id);
      for (let p = 0; p < candidate.body.paragraphs.length; p++) {
        const info = paragraphPlainText(candidate.body, p);
        body.push({
          elementId: candidate.id,
          paragraphIndex: p,
          level: candidate.body.paragraphs[p].lvl,
          text: info.text,
          hasFormula: info.hasFormula,
          locked,
        });
      }
    }

    return { slideId, index, hidden, title, body };
  });
}

function paragraphBounds(body: TextBody, paragraphIndex: number): { from: TextPosition; to: TextPosition } | null {
  const paragraph = body.paragraphs[paragraphIndex];
  if (!paragraph) return null;
  const from: TextPosition = { p: paragraphIndex, r: 0, off: 0 };
  if (!paragraph.runs.length) return { from, to: from };
  const lastRun = paragraph.runs.length - 1;
  return {
    from,
    to: { p: paragraphIndex, r: lastRun, off: textRunEditLength(paragraph.runs[lastRun]) },
  };
}

/** 将大纲某一段的文本改动经 EditText 写入 EditDoc，进入统一撤销栈。 */
export function commitOutlineParagraphText(editor: Editor, elementId: ElementId, paragraphIndex: number, nextText: string): boolean {
  if (editor.doc.meta.readonly || isRecordLocked(editor.doc, elementId)) return false;
  const resolved = editableTextBody(editor.doc, elementId);
  if (!resolved) return false;
  const current = paragraphPlainText(resolved.body, paragraphIndex);
  if (current.hasFormula) return false;
  const normalized = nextText.replace(/\r\n?/g, ' ').replace(/\n/g, ' ');
  if (normalized === current.text) return false;
  const bounds = paragraphBounds(resolved.body, paragraphIndex);
  if (!bounds) return false;
  const op: TextEditOp = { type: 'replace', from: bounds.from, to: bounds.to, text: normalized };
  editor.exec({ type: 'EditText', id: elementId, ops: [op] });
  return true;
}

/** 在指定段落末尾拆分新段，使正文回车可连续新增大纲条目。 */
export function insertOutlineParagraphAfter(editor: Editor, elementId: ElementId, paragraphIndex: number): number | null {
  if (editor.doc.meta.readonly || isRecordLocked(editor.doc, elementId)) return null;
  const resolved = editableTextBody(editor.doc, elementId);
  if (!resolved) return null;
  const bounds = paragraphBounds(resolved.body, paragraphIndex);
  if (!bounds) return null;
  editor.exec({ type: 'EditText', id: elementId, ops: [{ type: 'splitParagraph', at: bounds.to }] });
  return paragraphIndex + 1;
}

/** 通过 SetParaProps 调整大纲段落层级（Tab 降级 +1，Shift+Tab 升级 -1），自动进入撤销栈。 */
export function adjustOutlineParagraphLevel(editor: Editor, elementId: ElementId, paragraphIndex: number, delta: -1 | 1): boolean {
  if (editor.doc.meta.readonly || isRecordLocked(editor.doc, elementId)) return false;
  const resolved = editableTextBody(editor.doc, elementId);
  if (!resolved) return false;
  const paragraph = resolved.body.paragraphs[paragraphIndex];
  if (!paragraph) return false;
  const next = Math.max(0, Math.min(MAX_PARAGRAPH_LEVEL, paragraph.lvl + delta));
  if (next === paragraph.lvl) return false;
  const caret: TextPosition = { p: paragraphIndex, r: 0, off: 0 };
  editor.exec({
    type: 'SetParaProps',
    id: elementId,
    range: { from: caret, to: caret },
    props: { level: next },
  });
  return true;
}

function layoutPlaceholderTypes(layout: EditDoc['layouts'][string] | undefined): Set<string> {
  const types = new Set<string>();
  if (!layout) return types;
  for (const element of layout.elements) {
    const type = element.editInfo?.placeholder?.type;
    if (type) types.add(type);
  }
  return types;
}

function chooseOutlineLayout(doc: EditDoc, afterSlideId: SlideId | null): string | null {
  const contentLayout = doc.layoutOrder.find((id) => {
    const types = layoutPlaceholderTypes(doc.layouts[id]);
    return (types.has('title') || types.has('ctrTitle')) && types.has('body');
  });
  if (afterSlideId) {
    const currentLayoutId = doc.slides[afterSlideId]?.layoutId;
    const currentTypes = layoutPlaceholderTypes(currentLayoutId ? doc.layouts[currentLayoutId] : undefined);
    // 封面标题页后按回车默认接“标题和内容”版式，与桌面 PowerPoint 大纲体验一致。
    if (currentTypes.has('ctrTitle') && contentLayout) {
      return contentLayout;
    }
    if (currentLayoutId && doc.layouts[currentLayoutId]) return currentLayoutId;
  }
  return contentLayout ?? doc.layoutOrder[0] ?? null;
}

/** 通过 AddSlide 在当前页后插入新幻灯片，返回新建页 ID。 */
export function addOutlineSlideAfter(editor: Editor, afterSlideId: SlideId | null): SlideId | null {
  const { doc } = editor;
  if (doc.meta.readonly || doc.meta.source !== 'pptx' || !doc.package) return null;
  const layoutId = chooseOutlineLayout(doc, afterSlideId);
  if (!layoutId) return null;
  const targetAfter = afterSlideId && doc.slides[afterSlideId] ? afterSlideId : (doc.slideOrder[doc.slideOrder.length - 1] ?? null);
  const result = editor.exec({ type: 'AddSlide', layoutId, at: { after: targetAfter } });
  return [...result.createdSlides][0] ?? null;
}

interface PendingFocusTarget {
  readonly slideId: SlideId;
  readonly role: 'title' | 'body';
  readonly elementId?: ElementId;
  readonly paragraphIndex?: number;
}

export function createOutlineView(container: HTMLElement, host: OutlineViewHost): OutlineViewController {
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
  let pendingFocus: PendingFocusTarget | null = null;
  let activeInput: {
    readonly session: EditorSession;
    readonly generation: number;
    readonly element: HTMLInputElement;
    readonly elementId: ElementId;
    readonly paragraphIndex: number;
  } | null = null;

  const root = doc.createElement('section');
  root.className = 'wpt-outline';
  root.dataset.editorView = 'outline';
  root.setAttribute('aria-label', labels.heading);

  const bar = doc.createElement('header');
  bar.className = 'wpt-outline-bar';
  const meta = doc.createElement('div');
  meta.className = 'wpt-outline-bar-meta';
  const heading = doc.createElement('strong');
  const summary = doc.createElement('small');
  meta.append(heading, summary);
  const addButton = doc.createElement('button');
  addButton.type = 'button';
  addButton.className = 'wpt-outline-add';
  addButton.dataset.outlineAddSlide = '';
  bar.append(meta, addButton);

  const noticeEl = doc.createElement('div');
  noticeEl.className = 'wpt-outline-notice';
  noticeEl.setAttribute('role', 'status');
  noticeEl.hidden = true;

  const list = doc.createElement('div');
  list.className = 'wpt-outline-list';
  list.dataset.outlineList = '';

  root.append(bar, noticeEl, list);
  container.replaceChildren(root);

  const reportError = (error: unknown): void => {
    const detail = error instanceof Error ? error.message : String(error);
    noticeEl.textContent = labels.commitError(detail);
    noticeEl.hidden = false;
    host.onError?.(error);
  };

  const canMutate = (expectedSession: EditorSession | null, expectedGen: number): boolean => {
    if (disposed || signal.aborted || expectedGen !== generation) return false;
    const snap = host.snapshot();
    return !!expectedSession && snap.session === expectedSession && snap.writable && !expectedSession.editor.doc.meta.readonly;
  };

  const commitActive = (): void => {
    const pending = activeInput;
    activeInput = null;
    if (!pending) return;
    if (!canMutate(pending.session, pending.generation)) return;
    try {
      commitOutlineParagraphText(pending.session.editor, pending.elementId, pending.paragraphIndex, pending.element.value);
    } catch (error) {
      reportError(error);
    }
  };

  const triggerAddSlide = (afterSlideId: SlideId | null): void => {
    commitActive();
    const snap = host.snapshot();
    const currentGen = generation;
    if (!canMutate(snap.session, currentGen) || !snap.session) return;
    try {
      const created = addOutlineSlideAfter(snap.session.editor, afterSlideId);
      if (!created) return;
      pendingFocus = { slideId: created, role: 'title' };
      host.showSlide(created);
      sync();
    } catch (error) {
      reportError(error);
    }
  };

  addButton.addEventListener(
    'click',
    () => {
      const snap = host.snapshot();
      triggerAddSlide(snap.slideId);
    },
    { signal },
  );

  const findOutlineInput = (
    role: 'title' | 'body',
    match: { readonly slideId?: SlideId; readonly elementId?: ElementId; readonly paragraphIndex?: number },
  ): HTMLInputElement | null => {
    for (const candidate of list.querySelectorAll<HTMLInputElement>('input[data-outline-role]')) {
      if (candidate.dataset.outlineRole !== role) continue;
      if (role === 'title' && match.slideId !== undefined && candidate.dataset.slideId === match.slideId) return candidate;
      if (
        match.elementId !== undefined
        && candidate.dataset.elementId === match.elementId
        && Number(candidate.dataset.paragraphIndex ?? '0') === (match.paragraphIndex ?? 0)
      ) {
        return candidate;
      }
    }
    return null;
  };

  const applyPendingFocus = (): void => {
    if (!pendingFocus) return;
    const target = pendingFocus;
    pendingFocus = null;
    const input = findOutlineInput(target.role, target);
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  };

  const sync = (): void => {
    if (disposed || signal.aborted) return;
    const snap = host.snapshot();
    if (snap.session !== activeSession) {
      activeInput = null;
      activeSession = snap.session;
      generation++;
    }
    const currentGen = generation;
    const session = snap.session;
    const writable = !!session && snap.writable && !session.editor.doc.meta.readonly;

    root.setAttribute('aria-label', labels.heading);
    heading.textContent = labels.heading;
    addButton.textContent = labels.addSlide;

    if (!session) {
      summary.textContent = labels.summary(0);
      addButton.disabled = true;
      noticeEl.hidden = true;
      list.replaceChildren();
      return;
    }

    const items = projectOutline(session.editor.doc);
    summary.textContent = labels.summary(items.length);
    addButton.disabled = !writable || !session.editor.doc.layoutOrder.length;
    if (!writable) {
      noticeEl.textContent = labels.readonlyNotice;
      noticeEl.hidden = false;
    } else {
      noticeEl.hidden = true;
    }

    // 记录焦点，尽量在同文档结构刷新时维持平滑编辑体验。
    const focused = doc.activeElement instanceof HTMLInputElement && list.contains(doc.activeElement) ? doc.activeElement : null;
    const focusedKey = focused
      ? {
          role: focused.dataset.outlineRole as 'title' | 'body' | undefined,
          slideId: focused.dataset.slideId,
          elementId: focused.dataset.elementId,
          paragraphIndex: Number(focused.dataset.paragraphIndex ?? '0'),
          selectionStart: focused.selectionStart,
          selectionEnd: focused.selectionEnd,
        }
      : null;

    const fragment = doc.createDocumentFragment();

    for (const item of items) {
      const card = doc.createElement('article');
      card.className = 'wpt-outline-slide';
      card.dataset.slideId = item.slideId;
      card.dataset.active = String(item.slideId === snap.slideId);

      const head = doc.createElement('div');
      head.className = 'wpt-outline-head';

      const numButton = doc.createElement('button');
      numButton.type = 'button';
      numButton.className = 'wpt-outline-num';
      numButton.dataset.outlineSelectSlide = item.slideId;
      numButton.textContent = labels.slideNumber(item.index + 1);
      numButton.setAttribute('aria-current', String(item.slideId === snap.slideId));
      numButton.addEventListener(
        'click',
        () => {
          commitActive();
          if (!disposed && !signal.aborted && currentGen === generation) host.showSlide(item.slideId);
        },
        { signal },
      );
      head.append(numButton);

      if (item.hidden) {
        const badge = doc.createElement('span');
        badge.className = 'wpt-outline-hidden';
        badge.textContent = labels.hiddenSlide;
        head.append(badge);
      }

      if (item.title) {
        const titleItem = item.title;
        const input = doc.createElement('input');
        input.type = 'text';
        input.className = 'wpt-outline-title';
        input.value = titleItem.text;
        input.placeholder = titleItem.hasFormula ? labels.formulaReadonly : labels.titlePlaceholder;
        input.readOnly = !writable || titleItem.locked || titleItem.hasFormula;
        input.dataset.outlineRole = 'title';
        input.dataset.slideId = item.slideId;
        input.dataset.elementId = titleItem.elementId;
        input.dataset.paragraphIndex = '0';
        input.setAttribute('aria-label', `${labels.slideNumber(item.index + 1)} ${labels.titlePlaceholder}`);

        input.addEventListener(
          'focus',
          () => {
            if (snap.slideId !== item.slideId && currentGen === generation) host.showSlide(item.slideId);
            activeInput = {
              session,
              generation: currentGen,
              element: input,
              elementId: titleItem.elementId,
              paragraphIndex: 0,
            };
          },
          { signal },
        );
        input.addEventListener(
          'blur',
          () => {
            if (activeInput?.element === input) commitActive();
          },
          { signal },
        );
        input.addEventListener(
          'change',
          () => {
            if (!canMutate(session, currentGen)) return;
            try {
              commitOutlineParagraphText(session.editor, titleItem.elementId, 0, input.value);
            } catch (error) {
              reportError(error);
            }
          },
          { signal },
        );
        input.addEventListener(
          'keydown',
          (event) => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            triggerAddSlide(item.slideId);
          },
          { signal },
        );
        head.append(input);
      } else {
        const emptyTitle = doc.createElement('span');
        emptyTitle.className = 'wpt-outline-title-empty';
        emptyTitle.textContent = labels.noTitleBox;
        head.append(emptyTitle);
      }

      card.append(head);

      if (item.body.length) {
        const ul = doc.createElement('ul');
        ul.className = 'wpt-outline-body';
        for (const para of item.body) {
          const li = doc.createElement('li');
          li.className = 'wpt-outline-para';
          li.dataset.level = String(para.level);
          li.style.marginInlineStart = `${para.level * 20}px`;

          const lvl = doc.createElement('span');
          lvl.className = 'wpt-outline-lvl';
          lvl.textContent = labels.levelBadge(para.level);

          const editablePara = writable && !para.locked && !para.hasFormula;
          const input = doc.createElement('input');
          input.type = 'text';
          input.className = 'wpt-outline-input';
          input.value = para.text;
          input.placeholder = para.hasFormula ? labels.formulaReadonly : labels.bodyPlaceholder;
          input.readOnly = !editablePara;
          input.dataset.outlineRole = 'body';
          input.dataset.slideId = item.slideId;
          input.dataset.elementId = para.elementId;
          input.dataset.paragraphIndex = String(para.paragraphIndex);
          input.dataset.level = String(para.level);

          const changeLevel = (delta: -1 | 1): void => {
            if (!canMutate(session, currentGen)) return;
            try {
              commitOutlineParagraphText(session.editor, para.elementId, para.paragraphIndex, input.value);
              const changed = adjustOutlineParagraphLevel(session.editor, para.elementId, para.paragraphIndex, delta);
              if (changed) {
                pendingFocus = {
                  slideId: item.slideId,
                  role: 'body',
                  elementId: para.elementId,
                  paragraphIndex: para.paragraphIndex,
                };
                sync();
              }
            } catch (error) {
              reportError(error);
            }
          };

          input.addEventListener(
            'focus',
            () => {
              if (snap.slideId !== item.slideId && currentGen === generation) host.showSlide(item.slideId);
              activeInput = {
                session,
                generation: currentGen,
                element: input,
                elementId: para.elementId,
                paragraphIndex: para.paragraphIndex,
              };
            },
            { signal },
          );
          input.addEventListener(
            'blur',
            () => {
              if (activeInput?.element === input) commitActive();
            },
            { signal },
          );
          input.addEventListener(
            'change',
            () => {
              if (!canMutate(session, currentGen)) return;
              try {
                commitOutlineParagraphText(session.editor, para.elementId, para.paragraphIndex, input.value);
              } catch (error) {
                reportError(error);
              }
            },
            { signal },
          );
          input.addEventListener(
            'keydown',
            (event) => {
              if (event.isComposing) return;
              if (event.key === 'Tab') {
                event.preventDefault();
                changeLevel(event.shiftKey ? -1 : 1);
                return;
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                if (!canMutate(session, currentGen)) return;
                try {
                  commitOutlineParagraphText(session.editor, para.elementId, para.paragraphIndex, input.value);
                  const createdIndex = insertOutlineParagraphAfter(session.editor, para.elementId, para.paragraphIndex);
                  if (createdIndex !== null) {
                    pendingFocus = {
                      slideId: item.slideId,
                      role: 'body',
                      elementId: para.elementId,
                      paragraphIndex: createdIndex,
                    };
                    sync();
                  }
                } catch (error) {
                  reportError(error);
                }
              }
            },
            { signal },
          );

          const promoteBtn = doc.createElement('button');
          promoteBtn.type = 'button';
          promoteBtn.className = 'wpt-outline-step';
          promoteBtn.dataset.outlinePromote = '';
          promoteBtn.textContent = '‹';
          promoteBtn.title = labels.promote;
          promoteBtn.setAttribute('aria-label', labels.promote);
          promoteBtn.disabled = !editablePara || para.level <= 0;
          promoteBtn.addEventListener('click', () => changeLevel(-1), { signal });

          const demoteBtn = doc.createElement('button');
          demoteBtn.type = 'button';
          demoteBtn.className = 'wpt-outline-step';
          demoteBtn.dataset.outlineDemote = '';
          demoteBtn.textContent = '›';
          demoteBtn.title = labels.demote;
          demoteBtn.setAttribute('aria-label', labels.demote);
          demoteBtn.disabled = !editablePara || para.level >= MAX_PARAGRAPH_LEVEL;
          demoteBtn.addEventListener('click', () => changeLevel(1), { signal });

          li.append(lvl, input, promoteBtn, demoteBtn);
          ul.append(li);
        }
        card.append(ul);
      } else {
        const empty = doc.createElement('p');
        empty.className = 'wpt-outline-empty';
        empty.textContent = labels.emptyBody;
        card.append(empty);
      }

      fragment.append(card);
    }

    list.replaceChildren(fragment);

    if (pendingFocus) {
      applyPendingFocus();
    } else if (focusedKey?.role && focusedKey.elementId) {
      const restored = findOutlineInput(focusedKey.role, {
        elementId: focusedKey.elementId,
        paragraphIndex: focusedKey.paragraphIndex,
      });
      if (restored) {
        restored.focus();
        if (focusedKey.selectionStart !== null && focusedKey.selectionEnd !== null) {
          const max = restored.value.length;
          restored.setSelectionRange(Math.min(focusedKey.selectionStart, max), Math.min(focusedKey.selectionEnd, max));
        }
      }
    }
  };

  const destroy = (): void => {
    if (disposed) return;
    disposed = true;
    generation++;
    activeInput = null;
    activeSession = null;
    pendingFocus = null;
    controller.abort();
    root.remove();
  };

  signal.addEventListener(
    'abort',
    () => {
      if (!disposed) {
        disposed = true;
        generation++;
        activeInput = null;
        activeSession = null;
        root.remove();
      }
    },
    { once: true },
  );

  sync();

  return {
    sync,
    flush: commitActive,
    setLang(next: OutlineLanguage) {
      if (disposed) return;
      lang = next;
      labels = resolveLabels(lang, host.labels);
      sync();
    },
    destroy,
  };
}
