import type { Context } from 'cordis';
import { groupSteps, type SlideComment } from '@web-ppt/core';
import type { EditDoc, Editor, ElementId, SlideId } from '@web-ppt/edit-core';
import { createCommentEditor } from '@web-ppt/edit-core/comments';
import type { EditorSession, SlideEditor } from '@web-ppt/editor';
import { message, type SiteNotice } from './i18n/message';
import { setAttributeText, setMessage, setText, t } from './i18n/runtime';
import { encodePinComment, formatSelectionAnchor, parsePinComment, type ParsedPinComment, type PinStatus } from './live-collab-protocol';

export interface ElementBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface ReviewPinsOptions {
  readonly session: EditorSession;
  readonly view: SlideEditor;
  readonly defaultAuthor: () => string;
  readonly writable: () => boolean;
  readonly notice: SiteNotice;
  readonly isAgentAuthor?: (author: string) => boolean;
  readonly onCopyAnchor?: (anchor: string) => void;
  readonly onPlacingChange?: (placing: boolean) => void;
  readonly onSlideChange?: (slideId: SlideId) => void;
  readonly signal?: AbortSignal;
}

export interface ReviewPinsController {
  readonly placing: boolean;
  readonly openOnly: boolean;
  setPlacing(active: boolean): void;
  togglePlacing(): boolean;
  setOpenOnly(openOnly: boolean): void;
  openPin(commentId: string): void;
  sync(): void;
  dispose(): void;
}

interface PinThread {
  readonly index: number;
  readonly root: SlideComment & { readonly id: string };
  readonly parsed: ParsedPinComment;
  readonly status: PinStatus;
  readonly replies: readonly (SlideComment & { readonly id: string })[];
  readonly x: number;
  readonly y: number;
}

const REVIEW_PINS_STYLE_ID = 'web-ppt-review-pins-style';

