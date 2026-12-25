import type { AnimStep, Presentation, Slide } from '@web-ppt/core';
import { invalidateTextMeasureCaches, renderSlideToSvg, slideToPng, staticHidden } from '@web-ppt/core';
import { foreignObjectScalesCorrectly } from './foreign-object';
import { playGroup, playTransitionControlled, type PlayHandle, type TransitionPlayHandle } from './playback';
import { settledDeclaration } from './settled';
import { PresentationState, type PresentationStateOptions } from './state';

/**
 * 原生 DOM 查看器：`PresentationState` 之上最薄的一层绑定。
 *
 * 它做的全部事情只有三件——把 SVG 塞进容器、按状态设元素可见性、
 * 在状态机说「该播这一批」时调用播放层。所有决策都在状态机里，
 * 因此换成 React / Vue 只需重写这三件事。
 */

export interface ViewerOptions extends PresentationStateOptions {
  /**
   * 媒体呈现：'badge' 只画封面帧与播放标识，'player' 嵌入可播放的
   * <video>/<audio>。导出（exportPng）不受影响，始终走 badge。
   */
  media?: 'badge' | 'player';
  /**
   * 文本渲染方式。默认 'auto'：探测到引擎不给 foreignObject 应用 SVG 缩放
   * （WebKit bug 23113）时自动切到原生 <text>，否则用 foreignObject。
   * 传死值可绕过探测。
   */
  textMode?: 'auto' | 'html' | 'svg';
}

export class Viewer {
  readonly state: PresentationState;
  private svgCache = new Map<number, string>();
  private media: 'badge' | 'player';
  private textMode: 'html' | 'svg';
  private playing: PlayHandle | null = null;
  private playingGroup: AnimStep[] | null = null;
  /** 正在播放的批次所属交互序列的触发形状 id；主序列批次为 null */
  private playingInteractive: number | null = null;
  private transition: TransitionPlayHandle | null = null;
  private currentLayer: HTMLElement | null = null;
  private cancelAuto: (() => void) | null = null;
  private unsubscribe: () => void;

  onChange: ((index: number) => void) | null = null;
  onAnimStep: ((done: number, total: number) => void) | null = null;
  /** 点击外部链接时回调；返回 true 表示宿主已处理，不再打开新窗口 */
  onLinkClick: ((href: string) => boolean | void) | null = null;

  constructor(
    private container: HTMLElement,
    readonly presentation: Presentation,
    options: ViewerOptions = {},
  ) {
    this.media = options.media ?? 'badge';
    const mode = options.textMode ?? 'auto';
    this.textMode = mode !== 'auto' ? mode : foreignObjectScalesCorrectly(container.ownerDocument) ? 'html' : 'svg';
    this.state = new PresentationState(presentation, options);
    this.unsubscribe = this.state.subscribe((change) => {
      if (change.type === 'slide') {
        this.paint(change.transition);
        this.onChange?.(change.index);
      } else if (change.type === 'animation') {
        if (change.group) this.play(change.group, change.interactive ?? null);
        else if (change.settle) this.paint();
        else {
          this.releasePlayback(true);
          this.applyVisibility();
          this.applySettled();
        }
        // paint 自己会通知进度；再通知一次，计数会闪两次。交互序列不改变主序列进度，同样不通知。
        if (!change.settle && change.interactive === undefined) this.onAnimStep?.(change.done, change.total);
      } else if (change.type === 'zoom') {
        this.applyZoom();
      }
    });
    this.container.addEventListener('click', this.handleClick);
    this.container.addEventListener('keydown', this.handleKeyDown);
    this.paint();
  }

  // ---------------- 转发给状态机 ----------------

  get index(): number {
    return this.state.index;
  }
  get count(): number {
    return this.state.count;
  }
  get slide(): Slide {
    return this.state.slide;
  }
  get zoomLevel(): number {
    return this.state.zoom;
  }
  get animationTotal(): number {
    return this.state.animationTotal;
  }
  get animationDone(): number {
    return this.state.animationDone;
  }
  get hasPendingAnimation(): boolean {
    return this.state.hasPendingAnimation;
  }

