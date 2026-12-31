import { autoStartGroups, groupSteps } from '@web-ppt/core';
import type { Slide } from '@web-ppt/core';
import type { PresentationState, Viewer } from '@web-ppt/viewer-core';
import type { Message } from './i18n/messages';
import type { MessageArguments } from './i18n/message';

export interface PresentFlowControlsCopy {
  readonly text: <S extends Message>(target: Element, source: S, ...args: MessageArguments<S>) => void;
  readonly attr: <S extends Message>(target: Element, attribute: 'aria-label' | 'title', source: S, ...args: MessageArguments<S>) => void;
}

function formatFallbackCopy(source: string, args?: Record<string, unknown>): string {
  if (!args) return source;
  return source.replace(/\{(\w+)\}/g, (_, key: string) => (key in args ? String(args[key]) : `{${key}}`));
}

// 避免静态导入 i18n/runtime（其顶层立即读取 document/location），让 present-mode 在无 DOM 的单测环境仍可安全导入。
const DEFAULT_COPY: PresentFlowControlsCopy = {
  text(target, source, ...args) {
    target.textContent = formatFallbackCopy(source, args[0] as Record<string, unknown> | undefined);
  },
  attr(target, attribute, source, ...args) {
    target.setAttribute(attribute, formatFallbackCopy(source, args[0] as Record<string, unknown> | undefined));
  },
};

/** 备注中解析出的单段讲稿（支持 `[step:k]` 或 `[step:start-end]` 标记）。 */
export interface StepNoteSegment {
  /** null 表示未标记步骤的通用开场/补充说明。 */
  readonly step: number | null;
  /** 若使用 `[step:1-3]` 范围语法，表示闭区间终点；单步时等于 step。 */
  readonly endStep: number | null;
  readonly label: string;
  readonly text: string;
}

export interface StepNotesModel {
  readonly hasStepMarkers: boolean;
  readonly segments: readonly StepNoteSegment[];
}

/** 播控纯逻辑可驱动任意持有 PresentationState 的宿主（Viewer / ShowSession / headless state）。 */
export interface FlowAnimationHost {
  readonly state: PresentationState;
  finishAnimations?(): void;
}

const STEP_MARKER_LINE = /^\s*\[step\s*:\s*(\d+)(?:\s*-\s*(\d+))?\]\s*(.*)$/i;

/**
 * 解析演讲者备注中的 `[step:k]` 段落，便于放映时按当前动画步骤自动高亮讲稿。
 * 不含任何 `[step:k]` 标记时保留单段原文，不改变普通备注展示。
 */
