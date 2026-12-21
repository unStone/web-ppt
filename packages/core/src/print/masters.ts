import { attr, kid, kids, numAttr, parseXml, walk } from '../xml';
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PrintPlaceholder extends Rect {
  type: string;
  text: string;
}
export interface PrintMasters {
  handout: PrintPlaceholder[];
  notes: PrintPlaceholder[];
}

export function readPrintMasters(parts?: Readonly<Record<string, Uint8Array>>): PrintMasters {
  if (!parts) return { handout: [], notes: [] };
  const read = (path: string) => (parts[path] ? parseXml(new TextDecoder().decode(parts[path])) : null);
  const host = read('ppt/presentation.xml');
  const relationships = kids(read('ppt/_rels/presentation.xml.rels'), 'Relationship');
  const dimensions = kid(host, 'notesSz');
  const width = numAttr(dimensions, 'cx') ?? 6858000,
    height = numAttr(dimensions, 'cy') ?? 9144000;
  if (width <= 0 || height <= 0) throw new Error('invalid-master-size');
  function collect(type: 'notesMaster' | 'handoutMaster') {
    const rid = attr(walk(host, type + 'IdLst', type + 'Id'), 'r:id');
    const relation = relationships.find((r) => attr(r, 'Type')?.endsWith('/' + type) && (!rid || attr(r, 'Id') === rid));
    if (!relation) return [];
    if (attr(relation, 'TargetMode') === 'External') throw new Error('external-print-master');
    const target = attr(relation, 'Target');
    if (!target) throw new Error('missing-print-master-target');
    const name = new URL(target, 'https://package.invalid/ppt/presentation.xml').pathname.slice(1);
    const master = read(name);
    if (!master) throw new Error('missing-print-master: ' + name);
    const result: PrintPlaceholder[] = [];
    const fields = kid(master, 'hf');
    for (const sp of kids(walk(master, 'cSld', 'spTree'), 'sp')) {
      const ph = walk(sp, 'nvSpPr', 'nvPr', 'ph'),
        role = attr(ph, 'type');
      if (!role || ['false', '0'].includes(attr(fields, role) ?? '')) continue;
      const xf = walk(sp, 'spPr', 'xfrm'),
        off = kid(xf, 'off'),
        ext = kid(xf, 'ext');
      const w = (numAttr(ext, 'cx') ?? 0) / width,
        h = (numAttr(ext, 'cy') ?? 0) / height;
      if (!(w > 0 && h > 0)) continue;
      const text = kids(kid(sp, 'txBody'), 'p')
        .map((p) =>
          Array.from(p.children)
            .flatMap((r) => kid(r, 't')?.textContent ?? [])
            .join(''),
        )
        .join('\n');
      result.push({ type: role, text, x: (numAttr(off, 'x') ?? 0) / width, y: (numAttr(off, 'y') ?? 0) / height, w, h });
    }
    return result;
  }
  return { handout: collect('handoutMaster'), notes: collect('notesMaster') };
}
