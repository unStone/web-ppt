import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { withChartBrowser } from './lib/chart-browser-lab.mjs';
import { makePng } from './lib/ooxml.mjs';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { bundleBrowser } from './lib/bundle-browser.mjs';
import { countedAssert } from './lib/counted-assert.mjs';
import { checkPrintablePdf } from './lib/print-pdf-contract.mjs';
const { assert, record } = countedAssert('printLayouts');
const root = resolve('.'),
  out = resolve('out/print-layout');
mkdirSync(out, { recursive: true });
const entry = resolve(out, 'entry.mjs');
writeFileSync(
  entry,
  'export {presentationToVectorPdf} from "@web-ppt/core/pdf/vector";export {createFontProvider,segmentFontText} from "@web-ppt/fonts/glyphs";export {createHarfBuzzShaper} from "@web-ppt/fonts/glyphs/harfbuzz";export * as core from "@web-ppt/core";export * as print from "@web-ppt/core/print";',
);
const api = process.argv.includes('--dist')
  ? {
      core: await import('@web-ppt/core'),
      print: await import('@web-ppt/core/print'),
      ...(await import('@web-ppt/core/pdf/vector')),
      ...(await import('@web-ppt/fonts/glyphs')),
      ...(await import('@web-ppt/fonts/glyphs/harfbuzz')),
    }
  : await bundleBrowser({ root, entry, output: resolve(out, 'bundle.mjs') });
const { core, print } = api;
if (process.argv.includes('--dist'))
  execFileSync('npx', [
    'esbuild',
    entry,
    '--bundle',
    '--format=esm',
    '--platform=browser',
    '--tsconfig=tsconfig.base.json',
    '--outfile=' + resolve(out, 'bundle.mjs'),
  ]);
