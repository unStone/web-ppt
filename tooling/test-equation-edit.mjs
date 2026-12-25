import { Resvg } from '@resvg/resvg-js';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { bundleBrowser } from './lib/bundle-browser.mjs';
import { countedAssert } from './lib/counted-assert.mjs';
const { assert, record } = countedAssert('equationEdit');
const root = resolve(import.meta.dirname, '..'),
  out = resolve(root, 'out/equation-edit');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs');
const paths = { core: 'core', edit: 'edit-core', math: 'edit-core/equations', gen: 'edit-core/generate', opc: 'edit-core/opc' };
writeFileSync(
  entry,
  Object.entries(paths)
    .map(([key, path]) => 'export * as ' + key + ' from "@web-ppt/' + path + '";')
    .join('\n'),
);
const { core, edit, math, gen, opc } = process.argv.includes('--dist')
  ? Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await import('@web-ppt/' + path)])))
  : await bundleBrowser({ root, entry, output: resolve(out, 'contract.mjs') });
const open = async (bytes, options = {}) =>
  new edit.Editor(
    edit.createDoc(await core.parse(bytes, { edit: true, keepPackage: true, lazy: false }), { idPrefix: 'formula-' }),
    options,
  );
for (const file of ['sample-math.pptx', 'sample-portable-rich-text.pptx']) {
  const editor = await open(readFileSync('fixtures/' + file));
  let count = 0;
  for (const record of Object.values(editor.doc.elements)) {
    const shape = editor.effectiveElement(record.id);
    if (shape.kind !== 'shape') continue;
    for (const paragraph of shape.text?.paragraphs ?? [])
      for (const run of paragraph.runs)
        if (run.math?.length) {
          for (const format of ['latex', 'unicode']) {
            const text = math.formatEquation(run.math, format);
            assert.deepEqual(math.parseEquation(text, format), run.math, file + ' ' + format + ' ' + text);
          }
          count++;
        }
  }
  assert.ok(count > 0);
}
const { pairs, invalid, visible } = JSON.parse(readFileSync('fixtures/equation-inputs.json', 'utf8'));
for (const format of ['unicode', 'latex']) {
  assert.equal(
    math
      .parseEquation('a,b', format)
      .map((n) => n.text)
      .join(''),
    'a,b',
  );
  for (const text of visible) {
    const nodes = math.parseEquation(text, format);
    const group = nodes.find((n) => n.kind === 'delim') ?? nodes[0].base?.[0];
    assert.equal(group?.kind, 'delim', text);
    assert.equal(group.beg, text.includes('(') ? '(' : text[0]);
    assert.equal(group.end, text.includes('(') ? ')' : text.at(-1));
    assert.deepEqual(math.parseEquation(math.formatEquation(nodes, format), format), nodes);
  }
  assert.throws(
    () => math.parseEquation('z+\\foo{x}', format),
    (e) => e.reason === 'invalid-equation' && e.offset === 2,
  );
  for (const input of ['f(x', '2(x+1))', '(a+b]^2', 'x^()', 'x/'])
    assert.throws(
      () => math.parseEquation(input, format),
      (e) => e.reason === 'invalid-equation',
    );
}
assert.equal(math.parseEquation('(a+b)/c', 'latex')[0].kind, 'delim');
assert.throws(
  () => math.parseEquation('x^(a+b)', 'latex'),
  (e) => e.reason === 'invalid-equation',
);
assert.equal(math.parseEquation('\\frac{(a+b)}{c}', 'latex')[0].num[0].kind, 'delim');
for (const [unicode, latex] of pairs) assert.deepEqual(math.parseEquation(latex, 'latex'), math.parseEquation(unicode, 'unicode'));
for (const input of invalid)
  assert.throws(
    () => math.parseEquation(input, 'unicode'),
    (e) => e.reason === 'invalid-equation' && Number.isInteger(e.offset),
  );
const blank = gen.createBlankPptx(),
  editor = await open(blank);
const slide = editor.doc.slideOrder[0],
  api = math.createEquationEditor(editor, (svg) => new Resvg(svg).render().asPng());
