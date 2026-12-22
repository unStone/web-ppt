import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { openFixture, captureSaveAndReopen } from './site-editor-browser-helpers.mjs';
export async function runFontEmbeddingContract(context) {
  const { click, evaluate, waitFor, request } = context;
  await openFixture(context, '/fixtures/fonts/embed.pptx', 'font-source.pptx');
  const dialog = async () => {
    await click('#fontTools');
    await waitFor("document.querySelector('#fontDialog') && !document.querySelector('#checkFonts').disabled", '检查文稿字体', 400);
  };
  await dialog();
  assert.equal(await evaluate("document.querySelector('#embedFont').checked"), false);
  const choose = async (name) => {
    await evaluate(
      `(async()=>{
 const bytes=await fetch('/fixtures/'+${JSON.stringify(name)}+'.ttf').then(r=>r.arrayBuffer());
 const input=document.querySelector('#fontFile'),data=new DataTransfer();
 data.items.add(new File([bytes],'local.ttf',{type:'font/ttf'}));
 input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 })()`,
      true,
    );
    await waitFor(
      "!document.querySelector('#applyFontFile').disabled && !!document.querySelector('#fontLicense').textContent",
      '检测字体许可',
      400,
    );
  };
  await choose('font-restricted');
  await click('#embedFont');
  await click('#applyFontFile');
  await waitFor("document.querySelector('#fontError').textContent.includes('许可不允许')", '拒绝受限字体');
  assert.equal(await evaluate("document.querySelectorAll('#fontEmbeddingList li').length"), 0);
  await choose('font-latin');
  await click('#embedSubset');
  await click('#applyFontFile');
  await waitFor(
    "document.querySelector('#fontEmbeddingList li')?.textContent.includes('已用字符') && !document.querySelector('#applyFontFile').disabled",
    '登记字体子集',
    400,
  );
  assert.ok(await evaluate("document.querySelector('#activeFontStatus').textContent.includes('WebPPT Glyph Latin')"));
  await evaluate("document.querySelector('#fontEmbeddingList').scrollIntoView({block:'center'})");
  const shot = await request('Page.captureScreenshot', { format: 'png' });
  writeFileSync('out/site-editor-browser/font-embed.png', Buffer.from(shot.result.data, 'base64'));
  await click('#closeFontDialog');
  await captureSaveAndReopen(context, 'font-output.pptx');
  await dialog();
  await waitFor("document.querySelector('#fontEmbeddingList li')?.textContent.includes('WebPPT Glyph Latin')", '读回嵌入');
  await click('#fontEmbeddingList button');
  await waitFor("!document.querySelector('#fontEmbeddingList li')", '移除嵌入');
  await click('#closeFontDialog');
  await click('#undo');
  await dialog();
  assert.equal(await evaluate("document.querySelectorAll('#fontEmbeddingList li').length"), 1);
  await click('#closeFontDialog');
}
