import type { CustomGeometry } from '@web-ppt/core';
import { resolveCustomGeometry } from '@web-ppt/core/geometry';
import { assertCustomGeometryOverride } from '../custom-geometry';
import { registerEditExtension } from '../extension-runtime';
import type { ElementRecord } from '../types';
import { DRAWINGML_NS } from '../xml/qname';
import type { XmlElement } from '../xml/types';

export const namespace = 'merge-image';
function parse(value: unknown) {
  if (typeof value !== 'string' || value.length > 1000000) throw new Error('merge-image-invalid');
  const geometry: unknown = JSON.parse(value);
  assertCustomGeometryOverride(null, geometry, 'merge-image');
  if (!geometry.paths.length || geometry.paths.some((path) => !path.closed || path.commands.some((c) => c.type === 'arc')))
    throw new Error('merge-image-geometry');
  return geometry;
}
const stored = (record: ElementRecord) => (record.ovr.extensions?.[namespace] as { clip?: string } | undefined)?.clip;
registerEditExtension(namespace, {
  command(doc, command, origin) {
    const record = doc.elements[command.id];
    if (doc.meta.readonly || record.src.kind !== 'image' || record.meta.editable !== 'full' || record.src.media)
      throw new Error('merge-image-readonly');
    parse(command.payload);
    const path = ['elements', command.id, 'ovr', 'extensions', namespace, 'clip'] as const;
    const patch = (value?: string) =>
      value === undefined ? { op: 'del' as const, path, origin } : { op: 'set' as const, path, origin, value };
    return { forward: [patch(command.payload as string)], inverse: [patch(stored(record))] };
  },
  validatePatch(doc, patch) {
    if (
      patch.path[0] !== 'elements'
      || patch.path.length !== 6
      || patch.path[5] !== 'clip'
      || doc.elements[patch.path[1]].src.kind !== 'image'
    )
      throw new Error('merge-image-invalid');
    if (patch.op === 'set') parse(patch.value);
  },
  project(doc, id, element) {
    const raw = stored(doc.elements[id]);
    return element.kind === 'image' && raw ? { ...element, clipPath: resolveCustomGeometry(parse(raw), element.w, element.h).d } : element;
  },
  materialize(tree, record, _generated, xml) {
    const raw = stored(record);
    if (!raw) return;
    const geometry: CustomGeometry = parse(raw);
    const { host } = xml.locateElementHost(tree, record);
    const properties = xml.findXmlChild(host, { localName: 'spPr' });
    if (!properties) throw new Error('merge-missing-image-properties');
    for (const existing of xml.xmlElementChildren(properties)) {
      if (existing.namespaceUri === DRAWINGML_NS && ['custGeom', 'prstGeom'].includes(existing.localName))
        xml.removeXmlChild(properties, existing);
    }
    const child = (parent: XmlElement, name: string, attrs: Record<string, string> = {}) => {
      const node = xml.namespacedElement(parent, DRAWINGML_NS, name);
      for (const [key, value] of Object.entries(attrs)) xml.setXmlAttribute(node, key, value);
      if (parent === properties) xml.insertXmlInOrder(parent, node);
      else xml.insertXmlChildUnchecked(parent, node);
      return node;
    };
    const custom = child(properties, 'custGeom');
    for (const name of ['avLst', 'gdLst', 'ahLst', 'cxnLst']) child(custom, name);
    child(custom, 'rect', { l: '0', t: '0', r: 'r', b: 'b' });
    const list = child(custom, 'pathLst');
    for (const path of geometry.paths) {
      const node = child(list, 'path', { w: String(Math.round(path.width)), h: String(Math.round(path.height)) });
      for (const command of path.commands) {
        if (command.type === 'arc') throw new Error('merge-unexpected-arc');
        const cmd = child(
          node,
          { move: 'moveTo', line: 'lnTo', quadratic: 'quadBezTo', cubic: 'cubicBezTo', close: 'close' }[command.type],
        );
        for (const p of command.points) child(cmd, 'pt', { x: String(Math.round(p.x.value)), y: String(Math.round(p.y.value)) });
      }
      child(node, 'close');
    }
  },
});