  goTo(i: number, direction: 'forward' | 'backward' = 'forward'): void {
    this.state.goTo(i, direction);
  }
  next(): void {
    this.state.next();
  }
  prev(): void {
    this.state.prev();
  }
  setZoom(z: number): void {
    this.state.setZoom(z);
  }
  finishAnimations(): void {
    this.state.finishAnimations();
    // 最后一批启动时光标已经到末尾，状态机此时不会再次发出终态事件。
    if (this.playing) {
      this.releasePlayback(true);
      this.applyVisibility();
      this.applySettled();
    }
  }
  search(q: string): number[] {
    return this.state.search(q);
  }
  text(i: number): string {
    return this.state.text(i);
  }

  setAnimate(on: boolean): void {
    this.state.setAnimate(on);
    this.paint();
  }

  playNextAnimation(): boolean {
    return this.state.playNextAnimation() !== null;
  }

  // ---------------- 渲染 ----------------

  /** 带缓存的单页 SVG（主视图用） */
  slideSvg(i: number): string {
    let svg = this.svgCache.get(i);
    if (svg === undefined) {
      svg = renderSlideToSvg(this.presentation, this.presentation.slides[i], {
        media: this.media,
        textMode: this.textMode,
      });
      this.svgCache.set(i, svg);
    }
    return svg;
  }

  /** 不走缓存，用于缩略图等需要独立 defs id 的场景 */
  renderSlide(i: number): string {
    const slide = this.presentation.slides[i];
    return renderSlideToSvg(this.presentation, slide, {
      // 缩略图不嵌播放器：既没意义，还会为每个缩略图各建一个媒体元素
      textMode: this.textMode,
      // 缩略图是静态产物，没有后续的 applyVisibility，隐藏状态只能烘进 SVG
      hiddenElements: [...staticHidden(slide)],
    });
  }

  /**
   * 重渲当前页，页码与动画进度都不变。
   *
   * 给「渲染完之后世界才变」的情况用，最典型的是网络字体到货：原生 `<text>`
   * 路径的断行是渲染时拿 canvas 量出来烘进 SVG 的，字体换了就必须重量一遍；
   * `foreignObject` 路径由浏览器自己重排，重渲只是顺带把缓存换掉。
   */
  refresh(): void {
    invalidateTextMeasureCaches();
    this.svgCache.delete(this.index);
    this.paint();
  }

  exportPng(scale = 2, i = this.index): Promise<Blob> {
    return slideToPng(this.presentation, this.presentation.slides[i], scale);
  }

  private paint(transition?: Parameters<typeof playTransitionControlled>[2]): void {
    const outgoingGroup = transition ? this.playingGroup : null;
    const outgoingLayer = this.currentLayer;
    this.releasePlayback(!!outgoingGroup);
    if (outgoingGroup && outgoingLayer) {
      // 连续点击跨页时，旧页先停到当前动画终点，再作为切换的离场画面。
      this.applySettled(outgoingGroup, outgoingLayer, new Set());
    }
    this.transition?.cancel();
    this.transition = null;
    this.cancelAuto?.();

    const wrap = this.container.ownerDocument.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center';
    wrap.innerHTML = this.slideSvg(this.index);

    const previous =
      this.currentLayer?.parentElement === this.container ? this.currentLayer : (this.container.firstElementChild as HTMLElement | null);
    // 幻灯片以绝对定位叠放，容器必须是定位上下文。
    // 只在容器确实是 static 时才动它——看内联 style 会漏掉样式表里设的定位，
    // 从而用内联值把宿主的布局覆盖掉。
    // 走 ownerDocument.defaultView 而非裸全局：容器可能位于 iframe 或游离文档中。
    const view = this.container.ownerDocument.defaultView;
    if (!view || view.getComputedStyle(this.container).position === 'static') {
      this.container.style.position = 'relative';
    }

    const transitioning = !!(transition && previous);
    if (transition && previous) {
      this.container.appendChild(wrap);
      this.currentLayer = wrap;
      const playback = playTransitionControlled(previous, wrap, transition);
      this.transition = playback;
      void playback.finished.then(() => {
        if (this.transition !== playback) return;
        this.transition = null;
        this.startAutoAdvance();
        this.state.playAutoStart();
      });
    } else {
      this.container.innerHTML = '';
      this.container.appendChild(wrap);
      this.currentLayer = wrap;
      this.startAutoAdvance();
    }

    const svg = wrap.querySelector('svg');
    if (svg) {
      svg.style.display = 'block';
      svg.style.maxWidth = 'none';
    }
    this.applyZoom();
    this.applyVisibility();
    this.markTriggers();
    this.applySettled();
    this.onAnimStep?.(this.state.animationDone, this.state.animationTotal);
    // 排在终态铺设之后：先启动的话，applySettled 会把正在播的这一批提前写成终态。
    if (!transitioning) this.state.playAutoStart();
  }

