import { resolve } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { countedAssert } from './lib/counted-assert.mjs';
import { bundleBrowser } from './lib/bundle-browser.mjs';
const { assert, record } = countedAssert('presentingTools');
const root = resolve(import.meta.dirname, '..'),
  out = resolve(root, 'out/presenting-tools');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs');
const paths = {
  core: 'core',
  edit: 'edit-core',
  show: 'edit-core/show',
  present: 'viewer-core/present',
  ink: 'edit-core/ink',
  opc: 'edit-core/opc',
  gen: 'edit-core/generate',
};
writeFileSync(
  entry,
  Object.entries(paths)
    .map(([key, path]) => 'export * as ' + key + ' from "@web-ppt/' + path + '";')
    .join('\n'),
);
const { core, edit, show, present, ink, opc, gen } = process.argv.includes('--dist')
  ? Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await import('@web-ppt/' + path)])))
  : await bundleBrowser({ root, entry, output: resolve(out, 'contract.mjs') });
const open = async (bytes, options = {}) =>
  new edit.Editor(
    edit.createDoc(await core.parse(bytes, { edit: true, keepPackage: true, lazy: false }), { idPrefix: 'present-' }),
    options,
  );
const bytes = readFileSync('fixtures/sample-hidden.pptx'),
  editor = await open(bytes),
  frames = [];
editor.subscribeRecovery((f) => frames.push(f));
const api = show.createShowEditor(editor);
const windowShow = await core.parse(readFileSync('fixtures/shows/browse.pptx'));
assert.equal(windowShow.show.mode, 'browse');
assert.deepEqual(present.showOrder(windowShow), [0, 3]);
assert.deepEqual(present.showOrder({ ...windowShow, show: { ...windowShow.show, range: { start: 1, end: 4 } } }), [3]);
const settings = {
  mode: 'kiosk',
  loop: true,
  useTimings: false,
  showAnimation: true,
  showNarration: true,
  penColor: '#aa2211',
  laserColor: '#44aa33',
  range: { custom: 7 },
  customShows: [{ id: 7, name: 'Review & QA', pages: [3, 0, 3] }],
};
api.set(settings);
assert.deepEqual(api.query(), settings);
assert.throws(() => api.set({ ...settings, range: { custom: 5 } }));
assert.throws(() => api.set({ ...settings, range: { start: 4, end: 2 } }));
assert.throws(() => api.set({ ...settings, laserColor: '#bad' }));
const slides = editor.doc.slideOrder;
api.rehearse([
  { id: slides[0], ms: 1200 },
  { id: slides[3], ms: 2600 },
]);
assert.equal(editor.toSlide(slides[0]).transition.advanceAfterMs, 1200);
editor.undo();
assert.notEqual(editor.toSlide(slides[0]).transition?.advanceAfterMs, 1200);
editor.redo();
const recovered = await open(bytes, { recoveryFrames: frames });
assert.deepEqual(show.createShowEditor(recovered).query(), settings);
const saved = await editor.save();
writeFileSync(resolve(out, 'custom-show.pptx'), saved);
const zip = unzipSync(saved);
assert.ok(zip['ppt/presProps.xml']);
const fresh = await open(saved);
assert.deepEqual(show.createShowEditor(fresh).query(), settings);
const p = await core.parse(saved, { lazy: false });
assert.deepEqual(p.show, settings);
assert.deepEqual(present.showOrder(p), [3, 0, 3]);
const state = new present.ShowSession(p);
assert.equal(state.snapshot().index, 3);
assert.equal(state.snapshot().delay, null);
state.next();
assert.equal(state.snapshot().index, 3);
state.advance();
assert.equal(state.snapshot().index, 0);
state.advance();
state.advance();
assert.equal(state.snapshot().position, 0);
state.dispose();
const line = [
  { x: 0, y: 0 },
  { x: 50, y: 1 },
  { x: 100, y: 0 },
];
const rect = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 80 },
  { x: 0, y: 80 },
  { x: 0, y: 0 },
];
const ellipse = Array.from({ length: 41 }, (_, i) => ({
  x: 100 + 80 * Math.cos((i * Math.PI) / 20),
  y: 100 + 50 * Math.sin((i * Math.PI) / 20),
}));
assert.equal(present.fitInk(line), 'line');
assert.equal(present.fitInk(rect), 'rect');
assert.equal(present.fitInk([rect[0], rect[1], rect[2], rect[0]]), 'triangle');
assert.equal(present.fitInk(ellipse), 'ellipse');
assert.equal(present.fitInk([line[0], rect[2], line[2], rect[3]]), null);
const pen = ink.createInkEditor(editor);
const id = pen.add(slides[0], [{ id: 'a', points: rect, color: '#dd2200', width: 4 }]);
assert.equal(pen.query(id).strokes.length, 1);
const withInk = await editor.save();
writeFileSync(resolve(out, 'inking.pptx'), withInk);
const opened = await open(withInk);
assert.ok(ink.listEditableInk(opened.doc).length);
assert.ok(Object.keys(unzipSync(withInk)).some((part) => part.startsWith('ppt/ink/')));
assert.deepEqual(await editor.save(), withInk);
const copied = await open(bytes);
copied.exec({
  type: 'PasteElements',
  payload: edit.copyElements(editor.doc, [id]),
  at: { parentId: copied.doc.slideOrder[0], x: 50, y: 60 },
});
assert.equal(ink.listEditableInk((await open(await copied.save())).doc).length, 1);
opc.disposeOpcPackage(editor.doc.package);
const result = gen.generateEditDoc(editor.doc);
writeFileSync(resolve(out, 'generated-show.pptx'), result.bytes);
const generated = await open(result.bytes);
assert.equal(ink.listEditableInk(generated.doc).length, 1);
assert.deepEqual(show.createShowEditor(generated).query(), settings);
record();
console.log('放映模式、页序、计时、墨迹保存与转形状通过');
