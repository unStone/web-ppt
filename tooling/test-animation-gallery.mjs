import { resolve } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { bundleBrowser } from './lib/bundle-browser.mjs';
import { countedAssert } from './lib/counted-assert.mjs';
import { deck, slideXml, sp } from './lib/ooxml.mjs';
import { installDomEnv } from './lib/dom-env.mjs';

installDomEnv();
const { assert, record } = countedAssert('animationGallery');
const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'out/animation-gallery');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs');
const paths = { core: 'core', edit: 'edit-core', gallery: 'edit-core/animations', xml: 'edit-core/xml', play: 'viewer-core' };
writeFileSync(
  entry,
  Object.entries(paths)
    .map(([key, path]) => 'export * as ' + key + ' from "@web-ppt/' + path + '";')
    .join('\n'),
);
const { core, edit, gallery, xml, play } = process.argv.includes('--dist')
  ? Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await import('@web-ppt/' + path)])))
  : await bundleBrowser({ root, entry, output: resolve(out, 'contract.mjs') });
const host = deck({
  name: '动画库',
  width: 1280,
  height: 720,
  slides: [
    slideXml(
      [1, 2]
        .map((i) =>
          sp({
            x: i * 200,
            y: 60,
            w: 160,
            h: 210,
            name: '目标' + i,
            text: '<a:p><a:r><a:t>Alpha Beta</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>第二段</a:t></a:r></a:p>',
          }),
        )
        .join(''),
    ),
  ],
});
const open = async (bytes = host, options = {}) => {
  const p = await core.parse(bytes, { keepPackage: true, edit: true, lazy: false });
  const editor = new edit.Editor(edit.createDoc(p, { idPrefix: 'anim-' }), options);
  const slide = editor.doc.slideOrder[0];
  const [target, button] = editor.doc.slides[slide].children;
  const api = gallery.createAnimationEditor(editor);
  return { p, editor, slide, target, button, api };
};
const { animationPresets } = gallery;
assert.deepEqual(animationPresets, JSON.parse(readFileSync('fixtures/animation-gallery.json', 'utf8')).animationPresets);
assert.equal(new Set(animationPresets.map((p) => p.name)).size, 95);
const walk = (node) => [node, ...xml.xmlElementChildren(node).flatMap(walk)];
const attr = (node, key) => node.attributes.find((a) => a.localName === key)?.value;
const channels = {
  opacity: 'appear disappear fadeIn fadeOut floatIn floatOut growShrink swivelIn swivelOut zoomIn zoomOut'.split(' '),
  transform:
    'basicSwivelIn basicSwivelOut basicZoomIn basicZoomOut bounceIn bounceOut collapseOut floatingIn floatingOut flyIn flyOut growTurnIn shrinkTurnOut spin stretchIn'.split(
      ' ',
    ),
  maskImage:
    'blindsIn blindsOut checkerboardIn checkerboardOut dissolveIn dissolveOut randomBarsIn randomBarsOut shapeIn shapeOut splitIn splitOut stripsIn stripsOut wheelIn wheelOut'.split(
      ' ',
    ),
  clipPath: 'wipeIn wipeOut'.split(' '),
};
const fallback = [];
for (const preset of animationPresets) {
  const { editor, slide, target, api } = await open();
  const step = { target, preset: preset.name, trigger: 'click', durationMs: preset.durationMs, delayMs: 30 };
  api.set(slide, [step]);
  const bytes = await editor.save();
  writeFileSync(resolve(out, preset.name + '.pptx'), bytes);
  const nodes = walk(xml.parseXmlTree(unzipSync(bytes)['ppt/slides/slide1.xml']).root);
  const effect = nodes.find((n) => attr(n, 'presetClass'));
  assert.equal(attr(effect, 'presetClass'), preset.presetClass);
  assert.equal(Number(attr(effect, 'presetID')), preset.presetId);
  assert.equal(Number(attr(effect, 'presetSubtype')), preset.subtype);
  const ids = nodes.filter((n) => n.localName === 'cTn').map((n) => attr(n, 'id'));
  assert.equal(new Set(ids).size, ids.length);
  const next = await open(bytes);
  const played = next.p.slides[0].animations[0];
  assert.equal(played.target, editor.doc.elements[target].src.id);
  assert.equal(played.delayMs, 30);
  assert.equal(next.api.query(next.slide)[0].preset, preset.name);
  assert.equal(next.api.query(next.slide)[0].durationMs, preset.durationMs);
  const { from, to } = play.framesFor(played);
  assert.notDeepEqual(from, to, preset.name);
  const channel = Object.keys(channels).find((k) => channels[k].includes(preset.name));
  assert.equal(Boolean(played.fallbackReason), !channel, preset.name);
  if (channel) {
    if (channel === 'maskImage')
      assert.ok(
        from.maskImage
          && to.maskImage
          && (from.maskSize !== to.maskSize || from.maskPosition !== to.maskPosition || from.maskImage !== to.maskImage),
        preset.name,
      );
    else assert.notEqual(from[channel], to[channel], preset.name);
  }
  if (played.fallbackReason) {
    fallback.push(preset.name);
    assert.equal(played.fallbackReason, 'unsupported-animation-preset');
    assert.deepEqual([from.opacity, to.opacity], played.kind === 'exit' ? [1, 0] : [0, 1]);
  }
  for (const option of preset.options) {
    api.set(slide, [{ ...step, option: option.value }]);
    const read = await open(await editor.save());
    assert.equal(read.api.query(read.slide)[0].option, option.value);
  }
}
const table = readFileSync('docs/api/expanded-capabilities.md', 'utf8').split('## 动画库播放边界')[1].split('## API 使用')[0];
assert.deepEqual(fallback.sort(), [...table.matchAll(/`([a-zA-Z0-9]+)`/g)].map((m) => m[1]).sort());
const { editor, slide, target, button, api } = await open();
const frames = [];
editor.subscribeRecovery((f) => frames.push(f));
const step = { target, preset: 'flyIn', trigger: 'click', durationMs: 840, delayMs: 90, repeat: 2, after: 'hide', iterate: 'word' };
const motion = {
  target,
  preset: 'motion',
  trigger: 'click',
  durationMs: 1500,
  delayMs: 0,
  triggerTarget: button,
  locked: true,
  path: [
    { kind: 'line', x: 100, y: 50 },
    { kind: 'cubic', x1: 50, y1: 100, x2: 60, y2: 120, x: 200, y: 10 },
  ],
};
api.set(slide, [step, motion]);
assert.throws(() => api.set(slide, [{ ...step, repeat: -1 }]));
assert.throws(() => api.set(slide, [{ ...step, triggerTarget: 'missing' }]));
const initial = api.query(slide);
api.move(slide, 1, 0);
editor.undo();
assert.deepEqual(api.query(slide), initial);
editor.redo();
assert.equal(api.query(slide)[0].preset, 'motion');
api.update(slide, 1, { durationMs: 1000 });
const restored = await open(host, { recoveryFrames: frames });
assert.deepEqual(restored.api.query(restored.slide), api.query(slide));
const bytes = await editor.save();
writeFileSync(resolve(out, 'path-and-trigger.pptx'), bytes);
const next = await open(bytes);
assert.equal(next.p.slides[0].interactiveSequences.length, 1);
assert.equal(next.p.slides[0].animations[0].repeat, 2);
assert.equal(next.p.slides[0].animations[0].iterate, 'word');
const path = next.api.query(next.slide).find((s) => s.preset === 'motion');
assert.equal(path.path[1].kind, 'cubic');
assert.equal(path.locked, true);
api.paint(slide, target, button);
assert.equal(api.query(slide).filter((s) => s.target === button).length, 2);
const old = await open(readFileSync('fixtures/sample-animation-trigger.pptx'));
assert.equal(old.api.query(old.slide).length, 4);
record();
console.log('动画库、选项、原生时间树、触发器、恢复与动画刷通过');
