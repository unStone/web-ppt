import { effectiveElement, renderedElement } from '@web-ppt/edit-core';
import type { EditDoc, Editor, SlideId } from '@web-ppt/edit-core';
import { createCommentEditor, queryComments, registerCommentEditing } from '@web-ppt/edit-core/comments';
import type { CommentCommand } from '@web-ppt/edit-core/comments';
import { decodePinComment, encodePinComment, updatePinCommentStatus } from './protocol';
import type { PinStatus } from './protocol';

export interface ReviewCommentReply {
  readonly id: string;
  readonly parentId: string;
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly author: string;
  readonly initials?: string;
  readonly date?: string;
  readonly text: string;
  readonly body: string;
  readonly rawText: string;
  readonly x: number;
  readonly y: number;
}

export interface ReviewCommentItem {
  readonly id: string;
  readonly slideId: SlideId;
  readonly slideNumber: number;
  readonly author: string;
  readonly initials?: string;
  readonly date?: string;
  readonly x: number;
  readonly y: number;
  readonly isPin: boolean;
  readonly elementId: string | null;
  readonly animationStep: number | null;
  readonly status: PinStatus;
  readonly body: string;
  readonly rawText: string;
  readonly replies: readonly ReviewCommentReply[];
}

export interface ReviewCommentFilter {
  readonly slideId?: SlideId;
  readonly slideNumber?: number;
  readonly elementId?: string;
  readonly animationStep?: number;
  readonly status?: PinStatus | 'all';
  readonly pinsOnly?: boolean;
}

export interface AddPinCommentInput {
  readonly slideId?: SlideId;
  readonly slideNumber?: number;
  readonly elementId?: string | null;
  readonly animationStep?: number | null;
  readonly status?: PinStatus;
  readonly author: string;
  readonly initials?: string;
  readonly date?: string;
  readonly text: string;
  readonly x?: number;
  readonly y?: number;
  readonly id?: string;
}

export interface ReplyReviewCommentInput {
  readonly slideId?: SlideId;
  readonly slideNumber?: number;
  readonly commentId: string;
  readonly author: string;
  readonly initials?: string;
  readonly date?: string;
  readonly text: string;
  readonly id?: string;
}

export interface ResolveReviewCommentInput {
  readonly slideId?: SlideId;
  readonly slideNumber?: number;
  readonly commentId: string;
  readonly status?: PinStatus;
  readonly reply?: {
    readonly author: string;
    readonly initials?: string;
    readonly date?: string;
    readonly text: string;
    readonly id?: string;
  };
}

export interface ResolveReviewCommentResult {
  readonly comment: ReviewCommentItem;
  readonly replyId?: string;
}

function defaultInitials(author: string): string {
  const trimmed = author.trim();
  if (!trimmed) return 'AI';
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  return trimmed.slice(0, 2).toUpperCase();
}

function resolveSlideTarget(doc: EditDoc, slideId?: SlideId, slideNumber?: number): { slideId: SlideId; slideNumber: number } {
  if (slideId !== undefined) {
    const index = doc.slideOrder.indexOf(slideId);
    if (index < 0 || !doc.slides[slideId]) throw new Error(`找不到幻灯片：${slideId}`);
    if (slideNumber !== undefined && slideNumber !== index + 1) {
      throw new Error(`slideId (${slideId}) 与 slideNumber (${slideNumber}) 不一致`);
    }
    return { slideId, slideNumber: index + 1 };
  }
  if (slideNumber !== undefined) {
    if (!Number.isInteger(slideNumber) || slideNumber < 1 || slideNumber > doc.slideOrder.length) {
      throw new Error(`页码越界：${slideNumber}`);
    }
    return { slideId: doc.slideOrder[slideNumber - 1], slideNumber };
  }
  throw new Error('必须指定 slideId 或 slideNumber');
}

function defaultAnchorPoint(doc: EditDoc, elementId?: string | null): { x: number; y: number } {
  if (elementId && doc.elements[elementId]) {
    try {
      const rendered = renderedElement(doc, elementId);
      return {
        x: Math.round((rendered.x + rendered.w / 2) * 100) / 100,
        y: Math.round((rendered.y + rendered.h / 2) * 100) / 100,
      };
    } catch {
      const eff = effectiveElement(doc, elementId);
      return {
        x: Math.round((eff.x + eff.w / 2) * 100) / 100,
        y: Math.round((eff.y + eff.h / 2) * 100) / 100,
      };
    }
  }
  return { x: 0, y: 0 };
}

