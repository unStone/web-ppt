/**
 * 嵌入字体写入保存：EditDoc.fontResources → `ppt/fonts/*.fntdata` + presentation.xml
 * 的 `p:embeddedFontLst` + presRels 字体关系 + Content-Type 登记。
 *
 * 照 tableStyles 的先例（新部件 + presentation 级闭包）；部件字节在保存边界
 * 用 core 的 `wrapEotContainer` 封 EOT（不压缩，fsType 回写真实许可值），
 * 幂等：同资源重复保存产出相同部件名与字节。
 */
import type { FontEmbedResource } from '../types';
import type { EditDoc } from '../types';
import type { XmlElement } from '../xml/types';
import { resourceRights } from '../font-sources';
import { OFFICE_RELATIONSHIPS_NS } from '../xml/qname';
import { sfntEmbeddingRights, wrapEotContainer } from '@web-ppt/core';
import { base64ToBytes } from '../clipboard-binary';
import { relativeTarget } from '../clipboard-source';
import { findXmlChild, xmlElementChildren } from '../xml/query';
import { insertXmlChildUnchecked, removeXmlChild } from '../xml/nodes';
import { namespacedElement } from '../save/xml-element';
import { removeXmlAttribute, setXmlAttribute } from '../xml/mutate';
import { parseXmlTree, serializeXmlTreeBytes } from '../xml/tree';
import { PRESENTATIONML_NS } from '../xml/qname';
import { patchContentTypes, patchRelationshipPart } from './clipboard-parts';

const FONT_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font';
const FONT_PART_DIR = 'ppt/fonts/';
const FONT_CONTENT_TYPE = 'application/x-fontdata';

export interface FontEmbedPart {
  readonly part: string;
  /** EOT 容器字节（含真实 fsType） */
  readonly bytes: Uint8Array;
  readonly family: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly subset: boolean;
}

export interface FontEmbedPlan {
  readonly parts: readonly FontEmbedPart[];
}

function styleName(bold: boolean, italic: boolean): string {
  return bold && italic ? 'Bold Italic' : bold ? 'Bold' : italic ? 'Italic' : 'Regular';
}

function slotOf(bold: boolean, italic: boolean): 'regular' | 'bold' | 'italic' | 'boldItalic' {
  return bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'regular';
}

function eotBytes(resource: FontEmbedResource, bold: boolean, italic: boolean): Uint8Array {
  const bytes = base64ToBytes(resource.bytes);
  const rights = sfntEmbeddingRights(bytes);
  if (!rights.ok || resourceRights(rights.rights) !== resource.fsType || (resource.subset && !rights.rights.subsetAllowed))
    throw new Error('保存时字体嵌入许可无效');
  // 每个槽位对应同一 sfnt 的一个样式；PowerPoint 的四槽模型要求样式名与槽匹配
  return wrapEotContainer(bytes, {
    family: resource.family,
    style: styleName(bold, italic),
    bold,
    italic,
    fsType: resource.fsType,
    subset: resource.subset,
  });
}

/**
 * 汇总要写入的字体部件。部件名按内容哈希寻址：重复保存与多端保存产出同一
 * 部件名与字节（PowerPoint 的 font1/font2 序号在补丁保存下无法幂等分配）。
 */
export function fontEmbedSavePlan(doc: EditDoc, existingParts: Readonly<Record<string, unknown>> = {}): FontEmbedPlan {
  const resources = Object.values(doc.fontResources ?? {});
  if (!resources.length) return { parts: [] };
  const parts: FontEmbedPart[] = [];
  const slots = new Set<string>();
  for (const resource of resources) {
    if (!resource.styles.length || !/^[a-z0-9-]+$/i.test(resource.hash)) throw new Error('字体槽位或资源名无效');
    for (const { bold, italic } of resource.styles) {
      const slot = slotOf(bold, italic),
        key = resource.family.toLowerCase() + '#' + slot;
      if (slots.has(key)) throw new Error('字体槽位重复 ' + key);
      slots.add(key);
      const suffix = resource.styles.length > 1 ? '-' + slot : '';
      const part = FONT_PART_DIR + resource.hash + suffix + '.fntdata';
      if (existingParts[part] && !doc.saveState.createdParts.includes(part)) throw new Error('字体部件名与原稿冲突 ' + part);
      parts.push({ part, bytes: eotBytes(resource, bold, italic), family: resource.family, bold, italic, subset: !!resource.subset });
    }
  }
  return { parts };
}

