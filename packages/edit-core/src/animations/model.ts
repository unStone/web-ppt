import type { EditDoc } from '@web-ppt/edit-core';
import type { AnimStep } from '@web-ppt/core';
import { assertDataObject, assertDataArray } from '../data-validation';
import { animationPresets, parameters, type GalleryEffect } from './catalog';

export type Segment =
  | { kind: 'line'; x: number; y: number }
  | { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number; x: number; y: number };
interface Settings {
  target: string;
  trigger: AnimStep['trigger'];
  durationMs: number;
  delayMs: number;
  triggerTarget?: string;
  restart?: 'always' | 'never' | 'whenNotActive';
  repeat?: number;
  after?: 'hide' | 'dim';
  iterate?: 'word' | 'letter';
  paragraphLevel?: number;
}
export type GalleryStep = Settings &
  ({ preset: GalleryEffect; option?: string } | { preset: 'motion'; path: readonly Segment[]; locked?: boolean });
const line = (x: number, y: number): Segment => ({ kind: 'line', x, y });
const curve = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): Segment => ({ kind: 'cubic', x1, y1, x2, y2, x, y });
export const motionPresets = {
  line: [line(240, 0)],
  arc: [curve(0, -140, 240, -140, 240, 0)],
  circle: [curve(0, -160, 240, -160, 240, 0), curve(240, 160, 0, 160, 0, 0)],
  rectangle: [line(240, 0), line(240, 130), line(0, 130), line(0, 0)],
  triangle: [line(110, -160), line(220, 0), line(0, 0)],
  wave: [curve(40, -120, 100, 120, 140, 0), curve(180, -120, 240, 120, 280, 0)],
  zigzag: [line(60, -90), line(120, 0), line(180, -90), line(240, 0)],
};
export function reversePath(path: readonly Segment[]): Segment[] {
  if (!path.length) throw new Error('运动路径为空');
  const end = path[path.length - 1];
  return path
    .map((s, i) => {
      const { x, y } = path[i - 1] ?? { x: 0, y: 0 };
      return s.kind === 'line'
        ? line(x - end.x, y - end.y)
        : curve(s.x2 - end.x, s.y2 - end.y, s.x1 - end.x, s.y1 - end.y, x - end.x, y - end.y);
    })
    .reverse();
}
function integer(value: number, min: number, max: number, label: string) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(label + ' 超出范围 ' + min + '–' + max + '：' + value);
}
function checkPath(path: readonly Segment[]) {
  assertDataArray(path, '运动路径');
  integer(path.length, 1, 255, '路径段数');
  let nonzero = false;
  for (const segment of path) {
    const keys = segment.kind === 'line' ? ['x', 'y'] : ['x', 'y', 'x1', 'x2', 'y1', 'y2'];
    assertDataObject(segment, ['kind', ...keys], '运动路径段');
    if (segment.kind !== 'line' && segment.kind !== 'cubic') throw new Error('运动路径段类型无效');
    for (const key of keys) {
      const value = (segment as unknown as Record<string, number>)[key];
      if (!Number.isFinite(value) || Math.abs(value) > 1000000) throw new Error('路径坐标超限：' + key);
      nonzero ||= value !== 0;
    }
  }
  if (!nonzero) throw new Error('运动路径必须有位移');
}
export function spid(doc: EditDoc, slide: string, id: string): number {
  const record = doc.elements[id];
  let owner = record?.parent;
  while (doc.elements[owner]) owner = doc.elements[owner].parent;
  const number = record?.meta.origin?.spid ?? record?.src.id;
  if (!record || owner !== slide || record.meta.editable === 'none' || number === undefined)
    throw new Error('动画目标不在当前页或不可编辑：' + id);
  return number;
}
export function validate(doc: EditDoc, slide: string, steps: readonly GalleryStep[]) {
  assertDataArray(steps, '动画时间线');
  integer(steps.length, 0, 128, '动画数量');
  const restarts = new Map<string, string>();
  for (const s of steps) {
    assertDataObject(
      s,
      [
        'target',
        'trigger',
        'durationMs',
        'delayMs',
        'triggerTarget',
        'restart',
        'repeat',
        'after',
        'iterate',
        'paragraphLevel',
        'preset',
        ...(s.preset === 'motion' ? ['path', 'locked'] : ['option']),
      ],
      '动画',
    );
    spid(doc, slide, s.target);
    if (s.triggerTarget !== undefined) {
      spid(doc, slide, s.triggerTarget);
      const restart = s.restart ?? 'always';
      if (
        !['always', 'never', 'whenNotActive'].includes(restart)
        || (restarts.has(s.triggerTarget) && restarts.get(s.triggerTarget) !== restart)
      )
        throw new Error('同一触发器的重启策略必须一致');
      restarts.set(s.triggerTarget, restart);
    } else if (s.restart !== undefined) throw new Error('重启策略需要触发器');
    if (!['click', 'withPrev', 'afterPrev'].includes(s.trigger)) throw new Error('动画开始方式无效');
    integer(s.delayMs, 0, 300000, '延迟');
    integer(s.durationMs, 1, 300000, '时长');
    if (s.repeat !== undefined) integer(s.repeat, 1, 100, '重复次数');
    if (s.after !== undefined && !['dim', 'hide'].includes(s.after)) throw new Error('播放后效果无效');
    if (s.iterate !== undefined && !['word', 'letter'].includes(s.iterate)) throw new Error('文本播放单位无效');
    if (s.paragraphLevel !== undefined) integer(s.paragraphLevel, 0, 8, '段落级别');
    if (s.preset === 'motion') {
      checkPath(s.path);
      if (s.locked !== undefined && typeof s.locked !== 'boolean') throw new Error('路径锁定状态无效');
    } else {
      const preset = animationPresets.find((p) => p.name === s.preset);
      if (!preset) throw new Error('未知动画预设：' + s.preset);
      parameters(s.preset, s.option);
      if (!preset.timed && s.durationMs !== preset.durationMs) throw new Error('瞬时或持续效果不接受时长设置');
    }
  }
}
export const state = (doc: EditDoc, slide: string) =>
  (doc.slides[slide].ovr.extensions?.animations as { timeline?: string } | undefined)?.timeline;