  /**
   * 给交互序列的触发形状打上 data-ppt-trigger。宿主的「点到幻灯片就前进」如果挂在查看器容器自身
   * 或捕获阶段上，stopPropagation 挡不住，宿主要靠这个标记把触发形状排除出去。
   */
  private markTriggers(): void {
    for (const id of this.state.interactiveTriggers) {
      this.currentLayer?.querySelector(`[data-el="${id}"]`)?.setAttribute('data-ppt-trigger', '');
    }
  }

  private play(group: Parameters<typeof playGroup>[1], interactive: number | null = null): void {
    this.releasePlayback(true, interactive);
    this.playingInteractive = interactive;
    // 状态机在事件发出前已推进光标；新组尚未播完，不能提前写入它的强调/路径终态。
    this.applySettled(this.state.completedStepsBefore(group));
    const layer = this.currentLayer;
    if (!layer) {
      // 没有画面就无从播放：按已播完收尾，交互序列才不会一直停在「播放中」
      this.playingInteractive = null;
      if (interactive !== null) this.state.settleInteractive(interactive);
      this.applyVisibility();
      this.applySettled();
      return;
    }
    const playback = playGroup(layer, group);
    this.playing = playback;
    this.playingGroup = group;
    this.applyVisibility();
    const settle = (): void => {
      if (this.playing !== playback) return;
      this.releasePlayback(false);
      this.applyVisibility();
      this.applySettled();
    };
    void playback.finished.then(settle, (error: unknown) => {
      // 媒体 play() 可被自动播放策略拒绝：视觉批次照常收尾，失败交给宿主而不是吞掉。
      settle();
      this.reportPlaybackError(error);
    });
  }

  private reportPlaybackError(error: unknown): void {
    const event = this.container.ownerDocument.createEvent('CustomEvent');
    event.initCustomEvent('web-ppt-playback-error', false, false, error);
    this.container.dispatchEvent(event);
  }

  /**
   * 释放当前播放。`continueWith` 是紧接着要重播的同一个交互序列：
   * 状态机已把它标回播放中，不能再按「已播完」清掉。
   */
  private releasePlayback(finish: boolean, continueWith: number | null = null): void {
    const playback = this.playing;
    if (!playback) return;
    const interactive = this.playingInteractive;
    this.playing = null;
    this.playingGroup = null;
    this.playingInteractive = null;
    if (finish) playback.cancel();
    // 终态由隐藏集和 settledDeclaration 持有，释放 WAAPI 的 fill，避免遮住下一批。
    for (const animation of playback.animations) {
      try {
        animation.cancel();
      } catch {
        /* timeline 已释放。 */
      }
    }
    // 被打断的交互序列按已播完处理，之后才能再次触发
    if (interactive !== null && interactive !== continueWith) this.state.settleInteractive(interactive);
  }

  /**
   * 按状态机给出的隐藏集合设置元素可见性。
   *
   * 不播动画时也要跑：静态画面取的是动画终态，退场元素同样得藏起来。
   */
  private applyVisibility(): void {
    const hidden = this.state.hiddenElementIds;
    const activeExits = new Set(this.playingGroup?.filter((step) => step.kind === 'exit').map((step) => step.target));
    this.currentLayer?.querySelectorAll('[data-el]').forEach((node) => {
      const id = Number(node.getAttribute('data-el'));
      // 不在隐藏集里的必须**清空**这条声明，不能写成 'visible'。
      // visibility 虽然继承，但后代显式写 visible 会把祖先的 hidden 顶掉
      // （和 display:none 不一样）。动画目标是**组**时就会中招：组藏了，
      // 组里每个形状却各自写着 visible，整组白藏 —— swiss-grid-systems
      // 第 1 页的标题就是这么漏出来的。
      (node as HTMLElement).style.visibility = hidden.has(id) && !activeExits.has(id) ? 'hidden' : '';
    });
  }

