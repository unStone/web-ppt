import type { AnimStep, Slide, SlideElement } from './types';

/**
 * 动画步骤的分组与可见性推导。
 *
 * 放在 core 而不是播放层：这两个函数是纯粹对 `AnimStep[]` 的推导，不碰 DOM 也不碰时间轴，
 * 导出可打印 HTML 时同样要用它们把一页展开成多页。播放层继续原样再导出一份。
 */

/** 按点击批次分组：同一批（clickGroup）的动画一次点击一起播 */
export function groupSteps(steps: AnimStep[] | undefined): AnimStep[][] {
  if (!steps?.length) return [];
  const groups: AnimStep[][] = [];
  for (const s of steps) {
    const g = s.clickGroup ?? 0;
    (groups[g] ??= []).push(s);
  }
  return groups.filter(Boolean);
}

/**
 * 进页即自动播放的批次数（0 或 1）。
 *
 * 首批的第一步不由点击启动，就是 PowerPoint 里把首个效果设为「与上一动画同时 /
 * 上一动画之后」：pptx 主序列首个 par 带 `evt="onBegin"` 条件，.ppt 是同义的 TL_TNET 节点类型。
 * 这一批随幻灯片开始（切换效果结束后）自己播放，不占一次点击。
 */
export function autoStartGroups(groups: readonly (readonly AnimStep[])[]): 0 | 1 {
  const head = groups[0]?.[0];
  return head && head.trigger !== 'click' ? 1 : 0;
}

/** 第 upTo 批动画开始前，哪些元素应处于隐藏状态 */
export function hiddenBefore(groups: AnimStep[][], upTo: number): Set<number> {
  const hidden = new Set<number>();
  const seen = new Set<number>();
  // 首个可见性事件为入场时，初始画面才应隐藏；同一元素后续再入场不能抹掉中间的可见阶段。
  for (const group of groups) {
    for (const step of group) {
      if (step.kind !== 'entrance' && step.kind !== 'exit') continue;
      if (seen.has(step.target)) continue;
      seen.add(step.target);
      if (step.kind === 'entrance') hidden.add(step.target);
    }
  }
  for (let index = 0; index < upTo && index < groups.length; index++) {
    for (const step of groups[index]) {
      if (step.after === 'hide') hidden.add(step.target);
      else if (step.kind === 'entrance') hidden.delete(step.target);
      else if (step.kind === 'exit') hidden.add(step.target);
    }
  }
  return hidden;
}

/** 各交互序列的点击批次；编号在序列内独立，分组规则与 groupSteps 相同 */
export function interactiveGroups(slide: Slide): AnimStep[][][] {
  return (slide.interactiveSequences ?? []).map((sequence) => groupSteps(sequence.steps));
}

/**
 * 线性播放（分步打印、分步 PDF、视频）走到主序列第 upTo 批时，哪些元素应处于隐藏状态。
 *
 * 线性播放里没有人点触发形状，交互序列全程停在触发之前：它的入场目标不出现，退场目标也不会消失——
 * PowerPoint 导出视频同样不带触发器动画。静态导出不在此列：那里取的是终态（见 staticHidden）。
 */
export function playbackHidden(slide: Slide, upTo: number): Set<number> {
  const groups = groupSteps(slide.animations);
  const hidden = groups.length ? hiddenBefore(groups, upTo) : new Set<number>();
  for (const sequence of interactiveGroups(slide)) {
    for (const id of hiddenBefore(sequence, 0)) hidden.add(id);
  }
  return hidden;
}

/**
 * 静态渲染（不播动画）时该隐藏哪些元素。
 *
 * 取动画的**终态**，也就是「这一页演完的样子」——与 PowerPoint 的普通视图和
 * 缩略图一致。演示模式则从第一步开始建，所以进全屏那一下画面会跳一次；
 * 那不是 bug，PowerPoint 按 F5 也是这个行为。
 *
 * 不能简单「全部画出来」：一页里入场与退场的元素属于不同时刻，摊开画等于把
 * 几帧叠在一起——orcid-ooxml-strict 第 7 页三段文字本该逐条替换，
 * 叠起来一个字都读不出。
 *
 * 例外是全员退场的收尾页：终态一片空白，那还不如全画出来。
 */
export function staticHidden(slide: Slide): Set<number> {
  // 终态 = 主序列与每个交互序列全部播完
  const groups = [...groupSteps(slide.animations), ...interactiveGroups(slide).flat()];
  if (!groups.length) return new Set();
  const hidden = hiddenBefore(groups, groups.length);
  if (!hidden.size) return hidden;

  const ids: number[] = [];
  const walk = (els: SlideElement[]): void => {
    for (const el of els) {
      if (el.id !== undefined) ids.push(el.id);
      if (el.kind === 'group') walk(el.children);
    }
  };
  walk(slide.elements);
  // 有 id 的元素全被藏光 → 终态是空页，退回全部可见
  return ids.length && ids.every((id) => hidden.has(id)) ? new Set() : hidden;
}
