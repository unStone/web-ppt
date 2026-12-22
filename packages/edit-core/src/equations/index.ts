import {
  effectiveElement,
  type Editor,
  type EditDoc,
  type ElementRecord,
  type ExtensionPatch,
  type TextPosition,
} from '@web-ppt/edit-core';
import { registerEditExtension } from '../extension-runtime';
import { addShapePatches } from '../commands/add-shape';
import { setTextPatch, inverseTextPatch } from '../commands/text-target';
import type { InsertionRect } from '../commands/insertion-rect';
import { base64ToBytes, bytesToBase64 } from '../clipboard-binary';
import { textBodyFromOverride } from '../text-model';
import { insertMath, preview, type EquationInput, type Flat } from './body';
import { parseEquation, type EquationFormat } from './linear';
import { writeEquations } from './save';

export { parseEquation, formatEquation, EquationError, type EquationFormat } from './linear';
export { mathRuns } from './body';
export type EquationRasterizer = (svg: string) => Promise<Uint8Array> | Uint8Array;
const namespace = 'equations';
type Operation = EquationInput & { png: string; rect?: InsertionRect };
function create(doc: EditDoc, id: string, rect: InsertionRect, origin: string) {
  const patches = addShapePatches(doc, { type: 'AddShape', slideId: id, preset: 'rect', rect }, origin);
  const patch = patches.forward[0];
  if (patch.op !== 'insert' || patch.path[0] !== 'elements') throw new Error('公式文本框创建失败');
  const snapshot = patch.value as import('../commands/types').ElementTreeSnapshot;
  const record = snapshot.records[snapshot.root];
  record.ovr.fill = { type: 'none' };
  record.ovr.stroke = null;
  record.ovr.name = 'Equation';
  return { patches, record };
}
function prepare(doc: EditDoc, id: string, input: EquationInput, added?: ElementRecord) {
  const record = added ?? doc.elements[id];
  if (doc.meta.readonly || !record || record.meta.locked || record.meta.editable === 'none')
    throw new Error('无法修改只读、锁定或缺失的公式');
  const shape = added ? added.src : effectiveElement(doc, id);
  if (shape.kind !== 'shape' || (record.meta.editable === 'frame' && !shape.text?.paragraphs.some((p) => p.runs.some((r) => r.math))))
    throw new Error('请选择文本框或已有公式');
  if (!Number.isFinite(shape.w * shape.h) || shape.w <= 0 || shape.h <= 0 || shape.w * shape.h > 8000000)
    throw new Error('公式回退图尺寸无效或超限');
  return { record, shape, flat: insertMath(record, shape, input) };
}
function payload(flat: Flat, png: string, frame: boolean) {
  const bytes = base64ToBytes(png);
  if (bytes.length < 24 || bytes.length > 680000 || bytesToBase64(bytes) !== png || !png.startsWith('iVBORw0KGgo'))
    throw new Error('公式回退图必须是有效 PNG，且不超过 680000 字节');
  return JSON.stringify({ png, ...(frame ? { flat } : {}) });
}
registerEditExtension(namespace, {
  command(doc, cmd, origin) {
    const input = cmd.payload as Operation;
    if (input.rect) {
      const { patches, record } = create(doc, cmd.id, input.rect, origin);
      const { flat } = prepare(doc, cmd.id, input, record);
      record.ovr.text = flat;
      record.ovr.extensions = { equations: { value: payload(flat, input.png, false) } };
      return { ...patches, selection: { kind: 'elements', ids: [record.id], enteredGroup: null } };
    }
    const { record, flat } = prepare(doc, cmd.id, input);
    const frame = record.meta.editable === 'frame';
    const previous = (record.ovr.extensions?.equations as { value: string } | undefined)?.value;
    const path = ['elements', cmd.id, 'ovr', 'extensions', namespace, 'value'] as const;
    const patch = (value?: string): ExtensionPatch =>
      value === undefined ? { op: 'del', path, origin } : { op: 'set', path, origin, value };
    const target = { id: cmd.id };
    return {
      forward: [...(frame ? [] : [setTextPatch(target, flat, origin)]), patch(payload(flat, input.png, frame))],
      inverse: [patch(previous), ...(frame ? [] : [inverseTextPatch(target, record.ovr.text, origin)])],
    };
  },
  validatePatch(doc, p) {
    if (p.path.length !== 6 || p.path[5] !== 'value') throw new Error('无效公式补丁路径');
    if (p.op === 'set') {
      if (typeof p.value !== 'string') throw new Error('公式补丁必须为 JSON');
      const value = JSON.parse(p.value);
      const frame = doc.elements[p.path[1]].meta.editable === 'frame';
      if (frame && !value.flat) throw new Error('公式框架缺少文本数据');
      payload(value.flat, value.png, frame);
    }
  },
  project(doc, id, element) {
    const data = doc.elements[id].ovr.extensions?.equations as { value: string };
    const { flat } = JSON.parse(data.value);
    return flat && element.kind === 'shape' ? { ...element, text: textBodyFromOverride(flat, element.text) } : element;
  },
  materializePackage(doc, baselines, created, changes) {
    writeEquations(doc, baselines, created, changes, false);
  },
  generateParts(doc, parts) {
    writeEquations(doc, {}, new Set(), parts, true);
  },
});
export function createEquationEditor(editor: Pick<Editor, 'doc' | 'exec'>, rasterize: EquationRasterizer) {
  async function apply(id: string, input: EquationInput, rect?: InsertionRect) {
    parseEquation(input.source, input.format);
    const doc = editor.doc;
    const added = rect ? create({ ...doc, identity: structuredClone(doc.identity) }, id, rect, 'preview').record : undefined;
    const { record, shape, flat } = prepare(doc, id, input, added);
    const svg = preview(added ? { ...shape, fill: { type: 'none' }, stroke: null } : shape, flat);
    const bytes = await rasterize(svg);
    if (editor.doc !== doc || (!rect && (doc.elements[id] !== record || effectiveElement(doc, id) !== shape)))
      throw new Error('公式编辑目标已变化');
    const result = editor.exec({
      type: 'Extension',
      namespace,
      id,
      payload: { ...input, png: bytesToBase64(bytes), ...(rect ? { rect } : {}) },
    });
    return rect ? (result.forward.find((p) => p.op === 'insert' && p.path[0] === 'elements')!.path[1] as string) : id;
  }
  return {
    add: (slideId: string, source: string, format: EquationFormat, rect: InsertionRect) =>
      apply(slideId, { source, format, replace: false, at: { p: 0, r: 0, off: 0 } }, rect),
    insert: (id: string, at: TextPosition, source: string, format: EquationFormat) => apply(id, { at, source, format, replace: false }),
    replace: (id: string, p: number, r: number, source: string, format: EquationFormat) =>
      apply(id, { at: { p, r, off: 0 }, source, format, replace: true }),
  };
}
