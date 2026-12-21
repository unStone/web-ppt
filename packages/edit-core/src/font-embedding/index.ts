import { sfntEmbeddingRights, collectFonts, type FontSubsetter } from '@web-ppt/core';
import type { Editor } from '@web-ppt/edit-core';
import { effectiveFonts, removed, sourceFonts } from '../font-sources';
import { registerEditExtension } from '../extension-runtime';
import type { DocumentExtensionPatch } from '../commands/types';
import { bytesToBase64, sha256 } from '../clipboard-binary';
import { pruneEmbeddedFontReferences } from '../save/font-embedding';
import { sourcePartBytes } from '@web-ppt/edit-core';
import { parseXmlTree, xmlElementChildren, removeXmlChild, serializeXmlTreeBytes } from '../xml';

export interface FontEmbeddingInput {
  family: string;
  bytes: Uint8Array;
  mime: 'font/ttf' | 'font/otf';
  styles: readonly { bold: boolean; italic: boolean }[];
}
const namespace = 'font-removal';
registerEditExtension(namespace, {
  scope: 'slide',
  command(doc, cmd, origin) {
    const hash = cmd.payload;
    if (
      doc.meta.readonly
      || typeof hash !== 'string'
      || !sourceFonts(doc, sourcePartBytes).some((f) => f.hash === hash)
      || removed(doc, hash)
    )
      throw new Error('来源字体不可移除：' + hash);
    const path = ['document', 'extensions', namespace, hash] as const;
    const forward: DocumentExtensionPatch = { op: 'set', path, value: true, origin };
    return { forward: [forward], inverse: [{ op: 'del', path, origin }] };
  },
  validateDocumentPatch(doc, p) {
    if (p.path.length !== 4 || (p.op === 'set' && p.value !== true) || !sourceFonts(doc, sourcePartBytes).some((f) => f.hash === p.path[3]))
      throw new Error('字体移除补丁无效');
  },
  materializePackage(doc, baselines, _created, changes) {
    if (!doc.extensions?.[namespace]) return;
    const removedParts = sourceFonts(doc, sourcePartBytes)
      .filter((f) => removed(doc, f.hash))
      .flatMap((f) => f.parts);
    const read = (part: string) => {
      const source = sourcePartBytes(doc, part);
      if (!source) throw new Error('字体来源闭包缺少 ' + part);
      baselines[part] ??= source;
      return changes[part] ?? source;
    };
    const p = 'ppt/presentation.xml',
      r = 'ppt/_rels/presentation.xml.rels',
      ct = '[Content_Types].xml';
    const pruned = pruneEmbeddedFontReferences(
      read(p),
      read(r),
      removedParts,
      effectiveFonts(doc, sourcePartBytes).some((f) => f.subset),
    );
    changes[p] = pruned.presentation;
    changes[r] = pruned.rels;
    const types = parseXmlTree(read(ct));
    for (const n of xmlElementChildren(types.root, { localName: 'Override' })) {
      if (removedParts.includes((n.attributes.find((a) => a.localName === 'PartName')?.value ?? '').slice(1)))
        removeXmlChild(types.root, n);
    }
    changes[ct] = serializeXmlTreeBytes(types);
    for (const part of removedParts) {
      read(part);
      changes[part] = null;
    }
  },
});
export function createFontEmbeddingEditor(editor: Pick<Editor, 'doc' | 'exec' | 'toSlide'>) {
  return {
    list: () =>
      effectiveFonts(editor.doc, sourcePartBytes).map(({ family, styles, hash, fsType, subset }) => ({
        family,
        styles,
        hash,
        fsType,
        subset,
      })),
    async embed(input: FontEmbeddingInput, subsetter?: FontSubsetter, signal?: AbortSignal) {
      signal?.throwIfAborted();
      const { family, styles, mime } = structuredClone(input);
      if (!styles.length || styles.length > 4) throw new Error('font-invalid-styles');
      const doc = editor.doc;
      const rights = sfntEmbeddingRights(input.bytes);
      if (!rights.ok) throw new Error(rights.reason);
      let bytes = input.bytes.slice();
      if (subsetter) {
        if (!rights.rights.subsetAllowed) throw new Error('font-subset-forbidden');
        const chars = () =>
          collectFonts(doc.slideOrder.map((id) => editor.toSlide(id))).find((f) => f.family.toLowerCase() === family.toLowerCase())?.chars;
        const used = chars();
        if (!used) throw new Error('font-not-used');
        const result = await subsetter.subset({ family, bytes, mime, chars: used, bold: styles[0].bold, italic: styles[0].italic });
        if (!result.ok) throw new Error(result.reason);
        if (editor.doc !== doc || used !== chars()) throw new Error('font-usage-changed');
        const next = sfntEmbeddingRights(result.bytes);
        if (!next.ok || next.rights.usage !== rights.rights.usage) throw new Error('font-subset-license-changed');
        bytes = result.bytes.slice();
      }
      signal?.throwIfAborted();
      editor.exec({ type: 'SetEmbeddedFont', family, styles, mime, bytes: bytesToBase64(bytes), ...(subsetter ? { subset: true } : {}) });
      return 'fnt-' + sha256(bytes).slice(0, 24);
    },
    remove(hash: string) {
      return editor.doc.fontResources?.[hash]
        ? editor.exec({ type: 'RemoveEmbeddedFont', hash })
        : editor.exec({ type: 'Extension', namespace, scope: 'slide', id: editor.doc.slideOrder[0], payload: hash });
    },
  };
}