function ensureReviewPinsStyle(doc: Document): void {
  if (doc.getElementById(REVIEW_PINS_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = REVIEW_PINS_STYLE_ID;
  style.textContent = `
.review-pins-layer{position:absolute;inset:0;pointer-events:none;z-index:12;overflow:visible}
.review-pins-capture{position:absolute;inset:0;z-index:11;cursor:crosshair;pointer-events:auto;background:rgba(240,90,40,.04);outline:2px dashed rgba(240,90,40,.55);outline-offset:-2px}
.review-pins-capture[hidden]{display:none}
.review-pin-marker{position:absolute;transform:translate(-50%,-50%);pointer-events:auto;display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:26px;padding:0 6px;gap:3px;border:2px solid #fff;border-radius:999px 999px 999px 3px;background:#e04f1f;color:#fff;font:700 11px/1 ui-sans-serif,system-ui,sans-serif;box-shadow:0 4px 14px rgba(15,23,42,.32);cursor:pointer;transition:transform .14s ease,background .14s ease}
.review-pin-marker:hover,.review-pin-marker[aria-expanded="true"]{transform:translate(-50%,-50%) scale(1.12)}
.review-pin-marker.is-resolved{background:#15803d;opacity:.88}
.review-pin-marker-count{font-size:10px;opacity:.92;padding:1px 4px;border-radius:999px;background:rgba(0,0,0,.22)}
.review-pin-banner{position:fixed;top:106px;left:50%;transform:translateX(-50%);z-index:60;display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:999px;background:#111827;color:#f8fafc;font-size:12.5px;box-shadow:0 12px 32px rgba(15,23,42,.35)}
.review-pin-banner[hidden]{display:none}
.review-pin-banner button{border:1px solid rgba(255,255,255,.22);border-radius:999px;background:rgba(255,255,255,.1);color:#fff;padding:3px 10px;cursor:pointer;font-size:12px}
.review-pin-popover{position:fixed;z-index:65;width:min(340px,calc(100vw - 24px));max-height:min(72vh,520px);overflow:auto;padding:14px;border:1px solid #dfe3e8;border-radius:12px;background:#fff;color:#172033;box-shadow:0 20px 52px rgba(15,23,42,.24);font-size:13px}
.review-pin-popover header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.review-pin-popover h3{margin:0;font-size:14px;font-weight:750}
.review-pin-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:8px;font-size:11.5px;color:#64748b}
.review-pin-badge{display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:650;background:#fff0ea;color:#b9461a}
.review-pin-badge.is-resolved{background:#dcfce7;color:#166534}
.review-pin-badge.is-anchor{background:#eef2ff;color:#3730a3;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.review-pin-body{margin:0 0 10px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55}
.review-pin-actions{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.review-pin-popover button{border:1px solid #d4dbe4;border-radius:7px;background:#fff;color:#172033;padding:4px 9px;font-size:12px;cursor:pointer}
.review-pin-popover button:hover:not(:disabled){background:#f4f6f9;border-color:#94a3b8}
.review-pin-popover button.primary{background:#c2410c;border-color:#c2410c;color:#fff}
.review-pin-popover button.primary:hover:not(:disabled){background:#9a3412}
.review-pin-popover button:disabled{opacity:.45;cursor:not-allowed}
.review-pin-field{display:flex;flex-direction:column;gap:4px;margin-bottom:9px}
.review-pin-field span{font-size:12px;color:#475569;font-weight:600}
.review-pin-popover input,.review-pin-popover select,.review-pin-popover textarea{width:100%;box-sizing:border-box;border:1px solid #cfd8e3;border-radius:7px;padding:6px 8px;font:inherit;font-size:12.5px}
.review-pin-replies{display:flex;flex-direction:column;gap:7px;margin:8px 0 10px;padding-top:8px;border-top:1px solid #edf0f3}
.review-pin-reply{padding:8px 10px;border-radius:8px;background:#f7f8fa;border:1px solid #edf0f3}
.review-pin-reply.is-agent{background:#f5f3ff;border-color:#ddd6fe}
.review-pin-reply-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;font-size:11.5px;color:#475569}
.review-pin-reply-tag{padding:1px 6px;border-radius:999px;background:#6d28d9;color:#fff;font-size:10px;font-weight:700}
.review-pin-reply-body{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45;font-size:12.5px}
.review-pin-reply-form{display:flex;flex-direction:column;gap:6px}
.review-pin-reply-form footer,.review-pin-form-footer{display:flex;justify-content:flex-end;gap:6px}
`;
  doc.head.append(style);
}

function elementBelongsToSlide(doc: EditDoc, elementId: ElementId, slideId: SlideId): boolean {
  let rec = doc.elements[elementId];
  let depth = 0;
  while (rec && depth++ < 32) {
    if (rec.parent === slideId) return true;
    rec = doc.elements[rec.parent];
  }
  return false;
}

/** 计算 edit-core 元素在幻灯片逻辑坐标系中的边界框（兼容顶层与组内嵌套元素）。 */
export function resolveElementBounds(editor: Editor, elementId: ElementId): ElementBox | null {
  const doc: EditDoc = editor.doc;
  const record = doc.elements[elementId];
  if (!record) return null;
  try {
    const projected = editor.effectiveElement(elementId);
    let x = projected.x;
    let y = projected.y;
    let w = projected.w;
    let h = projected.h;
    // 沿父组向上累算偏移与缩放，使嵌套在组合内的元素也能精准定位图钉与高亮框。
    let parentId = record.parent;
    let depth = 0;
    while (parentId && doc.elements[parentId] && depth++ < 16) {
      const parentEl = editor.effectiveElement(parentId);
      if (parentEl.kind === 'group') {
        const sx = parentEl.scaleX || 1;
        const sy = parentEl.scaleY || 1;
        x = parentEl.x + (x - (parentEl.childX ?? 0)) * sx;
        y = parentEl.y + (y - (parentEl.childY ?? 0)) * sy;
        w = Math.abs(w * sx);
        h = Math.abs(h * sy);
      } else {
        x += parentEl.x;
        y += parentEl.y;
      }
      parentId = doc.elements[parentId].parent;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
    return { x, y, w, h };
  } catch {
    return null;
  }
}

/** 逆序命中当前页位于逻辑坐标 `(x, y)` 下的最上层元素 ID。 */
export function hitTestSlideElement(editor: Editor, slideId: SlideId, x: number, y: number): ElementId | null {
  const doc = editor.doc;
  const slide = doc.slides[slideId];
  if (!slide) return null;

  const inspectList = (ids: readonly ElementId[]): ElementId | null => {
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i];
      const rec = doc.elements[id];
      if (!rec) continue;
      if (rec.children?.length) {
        const childHit = inspectList(rec.children);
        if (childHit) return childHit;
      }
      const box = resolveElementBounds(editor, id);
      if (!box) continue;
      if (x >= box.x && x <= box.x + Math.max(1, box.w) && y >= box.y && y <= box.y + Math.max(1, box.h)) {
        return id;
      }
    }
    return null;
  };
  return inspectList(slide.children);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isDefaultAgentAuthor(author: string): boolean {
  return /\b(ai|agent|assistant|bot)\b|ai\s*助手/i.test(author);
}

function placePopover(popover: HTMLElement, anchorX: number, anchorY: number): void {
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  const width = Math.min(340, vw - 24);
  const left = clamp(anchorX + 12, 12, Math.max(12, vw - width - 12));
  const top = clamp(anchorY + 12, 60, Math.max(60, vh - 360));
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

/**
 * 挂载画布指点批注图钉层：
 * - 在画布上显示锚点批注图钉（open / resolved 区分，带回复数角标）
 * - 支持点击任意元素/画布位置发起带元素 ID、页码与动画步的结构化批注
 * - 支持查看线程、识别 AI 回复、回复与标记已解决，全部经 `@web-ppt/edit-core/comments` 实时协同同步
 */
export function mountReviewPins(options: ReviewPinsOptions): ReviewPinsController {
  const { session, view, defaultAuthor, writable, notice, onCopyAnchor, onPlacingChange, onSlideChange, signal } = options;
  const isAgentAuthor = options.isAgentAuthor ?? isDefaultAgentAuthor;
  const doc = view.element.ownerDocument;
  ensureReviewPinsStyle(doc);

  const stage = view.element.querySelector<HTMLElement>('[data-ppt-stage]') ?? view.element;
  const layer = doc.createElement('div');
  layer.className = 'review-pins-layer';
  layer.dataset.reviewPinsLayer = '';

  const capture = doc.createElement('div');
  capture.className = 'review-pins-capture';
  capture.hidden = true;

  const banner = doc.createElement('div');
  banner.className = 'review-pin-banner';
  banner.hidden = true;
  const bannerText = doc.createElement('span');
  setText(bannerText, '点击画布上的元素或空白处放置批注图钉（按 Esc 取消）');
  const filterBtn = doc.createElement('button');
  filterBtn.type = 'button';
  const cancelBannerBtn = doc.createElement('button');
  cancelBannerBtn.type = 'button';
  setText(cancelBannerBtn, '取消');
  banner.append(bannerText, filterBtn, cancelBannerBtn);

  stage.append(capture, layer);
  doc.body.append(banner);

  let placing = false;
  let openOnly = false;
  let disposed = false;
  let activePopover: HTMLElement | null = null;
  let activeCommentId: string | null = null;
  let activeThreadSignature = '';
  let lastPopoverPoint = { x: 240, y: 160 };

  const commentApi = createCommentEditor(session.editor);

  const syncFilterLabel = (): void => {
    setText(filterBtn, openOnly ? '显示全部图钉' : '仅看未解决');
  };
  syncFilterLabel();

  const closePopover = (): void => {
    activePopover?.remove();
    activePopover = null;
    activeCommentId = null;
    activeThreadSignature = '';
  };

  const threadSignature = (thread: PinThread): string =>
    `${thread.root.text}\0${thread.replies.map((reply) => `${reply.id}:${reply.author}:${reply.text}`).join('\0')}`;

  const setPlacing = (next: boolean): void => {
    if (disposed) return;
    if (next && !writable()) return;
    if (placing === next) return;
    placing = next;
    capture.hidden = !placing;
    banner.hidden = !placing;
    if (placing) closePopover();
    onPlacingChange?.(placing);
  };

  const currentSlideNumber = (): number => {
    const idx = session.editor.doc.slideOrder.indexOf(view.slideId);
    return idx >= 0 ? idx + 1 : 1;
  };

  const currentAnimationCount = (): number => {
    try {
      const slide = session.editor.toSlide(view.slideId);
      return groupSteps(slide.animations).length;
    } catch {
      return 0;
    }
  };

  const copyAnchorText = (anchor: string): void => {
    if (onCopyAnchor) {
      onCopyAnchor(anchor);
      return;
    }
    const clipboard = navigator.clipboard;
    if (clipboard?.writeText) {
      void clipboard
        .writeText(anchor)
        .then(() => notice(message('已复制锚点：{anchor}', { anchor }), 'success'))
        .catch(() => notice(message('无法复制锚点，请手动复制：{anchor}', { anchor }), 'error'));
    } else {
      notice(message('无法复制锚点，请手动复制：{anchor}', { anchor }));
    }
  };

  const collectThreads = (): PinThread[] => {
    const rawComments = commentApi.query(view.slideId);
    const byId = new Map<string, SlideComment & { id: string }>();
    const roots: (SlideComment & { id: string })[] = [];
    const repliesMap = new Map<string, (SlideComment & { id: string })[]>();

    for (const item of rawComments) {
      const id = item.id ?? '';
      if (!id) continue;
      const normalized = { ...item, id };
      byId.set(id, normalized);
    }
    for (const item of byId.values()) {
      if (item.parentId && byId.has(item.parentId)) {
        const list = repliesMap.get(item.parentId) ?? [];
        list.push(item);
        repliesMap.set(item.parentId, list);
      } else {
        roots.push(item);
      }
    }

    const slideW = Math.max(1, session.editor.doc.meta.width);
    const slideH = Math.max(1, session.editor.doc.meta.height);

    return roots.map((root, idx) => {
      const parsed = parsePinComment(root.text);
      const status: PinStatus = parsed.anchor?.status ?? 'open';
      let x = root.x;
      let y = root.y;
      if (parsed.anchor?.elementId && elementBelongsToSlide(session.editor.doc, parsed.anchor.elementId, view.slideId)) {
        const box = resolveElementBounds(session.editor, parsed.anchor.elementId);
        if (box) {
          x = clamp(box.x + box.w, 12, slideW - 12);
          y = clamp(box.y, 12, slideH - 12);
        }
      }
      return {
        index: idx + 1,
        root,
        parsed,
        status,
        replies: repliesMap.get(root.id) ?? [],
        x: clamp(x, 0, slideW),
        y: clamp(y, 0, slideH),
      };
    });
  };

  const openComposer = (point: { x: number; y: number; clientX: number; clientY: number; elementId: ElementId | null }): void => {
    closePopover();
    const popover = doc.createElement('section');
    popover.className = 'review-pin-popover';
    popover.dataset.reviewPinComposer = '';

    const header = doc.createElement('header');
    const title = doc.createElement('h3');
    setText(title, '新建图钉批注');
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    setText(closeBtn, '关闭');
    closeBtn.onclick = () => closePopover();
    header.append(title, closeBtn);

    const meta = doc.createElement('div');
    meta.className = 'review-pin-meta';
    const anchorBadge = doc.createElement('span');
    anchorBadge.className = 'review-pin-badge is-anchor';

    const form = doc.createElement('form');

    const stepField = doc.createElement('label');
    stepField.className = 'review-pin-field';
    const stepLabel = doc.createElement('span');
    setText(stepLabel, '关联动画步（可选）');
    const stepSelect = doc.createElement('select');
    stepSelect.name = 'step';
    const noneOpt = doc.createElement('option');
    noneOpt.value = '';
    setText(noneOpt, '不限定步骤');
    stepSelect.append(noneOpt);
    const totalSteps = currentAnimationCount();
    for (let s = 0; s <= totalSteps; s++) {
      const opt = doc.createElement('option');
      opt.value = String(s);
      setText(opt, '第 {step} 步', { step: s });
      stepSelect.append(opt);
    }
    stepField.append(stepLabel, stepSelect);

    const currentAnchorString = (): string => {
      const stepVal = stepSelect.value === '' ? null : Number(stepSelect.value);
      return formatSelectionAnchor(currentSlideNumber(), point.elementId, stepVal);
    };
    const refreshAnchor = (): void => {
      setMessage(anchorBadge, message('目标锚点：{anchor}', { anchor: currentAnchorString() }));
    };
    refreshAnchor();
    stepSelect.onchange = refreshAnchor;
    meta.append(anchorBadge);

    const authorField = doc.createElement('label');
    authorField.className = 'review-pin-field';
    const authorLabel = doc.createElement('span');
    setText(authorLabel, '你的称呼');
    const authorInput = doc.createElement('input');
    authorInput.name = 'author';
    authorInput.required = true;
    authorInput.maxLength = 128;
    authorInput.value = defaultAuthor();
    authorField.append(authorLabel, authorInput);

    const bodyField = doc.createElement('label');
    bodyField.className = 'review-pin-field';
    const bodyLabel = doc.createElement('span');
    setText(bodyLabel, '批注正文');
    const textarea = doc.createElement('textarea');
    textarea.name = 'body';
    textarea.rows = 3;
    textarea.required = true;
    setAttributeText(textarea, 'placeholder', '写下修改建议或批注内容…');
    bodyField.append(bodyLabel, textarea);

    const footer = doc.createElement('div');
    footer.className = 'review-pin-form-footer';
    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    setText(copyBtn, '复制锚点');
    copyBtn.onclick = () => copyAnchorText(currentAnchorString());
    const submitBtn = doc.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'primary';
    setText(submitBtn, '提交批注');
    footer.append(copyBtn, submitBtn);

    form.append(stepField, authorField, bodyField, footer);
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!writable()) return;
      const body = textarea.value.trim();
      const author = authorInput.value.trim() || defaultAuthor();
      if (!body) return;
      const stepVal = stepSelect.value === '' ? null : Number(stepSelect.value);
      const encoded = encodePinComment(
        {
          elementId: point.elementId,
          animationStep: stepVal,
          status: 'open',
        },
        body,
      );
      try {
        const createdId = commentApi.add(view.slideId, {
          author,
          text: encoded,
          x: Math.round(point.x),
          y: Math.round(point.y),
          date: new Date().toISOString(),
        });
        setPlacing(false);
        notice(message('已添加批注图钉'), 'success');
        lastPopoverPoint = { x: point.clientX, y: point.clientY };
        sync();
        openThread(createdId, lastPopoverPoint.x, lastPopoverPoint.y);
      } catch (error) {
        notice(message('批注修改失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
      }
    };

    popover.append(header, meta, form);
    doc.body.append(popover);
    placePopover(popover, point.clientX, point.clientY);
    activePopover = popover;
    textarea.focus();
  };

  const openThread = (commentId: string, clientX: number, clientY: number, preservedReply?: string): void => {
    const thread = collectThreads().find((item) => item.root.id === commentId);
    if (!thread) {
      closePopover();
      return;
    }
    const wasFocused = activePopover?.contains(doc.activeElement) ?? false;
    closePopover();
    activeCommentId = commentId;
    activeThreadSignature = threadSignature(thread);
    lastPopoverPoint = { x: clientX, y: clientY };

    const popover = doc.createElement('section');
    popover.className = 'review-pin-popover';
    popover.dataset.reviewPinThread = commentId;

    const header = doc.createElement('header');
    const title = doc.createElement('h3');
    setText(title, '批注图钉 #{index}', { index: thread.index });
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    setText(closeBtn, '关闭');
    closeBtn.onclick = () => closePopover();
    header.append(title, closeBtn);

    const meta = doc.createElement('div');
    meta.className = 'review-pin-meta';
    const statusBadge = doc.createElement('span');
    statusBadge.className = `review-pin-badge${thread.status === 'resolved' ? ' is-resolved' : ''}`;
    setText(statusBadge, thread.status === 'resolved' ? '已解决' : '未解决');
    meta.append(statusBadge);

    const anchorStr = formatSelectionAnchor(
      currentSlideNumber(),
      thread.parsed.anchor?.elementId ?? null,
      thread.parsed.anchor?.animationStep ?? null,
    );
    const anchorBadge = doc.createElement('span');
    anchorBadge.className = 'review-pin-badge is-anchor';
    anchorBadge.textContent = anchorStr;
    meta.append(anchorBadge);

    const authorSpan = doc.createElement('span');
    authorSpan.textContent = thread.root.author;
    meta.append(authorSpan);

    const body = doc.createElement('p');
    body.className = 'review-pin-body';
    body.textContent = thread.parsed.body;

    const actions = doc.createElement('div');
    actions.className = 'review-pin-actions';

    if (thread.parsed.anchor?.elementId && elementBelongsToSlide(session.editor.doc, thread.parsed.anchor.elementId, view.slideId)) {
      const locateBtn = doc.createElement('button');
      locateBtn.type = 'button';
      setText(locateBtn, '定位元素');
      locateBtn.onclick = () => {
        const targetId = thread.parsed.anchor?.elementId;
        if (!targetId || !elementBelongsToSlide(session.editor.doc, targetId, view.slideId)) return;
        session.editor.select({ kind: 'elements', ids: [targetId], enteredGroup: null });
      };
      actions.append(locateBtn);
    }

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    setText(copyBtn, '复制锚点');
    copyBtn.onclick = () => copyAnchorText(anchorStr);
    actions.append(copyBtn);

    const toggleStatusBtn = doc.createElement('button');
    toggleStatusBtn.type = 'button';
    toggleStatusBtn.disabled = !writable();
    setText(toggleStatusBtn, thread.status === 'resolved' ? '重新打开' : '标记已解决');
    toggleStatusBtn.onclick = () => {
      if (!writable()) return;
      const nextStatus: PinStatus = thread.status === 'resolved' ? 'open' : 'resolved';
      const updated = encodePinComment(
        {
          elementId: thread.parsed.anchor?.elementId ?? null,
          animationStep: thread.parsed.anchor?.animationStep ?? null,
          status: nextStatus,
        },
        thread.parsed.body,
      );
      try {
        commentApi.update(view.slideId, thread.root.id, { text: updated });
        notice(message(nextStatus === 'resolved' ? '批注已标记为已解决' : '批注已重新打开'), 'success');
      } catch (error) {
        notice(message('批注修改失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
      }
    };
    actions.append(toggleStatusBtn);

    const deleteBtn = doc.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.disabled = !writable();
    setText(deleteBtn, '删除批注');
    deleteBtn.onclick = () => {
      if (!writable()) return;
      try {
        commentApi.remove(view.slideId, thread.root.id);
        closePopover();
      } catch (error) {
        notice(message('批注修改失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
      }
    };
    actions.append(deleteBtn);

    popover.append(header, meta, body, actions);

    if (thread.replies.length) {
      const repliesBox = doc.createElement('div');
      repliesBox.className = 'review-pin-replies';
      for (const reply of thread.replies) {
        const replyParsed = parsePinComment(reply.text);
        const agent = isAgentAuthor(reply.author);
        const card = doc.createElement('article');
        card.className = `review-pin-reply${agent ? ' is-agent' : ''}`;
        const head = doc.createElement('div');
        head.className = 'review-pin-reply-head';
        const author = doc.createElement('strong');
        author.textContent = reply.author;
        head.append(author);
        if (agent) {
          const tag = doc.createElement('span');
          tag.className = 'review-pin-reply-tag';
          setText(tag, 'AI 回复');
          head.append(tag);
        }
        const replyBody = doc.createElement('p');
        replyBody.className = 'review-pin-reply-body';
        replyBody.textContent = replyParsed.body;
        card.append(head, replyBody);
        repliesBox.append(card);
      }
      popover.append(repliesBox);
    }

    if (writable()) {
      const replyForm = doc.createElement('form');
      replyForm.className = 'review-pin-reply-form';
      const replyInput = doc.createElement('textarea');
      replyInput.rows = 2;
      replyInput.required = true;
      replyInput.dataset.reviewReplyDraft = '';
      if (preservedReply) replyInput.value = preservedReply;
      setAttributeText(replyInput, 'placeholder', '写下回复…');
      const replyFooter = doc.createElement('footer');
      const sendBtn = doc.createElement('button');
      sendBtn.type = 'submit';
      sendBtn.className = 'primary';
      setText(sendBtn, '发送回复');
      replyFooter.append(sendBtn);
      replyForm.append(replyInput, replyFooter);
      replyForm.onsubmit = (event) => {
        event.preventDefault();
        const text = replyInput.value.trim();
        if (!text || !writable()) return;
        try {
          replyInput.value = '';
          commentApi.reply(view.slideId, thread.root.id, {
            author: defaultAuthor(),
            text,
            x: thread.root.x,
            y: thread.root.y,
            date: new Date().toISOString(),
          });
          notice(message('回复已发送'), 'success');
        } catch (error) {
          replyInput.value = text;
          notice(message('批注修改失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
        }
      };
      popover.append(replyForm);
      if (wasFocused && preservedReply !== undefined) {
        queueMicrotask(() => replyInput.focus());
      }
    }

    doc.body.append(popover);
    placePopover(popover, clientX, clientY);
    activePopover = popover;
  };

  const sync = (): void => {
    if (disposed) return;
    const threads = collectThreads();
    const slideW = Math.max(1, session.editor.doc.meta.width);
    const slideH = Math.max(1, session.editor.doc.meta.height);
    layer.replaceChildren();

    for (const thread of threads) {
      if (openOnly && thread.status === 'resolved') continue;
      const marker = doc.createElement('button');
      marker.type = 'button';
      marker.className = `review-pin-marker${thread.status === 'resolved' ? ' is-resolved' : ''}`;
      marker.dataset.reviewPinId = thread.root.id;
      marker.dataset.reviewPinStatus = thread.status;
      marker.style.left = `${clamp((thread.x / slideW) * 100, 2, 98)}%`;
      marker.style.top = `${clamp((thread.y / slideH) * 100, 3, 97)}%`;
      marker.setAttribute('aria-expanded', String(activeCommentId === thread.root.id));
      marker.title = `${t('批注图钉 #{index}', { index: thread.index })} · ${thread.root.author}`;

      const num = doc.createElement('span');
      num.textContent = thread.status === 'resolved' ? '✓' : String(thread.index);
      marker.append(num);

      if (thread.replies.length) {
        const count = doc.createElement('span');
        count.className = 'review-pin-marker-count';
        count.textContent = `+${thread.replies.length}`;
        marker.append(count);
      }

      marker.addEventListener('click', (event) => {
        event.stopPropagation();
        const rect = marker.getBoundingClientRect();
        if (activeCommentId === thread.root.id) {
          closePopover();
          sync();
        } else {
          openThread(thread.root.id, rect.right, rect.top);
          sync();
        }
      });
      layer.append(marker);
    }

    // 仅在线程自身发生远端/本地变化时才重绘气泡，避免无关画布编辑冲掉正在输入的回复草稿。
    if (activeCommentId) {
      const currentThread = threads.find((item) => item.root.id === activeCommentId);
      if (!currentThread) {
        closePopover();
      } else {
        const nextSig = threadSignature(currentThread);
        if (nextSig !== activeThreadSignature) {
          const draft = activePopover?.querySelector<HTMLTextAreaElement>('[data-review-reply-draft]')?.value;
          openThread(activeCommentId, lastPopoverPoint.x, lastPopoverPoint.y, draft);
        }
      }
    }
  };

  const onCaptureClick = (event: MouseEvent): void => {
    if (!placing || disposed) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const slideW = session.editor.doc.meta.width;
    const slideH = session.editor.doc.meta.height;
    const x = clamp(((event.clientX - rect.left) / rect.width) * slideW, 0, slideW);
    const y = clamp(((event.clientY - rect.top) / rect.height) * slideH, 0, slideH);
    const elementId = hitTestSlideElement(session.editor, view.slideId, x, y);
    openComposer({ x, y, clientX: event.clientX, clientY: event.clientY, elementId });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    if (activePopover) {
      event.preventDefault();
      event.stopPropagation();
      closePopover();
      sync();
    } else if (placing) {
      event.preventDefault();
      event.stopPropagation();
      setPlacing(false);
    }
  };

  const onDocumentPointerDown = (event: MouseEvent): void => {
    if (!activePopover) return;
    const target = event.target as Element | null;
    if (target?.closest('.review-pin-popover, .review-pin-marker, .review-pins-capture')) return;
    closePopover();
    sync();
  };

  capture.addEventListener('click', onCaptureClick);
  filterBtn.addEventListener('click', () => {
    openOnly = !openOnly;
    syncFilterLabel();
    sync();
  });
  cancelBannerBtn.addEventListener('click', () => setPlacing(false));
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('mousedown', onDocumentPointerDown);

  const unsubscribeEditor = session.editor.subscribe(() => {
    if (!disposed) sync();
  });

  // SlideEditor.setSlide 不触发 EditDoc 变更；监听静态层重绘以在翻页时同步图钉与关闭旧页气泡。
  let lastSlideId = view.slideId;
  const staticLayer = view.element.querySelector<HTMLElement>('[data-ppt-layer="static"]') ?? stage;
  const slideObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          if (disposed || view.slideId === lastSlideId) return;
          lastSlideId = view.slideId;
          closePopover();
          sync();
          onSlideChange?.(lastSlideId);
        })
      : null;
  slideObserver?.observe(staticLayer, { childList: true });

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    placing = false;
    closePopover();
    slideObserver?.disconnect();
    unsubscribeEditor();
    capture.removeEventListener('click', onCaptureClick);
    doc.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('mousedown', onDocumentPointerDown);
    capture.remove();
    layer.remove();
    banner.remove();
  };

  signal?.addEventListener('abort', dispose, { once: true });
  sync();

  return {
    get placing() {
      return placing;
    },
    get openOnly() {
      return openOnly;
    },
    setPlacing,
    togglePlacing() {
      setPlacing(!placing);
      return placing;
    },
    setOpenOnly(next) {
      openOnly = next;
      syncFilterLabel();
      sync();
    },
    openPin(commentId) {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(commentId) : commentId.replace(/["\\]/g, '\\$&');
      const marker = layer.querySelector<HTMLElement>(`[data-review-pin-id="${escaped}"]`);
      const rect = marker?.getBoundingClientRect();
      openThread(commentId, rect?.right ?? lastPopoverPoint.x, rect?.top ?? lastPopoverPoint.y);
      sync();
    },
    sync,
    dispose,
  };
}

export interface ReviewPinsPluginConfig {
  readonly defaultAuthor: () => string;
  readonly writable: () => boolean;
  readonly notice: SiteNotice;
  readonly isAgentAuthor?: (author: string) => boolean;
  readonly onCopyAnchor?: (anchor: string) => void;
  readonly onPlacingChange?: (placing: boolean) => void;
  readonly onReady?: (controller: ReviewPinsController) => void;
}

/** Cordis 文稿作用域插件：随当前文稿自动挂载与卸载画布批注图钉层。 */
export const editorReviewPinsPlugin = {
  name: 'editor-review-pins',
  inject: ['editorDocument'] as const,
  apply(ctx: Context, config: ReviewPinsPluginConfig) {
    const { session, view } = ctx.editorDocument;
    ctx.effect(() => {
      const controller = mountReviewPins({
        session,
        view,
        defaultAuthor: config.defaultAuthor,
        writable: config.writable,
        notice: config.notice,
        isAgentAuthor: config.isAgentAuthor,
        onCopyAnchor: config.onCopyAnchor,
        onPlacingChange: config.onPlacingChange,
      });
      config.onReady?.(controller);
      return () => controller.dispose();
    });
  },
};
