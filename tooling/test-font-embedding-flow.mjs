import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { countedAssert } from './lib/counted-assert.mjs';
import { bundleBrowser } from './lib/bundle-browser.mjs';
const { assert, record } = countedAssert('fontEmbeddingFlow');
const root = resolve('.'),
  out = resolve('out/font-embedding-flow');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs');
const paths = {
  core: 'core',
  edit: 'edit-core',
  embed: 'edit-core/font-embedding',
  subset: 'fonts/subset',
  glyphs: 'fonts/glyphs',
  shaping: 'fonts/glyphs/harfbuzz',
  gen: 'edit-core/generate',
  opc: 'edit-core/opc',
};
writeFileSync(
  entry,
  Object.entries(paths)
    .map(([key, path]) => 'export * as ' + key + ' from "@web-ppt/' + path + '";')
    .join('\n'),
);
const { core, edit, embed, subset, gen, opc, glyphs, shaping } = process.argv.includes('--dist')
  ? Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await import('@web-ppt/' + path)])))
  : await bundleBrowser({ root, entry, output: resolve(out, 'contract.mjs') });
const source = readFileSync('fixtures/fonts/embed.pptx');
const open = async (bytes, options = {}) =>
  new edit.Editor(edit.createDoc(await core.parse(bytes, { edit: true, keepPackage: true, lazy: false }), { idPrefix: 'face-' }), options);
const engine = await subset.createHarfBuzzSubsetter(readFileSync('node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm'));
const editor = await open(source),
  frames = [];
