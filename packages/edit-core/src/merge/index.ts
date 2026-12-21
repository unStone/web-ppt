import loadPathKit from 'pathkit-wasm';
import { copyElements, type Editor, type Command, type EditDoc } from '@web-ppt/edit-core';
import { compute, type Kit, type MergeOperation, type MergePiece, type Operand } from './compute';
import { namespace } from './image';
import { registerEditExtension } from '../extension-runtime';
import { customGeometryFromSvgPath } from '../custom-geometry-path';
import { pasteElementsPatches } from '../commands/paste-elements';
import { assertElementUnlocked } from '../commands/element-interaction';
import { assertCustomGeometryOverride } from '../custom-geometry';
export type { MergeOperation, MergePiece, Operand } from './compute';

function geometry(piece: MergePiece) {
  const { w, h, path } = piece;
  const model = customGeometryFromSvgPath(path, w, h);
  // DrawingML 坐标以 EMU 写入，避免保留浮点表达式导致 Office 拒绝曲线。
  return {
    ...model,
    paths: model.paths.map((p) => ({
      ...p,
      width: Math.round(p.width),
      height: Math.round(p.height),
      commands: p.commands.map((c) => ({
        ...c,
        points: c.points.map((point) => {
          const axis = (value: number) => ({ value: Math.round(value), expression: String(Math.round(value)) });
          return { ...point, x: axis(point.x.value), y: axis(point.y.value) };
        }),
      })),
    })),
  } as typeof model;
}
function validatePiece(piece: MergePiece) {
  if (
    !piece
    || ![piece.x, piece.y, piece.w, piece.h].every(Number.isFinite)
    || piece.w < 1 / 9525
    || piece.h < 1 / 9525
    || typeof piece.path !== 'string'
    || piece.path.length > 1000000
  )
    throw new Error('merge-invalid-piece');
  const model = geometry(piece);
  assertCustomGeometryOverride(null, model, 'merge');
  if (model.paths.length !== 1 || !model.paths[0].closed) throw new Error('merge-open-result');
  return model;
}
function check(doc: EditDoc, id: string) {
  const record = doc.elements[id];
  if (
    !record
    || doc.meta.readonly
    || record.meta.editable !== 'full'
    || record.meta.moveLocked
    || record.meta.ph
    || (record.src.kind !== 'shape' && record.src.kind !== 'image')
    || (record.src.kind === 'image' && record.src.media)
  )
    throw new Error('merge-unsupported');
  assertElementUnlocked(doc, id);
  return record;
}
const fragment = 'merge-fragment';
registerEditExtension(fragment, {
  command(doc, cmd, origin) {
    const record = check(doc, cmd.id);
    const piece = cmd.payload as MergePiece;
    const { x, y, w, h } = piece;
    const model = validatePiece(piece);
    const payload = copyElements(doc, [cmd.id]);
    const batch = pasteElementsPatches(doc, { type: 'PasteElements', payload, at: { parentId: record.parent, x, y } }, origin);
    const insertion = batch.forward.find((p) => p.op === 'insert' && p.path[0] === 'elements');
    if (!insertion || insertion.op !== 'insert' || !('root' in insertion.value)) throw new Error('merge-insert-failed');
    const fresh = insertion.value.records[insertion.value.root];
    fresh.ovr = { ...fresh.ovr, x, y, w, h, rot: 0, flipH: false, flipV: false };
    if (fresh.src.kind === 'image') fresh.ovr.extensions = { ...fresh.ovr.extensions, [namespace]: { clip: JSON.stringify(model) } };
    else {
      fresh.ovr.geometry = model;
      if (fresh.src.kind === 'shape' && fresh.src.text) fresh.ovr.text = { kind: 'empty' };
    }
    return batch;
  },
});
export interface ShapeMerger {
  compute(items: readonly Operand[], operation: MergeOperation): MergePiece[];
  apply(editor: Pick<Editor, 'doc' | 'effectiveElement' | 'transaction'>, ids: readonly string[], operation: MergeOperation): string[];
}
export async function createShapeMerger(): Promise<ShapeMerger> {
  const kit = (await loadPathKit()) as Kit;
  return {
    compute: (items, op) => compute(kit, items, op),
    apply(editor, ids, op) {
      if (new Set(ids).size !== ids.length || ids.length < 2) throw new Error('merge-selection');
      const { doc } = editor,
        id = ids[0];
      const primary = check(doc, id);
      const parent = primary.parent;
      const items = ids.map((key) => {
        if (check(doc, key).parent !== parent) throw new Error('merge-mixed-parents');
        return editor.effectiveElement(key) as Operand;
      });
      const pieces = compute(kit, items, op);
      if (!pieces.length) throw new Error('merge-empty');
      const [first, ...others] = pieces;
      const model = validatePiece(first);
      const commands: Command[] = others.map((piece) => ({ type: 'Extension', namespace: fragment, id, payload: piece }));
      const { x, y, w, h } = first;
      commands.push({ type: 'SetXfrm', id, x, y, w, h, rot: 0 }, { type: 'SetFlip', id, h: false, v: false });
      if (primary.src.kind === 'image') commands.push({ type: 'Extension', namespace, id, payload: JSON.stringify(model) });
      else {
        const original = primary.ovr.geometry ?? primary.meta.customGeometry;
        if (!original || primary.ovr.presetGeometry) commands.push({ type: 'ConvertToCustomGeometry', id });
        commands.push({ type: 'SetGeometry', id, geometry: original ? { ...original, paths: model.paths } : model });
      }
      for (const key of ids.slice(1)) commands.push({ type: 'RemoveElement', id: key });
      const result = editor.transaction((tx) => {
        tx.exec(...commands);
        tx.select({ kind: 'elements', ids: [id], enteredGroup: doc.elements[parent] ? parent : null });
      }, '合并形状');
      return [id, ...result.forward.flatMap((p) => (p.op === 'insert' && p.path[0] === 'elements' ? [p.path[1]] : []))];
    },
  };
}
