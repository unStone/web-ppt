import { resolve } from 'node:path';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { pathKitAlias } from './lib/pathkit-loader.mjs';
import { bundleBrowser } from './lib/bundle-browser.mjs';
import { countedAssert } from './lib/counted-assert.mjs';
const root = resolve('.'),
  out = resolve('out/merge-shapes');
const { assert, record } = countedAssert('mergeShapes');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs');
writeFileSync(
  entry,
  'export * as edit from "@web-ppt/edit-core";export * as merge from "@web-ppt/edit-core/merge";export * as core from "@web-ppt/core";',
);
const { edit, merge, core } = process.argv.includes('--dist')
  ? { edit: await import('@web-ppt/edit-core'), merge: await import('@web-ppt/edit-core/merge'), core: await import('@web-ppt/core') }
  : await bundleBrowser({ root, entry, output: resolve(out, 'bundle.mjs'), aliases: [pathKitAlias(out)] });
const engine = await merge.createShapeMerger();
const rect = (x, y, w, h) => ({
  x,
  y,
  w,
  h,
  kind: 'shape',
  path: 'M0 0H' + w + 'V' + h + 'H0Z',
  rot: 0,
  flipH: false,
  flipV: false,
  text: null,
  fill: null,
  stroke: null,
});
const a = rect(0, 0, 100, 100),
  b = rect(50, 0, 100, 100);
