import { sourcePartBytes, type EditDoc } from '@web-ppt/edit-core';
import {
  parseXmlTree,
  serializeXmlTreeBytes,
  findXmlChild,
  removeXmlChild,
  insertXmlChildUnchecked as append,
  cloneXmlNodeWithNamespaceClosure as clone,
  xmlElementChildren,
  createXmlElement,
  setXmlAttribute,
  type XmlElement,
} from '../xml';
import { resolveRelationshipTarget, relationshipPartFor } from '../clipboard-source';
import { projectedShow } from './settings';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
const pres = 'ppt/presentation.xml';
const ct = '[Content_Types].xml';
const child = (node: XmlElement, name: string) => findXmlChild(node, { localName: name, namespaceUri: P });
const attr = (node: XmlElement, name: string) => node.attributes.find((a) => a.localName === name && !a.namespaceUri)?.value;
export function saveShow(
  doc: EditDoc,
  baselines: Record<string, Uint8Array>,
  created: Set<string>,
  changes: Record<string, Uint8Array | null>,
  generated = false,
) {
  const settings = projectedShow(doc);
  if (!settings || (!generated && !doc.extensions?.show)) return;
  function read(part: string) {
    const original = sourcePartBytes(doc, part);
    if (!generated && original && !created.has(part)) baselines[part] ??= original;
    return changes[part] ?? original;
  }
  const rp = relationshipPartFor(pres),
    tree = parseXmlTree(read(pres)!),
    relations = parseXmlTree(read(rp)!);
  const rels = xmlElementChildren(relations.root);
  const rel = rels.find((r) => attr(r, 'Type') === R + '/presProps');
  if (rel && attr(rel, 'TargetMode') === 'External') throw new Error('放映属性不能引用外部文件');
  const props = rel ? resolveRelationshipTarget(pres, attr(rel, 'Target')!) : 'ppt/presProps.xml';
  if (!rel) {
    let n = 0;
    while (rels.some((r) => attr(r, 'Id') === 'rIdShow' + n)) n++;
    if (!generated && doc.package?.parts[props] && !created.has(props)) throw new Error('放映属性部件路径冲突');
    append(
      relations.root,
      createXmlElement('Relationship', {
        attributes: [
          ['Id', 'rIdShow' + n],
          ['Type', R + '/presProps'],
          ['Target', 'presProps.xml'],
        ],
      }),
    );
    const types = parseXmlTree(read(ct)!);
    append(
      types.root,
      createXmlElement('Override', {
        attributes: [
          ['PartName', '/' + props],
          ['ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.presProps+xml'],
        ],
      }),
    );
    changes[ct] = serializeXmlTreeBytes(types);
    changes[rp] = serializeXmlTreeBytes(relations);
    created.add(props);
  }
  const previous = child(tree.root, 'custShowLst');
  if (previous) removeXmlChild(tree.root, previous);
  const order = xmlElementChildren(child(tree.root, 'sldIdLst')!).map(
    (s) => s.attributes.find((a) => a.namespaceUri === R && a.localName === 'id')!.value,
  );
  if (settings.customShows.length) {
    const list = createXmlElement('p:custShowLst', {
      attributes: [
        ['xmlns:p', P],
        ['xmlns:r', R],
      ],
    });
    const next = xmlElementChildren(tree.root).find((n) =>
      ['photoAlbum', 'custDataLst', 'kinsoku', 'defaultTextStyle', 'modifyVerifier', 'extLst'].includes(n.localName),
    );
    append(tree.root, list, next ?? null);
    for (const show of settings.customShows) {
      const n = createXmlElement('p:custShow', {
          attributes: [
            ['name', show.name],
            ['id', String(show.id)],
          ],
        }),
        slides = createXmlElement('p:sldLst');
      append(list, n);
      append(n, slides);
      if (!show.pages.length) throw new Error('自定义放映的页面已全部删除：' + show.name);
      for (const page of show.pages) {
        if (!order[page]) throw new Error('自定义放映缺少页面关系：' + page);
        append(slides, createXmlElement('p:sld', { attributes: [['r:id', order[page]]] }));
      }
    }
  }
  changes[pres] = serializeXmlTreeBytes(tree);
  const propTree = parseXmlTree((rel && read(props)) ?? `<p:presentationPr xmlns:p="${P}"/>`);
  const root = propTree.root,
    old = child(root, 'showPr');
  const { mode, range, loop, showAnimation, useTimings, showNarration, penColor, laserColor } = settings;
  const selection =
    range === 'all'
      ? '<p:sldAll/>'
      : 'custom' in range
        ? `<p:custShow id="${range.custom}"/>`
        : `<p:sldRg st="${range.start + 1}" end="${range.end + 1}"/>`;
  const show = clone(
    parseXmlTree(
      `<p:showPr xmlns:p="${P}" xmlns:a="${A}" xmlns:p14="${P14}" loop="${+loop}" useTimings="${+useTimings}" showAnimation="${+showAnimation}" showNarration="${+showNarration}"><p:${mode}/>${selection}<p:penClr><a:srgbClr val="${penColor.slice(1)}"/></p:penClr><p:extLst><p:ext uri="{EC167BDD-8182-4AB7-AECC-EB403E3ABB37}"><p14:laserClr><a:srgbClr val="${laserColor.slice(1)}"/></p14:laserClr></p:ext></p:extLst></p:showPr>`,
    ).root,
    root,
  );
  if (old) {
    const original = child(old, mode),
      current = child(show, mode)!;
    for (const a of original?.attributes ?? []) if (!a.namespaceUri) setXmlAttribute(current, a.name, a.value);
    const extensions = child(old, 'extLst'),
      dest = child(show, 'extLst')!;
    for (const ext of extensions ? xmlElementChildren(extensions) : []) {
      if (findXmlChild(ext, { localName: 'laserClr', namespaceUri: P14 })) setXmlAttribute(child(dest, 'ext')!, 'uri', attr(ext, 'uri')!);
      else append(dest, clone(ext, dest));
    }
    removeXmlChild(root, old);
  }
  append(root, show, child(root, 'clrMru') ?? child(root, 'extLst'));
  changes[props] = serializeXmlTreeBytes(propTree);
}
