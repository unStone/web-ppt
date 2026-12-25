import { sourcePartBytes, effectiveElement, type EditDoc } from '@web-ppt/edit-core';
import { base64ToBytes, sha256 } from '../clipboard-binary';
import { relativeTarget, relationshipPartFor } from '../clipboard-source';
import { generatedProjectionTree, allocatedProjectionSpids } from '../generate/projection-tree';
import {
  parseXmlTree,
  serializeXmlTreeBytes,
  createXmlElement,
  insertXmlChildUnchecked as append,
  xmlElementChildren,
  removeXmlChild,
  cloneXmlNodeWithNamespaceClosure as clone,
  findXmlDescendant,
  type XmlElement,
} from '../xml';
import { patchTextBody } from '../save/text';
import { pxToEmu } from '../commands/insertion-rect';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const A14 = 'http://schemas.microsoft.com/office/drawing/2010/main';
const attr = (node: XmlElement, key: string) => node.attributes.find((a) => a.localName === key && !a.namespaceUri)?.value;
const prefix = 'ppt/media/web-ppt-equation-';
function locate(parent: XmlElement, spid: number): { parent: XmlElement; host: XmlElement; shape: XmlElement } | undefined {
  for (const host of xmlElementChildren(parent)) {
    if (host.namespaceUri === P && host.localName === 'grpSp') {
      const match = locate(host, spid);
      if (match) return match;
    }
    const shape =
      host.namespaceUri === MC && host.localName === 'AlternateContent'
        ? findXmlDescendant(host, { localName: 'sp', namespaceUri: P })
        : host;
    if (!shape || shape.localName !== 'sp') continue;
    const nv = findXmlDescendant(shape, { localName: 'cNvPr', namespaceUri: P });
    if (nv && Number(attr(nv, 'id')) === spid) return { parent, host, shape };
  }
}
export function writeEquations(
  doc: EditDoc,
  baselines: Record<string, Uint8Array>,
  created: Set<string>,
  changes: Record<string, Uint8Array | null>,
  generated: boolean,
) {
  const active = Object.values(doc.elements).filter((e) => e.ovr.extensions?.equations);
  const previous = new Set([...created].filter((p) => p.startsWith(prefix)));
  if (!previous.size && !active.length) return;
  for (const p of previous) {
    changes[p] = null;
    created.delete(p);
  }
  function read(part: string) {
    const source = sourcePartBytes(doc, part);
    if (!generated && source && !created.has(part)) baselines[part] ??= source;
    return changes[part] ?? source;
  }
  const ct = '[Content_Types].xml',
    types = parseXmlTree(read(ct)!);
  for (const child of xmlElementChildren(types.root))
    if (previous.has((attr(child, 'PartName') ?? '').slice(1))) removeXmlChild(types.root, child);
  for (const record of active) {
    const element = effectiveElement(doc, record.id);
    if (element.kind !== 'shape' || !element.text?.paragraphs.some((p) => p.runs.some((r) => r.math))) continue;
    const state = record.ovr.extensions!.equations as { value: string };
    const { png, flat } = JSON.parse(state.value);
    const bytes = base64ToBytes(png),
      key = sha256(bytes);
    const part = prefix + key + '.png';
    let owner = record.parent;
    while (doc.elements[owner]) owner = doc.elements[owner].parent;
    const slide = generated ? 'ppt/slides/slide' + (doc.slideOrder.indexOf(owner) + 1) + '.xml' : record.meta.origin!.part;
    const rels = relationshipPartFor(slide);
    let spid = record.meta.origin?.spid;
    if (generated) {
      const { sourceRecords, roots } = generatedProjectionTree(doc, owner);
      spid = allocatedProjectionSpids(sourceRecords, roots).get(record.id);
    }
    if (!spid) throw new Error('公式缺少形状身份');
    const tree = parseXmlTree(read(slide)!);
    const group = findXmlDescendant(tree.root, { localName: 'spTree', namespaceUri: P });
    const match = group && locate(group, spid);
    if (!match) throw new Error('公式宿主不存在：' + record.id);
    const { parent, host, shape } = match;
    if (flat && record.src.kind === 'shape' && record.src.text) {
      const body = findXmlDescendant(shape, { localName: 'txBody', namespaceUri: P });
      if (!body) throw new Error('公式缺少文本体');
      patchTextBody(body, record.src.text, flat);
    }
    const relationships = parseXmlTree(
      read(rels) ?? '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>',
    );
    const ids = new Set(xmlElementChildren(relationships.root).map((n) => attr(n, 'Id')));
    let index = 0,
      rid = 'equation' + spid;
    while (ids.has(rid)) rid = 'equation' + spid + '_' + ++index;
    const picture = `<p:pic xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:nvPicPr><p:cNvPr id="${spid}" name="Equation"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm rot="${Math.round(element.rot * 60000)}" flipH="${+element.flipH}" flipV="${+element.flipV}"><a:off x="${pxToEmu(element.x)}" y="${pxToEmu(element.y)}"/><a:ext cx="${pxToEmu(element.w)}" cy="${pxToEmu(element.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    const alternate = clone(
      parseXmlTree(
        `<mc:AlternateContent xmlns:mc="${MC}" xmlns:a14="${A14}"><mc:Choice Requires="a14"/><mc:Fallback>${picture}</mc:Fallback></mc:AlternateContent>`,
      ).root,
      parent,
    );
    append(parent, alternate, host);
    const choice = xmlElementChildren(alternate)[0];
    append(choice, clone(shape, choice));
    removeXmlChild(parent, host);
    append(
      relationships.root,
      createXmlElement('Relationship', {
        attributes: [
          ['Id', rid],
          ['Type', R + '/image'],
          ['Target', relativeTarget(slide, part)],
        ],
      }),
    );
    if (!changes[part] && !generated && doc.package?.parts[part] && !previous.has(part)) {
      if (sha256(doc.package.parts[part]) !== key) throw new Error('公式图片与原包同名部件冲突');
    } else if (!created.has(part)) {
      changes[part] = bytes;
      created.add(part);
      append(
        types.root,
        createXmlElement('Override', {
          attributes: [
            ['PartName', '/' + part],
            ['ContentType', 'image/png'],
          ],
        }),
      );
    }
    changes[slide] = serializeXmlTreeBytes(tree);
    changes[rels] = serializeXmlTreeBytes(relationships);
  }
  changes[ct] = serializeXmlTreeBytes(types);
}
