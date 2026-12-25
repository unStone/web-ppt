import type { ShowSettings } from '@web-ppt/core';
import type { Editor, EditDoc } from '@web-ppt/edit-core';
import { registerEditExtension } from '../extension-runtime';
import type { DocumentExtensionPatch } from '../commands/types';
import { assertDataArray, assertDataObject } from '../data-validation';
import { projectedShow } from './settings';
import { saveShow } from './save';

function validate(settings: ShowSettings, count: number) {
  assertDataObject(
    settings,
    ['mode', 'loop', 'useTimings', 'showAnimation', 'showNarration', 'penColor', 'laserColor', 'range', 'customShows'],
    '放映设置',
  );
  if (!['present', 'browse', 'kiosk'].includes(settings.mode)) throw new Error('放映模式无效');
  for (const key of ['loop', 'useTimings', 'showAnimation', 'showNarration'] as const)
    if (typeof settings[key] !== 'boolean') throw new Error('放映选项无效：' + key);
  for (const c of [settings.penColor, settings.laserColor])
    if (typeof c !== 'string' || !/^#[0-9a-f]{6}$/i.test(c)) throw new Error('放映颜色必须是 #RRGGBB');
  const page = (i: number) => {
    if (!Number.isSafeInteger(i) || i < 0 || i >= count) throw new Error('放映页码超出文稿：' + i);
  };
  const ids = new Set<number>(),
    names = new Set<string>();
  assertDataArray(settings.customShows, '自定义放映');
  for (const show of settings.customShows) {
    assertDataObject(show, ['id', 'name', 'pages'], '自定义放映');
    if (!Number.isInteger(show.id) || show.id < 0 || show.id > 0xffffffff || ids.has(show.id)) throw new Error('自定义放映身份无效或重复');
    if (
      typeof show.name !== 'string'
      || !show.name.trim()
      || show.name.length > 255
      || names.has(show.name)
      || /[\u0000-\u001f]/.test(show.name)
    )
      throw new Error('自定义放映名称无效或重复');
    ids.add(show.id);
    names.add(show.name);
    assertDataArray(show.pages, '放映页序');
    if (!show.pages.length) throw new Error('自定义放映没有可播放页面');
    show.pages.forEach(page);
  }
  const range = settings.range;
  if (range !== 'all') {
    if ('custom' in range) {
      assertDataObject(range, ['custom'], '自定义放映范围');
      if (!ids.has(range.custom)) throw new Error('引用的自定义放映不存在');
    } else {
      assertDataObject(range, ['start', 'end'], '放映页范围');
      page(range.start);
      page(range.end);
      if (range.start > range.end) throw new Error('放映起始页必须早于或等于结束页');
    }
  }
}
function validateSettingPatch(doc: EditDoc, p: DocumentExtensionPatch) {
  if (p.path.length !== 4 || p.path[3] !== 'settings') throw new Error('放映设置补丁地址无效');
  if (p.op === 'set') {
    if (typeof p.value !== 'string') throw new Error('放映设置补丁值无效');
    const { options, order } = JSON.parse(p.value);
    assertDataArray(order, '来源页序');
    if (order.some((id) => typeof id !== 'string' || !doc.slides[id]) || new Set(order).size !== order.length)
      throw new Error('放映设置引用缺失或重复页');
    validate(options, order.length);
  }
}
registerEditExtension('show', {
  scope: 'slide',
  command(doc, cmd, origin) {
    if (doc.meta.readonly || !doc.slides[cmd.id]) throw new Error('只读或放映目标文稿已失效');
    const old = (doc.extensions?.show as { settings?: string } | undefined)?.settings;
    const path = ['document', 'extensions', 'show', 'settings'] as const;
    const patch = (value?: string): DocumentExtensionPatch =>
      value === undefined ? { op: 'del', path, origin } : { op: 'set', path, value, origin };
    validate(cmd.payload as ShowSettings, doc.slideOrder.length);
    const value = JSON.stringify({ options: cmd.payload, order: doc.slideOrder });
    return old === value ? { forward: [], inverse: [] } : { forward: [patch(value)], inverse: [patch(old)] };
  },
  validateDocumentPatch: validateSettingPatch,
  materializePackage: saveShow,
  generateParts(doc, parts) {
    saveShow(doc, {}, new Set(), parts, true);
  },
});
export function createShowEditor(editor: Pick<Editor, 'doc' | 'exec' | 'toSlide'>) {
  return {
    query: (): ShowSettings =>
      structuredClone(
        projectedShow(editor.doc) ?? {
          mode: 'present',
          loop: false,
          useTimings: true,
          showAnimation: true,
          showNarration: false,
          penColor: '#ff0000',
          laserColor: '#ff0000',
          range: 'all',
          customShows: [],
        },
      ),
    set: (options: ShowSettings) =>
      editor.exec({ type: 'Extension', scope: 'slide', id: editor.doc.slideOrder[0], namespace: 'show', payload: options }),
    rehearse(times: readonly { id: string; ms: number }[]) {
      if (!times.length) throw new Error('没有排练时间');
      return editor.exec(
        ...times.map(({ id, ms }) => {
          if (!Number.isInteger(ms) || ms < 1 || ms > 0xffffffff || !editor.doc.slides[id]) throw new Error('排练页面或停留时间无效');
          const current = editor.toSlide(id).transition ?? { type: 'none' as const, durationMs: 0 };
          return { type: 'SetTransition' as const, id, t: { ...current, advanceAfterMs: ms } };
        }),
      );
    },
  };
}
