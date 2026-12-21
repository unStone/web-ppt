import { collectFonts, embeddedFontToSfnt, sfntEmbeddingRights, type SlideElement } from '@web-ppt/core';
import type { EditDoc, FontEmbedResource } from './types';
import { sha256, bytesToBase64 } from './clipboard-binary';
import { resolveRelationshipTarget } from './clipboard-source';
import { sourcePartBytes } from './session-assets';
import { parseXmlTree, findXmlChild, xmlElementChildren, type XmlElement } from './xml';
const p = 'ppt/presentation.xml',
  rels = 'ppt/_rels/presentation.xml.rels';
const attr = (n: XmlElement | undefined, key: string) => n?.attributes.find((a) => a.localName === key)?.value;
export interface SourceFont extends FontEmbedResource {
  parts: string[];
}
export function sourceFonts(doc: EditDoc, read = sourcePartBytes): SourceFont[] {
  if (!doc.meta.sourceFontParts?.length) return [];
  const xml = read(doc, p),
    references = read(doc, rels);
  if (!xml || !references) throw new Error('原演示文稿字体目录已释放');
  const list = findXmlChild(parseXmlTree(xml).root, { localName: 'embeddedFontLst' });
  if (!list) return [];
  const links = xmlElementChildren(parseXmlTree(references).root);
  const byHash = new Map<string, SourceFont>();
  for (const entry of xmlElementChildren(list, { localName: 'embeddedFont' })) {
    const family = attr(findXmlChild(entry, { localName: 'font' }) ?? undefined, 'typeface');
    if (!family) throw new Error('嵌入字体缺少家族名');
    for (const slot of xmlElementChildren(entry)) {
      if (!['regular', 'bold', 'italic', 'boldItalic'].includes(slot.localName)) continue;
      const link = links.find(
        (l) => attr(l, 'Id') === attr(slot, 'id') && attr(l, 'Type')?.endsWith('/font') && attr(l, 'TargetMode') !== 'External',
      );
      if (!link) throw new Error('嵌入字体缺少部件关系：' + family);
      const part = resolveRelationshipTarget(p, attr(link, 'Target')!);
      const raw = read(doc, part);
      if (!raw) throw new Error('嵌入字体缺少部件：' + part);
      const decoded = embeddedFontToSfnt(raw);
      if (!decoded || !['font/ttf', 'font/otf'].includes(decoded.mime)) continue;
      const rights = sfntEmbeddingRights(decoded.data);
      if (!rights.ok) continue;
      const container = raw !== decoded.data && raw[34] === 76 && raw[35] === 80;
      const outer = container ? raw[32] + raw[33] * 256 : 0;
      if (outer & (2 | 512)) continue;
      const fsType = resourceRights(rights.rights);
      if ((outer & 4 && !(fsType & 4)) || (outer & 8 && !(fsType & 12)) || (outer & 256 && !(fsType & 256))) continue;
      const hash = 'fnt-' + sha256(decoded.data).slice(0, 24);
      const original = byHash.get(hash);
      if (original && original.family !== family) throw new Error('同一字体字节存在多个家族名：' + family);
      const style = {
        bold: slot.localName === 'bold' || slot.localName === 'boldItalic',
        italic: slot.localName === 'italic' || slot.localName === 'boldItalic',
      };
      byHash.set(hash, {
        hash,
        family,
        mime: decoded.mime as 'font/ttf' | 'font/otf',
        bytes: bytesToBase64(decoded.data),
        fsType,
        ...(container && raw[12] & 1 ? { subset: true } : {}),
        styles: [...(original?.styles ?? []), style],
        parts: [...(original?.parts ?? []), part],
      });
    }
  }
  return [...byHash.values()];
}
export function resourceRights(rights: import('@web-ppt/core').EmbeddingRights) {
  return (rights.usage === 'editable' ? 8 : rights.usage === 'view-print' ? 4 : 0) | (rights.subsetAllowed ? 0 : 256);
}
export function removed(doc: EditDoc, hash: string) {
  return (doc.extensions?.['font-removal'] as Record<string, boolean> | undefined)?.[hash] === true;
}
export function effectiveFonts(doc: EditDoc, read = sourcePartBytes): FontEmbedResource[] {
  return [...sourceFonts(doc, read).filter((f) => !removed(doc, f.hash)), ...Object.values(doc.fontResources ?? {})];
}
export function copiedFonts(doc: EditDoc, elements: SlideElement[]) {
  if (!doc.meta.sourceFontParts?.length && !doc.fontResources) return undefined;
  const usage = collectFonts([{ elements, background: null }]);
  const copied = effectiveFonts(doc).flatMap(({ family, mime, bytes, styles, subset }) => {
    const used = usage.find((item) => item.family.toLowerCase() === family.toLowerCase());
    if (!used) return [];
    if (mime !== 'font/ttf' && mime !== 'font/otf') throw new Error('剪贴板字体 MIME 无效');
    const slots = styles.filter((s) => used.styles.some((u) => s.bold === u.bold && s.italic === u.italic));
    return [
      {
        type: 'SetEmbeddedFont' as const,
        family,
        mime: mime as 'font/ttf' | 'font/otf',
        bytes,
        ...(subset ? { subset } : {}),
        styles: slots.length ? slots : styles,
      },
    ];
  });
  return copied.length ? copied : undefined;
}
