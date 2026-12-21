import { countedAssert } from './lib/counted-assert.mjs';
import { deck, slideXml, sp } from './lib/ooxml.mjs';
const { assert, record } = countedAssert('smartartAuthoring');
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { bundleBrowser } from './lib/bundle-browser.mjs';
import { installDomEnv } from './lib/dom-env.mjs';

installDomEnv();
const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'out/smartart-authoring');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs');
const paths = { core: 'core', edit: 'edit-core', art: 'edit-core/smartart', generate: 'edit-core/generate', opc: 'edit-core/opc' };
writeFileSync(
  entry,
  Object.entries(paths)
    .map(([key, path]) => 'export * as ' + key + ' from "@web-ppt/' + path + '";')
    .join('\n'),
);
const { core, edit, art, generate, opc } = process.argv.includes('--dist')
  ? Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await import('@web-ppt/' + path)])))
  : await bundleBrowser({ root, entry, output: resolve(out, 'contract.mjs') });
const open = async (bytes, options) =>
  new edit.Editor(edit.createDoc(await core.parse(bytes, { edit: true, keepPackage: true, lazy: false }), { idPrefix: 'art-' }), options);
const rect = { x: 100, y: 50, w: 960, h: 520 };
const nodes = ['Research', 'Design', 'Validation', 'Delivery'].map((text, i) => ({
  id: String(i + 1),
  parentId: i === 1 ? '1' : null,
  text,
}));
assert.deepEqual(art.SMART_ART_LAYOUTS, ['list', 'process', 'cycle', 'hierarchy', 'relationship', 'matrix', 'pyramid']);
const fixture = JSON.parse(readFileSync(resolve(root, 'fixtures/smartart-authoring.json'), 'utf8'));
for (const layout of art.SMART_ART_LAYOUTS) {
  assert.deepEqual(art.smartArtDefinition(layout), fixture.definitions[layout]);
  const editor = await open(generate.createBlankPptx());
  const api = art.createSmartArtEditor(editor);
  const slideId = editor.doc.slideOrder[0];
  const id = api.add({ slideId, layout, rect, nodes });
  assert.equal(art.listEditableSmartArt(editor.doc)[0].id, id);
  api.setText(id, '1', 'A & B');
  const updated = api.query(id);
  assert.equal(updated.find((n) => n.id === '1').text, 'A & B');
  assert.throws(() => api.moveNode(id, '1', '2'));
  api.switchLayout(id, layout === 'cycle' ? 'process' : 'cycle');
  assert.deepEqual(api.query(id), updated);
  editor.undo();
  assert.equal(api.layout(id), layout);
  editor.redo();
  assert.notEqual(api.layout(id), layout);
  editor.undo();
  const shapes = editor.effectiveElement(id).children;
  assert.ok(shapes.length >= nodes.length, layout);
  const bytes = await editor.save();
  assert.deepEqual(await editor.save(), bytes);
  writeFileSync(resolve(out, layout + '.pptx'), bytes);
  const parts = unzipSync(bytes);
  assert.equal(Object.keys(parts).filter((p) => p.startsWith('ppt/diagrams/')).length, 5);
  const reopened = await open(bytes);
  const next = art.listEditableSmartArt(reopened.doc)[0].id;
  const again = art.createSmartArtEditor(reopened);
  assert.equal(again.layout(next), layout);
  assert.deepEqual(
    again.query(next).sort((a, b) => a.id.localeCompare(b.id)),
    updated,
  );
  const cached = reopened.effectiveElement(next).children;
  assert.equal(cached.length, shapes.length);
  for (const [i, shape] of shapes.entries())
    for (const key of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(shape[key] - cached[i][key]) < 0.01, layout + ' ' + key);
  again.switchLayout(next, 'matrix');
  await reopened.save();
  editor.undo();
  editor.undo();
  assert.equal(art.listEditableSmartArt(editor.doc).length, 0);
  assert.equal(Object.keys(unzipSync(await editor.save())).filter((p) => p.startsWith('ppt/diagrams/')).length, 0);
  editor.redo();
  assert.deepEqual(api.query(id), nodes);
  opc.disposeOpcPackage(editor.doc.package);
  const generated = generate.generateEditDoc(editor.doc).bytes;
  writeFileSync(resolve(out, layout + '-generated.pptx'), generated);
  assert.equal(art.listEditableSmartArt((await open(generated)).doc).length, 1);
  console.log(layout, shapes.length);
}
const bullets = deck({
  name: '转换为 SmartArt',
  width: 1280,
  height: 720,
  slides: [
    slideXml(
      sp({
        ...rect,
        name: '列表',
        text: [0, 1, 2, 1]
          .map((lvl, i) => `<a:p><a:pPr lvl="${lvl}"><a:buChar char="•"/></a:pPr><a:r><a:t>${nodes[i].text}</a:t></a:r></a:p>`)
          .join(''),
      }),
    ),
  ],
});
const left = await open(bullets),
  right = await open(bullets);
const frames = [];
left.subscribeRecovery((frame) => frames.push(frame));
left.subscribePatches(({ patches, identity }) => right.applyExternalPatches(structuredClone(patches), { identity }));
const source = left.doc.slides[left.doc.slideOrder[0]].children[0];
const api = art.createSmartArtEditor(left);
const converted = api.convert(source, 'hierarchy');
const tree = api.query(converted);
assert.equal(tree.length, 4);
assert.equal(tree.find((n) => n.text === 'Validation').parentId, tree.find((n) => n.text === 'Design').id);
api.switchLayout(converted, 'pyramid');
assert.deepEqual(art.querySmartArt(right.doc, converted), tree);
assert.equal(art.createSmartArtEditor(right).layout(converted), 'pyramid');
const restored = await open(bullets, { recoveryFrames: frames });
assert.deepEqual(art.querySmartArt(restored.doc, converted), tree);
assert.equal(art.createSmartArtEditor(restored).layout(converted), 'pyramid');
const target = await open(generate.createBlankPptx());
const payload = edit.copyElements(left.doc, [converted]);
target.exec({ type: 'PasteElements', payload, at: { parentId: target.doc.slideOrder[0], x: 10, y: 10 } });
const pasted = target.doc.slides[target.doc.slideOrder[0]].children[0];
assert.deepEqual(art.querySmartArt(target.doc, pasted), tree);
const duplicate = await open(await target.save());
assert.equal(art.listEditableSmartArt(duplicate.doc).length, 1);
left.undo();
left.undo();
assert.ok(left.doc.elements[source]);
left.redo();
assert.deepEqual(api.query(converted), tree);
record();
console.log('SmartArt 七类插入、切换、编辑、转换、协同、恢复、撤销与双保存通过');
