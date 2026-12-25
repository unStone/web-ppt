import { effectiveElement, sourcePartBytes } from '@web-ppt/edit-core';
import type { EditDoc, ElementRecord, Editor, ExtensionCommand } from '@web-ppt/edit-core';
import { parseXmlTree } from '@web-ppt/edit-core/xml';
import type { CommandPatches } from '../commands/types';
import { allocateElementId } from '../document';
import { allocateElementSpid } from '../commands/spid';
import { assertInsertionRect, pxToEmu, type InsertionRect } from '../commands/insertion-rect';
import { resolveInsertionCanvas } from '../commands/insertion-host';
import { elementOrder } from '../element-order';
import { fractionalIndexBetween } from '../fractional-index';
import { assertDataObject } from '../data-validation';
import { objectSource } from '../object-source';
import { chartRenderContext } from '../chart/context';
import { A, DGM, attr, normalizeNodes, smartArtIdentity, type SmartArtNode } from './model';
import { assertLayout, layoutPrefix, modelXml, SMART_ART_LAYOUTS, type SmartArtLayout } from './catalog';

export interface AddSmartArt {
  slideId: string;
  rect: InsertionRect;
  layout: SmartArtLayout;
  nodes: readonly SmartArtNode[];
}
interface State {
  seed?: string;
  layout?: SmartArtLayout;
  value?: string;
}
export const artState = (doc: EditDoc, id: string): State => (doc.elements[id]?.ovr.extensions?.smartart as State | undefined) ?? {};
export function originalArt(doc: EditDoc, id: string) {
  const seed = artState(doc, id).seed;
  if (!seed) return objectSource(doc, id, DGM, 'dm');
  const hostPart = doc.elements[id].meta.origin!.part;
  return {
    hostPart,
    part: hostPart,
    xml: modelXml(normalizeNodes(JSON.parse(seed))),
    references: {} as Record<string, string>,
    context: chartRenderContext(doc, id, hostPart),
  };
}
export function currentLayout(doc: EditDoc, id: string) {
  const layout = artState(doc, id).layout;
  if (layout) return layout;
  const part = originalArt(doc, id)?.references.lo;
  if (!part) return undefined;
  const uid = attr(parseXmlTree(sourcePartBytes(doc, part)!).root, 'uniqueId');
  return SMART_ART_LAYOUTS.find((k) => uid === layoutPrefix + k + ':layoutDef');
}
export function insertArt(doc: EditDoc, cmd: ExtensionCommand, origin: string): CommandPatches {
  assertDataObject(cmd.payload, ['slideId', 'rect', 'layout', 'nodes'], '插入 SmartArt');
  const { slideId, rect, layout, nodes } = cmd.payload as AddSmartArt;
  if (slideId !== cmd.id) throw new Error('SmartArt 目标页不一致');
  assertLayout(layout);
  assertInsertionRect(rect, 'SmartArt 位置');
  const seed = JSON.stringify(normalizeNodes(nodes));
  if (seed.length > 1000000) throw new Error('SmartArt 节点数据超限');
  modelXml(normalizeNodes(nodes));
  const canvas = resolveInsertionCanvas(doc, { slideId }, 'SmartArt');
  const part = canvas.part ?? `ppt/slides/slide${doc.slideOrder.indexOf(slideId) + 1}.xml`;
  const id = allocateElementId(doc),
    spid = canvas.part ? allocateElementSpid(doc, part) : Math.max(1, ...canvas.children.map((k) => doc.elements[k].src.id ?? 0)) + 1;
  const last = canvas.children[canvas.children.length - 1];
  const namespaces = { 'xmlns:p': 'http://schemas.openxmlformats.org/presentationml/2006/main', 'xmlns:a': A, 'xmlns:dgm': DGM };
  const markup = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="1" name="SmartArt"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${pxToEmu(rect.x)}" y="${pxToEmu(rect.y)}"/><a:ext cx="${pxToEmu(rect.w)}" cy="${pxToEmu(rect.h)}"/></p:xfrm><a:graphic><a:graphicData uri="${DGM}"><dgm:relIds/></a:graphicData></a:graphic></p:graphicFrame>`;
  const record: ElementRecord = {
    id,
    parent: slideId,
    z: fractionalIndexBetween(last ? elementOrder(doc.elements[last]) : null, null, id),
    src: {
      kind: 'group',
      id: spid,
      name: 'SmartArt',
      ...rect,
      rot: 0,
      flipH: false,
      flipV: false,
      childX: 0,
      childY: 0,
      scaleX: 1,
      scaleY: 1,
      children: [],
      editInfo: { requiresOriginal: true },
    },
    ovr: { extensions: { smartart: { seed, layout } } },
    children: [],
    meta: {
      created: true,
      editable: 'frame',
      origin: { part, spid },
      insertion: { markup, namespaces, spids: { '1': spid }, relationships: [], resources: [] },
    },
  };
  const value = { root: id, parent: slideId, records: { [id]: record } };
  return {
    selection: { kind: 'elements', ids: [id], enteredGroup: null },
    forward: [{ op: 'insert', path: ['elements', id], origin, value }],
    inverse: [{ op: 'remove', path: ['elements', id], origin, value }],
  };
}
export function author(editor: Pick<Editor, 'doc' | 'exec'>) {
  const insert = (payload: AddSmartArt, remove?: string) => {
    const cmd = { type: 'Extension', id: payload.slideId, namespace: 'smartart', payload } as const;
    const result = remove ? editor.exec({ type: 'RemoveElement', id: remove }, cmd) : editor.exec(cmd);
    return result.forward.find((p) => p.op === 'insert' && p.path[0] === 'elements')!.path[1] as string;
  };
  return {
    add: (payload: AddSmartArt) => insert(payload),
    layout: (id: string) => currentLayout(editor.doc, id),
    switchLayout: (id: string, layout: SmartArtLayout) =>
      editor.exec({ type: 'Extension', namespace: 'smartart', id, payload: { layout } }),
    convert(id: string, layout: SmartArtLayout) {
      const e = effectiveElement(editor.doc, id),
        slideId = editor.doc.elements[id].parent;
      if (!editor.doc.slides[slideId] || e.kind !== 'shape' || !e.text) throw new Error('请选择页面上的文字框');
      const nodes: SmartArtNode[] = [],
        stack: string[] = [];
      for (const [i, p] of e.text.paragraphs.entries()) {
        const text = p.runs.map((r) => r.text).join('');
        if (!text.trim()) continue;
        if (p.lvl > stack.length) throw new Error(`第 ${i + 1} 段缺少上级节点`);
        const nodeId = smartArtIdentity(id + ':' + i);
        nodes.push({ id: nodeId, parentId: stack[p.lvl - 1] ?? null, text });
        stack.length = p.lvl;
        stack.push(nodeId);
      }
      const { x, y, w, h } = e;
      return insert({ slideId, layout, nodes, rect: { x, y, w, h } }, id);
    },
  };
}