function findCommentLocation(
  doc: EditDoc,
  commentId: string,
  slideId?: SlideId,
  slideNumber?: number,
): { slideId: SlideId; slideNumber: number } {
  if (slideId !== undefined || slideNumber !== undefined) {
    const target = resolveSlideTarget(doc, slideId, slideNumber);
    const exists = queryComments(doc, target.slideId).some((item) => item.id === commentId);
    if (!exists) throw new Error(`幻灯片 ${target.slideId} 上找不到批注：${commentId}`);
    return target;
  }
  for (let i = 0; i < doc.slideOrder.length; i++) {
    const id = doc.slideOrder[i];
    if (queryComments(doc, id).some((item) => item.id === commentId)) {
      return { slideId: id, slideNumber: i + 1 };
    }
  }
  throw new Error(`找不到批注：${commentId}`);
}

/** 列出文档内所有（或按页/元素/动画步/状态过滤后的）批注线程，原生批注与锚点批注统一视图。 */
export function listReviewComments(doc: EditDoc, filter: ReviewCommentFilter = {}): ReviewCommentItem[] {
  registerCommentEditing();
  const targets: { slideId: SlideId; slideNumber: number }[] =
    filter.slideId !== undefined || filter.slideNumber !== undefined
      ? [resolveSlideTarget(doc, filter.slideId, filter.slideNumber)]
      : doc.slideOrder.map((slideId, index) => ({ slideId, slideNumber: index + 1 }));

  const items: ReviewCommentItem[] = [];
  for (const { slideId, slideNumber } of targets) {
    const rawComments = queryComments(doc, slideId);
    const repliesByRoot = new Map<string, ReviewCommentReply[]>();
    const roots: typeof rawComments = [];
    const byId = new Map(rawComments.map((comment) => [comment.id!, comment]));

    const resolveRootId = (parentId: string): string => {
      let cursor = parentId;
      const seen = new Set<string>([cursor]);
      for (;;) {
        const parent = byId.get(cursor);
        if (!parent?.parentId || seen.has(parent.parentId)) return cursor;
        seen.add(parent.parentId);
        cursor = parent.parentId;
      }
    };

    for (const comment of rawComments) {
      if (comment.parentId && byId.has(comment.parentId)) {
        const rootId = resolveRootId(comment.parentId);
        const decodedReply = decodePinComment(comment.text);
        const list = repliesByRoot.get(rootId) ?? [];
        list.push({
          id: comment.id!,
          parentId: comment.parentId,
          slideId,
          slideNumber,
          author: comment.author,
          ...(comment.initials !== undefined ? { initials: comment.initials } : {}),
          ...(comment.date !== undefined ? { date: comment.date } : {}),
          text: decodedReply.body,
          body: decodedReply.body,
          rawText: comment.text,
          x: comment.x,
          y: comment.y,
        });
        repliesByRoot.set(rootId, list);
      } else {
        roots.push(comment);
      }
    }

    for (const root of roots) {
      const decoded = decodePinComment(root.text);
      if (filter.pinsOnly && !decoded.isPin) continue;
      if (filter.status && filter.status !== 'all' && decoded.status !== filter.status) continue;
      if (filter.elementId !== undefined && decoded.elementId !== filter.elementId) continue;
      if (filter.animationStep !== undefined && decoded.animationStep !== filter.animationStep) continue;
      items.push({
        id: root.id!,
        slideId,
        slideNumber,
        author: root.author,
        ...(root.initials !== undefined ? { initials: root.initials } : {}),
        ...(root.date !== undefined ? { date: root.date } : {}),
        x: root.x,
        y: root.y,
        isPin: decoded.isPin,
        elementId: decoded.elementId,
        animationStep: decoded.animationStep,
        status: decoded.status,
        body: decoded.body,
        rawText: root.text,
        replies: repliesByRoot.get(root.id!) ?? [],
      });
    }
  }
  return items;
}

export function listOpenReviewComments(doc: EditDoc, filter: Omit<ReviewCommentFilter, 'status'> = {}): ReviewCommentItem[] {
  return listReviewComments(doc, { ...filter, status: 'open' });
}

