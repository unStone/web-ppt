import type { AnimStep, InteractiveSequence, Presentation, Slide, Transition } from '@web-ppt/core';
import { slideText } from '@web-ppt/core';
import { autoStartGroups, groupSteps, hiddenBefore, staticHidden } from '@web-ppt/core';
import { autoAdvanceMs } from './playback';

/**
 * 演示文稿的 headless 状态机：翻页、缩放、搜索、动画批次。
 *
 * 不碰任何 DOM，因此可以被原生 / React / Vue / Svelte 任意 UI 驱动，
 * 也能在 Node 里直接跑测试。UI 层只负责两件事：
 * 订阅变更 → 把 `renderSlideToSvg` 的结果放进容器。
 */

export interface PresentationStateOptions {
  /** 初始页 */
  index?: number;
  /** 翻页时跳过隐藏页 */
  skipHidden?: boolean;
  /** 启用切换与元素动画（演示模式建议开启） */
  animate?: boolean;
  /** 遵循文件里的自动换片设置 */
  autoAdvance?: boolean;
}

export type StateChange =
  /** 换页。`transition` 非空表示应播放切换效果 */
  | { type: 'slide'; index: number; previous: number; transition?: Transition }
  /**
   * 动画批次推进。`group` 是本次应播放的这一批。
   * `settle` 表示光标退回了一批：UI 要重绘并摆到该光标的终态，不能再播一遍。
   * `interactive` 是触发形状的 id：这一批属于交互序列，主序列进度不变，播完或被打断后调 settleInteractive。
   */
  | { type: 'animation'; done: number; total: number; group: AnimStep[] | null; settle?: boolean; interactive?: number }
  | { type: 'zoom'; zoom: number };

/** 交互序列在本页的播放进度；每次进页重建 */
interface InteractivePlayback {
  readonly trigger: number;
  readonly restart: InteractiveSequence['restart'];
  readonly groups: AnimStep[][];
  /** 已交给 UI 的批次数 */
  cursor: number;
  /** 最近交出去的那一批还没播完 */
  active: boolean;
}

type Listener = (change: StateChange) => void;
const MAX_TIMER_DELAY_MS = 0x7fffffff;

export class PresentationState {
  private idx = 0;
  private zoomValue = 1;
  private groups: AnimStep[][] = [];
  private interactive: InteractivePlayback[] = [];
  private cursor = 0;
  private listeners = new Set<Listener>();
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  /** 每页渲染结果的缓存交给 UI 层，这里只缓存文本以便搜索 */
  private textCache = new Map<number, string>();

  constructor(
    readonly presentation: Presentation,
    private options: PresentationStateOptions = {},
  ) {
    this.idx = this.clamp(options.index ?? 0);
    this.loadAnimations();
  }

  // ---------------- 只读状态 ----------------

  get index(): number {
    return this.idx;
  }

  get count(): number {
    return this.presentation.slides.length;
  }

  get slide(): Slide {
    return this.presentation.slides[this.idx];
  }

  get zoom(): number {
    return this.zoomValue;
  }

  get animate(): boolean {
    return this.options.animate === true;
  }

  get animationTotal(): number {
    return this.groups.length;
  }

  get animationDone(): number {
    return this.cursor;
  }

  get hasPendingAnimation(): boolean {
    return this.animate && this.cursor < this.groups.length;
  }

  /** 本页首批随进页自动播放，且尚未开始（见 `playAutoStart`） */
  get autoStartPending(): boolean {
    return this.animate && this.cursor === 0 && autoStartGroups(this.groups) === 1;
  }

  /** 已交给 UI 的步骤：主序列光标之前的批次，加上各交互序列已触发的批次。终态样式按这个顺序覆盖。 */
  get completedSteps(): readonly AnimStep[] {
    const steps: AnimStep[] = [];
    for (let i = 0; i < this.cursor && i < this.groups.length; i++) steps.push(...this.groups[i]);
    for (const sequence of this.interactive) steps.push(...sequence.groups.slice(0, sequence.cursor).flat());
    return steps;
  }

  /**
   * 当前应当隐藏的元素 id —— UI 据此设置可见性。
   *
   * 不播动画时不是「全部可见」，而是动画终态：入场与退场的元素属于不同时刻，
   * 一起画出来就是几帧叠在一起（见 core 的 staticHidden）。
   */
  get hiddenElementIds(): ReadonlySet<number> {
    if (!this.animate) return staticHidden(this.slide);
    const hidden = hiddenBefore(this.groups, this.cursor);
    for (const sequence of this.interactive) {
      for (const id of hiddenBefore(sequence.groups, sequence.cursor)) hidden.add(id);
    }
    return hidden;
  }