/** presentation.xml 的 `p:embeddedFontLst`：按字体族合并条目并写入槽位关系 */
export function patchEmbeddedFontList(
  source: Uint8Array,
  parts: readonly { family: string; bold: boolean; italic: boolean; subset: boolean; relationshipId: string }[],
): Uint8Array {
  const tree = parseXmlTree(source);
  const root = tree.root;
  const list =
    findXmlChild(root, { localName: 'embeddedFontLst', namespaceUri: PRESENTATIONML_NS })
    ?? (() => {
      const created = namespacedElement(root, PRESENTATIONML_NS, 'embeddedFontLst');
      const next = xmlElementChildren(root).find((node) =>
        ['custShowLst', 'photoAlbum', 'custDataLst', 'kinsoku', 'defaultTextStyle', 'modifyVerifier', 'extLst'].includes(node.localName),
      );
      insertXmlChildUnchecked(root, created, next ?? null);
      return created;
    })();
  setXmlAttribute(root, 'embedTrueTypeFonts', '1');
  if (parts.some((p) => p.subset)) setXmlAttribute(root, 'saveSubsetFonts', '1');
  else if (!xmlElementChildren(list).length) removeXmlAttribute(root, 'saveSubsetFonts');
  const rank = ['regular', 'bold', 'italic', 'boldItalic'];
  if (!root.attributes.some((a) => a.name === 'xmlns:r')) setXmlAttribute(root, 'xmlns:r', OFFICE_RELATIONSHIPS_NS);
  const byFamily = new Map<string, XmlElement>();
  // 动态创建的子元素 namespaceUri 字段恒为 null（由序列化按 xmlns 解析），
  // 按 localName 匹配；这些名称在 presentation.xml 的 p 命名空间外无歧义
  for (const entry of xmlElementChildren(list, { localName: 'embeddedFont' })) {
    const typeface = xmlElementChildren(entry, { localName: 'font' })[0]?.attributes?.find(
      (attribute) => attribute.localName === 'typeface',
    )?.value;
    if (typeface) byFamily.set(typeface.toLowerCase(), entry);
  }
  for (const part of parts) {
    let entry = byFamily.get(part.family.toLowerCase());
    if (!entry) {
      const created = namespacedElement(list, PRESENTATIONML_NS, 'embeddedFont');
      insertXmlChildUnchecked(list, created);
      const font = namespacedElement(created, PRESENTATIONML_NS, 'font');
      insertXmlChildUnchecked(created, font);
      setXmlAttribute(font, 'typeface', part.family);
      byFamily.set(part.family.toLowerCase(), created);
      entry = created;
    }
    // 幂等：已有槽位（内容寻址部件名不变）保持原关系 id，不重复插条目
    const slotName = slotOf(part.bold, part.italic);
    const existingSlot = xmlElementChildren(entry, { localName: slotName })[0];
    if (!existingSlot) {
      const slot = namespacedElement(entry, PRESENTATIONML_NS, slotName);
      const next = xmlElementChildren(entry).find((s) => rank.indexOf(s.localName) > rank.indexOf(slotName));
      insertXmlChildUnchecked(entry, slot, next ?? null);
      setXmlAttribute(slot, 'r:id', part.relationshipId);
    } else setXmlAttribute(existingSlot, 'r:id', part.relationshipId);
  }
  return serializeXmlTreeBytes(tree);
}

/** presRels 追加字体关系；已存在同目标关系时复用其 id，返回关系 id 供 embeddedFontLst 引用 */
export function patchFontPresentationRelationships(
  source: Uint8Array,
  parts: readonly { part: string; family: string; bold: boolean; italic: boolean }[],
): { bytes: Uint8Array; ids: string[] } {
  const ids: string[] = [];
  const tree = parseXmlTree(source);
  const relationships = xmlElementChildren(tree.root, { localName: 'Relationship' });
  const existing = new Map<string, string>();
  const used = new Set<string>();
  for (const node of relationships) {
    const attributes = node.attributes ?? [];
    const id = attributes.find((attribute) => attribute.localName === 'Id')?.value;
    const type = attributes.find((attribute) => attribute.localName === 'Type')?.value;
    const target = attributes.find((attribute) => attribute.localName === 'Target')?.value;
    if (id) used.add(id);
    if (id && type === FONT_RELATIONSHIP && target) existing.set(target, id);
  }
  let serial = 1;
  const next = (): string => {
    while (used.has(`rId${serial}`)) serial++;
    used.add(`rId${serial}`);
    return `rId${serial}`;
  };
  const additions: { sourceId: string; targetId: string; type: string; target: string }[] = [];
  for (const part of parts) {
    const target = relativeTarget('ppt/presentation.xml', part.part);
    const reused = existing.get(target);
    if (reused) {
      ids.push(reused);
      continue;
    }
    const id = next();
    ids.push(id);
    additions.push({ sourceId: id, targetId: id, type: FONT_RELATIONSHIP, target });
  }
  return { bytes: additions.length ? patchRelationshipPart(source, additions) : source, ids };
}