const frames = [];
const peer = await open(blank);
editor.subscribePatches(({ patches, identity }) => peer.applyExternalPatches(structuredClone(patches), { identity }));
editor.subscribeRecovery((frame) => frames.push(frame));
const id = await api.add(slide, '\\frac{1}{2}', 'latex', { x: 100, y: 70, w: 330, h: 90 });
const old = editor.effectiveElement(id);
await assert.rejects(
  () => api.replace(id, 0, 0, '\\frac{x}{', 'latex'),
  (e) => e.reason === 'invalid-equation' && e.offset === 9,
);
assert.deepEqual(editor.effectiveElement(id), old);
await api.replace(id, 0, 0, '√(x^2+y^2)', 'unicode');
await api.insert(id, { p: 0, r: 0, off: 1 }, 'a_i', 'unicode');
assert.equal(editor.effectiveElement(id).text.paragraphs[0].runs.filter((r) => r.math).length, 2);
editor.undo();
editor.redo();
const restored = await open(blank, { recoveryFrames: frames });
assert.deepEqual(peer.effectiveElement(id).text, editor.effectiveElement(id).text);
assert.deepEqual(restored.effectiveElement(id).text, editor.effectiveElement(id).text);
const bytes = await editor.save();
writeFileSync(resolve(out, 'equations.pptx'), bytes);
const zip = unzipSync(bytes);
const xml = new TextDecoder().decode(zip['ppt/slides/slide1.xml']);
assert.match(xml, /<a14:m\b/);
assert.match(xml, /<m:oMathPara\b/);
assert.match(xml, /<mc:AlternateContent\b/);
assert.match(xml, /<mc:Fallback>.*?<p:pic\b/s);
assert.ok(Object.keys(zip).some((k) => k.startsWith('ppt/media/')));
const fresh = await open(bytes);
const shape = fresh.toSlide(fresh.doc.slideOrder[0]).elements.find((e) => e.kind === 'shape' && e.text);
assert.equal(shape.text.paragraphs[0].runs.filter((r) => r.math).length, 2);
const mathId = fresh.doc.slides[fresh.doc.slideOrder[0]].children[0];
const revise = math.createEquationEditor(fresh, (svg) => new Resvg(svg).render().asPng());
await revise.replace(mathId, 0, 1, '(a+b)^2', 'unicode');
const bytes2 = await fresh.save();
writeFileSync(resolve(out, 'equations-revised.pptx'), bytes2);
assert.deepEqual(await fresh.save(), bytes2);
const final = await open(bytes2);
const updated = final.toSlide(final.doc.slideOrder[0]).elements.find((e) => e.kind === 'shape' && e.text);
assert.deepEqual(updated.text.paragraphs[0].runs[1].math, math.parseEquation('(a+b)^2', 'unicode'));
const oldFile = await open(readFileSync('fixtures/sample-math.pptx'));
const inline = Object.values(oldFile.doc.elements).find((e) => e.src.name === 'inline').id;
const legacy = math.createEquationEditor(oldFile, (svg) => new Resvg(svg).render().asPng());
await legacy.replace(inline, 0, 1, 'x_i', 'unicode');
const saved = await oldFile.save();
writeFileSync(resolve(out, 'equations-inline.pptx'), saved);
const inlineAgain = await open(saved);
const inlineRead = Object.values(inlineAgain.doc.elements).find((e) => e.src.name === 'inline');
assert.deepEqual(inlineRead.src.text.paragraphs[0].runs[1].math, math.parseEquation('x_i', 'unicode'));
assert.ok(inlineRead.src.text.paragraphs[0].runs[0].text.includes('行内混排'));
opc.disposeOpcPackage(editor.doc.package);
const generated = gen.generateEditDoc(editor.doc);
writeFileSync(resolve(out, 'equations-generated.pptx'), generated.bytes);
const round = await open(generated.bytes);
const mathShape = round.toSlide(round.doc.slideOrder[0]).elements.find((e) => e.kind === 'shape' && e.text);
assert.deepEqual(
  mathShape.text.paragraphs[0].runs.map((r) => r.math),
  shape.text.paragraphs[0].runs.map((r) => r.math),
);
assert.throws(
  () => math.formatEquation([{ kind: 'frac', type: 'skw', num: [], den: [] }], 'latex'),
  (e) => e.reason === 'irreversible-equation',
);
record();
console.log('公式双向转换、编辑、恢复与原生保存通过');