  /**
   * 已播完的强调和路径不会写进隐藏集。重绘清掉 fill 之后，要把终态再铺回去。
   */
  private applySettled(
    steps: readonly AnimStep[] = this.state.completedSteps,
    layer: HTMLElement | null = this.currentLayer,
    hidden: ReadonlySet<number> = this.state.hiddenElementIds,
  ): void {
    for (const step of steps) {
      const style = settledDeclaration(step);
      if (!style || hidden.has(step.target)) continue;
      const node = layer?.querySelector(`[data-el="${step.target}"]`);
      // 动画目标在 SVG 上，不是 HTMLElement。SVGElement 同样有 style。
      const styled = node as HTMLElement | null;
      if (!styled?.style?.setProperty) continue;
      for (const [key, value] of Object.entries(style)) {
        styled.style.setProperty(
          key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
          value,
        );
      }
    }
  }

  private applyZoom(): void {
    const svg = this.currentLayer?.querySelector('svg');
    if (!svg) return;
    const z = this.state.zoom;
    if (z === 1) {
      svg.style.width = '100%';
      svg.style.height = '100%';
    } else {
      svg.style.width = `${this.presentation.width * z}px`;
      svg.style.height = `${this.presentation.height * z}px`;
    }
  }

  private startAutoAdvance(): void {
    this.cancelAuto = this.state.scheduleAutoAdvance();
  }

  private handleClick = (e: MouseEvent): void => {
    const el = e.target as Element | null;

    // player 模式下的音频封面：点一下播放，再点暂停（PowerPoint 放映里的 ppaction://media）。
    const media = el?.closest('[data-media-toggle]')?.querySelector('audio');
    if (media) {
      e.preventDefault();
      if (media.paused) Promise.resolve(media.play()).catch((error: unknown) => this.reportPlaybackError(error));
      else media.pause();
      return;
    }

    const jump = el?.closest('[data-slide]');
    if (jump) {
      e.preventDefault();
      const target = this.state.resolveLink(`slide:${jump.getAttribute('data-slide') ?? ''}`);
      if (target !== null) this.goTo(target);
      return;
    }

    const link = el?.closest('a[href]');
    const href = link?.getAttribute('href');
    if (href && this.onLinkClick) {
      if (this.onLinkClick(href) === true) e.preventDefault();
    }
    // 带链接的形状按链接处理；其余点击落在交互序列的触发形状上时只播它的序列
    if (link) return;
    // 触发形状可以是组：沿 data-el 祖先逐级找
    for (let node = el?.closest('[data-el]') ?? null; node; node = node.parentElement?.closest('[data-el]') ?? null) {
      const id = node.getAttribute('data-el');
      const target = id ? Number(id) : NaN;
      if (!this.state.isInteractiveTrigger(target)) continue;
      // 宿主通常在祖先元素上监听「点到幻灯片就前进」，这次点击不能冒泡过去翻页
      e.preventDefault();
      e.stopPropagation();
      this.state.playInteractive(target);
      return;
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter') return;
    const el = e.target as Element | null;
    const jump = el?.closest('[data-slide]');
    if (!jump) return;
    const target = this.state.resolveLink(`slide:${jump.getAttribute('data-slide') ?? ''}`);
    if (target === null) return;
    e.preventDefault();
    this.goTo(target);
  };

  destroy(): void {
    this.container.removeEventListener('click', this.handleClick);
    this.container.removeEventListener('keydown', this.handleKeyDown);
    this.unsubscribe();
    this.releasePlayback(false);
    this.transition?.cancel();
    this.transition = null;
    this.currentLayer = null;
    this.cancelAuto?.();
    this.state.destroy();
    this.container.innerHTML = '';
    this.svgCache.clear();
  }
}