export function addPinComment(editor: Editor, input: AddPinCommentInput): ReviewCommentItem {
  const { slideId } = resolveSlideTarget(editor.doc, input.slideId, input.slideNumber);
  const comments = createCommentEditor(editor);
  const anchor = defaultAnchorPoint(editor.doc, input.elementId);
  const x = input.x ?? anchor.x;
  const y = input.y ?? anchor.y;
  const encoded = encodePinComment({
    elementId: input.elementId ?? null,
    animationStep: input.animationStep ?? null,
    status: input.status ?? 'open',
    body: input.text,
  });
  const id = comments.add(slideId, {
    ...(input.id ? { id: input.id } : {}),
    author: input.author,
    initials: input.initials ?? defaultInitials(input.author),
    date: input.date ?? new Date().toISOString(),
    text: encoded,
    x,
    y,
  });
  const created = listReviewComments(editor.doc, { slideId }).find((item) => item.id === id);
  if (!created) throw new Error(`新增批注后未能回读：${id}`);
  return created;
}

export function replyReviewComment(editor: Editor, input: ReplyReviewCommentInput): ReviewCommentReply {
  registerCommentEditing();
  const { slideId, slideNumber } = findCommentLocation(editor.doc, input.commentId, input.slideId, input.slideNumber);
  const parent = queryComments(editor.doc, slideId).find((item) => item.id === input.commentId);
  if (!parent) throw new Error(`找不到父批注：${input.commentId}`);
  const comments = createCommentEditor(editor);
  const replyId = comments.reply(slideId, input.commentId, {
    ...(input.id ? { id: input.id } : {}),
    author: input.author,
    initials: input.initials ?? defaultInitials(input.author),
    date: input.date ?? new Date().toISOString(),
    text: input.text,
    x: parent.x,
    y: parent.y,
  });
  const created = queryComments(editor.doc, slideId).find((item) => item.id === replyId);
  if (!created) throw new Error(`回复批注后未能回读：${replyId}`);
  const decoded = decodePinComment(created.text);
  return {
    id: replyId,
    parentId: input.commentId,
    slideId,
    slideNumber,
    author: created.author,
    ...(created.initials !== undefined ? { initials: created.initials } : {}),
    ...(created.date !== undefined ? { date: created.date } : {}),
    text: decoded.body,
    body: decoded.body,
    rawText: created.text,
    x: created.x,
    y: created.y,
  };
}

/** 标记批注状态为 resolved（或重开 open）；附带回复时在单次事务中原子落模，只发一条协同消息。 */
export function resolveReviewComment(editor: Editor, input: ResolveReviewCommentInput): ResolveReviewCommentResult {
  registerCommentEditing();
  const { slideId } = findCommentLocation(editor.doc, input.commentId, input.slideId, input.slideNumber);
  const target = queryComments(editor.doc, slideId).find((item) => item.id === input.commentId);
  if (!target) throw new Error(`找不到批注：${input.commentId}`);
  const nextStatus: PinStatus = input.status ?? 'resolved';
  const nextText = updatePinCommentStatus(target.text, nextStatus);
  const updateCommand: CommentCommand = {
    type: 'UpdateComment',
    slideId,
    id: input.commentId,
    fields: { text: nextText },
  };
  let replyId: string | undefined;
  if (input.reply) {
    replyId = input.reply.id ?? `new:${globalThis.crypto.randomUUID()}`;
    const replyCommand: CommentCommand = {
      type: 'AddComment',
      slideId,
      comment: {
        id: replyId,
        parentId: input.commentId,
        author: input.reply.author,
        initials: input.reply.initials ?? defaultInitials(input.reply.author),
        date: input.reply.date ?? new Date().toISOString(),
        text: input.reply.text,
        x: target.x,
        y: target.y,
      },
    };
    editor.transaction(
      (tx) => {
        tx.exec(
          { type: 'Extension', namespace: 'comments', scope: 'slide', id: slideId, payload: updateCommand },
          { type: 'Extension', namespace: 'comments', scope: 'slide', id: slideId, payload: replyCommand },
        );
      },
      nextStatus === 'resolved' ? '解决批注并回复' : '重开批注并回复',
    );
  } else {
    createCommentEditor(editor).update(slideId, input.commentId, { text: nextText });
  }
  const updated = listReviewComments(editor.doc, { slideId }).find((item) => item.id === input.commentId);
  if (!updated) throw new Error(`更新批注状态后未能回读：${input.commentId}`);
  return { comment: updated, ...(replyId !== undefined ? { replyId } : {}) };
}