  /** 本页的自动换片延迟（毫秒），未配置则为 null */
  get autoAdvanceDelay(): number | null {
    return this.options.autoAdvance ? autoAdvanceMs(this.slide) : null;
  }

  // ---------------- 订阅 ----------------

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(change: StateChange): void {
    for (const fn of this.listeners) fn(change);
  }

  // ---------------- 导航 ----------------

  private clamp(i: number): number {
    return Math.max(0, Math.min(this.count - 1, i));
  }

  private visible(i: number): boolean {
    return !this.options.skipHidden || !this.presentation.slides[i]?.hidden;
  }

  /**
   * 跳转到指定页。返回是否真的换了页。
   * 前进时带上目标页的切换效果；回退不播切换，避免观感错乱。
   */
  goTo(i: number, direction: 'forward' | 'backward' = 'forward'): boolean {
    const next = this.clamp(i);
    if (next === this.idx) return false;
    const previous = this.idx;
    this.idx = next;
    this.loadAnimations();
    this.emit({
      type: 'slide',
      index: next,
      previous,
      transition: direction === 'forward' && this.animate ? this.slide.transition : undefined,
    });
    return true;
  }

  /** 有待播动画时先播动画，否则翻页 */
  next(): void {
    if (this.playNextAnimation()) return;
    let i = this.idx + 1;
    while (i < this.count && !this.visible(i)) i++;
    // 后面全是隐藏页时原地不动，否则会落在一张本该跳过的页上
    if (i < this.count) this.goTo(i);
  }

  /**
   * 放映时先退回一批已经播过的点击；本页还在开头，才去上一张可见页。
   *
   * 进页自动批次不算点击：退到它之前的画面放映里永远看不到，所以光标到它为止就算开头。
   * 上一页要落在终态，否则入场又藏起来，没法继续往回退。
   * 光标必须在发出 slide 之前拨到末批，不然会先画出开头那一帧。
   * 浏览关掉动画时批次表是空的，这里仍是整页回退。
   */
  prev(): void {
    if (this.animate && this.cursor > autoStartGroups(this.groups)) {
      this.cursor--;
      this.emit({
        type: 'animation',
        done: this.cursor,
        total: this.groups.length,
        group: null,
        settle: true,
      });
      return;
    }
    let i = this.idx - 1;
    while (i >= 0 && !this.visible(i)) i--;
    if (i < 0) return;
    const previous = this.idx;
    this.idx = i;
    this.loadAnimations();
    if (this.animate) this.cursor = this.groups.length;
    this.emit({ type: 'slide', index: this.idx, previous });
  }

  setZoom(z: number): void {
    const v = Math.max(0.1, Math.min(8, z));
    if (v === this.zoomValue) return;
    this.zoomValue = v;
    this.emit({ type: 'zoom', zoom: v });
  }

  setAnimate(on: boolean): void {
    if (this.options.animate === on) return;
    this.options = { ...this.options, animate: on };
    this.loadAnimations();
    this.emit({ type: 'animation', done: this.cursor, total: this.groups.length, group: null });
  }

  // ---------------- 动画 ----------------

  private loadAnimations(): void {
    this.groups = this.animate ? groupSteps(this.slide.animations) : [];
    this.interactive = this.animate
      ? (this.slide.interactiveSequences ?? []).flatMap((sequence) => {
          const groups = groupSteps(sequence.steps);
          // 没有批次的序列无从播放（只可能来自调用方自己拼的文稿）
          if (!groups.length) return [];
          return [{ trigger: sequence.trigger, restart: sequence.restart, groups, cursor: 0, active: false }];
        })
      : [];
    this.cursor = 0;
  }

  /**
   * 推进一批动画。返回应播放的这一批；没有待播批次时返回 null。
   * 真正的播放由 UI 层执行——状态机只负责「该播哪一批」。
   */
  playNextAnimation(): AnimStep[] | null {
    if (!this.hasPendingAnimation) return null;
    const group = this.groups[this.cursor];
    this.cursor++;
    this.emit({ type: 'animation', done: this.cursor, total: this.groups.length, group });
    return group;
  }

  /**
   * 播放进页自动批次。UI 在幻灯片真正出现后调用：有切换效果就等它结束，与 PowerPoint 一致。
   * 切换期间已被点击提前消费、或本页首批要等点击时返回 null，不会多推进一批。
   */
  playAutoStart(): AnimStep[] | null {
    return this.autoStartPending ? this.playNextAnimation() : null;
  }