export function parseStepNotes(notes: string | undefined): StepNotesModel {
  const raw = (notes ?? '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) {
    return { hasStepMarkers: false, segments: [] };
  }
  const lines = raw.split('\n');
  const segments: StepNoteSegment[] = [];
  let hasStepMarkers = false;
  let activeStep: number | null = null;
  let activeEndStep: number | null = null;
  let activeLabel = '';
  let buffer: string[] = [];

  const flush = () => {
    const text = buffer.join('\n').trim();
    if (activeStep !== null || text) {
      segments.push({
        step: activeStep,
        endStep: activeEndStep,
        label: activeLabel,
        text,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const match = STEP_MARKER_LINE.exec(line);
    if (match) {
      if (hasStepMarkers || buffer.some((item) => item.trim())) flush();
      hasStepMarkers = true;
      const start = Number(match[1]);
      const end = match[2] !== undefined ? Math.max(start, Number(match[2])) : start;
      activeStep = start;
      activeEndStep = end;
      activeLabel = end > start ? `Step ${start}-${end}` : `Step ${start}`;
      buffer = match[3] ? [match[3]] : [];
    } else {
      buffer.push(line);
    }
  }
  flush();

  if (!hasStepMarkers) {
    return {
      hasStepMarkers: false,
      segments: [{ step: null, endStep: null, label: '', text: raw.trim() }],
    };
  }
  return { hasStepMarkers: true, segments };
}

/**
 * 查找当前动画步 `currentStep` 对应的讲稿段落索引。
 * 优先精确命中（含范围 `[step:a-b]`），其次回退到最近的不大于 `currentStep` 的段落；找不到返回 -1。
 */
export function matchStepNoteIndex(model: StepNotesModel, currentStep: number): number {
  if (!model.hasStepMarkers || !model.segments.length) return -1;
  const step = Math.max(0, Math.trunc(currentStep));
  let exact = -1;
  let nearest = -1;
  let nearestStart = -1;

  for (let i = 0; i < model.segments.length; i++) {
    const segment = model.segments[i];
    if (segment.step === null) continue;
    const end = segment.endStep ?? segment.step;
    if (step >= segment.step && step <= end) {
      exact = i;
      break;
    }
    if (segment.step <= step && segment.step >= nearestStart) {
      nearest = i;
      nearestStart = segment.step;
    }
  }
  if (exact >= 0) return exact;
  return nearest;
}

/** 计算当前页合法的可停留步骤范围 `[minStep, total]`（进页自动批次之前放映不可停留）。 */
export function getStepBounds(slide: Slide, totalSteps: number): { readonly minStep: number; readonly maxStep: number } {
  const groups = groupSteps(slide.animations);
  const maxStep = Math.max(0, totalSteps);
  const minStep = maxStep > 0 ? Math.min(autoStartGroups(groups), maxStep) : 0;
  return { minStep, maxStep };
}

function unwrapState(target: PresentationState | FlowAnimationHost): {
  state: PresentationState;
  finish: () => void;
} {
  if ('state' in target) {
    return {
      state: target.state,
      finish: () => (target.finishAnimations ? target.finishAnimations() : target.state.finishAnimations()),
    };
  }
  return { state: target, finish: () => target.finishAnimations() };
}

/**
 * 直接跳转到当前页的任意第 `targetStep` 步，并以稳定态结算（不残留叠播动画，也不会误翻页）。
 *
 * 约定：
 * - 前进到末步直接 `finishAnimations()` 一次性结算。
 * - 前进到中间步先推进到 `target + 1` 再回退 1 步，借 `PresentationState.prev()` 的 `settle: true`
 *   语义由宿主重绘出精确的可见性与强调/路径终态。
 * - 回退严格止步于 `minStep`（含进页自动批次），绝不越界翻到上一页。
 */
export function jumpAnimationStep(target: PresentationState | FlowAnimationHost, targetStep: number): number {
  const { state, finish } = unwrapState(target);
  if (!state.animate) return 0;
  const total = state.animationTotal;
  if (total <= 0) return 0;

  const { minStep, maxStep } = getStepBounds(state.slide, total);
  const clamped = Math.max(minStep, Math.min(maxStep, Math.trunc(targetStep)));
  const current = state.animationDone;
  if (clamped === current) return current;

  if (clamped < current) {
    let guard = current - clamped + 2;
    while (state.animationDone > clamped && state.animationDone > minStep && guard-- > 0) {
      state.prev();
    }
    return state.animationDone;
  }

  if (clamped >= maxStep) {
    finish();
    return state.animationDone;
  }

  // 前进到中间步：多推 1 步后回退 1 步，使 Viewer / ShowSession 走 settle 路径干净结算。
  let guard = clamped - current + 3;
  while (state.animationDone <= clamped && state.hasPendingAnimation && guard-- > 0) {
    state.playNextAnimation();
  }
  if (state.animationDone > clamped && state.animationDone > minStep) {
    state.prev();
  }
  return state.animationDone;
}

/**
 * 重播当前所在步骤动画：
 * - 若当前已停留在某点击步 `k > minStep`，先退回 `k - 1` 稳定态再重播第 `k` 步；
 * - 若当前停在 `0` 步且有动画，播放第 1 步；
 * - 若当前停在进页自动步（`k === 1` 且 `minStep === 1`），重置本页动画状态并重播自动步。
 */
export function replayAnimationStep(target: PresentationState | FlowAnimationHost): number {
  const { state } = unwrapState(target);
  if (!state.animate) return 0;
  const total = state.animationTotal;
  if (total <= 0) return 0;

  const { minStep } = getStepBounds(state.slide, total);
  const current = state.animationDone;

  if (current > minStep) {
    state.prev();
    state.playNextAnimation();
    return state.animationDone;
  }

  if (current === 0) {
    state.playNextAnimation();
    return state.animationDone;
  }

  // 进页自动批次（minStep === 1 且 current === 1）：切换 animate 重建初始态后触发自动起播。
  state.setAnimate(false);
  state.setAnimate(true);
  if (state.animationDone === 0) {
    state.playAutoStart() ?? state.playNextAnimation();
  }
  return state.animationDone;
}

export interface PresentFlowControlsHandle {
  readonly element: HTMLElement;
  sync(): void;
  dispose(): void;
}

/**
 * 将带有 `[step:k]` 段落的备注渲染到指定容器，高亮当前动画步并支持点击讲稿跳步。
 * 当备注不含 `[step:k]` 时返回 false，让宿主沿用普通备注显示。
 */
export function renderStepNotesView(
  container: HTMLElement,
  notes: string | undefined,
  currentStep: number,
  onSelectStep?: (step: number) => void,
): boolean {
  const model = parseStepNotes(notes);
  if (!model.hasStepMarkers) return false;

  const activeIndex = matchStepNoteIndex(model, currentStep);
  const fragment = container.ownerDocument.createDocumentFragment();
  const list = container.ownerDocument.createElement('div');
  list.className = 'flow-step-notes';

  model.segments.forEach((segment, index) => {
    const interactive = segment.step !== null && Boolean(onSelectStep);
    const item = container.ownerDocument.createElement(interactive ? 'button' : 'div');
    if (interactive) item.setAttribute('type', 'button');
    item.className = 'flow-step-note';
    if (index === activeIndex) {
      item.classList.add('is-active');
      item.setAttribute('aria-current', 'step');
    }
    if (segment.step !== null) {
      item.dataset.noteStep = String(segment.step);
      const badge = container.ownerDocument.createElement('span');
      badge.className = 'flow-step-note-badge';
      badge.textContent = segment.label;
      item.append(badge);
      if (onSelectStep) {
        item.addEventListener('click', () => onSelectStep(segment.step!));
      }
    }
    const body = container.ownerDocument.createElement('span');
    body.className = 'flow-step-note-text';
    body.textContent = segment.text;
    item.append(body);
    list.append(item);
  });

  fragment.append(list);
  container.replaceChildren(fragment);
  const active = list.querySelector<HTMLElement>('.flow-step-note.is-active');
  active?.scrollIntoView?.({ block: 'nearest' });
  return true;
}

const FLOW_CONTROLS_STYLE_ID = 'web-ppt-present-flow-style';

function ensureFlowControlsStyle(doc: Document): void {
  if (doc.getElementById(FLOW_CONTROLS_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = FLOW_CONTROLS_STYLE_ID;
  style.textContent = `
.present-flow-controls{display:inline-flex;align-items:center;gap:6px;padding:0 6px;border-left:1px solid rgba(255,255,255,.22);border-right:1px solid rgba(255,255,255,.22)}
.present-flow-controls[hidden]{display:none}
.present-flow-label{font:600 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#f8fafc;white-space:nowrap}
.present-flow-track{display:inline-flex;align-items:center;gap:4px}
.present-flow-dot{width:18px;height:18px;padding:0;border:1px solid rgba(255,255,255,.35);border-radius:999px;background:rgba(255,255,255,.1);color:#f8fafc;font:600 10px/1 ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;display:grid;place-items:center;transition:background .15s,border-color .15s,transform .15s}
.present-flow-dot:hover{border-color:#ff8a5c;background:rgba(240,90,40,.35)}
.present-flow-dot.is-done{background:rgba(240,90,40,.42);border-color:rgba(255,138,92,.7)}
.present-flow-dot[aria-current="step"]{background:#f05a28;border-color:#ffd7c7;color:#fff;transform:scale(1.08)}
.present-flow-range{width:110px;accent-color:#f05a28;cursor:pointer}
.present-flow-replay{height:26px;padding:0 8px;border:1px solid rgba(255,255,255,.28);border-radius:999px;background:rgba(255,255,255,.08);color:#fff;font-size:12px;cursor:pointer;white-space:nowrap}
.present-flow-replay:hover:not(:disabled){background:rgba(240,90,40,.35);border-color:#ff8a5c}
.present-flow-replay:disabled{opacity:.38;cursor:default}
.flow-step-notes{display:flex;flex-direction:column;gap:6px}
.flow-step-note{display:flex;flex-direction:column;gap:3px;width:100%;padding:7px 9px;border:1px solid rgba(148,163,184,.28);border-radius:8px;background:transparent;color:inherit;text-align:left;font:inherit;font-size:12.5px;line-height:1.5;cursor:pointer;transition:background .15s,border-color .15s}
.flow-step-note:hover{border-color:#f05a28}
.flow-step-note.is-active{border-color:#f05a28;background:rgba(240,90,40,.16)}
.flow-step-note-badge{display:inline-flex;align-self:flex-start;padding:1px 6px;border-radius:999px;background:rgba(240,90,40,.22);color:#f05a28;font:600 10.5px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}
.flow-step-note-text{white-space:pre-wrap;overflow-wrap:anywhere}
`;
  doc.head.append(style);
}

/**
 * 为放映控制条挂载多流程动画播控（步骤进度 `Step k / N`、任意步直跳与单步重播）。
 * 当前页无动画或未进入放映时自动隐藏，不干扰静态放映体验。
 */
export function bindPresentFlowControls(options: {
  bar: HTMLElement;
  target: () => Viewer | FlowAnimationHost | null;
  active: () => boolean;
  onStepChange?: () => void;
  insertBefore?: Element | null;
  copy?: PresentFlowControlsCopy;
}): PresentFlowControlsHandle {
  const { bar, target, active, onStepChange, insertBefore, copy = DEFAULT_COPY } = options;
  const doc = bar.ownerDocument;
  ensureFlowControlsStyle(doc);

  const root = doc.createElement('div');
  root.className = 'present-flow-controls';
  root.hidden = true;
  root.setAttribute('role', 'group');
  copy.attr(root, 'aria-label', '动画步骤播控');

  const label = doc.createElement('span');
  label.className = 'present-flow-label';

  const track = doc.createElement('div');
  track.className = 'present-flow-track';

  const replayBtn = doc.createElement('button');
  replayBtn.type = 'button';
  replayBtn.className = 'present-flow-replay';
  copy.text(replayBtn, '重播本步');
  copy.attr(replayBtn, 'title', '重播当前动画步骤');

  root.append(label, track, replayBtn);
  if (insertBefore && insertBefore.parentElement === bar) bar.insertBefore(root, insertBefore);
  else bar.append(root);

  let renderedSlide: Slide | null = null;
  let renderedTotal = -1;
  let renderedMin = -1;

  const rebuildDots = (minStep: number, maxStep: number): void => {
    track.replaceChildren();
    const stepCount = maxStep - minStep + 1;
    if (stepCount <= 12) {
      for (let step = minStep; step <= maxStep; step++) {
        const dot = doc.createElement('button');
        dot.type = 'button';
        dot.className = 'present-flow-dot';
        dot.dataset.flowStep = String(step);
        dot.textContent = String(step);
        copy.attr(dot, 'title', '跳到第 {step} 步', { step });
        copy.attr(dot, 'aria-label', '跳到第 {step} 步', { step });
        dot.addEventListener('click', (event) => {
          event.stopPropagation();
          const host = target();
          if (!host) return;
          jumpAnimationStep(host, step);
          sync();
          onStepChange?.();
        });
        track.append(dot);
      }
      return;
    }
    // 超过 12 步时改用步进滑块，确保任意第 k 步均可直跳且不撑宽控制条。
    const range = doc.createElement('input');
    range.type = 'range';
    range.className = 'present-flow-range';
    range.dataset.flowRange = '';
    range.min = String(minStep);
    range.max = String(maxStep);
    range.step = '1';
    copy.attr(range, 'aria-label', '动画步骤播控');
    range.addEventListener('input', (event) => {
      event.stopPropagation();
      const host = target();
      if (!host) return;
      jumpAnimationStep(host, Number(range.value));
      sync();
      onStepChange?.();
    });
    track.append(range);
  };

  replayBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const host = target();
    if (!host) return;
    replayAnimationStep(host);
    sync();
    onStepChange?.();
  });

  const sync = (): void => {
    const host = target();
    if (!active() || !host) {
      root.hidden = true;
      return;
    }
    const { state } = unwrapState(host);
    const total = state.animationTotal;
    if (!state.animate || total <= 0) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    const done = state.animationDone;
    const { minStep, maxStep } = getStepBounds(state.slide, total);
    copy.text(label, '步骤 {done} / {total}', { done, total });
    if (renderedSlide !== state.slide || renderedTotal !== maxStep || renderedMin !== minStep) {
      renderedSlide = state.slide;
      renderedTotal = maxStep;
      renderedMin = minStep;
      rebuildDots(minStep, maxStep);
    }
    for (const dot of track.querySelectorAll<HTMLButtonElement>('[data-flow-step]')) {
      const step = Number(dot.dataset.flowStep);
      dot.classList.toggle('is-done', step < done);
      if (step === done) dot.setAttribute('aria-current', 'step');
      else dot.removeAttribute('aria-current');
    }
    const range = track.querySelector<HTMLInputElement>('[data-flow-range]');
    if (range) range.value = String(done);
    replayBtn.disabled = done <= 0 && total <= 0;
  };

  return {
    element: root,
    sync,
    dispose(): void {
      root.remove();
    },
  };
}
