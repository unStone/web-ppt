import type { EditDoc, ElementRecord, ExtensionCommand } from '@web-ppt/edit-core';
import { allocateElementId } from '../document';
import { allocateElementSpid } from '../commands/spid';
import { resolveInsertionCanvas } from '../commands/insertion-host';
import { pxToEmu } from '../commands/insertion-rect';
import { elementOrder } from '../element-order';
import { fractionalIndexBetween } from '../fractional-index';
import type { CommandPatches } from '../commands/types';
import { normalizeInkData } from './model';
import { P14 } from './source';

export interface DrawnStroke {
  id: string;
  points: readonly { x: number; y: number; pressure?: number }[];
  width: number;
  color: string;
}
export function addInkPatches(doc: EditDoc, cmd: ExtensionCommand, origin: string): CommandPatches {
  const canvas = resolveInsertionCanvas(doc, { slideId: cmd.id }, '新增墨迹');
  const strokes = cmd.payload as DrawnStroke[];
  if (!Array.isArray(strokes) || !strokes.length) throw new Error('墨迹为空');
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  const data = strokes.map((s) => {
    const points = s.points.map(({ x, y, pressure }) => {
      left = Math.min(left, x - s.width / 2);
      right = Math.max(right, x + s.width / 2);
      top = Math.min(top, y - s.width / 2);
      bottom = Math.max(bottom, y + s.width / 2);
      return { x, y, values: [x, y, pressure ?? 0.5] };
    });
    return { id: s.id, points, channels: ['X', 'Y', 'F'], width: s.width, color: s.color };
  });
  const w = right - left,
    h = bottom - top;
  const value = JSON.stringify(normalizeInkData({ strokes: data, bounds: { x: left, y: top, width: w, height: h } }));
  if (value.length > 1000000 || w <= 0 || h <= 0) throw new Error('墨迹范围无效或采样数据超限');
  const part = canvas.part ?? 'ppt/slides/slide' + (doc.slideOrder.indexOf(cmd.id) + 1) + '.xml';
  const spid = canvas.part ? allocateElementSpid(doc, part) : Math.max(1, ...canvas.children.map((k) => doc.elements[k].src.id ?? 0)) + 1;
  const id = allocateElementId(doc);
  const namespaces = {
    'xmlns:p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'xmlns:a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'xmlns:r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'xmlns:mc': 'http://schemas.openxmlformats.org/markup-compatibility/2006',
    'xmlns:p14': P14,
  };
  const rect = `<a:off x="${pxToEmu(left)}" y="${pxToEmu(top)}"/><a:ext cx="${pxToEmu(w)}" cy="${pxToEmu(h)}"/>`;
  const markup = `<mc:AlternateContent><mc:Choice xmlns:p14="${P14}" xmlns:inkml="http://www.w3.org/2003/InkML" Requires="p14 inkml"><p14:contentPart><p14:nvContentPartPr><p14:cNvPr id="1" name="Ink"/><p14:cNvContentPartPr/><p14:nvPr/></p14:nvContentPartPr><p14:xfrm>${rect}</p14:xfrm></p14:contentPart></mc:Choice><mc:Fallback><p:pic><p:nvPicPr><p:cNvPr id="1" name="Ink"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm>${rect}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></mc:Fallback></mc:AlternateContent>`;
  const last = canvas.children[canvas.children.length - 1];
  const record: ElementRecord = {
    id,
    parent: cmd.id,
    z: fractionalIndexBetween(last ? elementOrder(doc.elements[last]) : null, null, id),
    src: {
      kind: 'group',
      name: 'Ink',
      id: spid,
      x: left,
      y: top,
      w,
      h,
      childX: 0,
      childY: 0,
      scaleX: 1,
      scaleY: 1,
      rot: 0,
      flipH: false,
      flipV: false,
      children: [],
      editInfo: { requiresOriginal: true },
    },
    children: [],
    meta: {
      editable: 'frame',
      created: true,
      origin: { part, spid },
      insertion: { markup, namespaces, spids: { '1': spid }, relationships: [], resources: [] },
    },
    ovr: { extensions: { ink: { seed: value, value } } },
  };
  const snapshot = { parent: cmd.id, root: id, records: { [id]: record } };
  return {
    selection: { kind: 'elements', ids: [id], enteredGroup: null },
    forward: [{ op: 'insert', path: ['elements', id], value: snapshot, origin }],
    inverse: [{ op: 'remove', path: ['elements', id], value: snapshot, origin }],
  };
}