  /** 直接跳到本页动画终态 */
  finishAnimations(): void {
    if (this.cursor === this.groups.length) return;
    this.cursor = this.groups.length;
    this.emit({ type: 'animation', done: this.cursor, total: this.groups.length, group: null });
  }

  // ---------------- 交互序列 ----------------

  /** 本页交互序列的触发形状 id；自建 UI 据此做点击命中 */
  get interactiveTriggers(): readonly number[] {
    return this.interactive.map((sequence) => sequence.trigger);
  }

  /** 点击到的元素是不是某个交互序列的触发形状 */
  isInteractiveTrigger(target: number): boolean {
    return this.interactive.some((sequence) => sequence.trigger === target);
  }

  /**
   * 点击触发形状，返回应播放的一批；形状不是触发器、或按 restart 不响应这次点击时返回 null。
   * 序列播放中：always 从头重播，其余忽略这次点击。全部批次播完后：never 不再响应，其余从头重播。
   * 交出去的那一批播完或被打断后，UI 调 settleInteractive。
   */
  playInteractive(target: number): AnimStep[] | null {
    const sequence = this.interactive.find((candidate) => candidate.trigger === target);
    if (!sequence) return null;
    if (sequence.active) {
      if (sequence.restart !== 'always') return null;
      sequence.cursor = 0;
    } else if (sequence.cursor >= sequence.groups.length) {
      if (sequence.restart === 'never') return null;
      sequence.cursor = 0;
    }
    const group = sequence.groups[sequence.cursor];
    sequence.cursor++;
    sequence.active = true;
    this.emit({ type: 'animation', done: this.cursor, total: this.groups.length, group, interactive: target });
    return group;
  }

  /** 触发形状的序列最近交出去的那一批已经播完或已被打断 */
  settleInteractive(trigger: number): void {
    const sequence = this.interactive.find((candidate) => candidate.trigger === trigger);
    if (sequence) sequence.active = false;
  }

  /**
   * 已交给 UI 的步骤里除去 `group` 自身的部分。
   * `group` 是状态机刚交出去、尚未播完的那一批：它的强调 / 路径终态不能提前写入。
   */
  completedStepsBefore(group: readonly AnimStep[]): readonly AnimStep[] {
    const batches = [...this.groups, ...this.interactive.flatMap((sequence) => sequence.groups)];
    if (!batches.includes(group as AnimStep[])) throw new Error('completedStepsBefore 收到不属于当前页的动画批次');
    return this.completedSteps.filter((step) => !group.includes(step));
  }

  // ---------------- 自动换片 ----------------

  /** 启动自动换片计时；返回取消函数。由 UI 层在每次换页后调用。 */
  scheduleAutoAdvance(): () => void {
    this.cancelAutoAdvance();
    const ms = this.autoAdvanceDelay;
    if (ms === null) return () => undefined;
    let remaining = ms;
    const scheduleChunk = (): void => {
      // 浏览器和 Node 的计时器都是 32 位有符号延迟；更大的合法 OOXML unsignedInt 会溢出成近即时。
      const delay = Math.min(remaining, MAX_TIMER_DELAY_MS);
      this.autoTimer = setTimeout(() => {
        this.autoTimer = null;
        remaining -= delay;
        if (remaining > 0) scheduleChunk();
        else this.next();
      }, delay);
    };
    scheduleChunk();
    return () => this.cancelAutoAdvance();
  }

  cancelAutoAdvance(): void {
    if (this.autoTimer !== null) {
      clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
  }

  // ---------------- 文本 / 搜索 ----------------

  text(i: number): string {
    let t = this.textCache.get(i);
    if (t === undefined) {
      t = slideText(this.presentation.slides[i]);
      this.textCache.set(i, t);
    }
    return t;
  }

  /** 全文搜索，返回命中的页索引 */
  search(query: string): number[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (let i = 0; i < this.count; i++) {
      if (this.text(i).toLowerCase().includes(q)) hits.push(i);
    }
    return hits;
  }

  /** 解析绝对或相对内部跳转；相对动作保留到点击时，页序变化后仍指向正确目标。 */
  resolveLink(href: string): number | null {
    if (!href.startsWith('slide:')) return null;
    const raw = href.slice(6);
    const n =
      raw === 'next' ? this.idx + 2 : raw === 'previous' ? this.idx : raw === 'first' ? 1 : raw === 'last' ? this.count : Number(raw);
    return Number.isFinite(n) ? this.clamp(n - 1) : null;
  }

  destroy(): void {
    this.cancelAutoAdvance();
    this.listeners.clear();
    this.textCache.clear();
  }
}