editor.subscribeRecovery((f) => frames.push(f));
const font = (file) => new Uint8Array(readFileSync('tooling/font-glyph-samples/' + file));
const face = { family: 'WebPPT Glyph Latin', bytes: font('latin.ttf'), mime: 'font/ttf', styles: [{ bold: false, italic: false }] };
const api = embed.createFontEmbeddingEditor(editor);
for (const name of ['restricted.ttf', 'bitmap.ttf']) await assert.rejects(() => api.embed({ ...face, bytes: font(name) }));
await assert.rejects(() => api.embed({ ...face, bytes: font('no-subset.ttf') }, engine));
const truncated = face.bytes.slice(0, 64);
assert.equal(core.sfntEmbeddingRights(truncated).ok, false);
const invalid = face.bytes.slice();
const directory = new DataView(invalid.buffer);
for (let i = 0; i < directory.getUint16(4); i++) {
  const offset = 12 + i * 16;
  if (directory.getUint32(offset) === 0x4f532f32) directory.setUint32(offset + 8, 0xffffffff);
}
assert.equal(core.sfntEmbeddingRights(invalid).ok, false);
await assert.rejects(() => api.embed({ ...face, bytes: invalid }), /invalid-font/);
await assert.rejects(() => api.embed({ ...face, mime: 'font/otf' }), /font-mime-mismatch/);
assert.equal(editor.history.undoCount, 0);
const hash = await api.embed(face, engine);
const resource = editor.doc.fontResources[hash];
const bytes = Buffer.from(resource.bytes, 'base64');
assert.ok(bytes.length < face.bytes.length);
const saved = await editor.save();
writeFileSync(resolve(out, 'subset.pptx'), saved);
const sfnt = core.embeddedFontToSfnt(unzipSync(saved)['ppt/fonts/' + hash + '.fntdata']);
assert.deepEqual([...sfnt.data], [...bytes]);
assert.deepEqual(await editor.save(), saved);
const replay = await open(source, { recoveryFrames: frames });
assert.equal(replay.doc.fontResources[hash].bytes, resource.bytes);
const fresh = await open(saved);
const loaded = embed.createFontEmbeddingEditor(fresh);
assert.equal(loaded.list().length, 1);
const copy = edit.copyElements(fresh.doc, [fresh.doc.slides[fresh.doc.slideOrder[0]].children[0]]);
loaded.remove(loaded.list()[0].hash);
assert.equal(Object.keys(unzipSync(await fresh.save())).filter((p) => p.endsWith('.fntdata')).length, 0);
fresh.undo();
assert.equal(loaded.list().length, 1);
const target = await open(gen.createBlankPptx());
target.exec({ type: 'PasteElements', payload: copy, at: { parentId: target.doc.slideOrder[0], x: 20, y: 10 } });
const transferred = await target.save();
writeFileSync(resolve(out, 'pasted.pptx'), transferred);
assert.equal(Object.keys(unzipSync(transferred)).filter((p) => p.endsWith('.fntdata')).length, 1);
target.undo();
assert.equal(Object.keys(unzipSync(await target.save())).filter((p) => p.endsWith('.fntdata')).length, 0);
editor.undo();
const styles = [
  { bold: true, italic: true },
  { bold: false, italic: true },
  { bold: true, italic: false },
  { bold: false, italic: false },
];
await api.embed({ ...face, styles });
const all = await editor.save();
writeFileSync(resolve(out, 'all-slots.pptx'), all);
assert.equal(Object.keys(unzipSync(all)).filter((p) => p.endsWith('.fntdata')).length, 4);
opc.disposeOpcPackage(editor.doc.package);
const generated = gen.generateEditDoc(editor.doc).bytes;
writeFileSync(resolve(out, 'generated-fonts.pptx'), generated);
assert.equal(Object.keys(unzipSync(generated)).filter((p) => p.endsWith('.fntdata')).length, 4);
const multi = await open(all);
const versions = embed.createFontEmbeddingEditor(multi);
assert.equal(versions.list()[0].styles.length, 4);
const dir = (str) => new TextDecoder().decode(unzipSync(str)['ppt/presentation.xml']);
assert.match(dir(all), /<p:regular [^>]*\/>\s*<p:bold [^>]*\/>\s*<p:italic [^>]*\/>\s*<p:boldItalic [^>]*\/>/);
// 独立从 EOT v1 定长区向前读，不能用总长倒推字体数据起点代替头部校验。
function names(raw) {
  const b = Buffer.from(raw);
  let cursor = 80;
  const result = [];
  for (let i = 0; i < 4; i++) {
    assert.equal(b.readUInt16LE(cursor), 0);
    const size = b.readUInt16LE(cursor + 2);
    cursor += 4;
    result.push(b.toString('utf16le', cursor, cursor + size));
    cursor += size;
  }
  assert.equal(cursor + b.readUInt32LE(4), b.length);
  return result;
}
for (const [file, subset] of [
  [saved, true],
  [transferred, true],
  [all, false],
  [generated, false],
]) {
  assert.match(dir(file), /<p:presentation\b[^>]* embedTrueTypeFonts="1"/);
  assert.equal(dir(file).includes('saveSubsetFonts="1"'), subset);
  const styles = [];
  for (const [path, data] of Object.entries(unzipSync(file))) {
    if (!path.endsWith('.fntdata')) continue;
    const style = data[27]
      ? Buffer.from(data).readUInt32LE(28) === 700
        ? 'Bold Italic'
        : 'Italic'
      : Buffer.from(data).readUInt32LE(28) === 700
        ? 'Bold'
        : 'Regular';
    assert.deepEqual(names(data), [face.family, style, '1.0', face.family + ' ' + style]);
    styles.push(style);
  }
  assert.deepEqual(styles.sort(), subset ? ['Regular'] : ['Bold', 'Bold Italic', 'Italic', 'Regular']);
}
const astral = '示例𠮷';
assert.equal(names(core.wrapEotContainer(face.bytes, { family: astral }))[0], astral);
const original = versions.list()[0];
versions.remove(original.hash);
const removed = await multi.save();
assert.doesNotMatch(dir(removed), /embedTrueTypeFonts|saveSubsetFonts/);
assert.ok(!dir(removed).includes('embeddedFontLst'));
assert.equal(Object.keys(unzipSync(removed)).filter((p) => p.endsWith('fntdata')).length, 0);
multi.undo();
const back = await multi.save();
assert.equal(Object.keys(unzipSync(back)).filter((p) => p.endsWith('fntdata')).length, 4);
for (const [path, bytes] of Object.entries(unzipSync(all))) if (path.endsWith('fntdata')) assert.deepEqual(unzipSync(back)[path], bytes);
multi.redo();
assert.equal(Object.keys(unzipSync(await multi.save())).filter((p) => p.endsWith('fntdata')).length, 0);
for (const [name, expected] of [
  ['preview.ttf', 4],
  ['editable.ttf', 8],
  ['no-subset.ttf', 256],
]) {
  const permitted = await open(source);
  const view = embed.createFontEmbeddingEditor(permitted);
  const key = await view.embed({ ...face, bytes: font(name) });
  const part = unzipSync(await permitted.save())['ppt/fonts/' + key + '.fntdata'];
  assert.equal(new DataView(part.buffer, part.byteOffset).getUint16(32, true), expected);
  assert.equal((await core.parse(await permitted.save())).embeddedFonts[0].family, face.family);
}
const collision = await open(source);
const deny = embed.createFontEmbeddingEditor(collision);
await deny.embed({ ...face, bytes: font('editable.ttf') });
const before = collision.history.undoCount;
assert.throws(
  () => collision.exec({ type: 'PasteElements', payload: copy, at: { parentId: collision.doc.slideOrder[0], x: 10, y: 20 } }),
  /font-style-conflict/,
);
assert.equal(collision.history.undoCount, before);
const cancelled = new AbortController();
cancelled.abort();
await assert.rejects(() => deny.embed(face, engine, cancelled.signal), { name: 'AbortError' });
assert.equal(collision.history.undoCount, before);
const replayTarget = await open(source);
assert.throws(() =>
  replayTarget.applyExternalPatches([{ op: 'set', origin: 'corrupt', path: ['fontResources', hash], value: { ...resource, fsType: 2 } }]),
);
assert.equal(Object.keys(replayTarget.doc.fontResources ?? {}).length, 0);
const flags = unzipSync(saved)['ppt/fonts/' + hash + '.fntdata'];
assert.equal(flags[12] & 1, 1);
const hb = await import('harfbuzzjs');
const { createHarfBuzzShaper } = shaping;
const provider = glyphs.createFontProvider({ loadShaper: async () => createHarfBuzzShaper(hb) });
try {
  const widths = [];
  for (const [id, data] of [
    ['whole', face.bytes],
    ['subset', sfnt.data],
  ]) {
    const result = await provider.register({ id, origin: 'explicit', bytes: data }, { purpose: 'view-print' });
    assert.ok(result.ok);
    const run = await provider.shape(id, 'ABC', { purpose: 'view-print', script: 'Latn', direction: 'ltr', language: 'en' });
    assert.ok(run.ok);
    widths.push(run.value.glyphs.map((g) => g.xAdvance));
  }
  assert.deepEqual(widths[0], widths[1]);
  assert.ok(widths[1].every((n) => n > 0));
} finally {
  provider.dispose();
}
engine.dispose();
record();
console.log('字体子集、四槽、许可、跨稿粘贴、历史恢复和两条保存通过');
