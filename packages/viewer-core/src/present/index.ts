import type { Presentation, ShowSettings, AnimStep } from '@web-ppt/core';
import { groupSteps } from '@web-ppt/core';
import { PresentationState } from '@web-ppt/viewer-core';

export { fitInk } from './fit';
export function showOrder(pres: Presentation, includeHidden = false) {
  const range = pres.show?.range ?? 'all';
  const list =
    range === 'all'
      ? pres.slides.map((_, i) => i)
      : 'custom' in range
        ? pres.show!.customShows.find((s) => s.id === range.custom)?.pages
        : pres.slides.map((_, i) => i).filter((i) => i >= range.start && i <= range.end);
  if (!list?.length || list.some((i) => !Number.isInteger(i) || !pres.slides[i])) throw new Error('invalid-show-range');
  const order = list.filter((i) => includeHidden || !pres.slides[i].hidden);
  if (!order.length) throw new Error('empty-show');
  return order;
}
export function orderedPresentation(pres: Presentation): Presentation {
  const order = showOrder(pres);
  const slides = order.map((i) => {
    const slide = { ...pres.slides[i] };
    if (pres.show?.showAnimation === false) {
      delete slide.animations;
      delete slide.interactiveSequences;
    }
    if (pres.show?.useTimings === false && slide.transition) slide.transition = { ...slide.transition, advanceAfterMs: undefined };
    return slide;
  });
  return { ...pres, slides, show: undefined };
}
export interface ShowSnapshot {
  position: number;
  index: number;
  nextIndex?: number;
  revision: number;
  done: number;
  total: number;
  delay: number | null;
  nextAnimation?: readonly AnimStep[];
  hidden: number[];
  completed: readonly AnimStep[];
  ended: boolean;
}
export class ShowSession {
  readonly order: number[];
  readonly state: PresentationState;
  readonly settings?: ShowSettings;
  private listeners = new Set<(snapshot: ShowSnapshot, group?: AnimStep[]) => void>();
  private revision = 0;
  private ended = false;
  private disposed = false;
  constructor(
    source: Presentation,
    readonly rehearsal = false,
  ) {
    this.settings = source.show;
    this.order = showOrder(source);
    this.state = new PresentationState(orderedPresentation(source), {
      animate: true,
      autoAdvance: !rehearsal && source.show?.useTimings !== false,
    });
    this.state.subscribe((change) => this.publish(change.type === 'animation' ? (change.group ?? undefined) : undefined));
  }
  snapshot(): ShowSnapshot {
    const { index, animationDone, animationTotal, completedSteps, hiddenElementIds, slide, autoAdvanceDelay } = this.state;
    return {
      position: index,
      index: this.order[index],
      nextIndex: this.order[index + 1] ?? (this.settings?.loop ? this.order[0] : undefined),
      revision: this.revision,
      done: animationDone,
      total: animationTotal,
      delay: autoAdvanceDelay,
      nextAnimation: groupSteps(slide.animations)[animationDone],
      hidden: [...hiddenElementIds],
      completed: completedSteps,
      ended: this.ended,
    };
  }
  subscribe(listener: (snapshot: ShowSnapshot, group?: AnimStep[]) => void) {
    if (this.disposed) throw new Error('show-disposed');
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }
  private publish(group?: AnimStep[]) {
    this.revision++;
    const snapshot = this.snapshot();
    for (const fn of this.listeners) fn(snapshot, group);
  }
  next() {
    if (this.rehearsal || this.settings?.mode !== 'kiosk') this.advance();
  }
  prev() {
    if (!this.disposed && !this.ended && (this.rehearsal || this.settings?.mode !== 'kiosk')) this.state.prev();
  }
  advance() {
    if (this.disposed || this.ended) return;
    if (this.state.hasPendingAnimation || this.state.index + 1 < this.order.length) {
      this.state.next();
      return;
    }
    if (!this.rehearsal && this.settings?.loop) {
      if (!this.state.goTo(0)) {
        this.state.setAnimate(false);
        this.state.setAnimate(true);
        this.publish();
      }
    } else {
      this.ended = true;
      this.publish();
    }
  }
  dispose() {
    this.disposed = true;
    this.state.destroy();
    this.listeners.clear();
  }
}
