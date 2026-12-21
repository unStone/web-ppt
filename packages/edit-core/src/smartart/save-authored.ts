import { effectiveElement, sourcePartBytes, type EditDoc } from '@web-ppt/edit-core';
import {
  createXmlElement,
  findXmlDescendant,
  insertXmlChildUnchecked as append,
  parseXmlTree,
  removeXmlChild,
  serializeXmlTreeBytes,
  setXmlAttribute,
  xmlElementChildren,
  type XmlElement,
} from '@web-ppt/edit-core/xml';
import { layoutDiagramXml } from '@web-ppt/core/diagram-edit';
import { relativeTarget, relationshipPartFor } from '../clipboard-source';
import { generatedProjectionTree, allocatedProjectionSpids } from '../generate/projection-tree';
import { artState, originalArt } from './author';
import { smartArtDefinition } from './catalog';
import { A, DGM, DSP, attr, child, children, normalizeNodes, readSmartArtNodes, smartArtIdentity, writeSmartArtNodes } from './model';
import { smartArtDrawing } from './drawing';

const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const prefix = 'ppt/diagrams/web-ppt-art-';
const typesPart = '[Content_Types].xml';
const parts = [
  ['dm', 'Data', 'Data'],
  ['lo', 'Layout', 'Layout'],
  ['qs', 'QuickStyle', 'Style'],
  ['cs', 'Colors', 'Colors'],
  ['drawing', 'Drawing', 'Drawing'],
] as const;

function refs(root: XmlElement, id: number): XmlElement | null {
  const pending = [root];
  while (pending.length) {
    const current = pending.pop()!;
    if (current.localName === 'graphicFrame' && attr(child(child(current, 'nvGraphicFramePr'), 'cNvPr'), 'id') === String(id)) {
      const node = findXmlDescendant(current, { localName: 'relIds', namespaceUri: DGM });
      if (node) return node;
    }
    pending.push(...xmlElementChildren(current));
  }
  return null;
}
export function saveAuthored(
  doc: EditDoc,
  baselines: Record<string, Uint8Array>,
  created: Set<string>,
  changes: Record<string, Uint8Array | null>,
  generated: boolean,
) {
  const removed = new Set([...created].filter((p) => p.startsWith(prefix)));
  const records = Object.values(doc.elements).filter((record) => artState(doc, record.id).layout);
  if (!records.length && !removed.size) return;
  const read = (part: string) => changes[part] ?? sourcePartBytes(doc, part);
  const capture = (part: string) => {
    const source = doc.package?.parts[part];
    if (!generated && source && !created.has(part)) baselines[part] ??= source;
  };
  capture(typesPart);
  const types = parseXmlTree(read(typesPart)!);
  for (const n of children(types.root, 'Override')) if (removed.has((attr(n, 'PartName') ?? '').slice(1))) removeXmlChild(types.root, n);
  for (const part of removed) {
    changes[part] = null;
    created.delete(part);
  }
  for (const { id, parent, meta } of records) {
    let owner = parent;
    while (doc.elements[owner]) owner = doc.elements[owner].parent;
    const host = generated ? `ppt/slides/slide${doc.slideOrder.indexOf(owner) + 1}.xml` : meta.origin!.part;
    const relPart = relationshipPartFor(host);
    const slide = parseXmlTree(read(host)!);
    let spid = meta.origin!.spid;
    if (generated) {
      const { sourceRecords, roots } = generatedProjectionTree(doc, owner);
      spid = allocatedProjectionSpids(sourceRecords, roots).get(id)!;
    }
    const node = refs(slide.root, spid);
    if (!node) throw new Error(`SmartArt ${id} 缺少宿主 ${host}#${spid}`);
    capture(host);
    capture(relPart);
    const rels = parseXmlTree(read(relPart) ?? '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>');
    const key = smartArtIdentity(id).slice(1, -1);
    const original = originalArt(doc, id)!;
    const { layout, value } = artState(doc, id);
    const definition = smartArtDefinition(layout!);
    const nodes = value ? normalizeNodes(JSON.parse(value)) : readSmartArtNodes(original.xml);
    const model = parseXmlTree(writeSmartArtNodes(original.xml, nodes));
    const extension = createXmlElement('a:ext', {
      attributes: [
        ['xmlns:a', A],
        ['uri', DSP],
      ],
    });
    const target = createXmlElement('dsp:dataModelExt', {
      attributes: [
        ['xmlns:dsp', DSP],
        ['minVer', DGM],
      ],
    });
    append(extension, target);
    let list = child(model.root, 'extLst');
    if (!list) {
      list = createXmlElement('dgm:extLst', { attributes: [['xmlns:dgm', DGM]] });
      append(model.root, list);
    }
    for (const n of xmlElementChildren(list)) if (attr(n, 'uri') === DSP) removeXmlChild(list, n);
    append(list, extension);
    const names = new Map<string, string>();
    for (const [field, suffix, mime] of parts) {
      const part = prefix + key + '-' + field + '.xml';
      if (!removed.has(part) && (changes[part] || (!generated && doc.package?.parts[part])))
        throw new Error('SmartArt 部件路径冲突：' + part);
      names.set(field, part);
      created.add(part);
      const rid = 'art' + key + field;
      if (children(rels.root, 'Relationship').some((n) => attr(n, 'Id') === rid)) throw new Error('SmartArt 关系冲突：' + rid);
      const drawing = field === 'drawing';
      if (drawing) setXmlAttribute(target, 'relId', rid);
      else {
        const prior = node.attributes.find((a) => a.localName === field && a.namespaceUri === rel);
        if (!prior) setXmlAttribute(node, 'xmlns:r', rel);
        setXmlAttribute(node, prior?.name ?? 'r:' + field, rid);
      }
      append(
        rels.root,
        createXmlElement('Relationship', {
          attributes: [
            ['Id', rid],
            ['Target', relativeTarget(host, part)],
            ['Type', drawing ? 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing' : rel + '/diagram' + suffix],
          ],
        }),
      );
      append(
        types.root,
        createXmlElement('Override', {
          attributes: [
            ['PartName', '/' + part],
            [
              'ContentType',
              drawing
                ? 'application/vnd.ms-office.drawingml.diagramDrawing+xml'
                : 'application/vnd.openxmlformats-officedocument.drawingml.diagram' + mime + '+xml',
            ],
          ],
        }),
      );
    }
    const bytes = serializeXmlTreeBytes(model);
    const data = new TextDecoder().decode(bytes);
    const frame = effectiveElement(doc, id);
    const result = layoutDiagramXml(data, definition.lo, definition.cs, frame.w, frame.h, original.context);
    changes[names.get('dm')!] = bytes;
    changes[names.get('drawing')!] = smartArtDrawing(data, result.elements, result.nodes, nodes);
    for (const field of ['lo', 'cs', 'qs'] as const) changes[names.get(field)!] = new TextEncoder().encode(definition[field]);
    changes[host] = serializeXmlTreeBytes(slide);
    changes[relPart] = serializeXmlTreeBytes(rels);
  }
  changes[typesPart] = serializeXmlTreeBytes(types);
}
