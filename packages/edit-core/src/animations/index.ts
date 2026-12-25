import type { AnimStep, InteractiveSequence } from '@web-ppt/core';
import { parseAnimationTiming } from '@web-ppt/core/animation-timing';
import type { Editor, EditDoc, ExtensionPatch } from '@web-ppt/edit-core';
import { querySlideAnimations, sourcePartBytes } from '@web-ppt/edit-core';
import { registerEditExtension } from '../extension-runtime';
import { serializeXmlTree, parseXmlTree, xmlElementChildren } from '../xml';
import { animationPresets, children, find, type GalleryEffect } from './catalog';
import { timing, writeAnimations } from './timing';
import { state, validate, type GalleryStep } from './model';

export { animationPresets, type GalleryEffect } from './catalog';
export { motionPresets, reversePath, type GalleryStep, type Segment } from './model';

function readSource(doc: EditDoc, slide: string): GalleryStep[] {
  const record = doc.slides[slide];
  if (!record) throw new Error('动画目标页不存在：' + slide);
  const ids = new Map<number, string>();
  function visit(id: string) {
    const item = doc.elements[id];
    if (!item) return;
    const spid = item.meta.origin?.spid ?? item.src.id;
    if (spid !== undefined) ids.set(spid, id);
    item.children?.forEach(visit);
  }
  record.children.forEach(visit);
  const legacy = {
    appear: 'appear',
    fade: 'fadeIn',
    fly: 'flyIn',
    zoom: 'basicZoomIn',
    wipe: 'wipeIn',
    dissolve: 'dissolveIn',
    spin: 'spin',
    grow: 'growShrink',
  } as const;
  if (record.ovr.animations)
    return querySlideAnimations(doc, [slide]).value.map((s) => {
      const { target, trigger, durationMs, delayMs } = s;
      const common = { target, trigger, durationMs, delayMs };
      if (s.kind === 'motion')
        return { ...common, preset: 'motion', path: s.motionPath.slice(1).map(([x, y]) => ({ kind: 'line' as const, x, y })) };
      const name = legacy[s.effect];
      const preset = (s.kind === 'exit' ? (name === 'appear' ? 'disappear' : name.replace(/In$/, 'Out')) : name) as GalleryEffect;
      const dir = 'dir' in s ? s.dir : undefined;
      const option = dir && ({ l: 'left', r: 'right', d: 'bottom', u: 'top' } as Record<string, string>)[dir];
      return { ...common, preset, ...(option ? { option } : {}) };
    });
  const bytes = record.origin && sourcePartBytes(doc, record.creation?.duplicateSourcePart ?? record.origin.part);
  if (bytes) {
    const root = parseXmlTree(bytes).root;
    const source = children(root, 'timing');
    if (
      source.length > 1
      || xmlElementChildren(root).some((n) => n.localName === 'AlternateContent' && find(n, 'timing'))
      || source.some((n) => ['audio', 'video', 'cmd', 'extLst', 'bldDgm', 'bldGraphic', 'bldOleChart'].some((k) => find(n, k)))
    )
      throw new Error('unsupported-timing-tree');
    if (source.length && !record.src.animations?.length && !record.src.interactiveSequences?.length)
      throw new Error('unsupported-timing-tree');
  }
  const result: GalleryStep[] = [];
  function read(steps: readonly AnimStep[], sequence?: InteractiveSequence) {
    const groups = new Set<number>();
    for (const step of steps) {
      const target = ids.get(step.target);
      if (!target) continue;
      const triggerTarget = sequence && ids.get(sequence.trigger);
      if (sequence && !triggerTarget) continue;
      const { trigger, delayMs, durationMs, repeat, iterate, after, paragraphLevel, buildGroup } = step;
      if (buildGroup !== undefined && paragraphLevel !== undefined) {
        if (groups.has(buildGroup)) continue;
        groups.add(buildGroup);
      }
      const common = {
        target,
        trigger,
        delayMs,
        durationMs,
        ...(repeat ? { repeat } : {}),
        ...(iterate ? { iterate } : {}),
        ...(after ? { after } : {}),
        ...(paragraphLevel !== undefined ? { paragraphLevel } : {}),
        ...(triggerTarget ? { triggerTarget, restart: sequence!.restart } : {}),
      };
      if (step.kind === 'motion') {
        if (!step.motionSegments) throw new Error('unsupported-motion-path');
        result.push({ ...common, preset: 'motion', path: step.motionSegments, locked: step.motionLocked });
        continue;
      }
      const kind = step.kind === 'entrance' ? 'entr' : step.kind === 'emphasis' ? 'emph' : 'exit';
      const id = step.presetId === 61 ? 8 : step.presetId === 59 ? 6 : step.presetId;
      const preset = animationPresets.find(
        (p) => p.presetClass === kind && (p.presetId === id || p.options.some((o) => o.presetId === id)),
      );
      if (!preset || step.mediaCommand) throw new Error('unsupported-animation-preset');
      const option = preset.options.find((o) => o.presetId === id && o.subtype === step.presetSubtype);
      if (preset.options.length && step.presetSubtype && !option) throw new Error('unsupported-animation-subtype');
      result.push({
        ...common,
        preset: preset.name,
        ...(option ? { option: option.value } : {}),
        durationMs: preset.timed ? durationMs : preset.durationMs,
      });
    }
  }
  read(record.src.animations ?? []);
  for (const sequence of record.src.interactiveSequences ?? []) read(sequence.steps, sequence);
  return result;
}
function query(doc: EditDoc, slide: string): GalleryStep[] {
  const value = state(doc, slide);
  if (!value) return readSource(doc, slide);
  return (JSON.parse(value) as GalleryStep[]).filter((s) => doc.elements[s.target] && (!s.triggerTarget || doc.elements[s.triggerTarget]));
}
const namespace = 'animations';
registerEditExtension(namespace, {
  scope: 'slide',
  command(doc, cmd, origin) {
    if (doc.meta.readonly || !doc.slides[cmd.id]) throw new Error('只读或页面不存在');
    const old = state(doc, cmd.id);
    if (!old) readSource(doc, cmd.id);
    const steps = cmd.payload as GalleryStep[];
    validate(doc, cmd.id, steps);
    const next = JSON.stringify(steps);
    if (next === old) return { forward: [], inverse: [] };
    const path = ['slides', cmd.id, 'ovr', 'extensions', namespace, 'timeline'] as const;
    const patch = (value?: string): ExtensionPatch =>
      value === undefined ? { op: 'del', path, origin } : { op: 'set', path, value, origin };
    return { forward: [patch(next)], inverse: [patch(old)] };
  },
  validatePatch(doc, p) {
    if (p.path.length !== 6 || p.path[5] !== 'timeline') throw new Error('动画补丁路径无效');
    if (p.op === 'set') {
      if (typeof p.value !== 'string') throw new Error('动画补丁须为 JSON');
      const steps = JSON.parse(p.value);
      validate(doc, p.path[1], steps);
      timing(doc, p.path[1], steps);
    }
  },
  projectSlide(doc, id, slide) {
    const steps = query(doc, id);
    const result = steps.length ? parseAnimationTiming(serializeXmlTree(timing(doc, id, steps)), doc.meta.width, doc.meta.height) : {};
    return { ...slide, animations: result.animations, interactiveSequences: result.interactive };
  },
  materializePackage(doc, baselines, _created, changes) {
    writeAnimations(doc, baselines, changes);
  },
  generateParts(doc, parts) {
    writeAnimations(doc, {}, parts, true);
  },
});
export function createAnimationEditor(editor: Pick<Editor, 'doc' | 'exec'>) {
  const get = (slide: string) => query(editor.doc, slide);
  const set = (slide: string, steps: readonly GalleryStep[]) =>
    editor.exec({ type: 'Extension', namespace, scope: 'slide', id: slide, payload: steps });
  function check(list: GalleryStep[], index: number) {
    if (!Number.isInteger(index) || !list[index]) throw new RangeError('动画序号无效：' + index);
  }
  return {
    query: get,
    set,
    update(slide: string, index: number, fields: Partial<GalleryStep>) {
      const list = get(slide);
      check(list, index);
      list[index] = { ...list[index], ...fields } as GalleryStep;
      return set(slide, list);
    },
    move(slide: string, from: number, to: number) {
      const list = get(slide);
      check(list, from);
      check(list, to);
      list.splice(to, 0, ...list.splice(from, 1));
      return set(slide, list);
    },
    paint(slide: string, source: string, destination: string) {
      const list = get(slide);
      const copied = list.filter((s) => s.target === source);
      if (!copied.length || source === destination) throw new Error('动画刷需要不同目标和非空来源');
      return set(slide, [...list.filter((s) => s.target !== destination), ...copied.map((s) => ({ ...s, target: destination }))]);
    },
  };
}