const area = ({ path }) => {
  const contours = path.match(/M[^M]+/gi);
  return Math.abs(
    contours.reduce((sum, c) => {
      const points = c.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi).map(Number);
      for (let i = 0; i < points.length; i += 2)
        sum += (points[i] * points[(i + 3) % points.length] - points[i + 1] * points[(i + 2) % points.length]) / 2;
      return sum;
    }, 0),
  );
};
for (const [op, expected] of Object.entries({
  union: [15000, 20000, 10000],
  xor: [10000, 20000, 7500],
  fragment: [15000, 20000, 10000],
  intersect: [5000, 0, 2500],
  subtract: [5000, 10000, 7500],
})) {
  for (const [index, second] of [b, rect(100, 0, 100, 100), rect(25, 25, 50, 50)].entries()) {
    const paths = engine.compute([a, second], op);
    assert.deepEqual(paths, engine.compute([a, second], op));
    assert.equal(
      paths.reduce((n, p) => n + area(p), 0),
      expected[index],
    );
    if (op === 'fragment') assert.equal(paths.length, [3, 2, 2][index]);
  }
  const bow = { ...a, path: 'M0 0L100 100L0 100L100 0Z' };
  const self = engine.compute([bow, b], op);
  assert.equal(
    self.reduce((n, p) => n + area(p), 0),
    { union: 12500, xor: 10000, fragment: 12500, intersect: 2500, subtract: 2500 }[op],
  );
  const same = engine.compute([a, a], op);
  assert.equal(same.length, ['xor', 'subtract'].includes(op) ? 0 : 1);
}
assert.equal(engine.compute([a, rect(120, 0, 20, 50)], 'intersect').length, 0);
assert.ok(engine.compute([{ ...a, path: 'M0 0C0 90 100 90 100 0Z' }, b], 'intersect').some((p) => /[CQ]/.test(p.path)));
assert.ok(
  engine.compute([{ ...a, path: 'M0 0L100 100', openGeom: true, stroke: { width: 8, cap: 'round', join: 'round' } }, b], 'intersect')[0].w
    > 45,
);
const input = readFileSync('fixtures/merge/operands.pptx');
for (const op of ['union', 'xor', 'intersect', 'subtract', 'fragment']) {
  const editor = new edit.Editor(
    edit.createDoc(await core.parse(input, { keepPackage: true, edit: true, lazy: false }), { idPrefix: 'merge-' }),
  );
  const slide = editor.doc.slideOrder[0],
    ids = [...editor.doc.slides[slide].children];
  const before = structuredClone(ids.map((id) => editor.effectiveElement(id)));
  const merged = engine.apply(editor, ids, op);
  assert.equal(merged.length, op === 'fragment' ? 3 : 1);
  assert.equal(merged[0], ids[0]);
  assert.deepEqual(editor.effectiveElement(ids[0]).fill, before[0].fill);
  assert.ok(core.slideText(editor.toSlide(slide)).includes('Primary'));
  const bytes = await editor.save();
  writeFileSync(resolve(out, op + '.pptx'), bytes);
  const xml = strFromU8(unzipSync(bytes)['ppt/slides/slide1.xml']);
  assert.equal((xml.match(/<a:custGeom/g) ?? []).length, merged.length);
  assert.equal((xml.match(/Primary/g) ?? []).length, 1);
  const reopened = await core.parse(bytes, { edit: true, lazy: false });
  assert.equal(reopened.slides[0].elements.length, merged.length);
  assert.ok(reopened.slides[0].elements.every((e) => e.kind === 'shape' && e.path));
  editor.undo();
  assert.deepEqual(editor.doc.slides[slide].children, ids);
  assert.deepEqual(
    ids.map((id) => editor.effectiveElement(id)),
    before,
  );
  editor.redo();
  assert.deepEqual(await editor.save(), bytes);
}
const extra = new edit.Editor(
  edit.createDoc(await core.parse(input, { keepPackage: true, edit: true, lazy: false }), { idPrefix: 'cases-' }),
);
for (const [index, op] of [
  [1, 'intersect'],
  [4, 'intersect'],
]) {
  const id = extra.doc.slideOrder[index],
    ids = [...extra.doc.slides[id].children];
  assert.throws(() => engine.apply(extra, ids, op), /merge-empty/);
  assert.deepEqual(extra.doc.slides[id].children, ids);
  assert.equal(extra.history.undoCount, 0);
}
for (const [index, op] of [
  [2, 'subtract'],
  [3, 'union'],
  [5, 'intersect'],
]) {
  const id = extra.doc.slideOrder[index],
    ids = [...extra.doc.slides[id].children];
  engine.apply(extra, ids, op);
  const data = await extra.save();
  writeFileSync(resolve(out, 'slide-' + index + '.pptx'), data);
  const parsed = await core.parse(data, { lazy: false, edit: true });
  const first = parsed.slides[index].elements[0];
  if (index === 2) assert.match(first.path, /[CQ]/);
  if (index === 5) {
    assert.equal(first.kind, 'image');
    assert.match(first.clipPath, /[CQ]/);
    assert.deepEqual(unzipSync(data)['ppt/media/photo.png'], unzipSync(input)['ppt/media/photo.png']);
  }
  extra.undo();
  assert.deepEqual(extra.doc.slides[id].children, ids);
}
const sourceDoc = await core.parse(input, { keepPackage: true, lazy: false, edit: true });
const historyDoc = () => edit.createDoc(sourceDoc, { idPrefix: 'replay-' });
const original = new edit.Editor(historyDoc());
const frames = [];
original.subscribeRecovery((frame) => frames.push(structuredClone(frame)));
for (const [i, operation] of [
  [0, 'fragment'],
  [5, 'intersect'],
]) {
  const key = original.doc.slideOrder[i];
  engine.apply(original, [...original.doc.slides[key].children], operation);
}
const recovered = new edit.Editor(historyDoc(), { recoveryFrames: frames });
assert.equal(recovered.toSlide(recovered.doc.slideOrder[0]).elements.length, 3);
assert.match(recovered.toSlide(recovered.doc.slideOrder[5]).elements[0].clipPath, /[CQ]/);
sourceDoc.dispose();
const generated = await recovered.save();
writeFileSync(resolve(out, 'generated-merge.pptx'), generated);
const replay = await core.parse(generated, { lazy: false, edit: true });
assert.equal(replay.slides[0].elements.length, 3);
assert.match(replay.slides[5].elements[0].clipPath, /[CQ]/);
const photo = unzipSync(input)['ppt/media/photo.png'];
assert.ok(Object.values(unzipSync(generated)).some((bytes) => Buffer.from(bytes).equals(Buffer.from(photo))));
replay.dispose();
recovered.dispose();
original.dispose();
record();