/**
 * 资源移除后的引用剪除：删掉指向孤儿部件的字体关系，再删 embeddedFontLst 里
 * 引用这些关系的槽位；槽位清空的条目连同 `p:font` 一起移除。返回两个部件的
 * 新字节；没有可剪内容时原样返回。
 */
export function pruneEmbeddedFontReferences(
  presentation: Uint8Array,
  rels: Uint8Array,
  orphanParts: readonly string[],
  hasSubset: boolean,
): { presentation: Uint8Array; rels: Uint8Array } {
  const orphanTargets = new Set(orphanParts.map((part) => relativeTarget('ppt/presentation.xml', part)));
  const relsTree = parseXmlTree(rels);
  const removedIds = new Set<string>();
  for (const node of xmlElementChildren(relsTree.root, { localName: 'Relationship' })) {
    const attributes = node.attributes ?? [];
    const target = attributes.find((attribute) => attribute.localName === 'Target')?.value;
    if (
      attributes.find((attribute) => attribute.localName === 'Type')?.value === FONT_RELATIONSHIP
      && target
      && orphanTargets.has(target)
    ) {
      removedIds.add(attributes.find((attribute) => attribute.localName === 'Id')?.value ?? '');
      removeXmlChild(relsTree.root, node);
    }
  }
  let presentationBytes = presentation;
  if (removedIds.size) {
    const tree = parseXmlTree(presentation);
    const list = findXmlChild(tree.root, { localName: 'embeddedFontLst', namespaceUri: PRESENTATIONML_NS });
    if (list) {
      for (const entry of xmlElementChildren(list, { localName: 'embeddedFont', namespaceUri: PRESENTATIONML_NS })) {
        // 槽位 r:id 全部指向被删关系时整条移除——p:font 是必需子元素，留着会形成空壳条目
        const slots = ['regular', 'bold', 'italic', 'boldItalic'].flatMap((slotName) =>
          xmlElementChildren(entry, { localName: slotName, namespaceUri: PRESENTATIONML_NS }),
        );
        const rids = slots.map((slot) => slot.attributes?.find((attribute) => attribute.localName === 'id')?.value ?? '');
        if (rids.length && rids.every((rid) => rid && removedIds.has(rid))) {
          removeXmlChild(list, entry);
          continue;
        }
        for (const slot of slots) {
          const rid = slot.attributes?.find((attribute) => attribute.localName === 'id')?.value ?? '';
          if (rid && removedIds.has(rid)) removeXmlChild(entry, slot);
        }
      }
      if (!xmlElementChildren(list).length) {
        removeXmlChild(tree.root, list);
        removeXmlAttribute(tree.root, 'embedTrueTypeFonts');
        removeXmlAttribute(tree.root, 'saveSubsetFonts');
      } else {
        setXmlAttribute(tree.root, 'embedTrueTypeFonts', '1');
        if (hasSubset) setXmlAttribute(tree.root, 'saveSubsetFonts', '1');
        else removeXmlAttribute(tree.root, 'saveSubsetFonts');
      }
    }
    presentationBytes = serializeXmlTreeBytes(tree);
  }
  return { presentation: presentationBytes, rels: serializeXmlTreeBytes(relsTree) };
}

/** Content-Type 登记 fntdata Default（Ext 已存在时保持原样） */
export function patchFontContentType(source: Uint8Array): Uint8Array {
  return patchContentTypes(source, [
    {
      targetPart: `${FONT_PART_DIR}placeholder.fntdata`,
      hash: 'font-part',
      mime: FONT_CONTENT_TYPE,
      extension: 'fntdata',
      bytes: '',
      created: true,
    },
  ]);
}