const src = 'data:image/png;base64,' + Buffer.from(makePng(8, 8, () => [255, 0, 0])).toString('base64');
await withChartBrowser(root, async (browser) => {
  const imageColors = await browser.evaluate(`(async()=>{
const {core,print}=await import('/out/print-layout/bundle.mjs');
const slide={elements:[],background:{type:'image',src:${JSON.stringify(src)}}};
const source={width:320,height:180,slides:[slide],source:'pptx'};
const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
const colors=[];
for(const color of ['color','gray','bw']){
 const doc=print.layoutPrintPages(source,{mode:'slide',color});
 const img=await createImageBitmap(await core.slideToPng(doc,doc.slides[0],1));
 ctx.drawImage(img,0,0,300,150);img.close();
 colors.push([...ctx.getImageData(150,75,1,1).data]);
}
return colors;
})()`);
  assert.deepEqual(imageColors[0], [255, 0, 0, 255]);
  assert.ok(imageColors[1][0] > 0 && imageColors[1][0] < 255 && new Set(imageColors[1].slice(0, 3)).size === 1);
  assert.deepEqual(imageColors[2], [0, 0, 0, 255]);
});
await checkPrintablePdf(api, print, out, 'tooling/inspect-print-layout.py', assert);
const input = await core.parse(readFileSync('fixtures/sample-hidden.pptx'), { keepPackage: true, edit: true, lazy: false });
const slides = Array.from({ length: 11 }, (_, i) => ({ ...input.slides[i % 5], hidden: i === 2, notes: 'Notes page ' + (i + 1) }));
const pres = { ...input, slides };
const snapshot = {};
const masterDoc = await core.parse(readFileSync('fixtures/print/masters.pptx'), { keepPackage: true, edit: true, lazy: false });
const masters = print.readPrintMasters(masterDoc.package.parts);
assert.equal(masters.notes.length, 6);
assert.equal(masters.handout.length, 4);
const placed = print.layoutPrintPages(pres, { mode: 'notes', masters, range: [1, 1] });
const body = placed.slides[0].elements.find((e) => e.kind === 'shape' && e.text?.paragraphs[0].runs[0].text === 'Notes page 1');
assert.equal(body.x, placed.width * 0.2);
assert.equal(body.y, placed.height * 0.4);
const custom = print.layoutPrintPages(masterDoc, { mode: 'handout', count: 2, date: '2026-12-22' });
for (const value of ['Confidential', 'Review', '2026-12-22', '2']) assert.ok(core.slideText(custom.slides[1]).includes(value));
const gray = print.layoutPrintPages(pres, { mode: 'slide', color: 'gray', range: [1, 1] }).slides[0].elements[0];
assert.match(gray.children[1].fill.color, /^rgb\((\d+),\1,\1\)$/);
const bw = print.layoutPrintPages(pres, { mode: 'slide', color: 'bw', range: [1, 1] }).slides[0].elements[0];
assert.match(bw.children[1].fill.color, /^rgb\((0|255),\1,\1\)$/);
assert.notEqual(bw.children[1].fill.color, pres.slides[0].elements[0].fill.color);
const long = print.layoutPrintPages({ ...pres, slides: [{ ...slides[0], notes: 'Note\n'.repeat(120) }] }, { mode: 'notes' });
assert.ok(long.slides.length > 2);
for (const count of [1, 2, 3, 4, 6, 9])
  for (const orientation of ['portrait', 'landscape'])
    for (const order of ['horizontal', 'vertical']) {
      const layout = { mode: 'handout', count, orientation, order, skipHidden: true, paper: 'a4', frame: true };
      const pages = print.layoutPrintPages(pres, layout);
      assert.equal(pages.slides.length, Math.ceil(10 / count));
      assert.equal(pages.width > pages.height, orientation === 'landscape');
      const groups = pages.slides.flatMap((s) => s.elements.filter((e) => e.kind === 'group'));
      assert.equal(groups.length, 10);
      for (const g of groups)
        assert.ok(g.w > 0 && g.h > 0 && g.x >= 0 && g.y >= 0 && g.x + g.w <= pages.width + 0.01 && g.y + g.h <= pages.height + 0.01);
      if (count === 3) assert.ok(pages.slides[0].elements.filter((e) => e.name === 'rule').length >= 18);
      const rows = groups.map(({ x, y, w, h }) => [x, y, w, h].map((n) => Number(n.toFixed(2))));
      snapshot[count + '-' + order + '-' + orientation] = rows;
      assert.deepEqual(print.layoutPrintPages(pres, layout), pages);
    }
const notes = print.layoutPrintPages(pres, { mode: 'notes', range: [2, 4], paper: 'letter' });
assert.equal(notes.slides.length, 3);
assert.ok(core.slideText(notes.slides[0]).includes('Notes page 2'));
const outline = print.layoutPrintPages(pres, { mode: 'outline', range: [1, 2], color: 'bw' });
assert.ok(outline.slides.length && outline.slides.every((s) => s.elements.every((e) => e.kind === 'shape')));
assert.ok(core.slideText(outline.slides[0]).includes('可见页'));
assert.throws(() => print.layoutPrintPages(pres, { mode: 'handout', count: 5 }));
assert.throws(() => print.layoutPrintPages(pres, { mode: 'notes', range: [3, 3], skipHidden: true }));
const html = await core.presentationToPrintableHtml(notes);
assert.ok(html.includes('Notes page 2'));
assert.ok(!html.includes('foreignObject'));
writeFileSync(resolve(out, 'notes.html'), html);
for (const [mode, doc] of Object.entries({ notes, outline, placed, custom })) {
  snapshot[mode] = doc.slides.map((s) =>
    s.elements.map(({ kind, x, y, w, h }) => [kind, ...[x, y, w, h].map((v) => Number(v.toFixed(2)))]),
  );
}
writeFileSync(resolve(out, 'layout.json'), JSON.stringify(snapshot, null, 2) + '\n');
assert.deepEqual(snapshot, JSON.parse(readFileSync('test/print-layout.json', 'utf8')));
record();
