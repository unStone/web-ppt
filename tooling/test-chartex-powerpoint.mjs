import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, basename } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import * as core from '@web-ppt/core';
import { parseChartEx } from '@web-ppt/core/chart-ex';
import { createDoc, Editor } from '@web-ppt/edit-core';
import { withChartBrowser } from './lib/chart-browser-lab.mjs';
import { PNG } from 'pngjs';
const out = resolve('out/chartex-powerpoint');
mkdirSync(out, { recursive: true });
const manifest = JSON.parse(readFileSync('fixtures/chartex-corpus.json', 'utf8'));
const sources = [...manifest.additionalPowerPoint, ...manifest.files.filter((f) => f.name.endsWith('.pptx'))];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
for (const item of sources) {
  const { downloadPath: path, sha256: expected, kind } = item;
  const stem = basename(path, '.pptx');
  if (!existsSync(path) && process.argv.includes('--fetch')) {
    const response = await fetch(item.url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('下载失败 ' + response.status + ' ' + item.name);
    let data = new Uint8Array(await response.arrayBuffer());
    if (item.archiveSha256) {
      assert.equal(hash(data), item.archiveSha256);
      data = unzipSync(data)[item.name];
    }
    assert.equal(hash(data), expected);
    mkdirSync('corpus/chartex', { recursive: true });
    writeFileSync(path, data, { flag: 'wx' });
  }
  const bytes = readFileSync(path);
  assert.equal(bytes.length, item.bytes);
  assert.equal(hash(bytes), expected);
  const evidence = JSON.parse(
    execFileSync(process.execPath, ['tooling/probe-chartex.mjs', '--expect-fallback', path], { encoding: 'utf8' }),
  );
  writeFileSync(resolve(out, stem + '.json'), JSON.stringify(evidence, null, 2));
  assert.equal(evidence.provenance.url, item.url);
  assert.equal(evidence.fallbackSerialization, 'pass');
  assert(evidence.charts[0].dimensions.every((d) => d.sourceComparison.status === 'equal'));
  const original = unzipSync(bytes);
  const xml = strFromU8(original['ppt/charts/chartEx1.xml']);
  assert(xml.includes('layoutId="' + kind + '"'));
  const provenance = strFromU8(original['docProps/app.xml']);
  assert(provenance.includes('Microsoft Office PowerPoint'));
  for (const native of [false, true]) {
    core.setChartExParser(native ? parseChartEx : null);
    const options = { lazy: false, edit: true, keepPackage: true };
    const doc = await core.parse(bytes, options);
    const chart = doc.slides[0].elements.find((el) => el.id === 6);
    console.log(stem, hash(bytes), native ? 'native' : 'fallback', chart.kind, chart.children?.length);
    assert.equal(chart.kind, native ? 'group' : 'image');
    if (native) assert.ok(chart.children.length >= 8);
    if (native) {
      for (const mode of ['patch', 'generate']) {
        const source = await core.parse(bytes, options);
        const editor = new Editor(createDoc(source, { idPrefix: 'cx-' }));
        try {
          const slide = editor.doc.slideOrder[0],
            target = editor.doc.slides[slide].children.find((key) => editor.effectiveElement(key).id === 6);
          assert(target);
          if (editor.doc.elements[target].meta.moveLocked)
            assert.throws(() => editor.exec({ type: 'SetXfrm', id: target, x: 100 }), /来源文件禁止移动/);
          editor.exec({ type: 'SetNotes', id: slide, text: 'ChartEx round trip' });
          if (mode === 'generate') source.dispose();
          const saved = await editor.save(),
            parts = unzipSync(saved);
          writeFileSync(resolve(out, stem + '-' + mode + '.pptx'), saved);
          for (const [key, value] of Object.entries(original))
            if (key.startsWith('ppt/charts/') || key.startsWith('ppt/embeddings/') || key === 'ppt/media/image1.png') {
              assert.ok(
                Object.values(parts).some((item) => item.length === value.length && hash(item) === hash(value)),
                key,
              );
            }
          const reopened = await core.parse(saved, { lazy: false, edit: true });
          try {
            assert.equal(reopened.slides[0].notes, 'ChartEx round trip');
            const frame = reopened.slides[0].elements.find((el) => el.kind === 'group' && Math.abs(el.x - chart.x) < 0.001);
            assert.ok(frame && frame.children.length === chart.children.length);
            console.log(stem, mode, 'frame', frame.x, 'items', frame.children.length);
          } finally {
            reopened.dispose();
          }
        } finally {
          editor.dispose();
          source.dispose();
        }
      }
    }
    doc.dispose();
  }
}
core.setChartExParser(null);
const entry = resolve(out, 'entry.mjs');
writeFileSync(entry, 'export * as core from "@web-ppt/core";export {parseChartEx} from "@web-ppt/core/chart-ex";');
execFileSync('npx', [
  'esbuild',
  entry,
  '--format=esm',
  '--platform=browser',
  '--bundle',
  '--tsconfig=tsconfig.base.json',
  '--outfile=' + resolve(out, 'browser.mjs'),
]);
await withChartBrowser(resolve('.'), async (browser) => {
  for (const { downloadPath } of sources) {
    const stem = basename(downloadPath, '.pptx');
    const count = await browser.evaluate(`(async()=>{
 const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
 canvas.style.width='48%';const ctx=canvas.getContext('2d');
 document.body.replaceChildren();
 document.body.style.cssText='display:grid;grid-template-columns:1fr 1fr;margin:0';
 globalThis.samples=[];
 const pixels=[];
 const {core,parseChartEx}=await import('/out/chartex-powerpoint/browser.mjs');
 const bytes=await fetch('/corpus/chartex/${stem}.pptx').then(r=>r.arrayBuffer());
 for(const mode of ['fallback','native']){
 core.setChartExParser(mode==='native'?parseChartEx:null);
 const doc=await core.parse(bytes,{lazy:false});
 const slide={...doc.slides[0],elements:doc.slides[0].elements.filter(e=>e.id===6)};
 const source=await core.slideToSvgFile(doc,slide);
 if(/foreignObject|data-render-error|href="blob:/.test(source))throw Error('独立 SVG 交付异常');
 const preview=document.createElement('div');
 preview.style.cssText="width:680px;height:382.5px";
 document.body.append(preview);
 preview.innerHTML=core.renderSlideToSvg(doc,slide,{textMode:'html'});
 preview.firstElementChild.style.cssText="width:100%;height:100%";
 if(!preview.querySelector(mode==='native'?'path':'image'))throw Error('缺少浏览器对象');
 const visible=preview.querySelector('svg').getBoundingClientRect();if(!visible.width||!visible.height)throw Error('图表没有显示区域');
 const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(source);
 await image.decode();ctx.fillStyle='#fff';ctx.fillRect(0,0,1280,720);ctx.drawImage(image,0,0,1280,720);
 const data=ctx.getImageData(0,0,1280,720).data;
 let n=0;for(let i=0;i<data.length;i+=4)if(Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])>20)n++;
 const view=new Image();view.src=canvas.toDataURL();view.style.cssText='width:680px;grid-row:2';document.body.append(view);await view.decode();
 pixels.push(n);
 globalThis.samples.push(doc);
 }
 await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
 return pixels;
 })()`);
    assert(count.every((n) => n > 1000));
    console.log(stem, 'Chrome 独立图像着色像素', count);
    const { data } = await browser.request('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: 1360, height: 765, scale: 1 },
    });
    const screenshot = Buffer.from(data, 'base64');
    writeFileSync(resolve(out, stem + '.png'), screenshot);
    await browser.evaluate('globalThis.samples.forEach(doc=>doc.dispose())');
    const shot = PNG.sync.read(screenshot),
      pixels = [0, 0, 0, 0];
    for (let y = 0; y < shot.height; y++)
      for (let x = 0; x < shot.width; x++) {
        const i = (y * shot.width + x) * 4,
          [r, g, b] = shot.data.subarray(i, i + 3);
        if (Math.max(r, g, b) - Math.min(r, g, b) > 20) pixels[Number(x >= 680) + 2 * Number(y >= 383)]++;
      }
    console.log(stem, '屏幕与独立 SVG，回退与原生', pixels);
    assert.ok(pixels.every((n) => n > 1000));
  }
});
