import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { openFixture, changeValue } from './site-editor-browser-helpers.mjs';
import { runSiteVectorPdfBrowserContract } from './site-vector-pdf-browser-contract.mjs';
export async function runSitePdfBrowserContract(context) {
  const { evaluate, waitFor, click } = context;
  mkdirSync('out/pdf', { recursive: true });
  await evaluate(`(() => { const original=HTMLAnchorElement.prototype.click;
 globalThis.__restorePdfDownload=()=>HTMLAnchorElement.prototype.click=original;
 HTMLAnchorElement.prototype.click=function(){if(this.download)globalThis.__pdfDownload=fetch(this.href).then(r=>r.arrayBuffer()).then(b=>({name:this.download,bytes:Array.from(new Uint8Array(b))}));else original.call(this);}; })()`);
  try {
    for (const name of ['sample-three-d', 'sample-comment-edit']) {
      await openFixture(context, `/fixtures/${name}.pptx`, `${name}.pptx`);
      await click('#exportDocument');
      await waitFor(`document.querySelector('#documentExportDialog')?.open`, 'PDF 导出窗口');
      if (name.includes('comment')) await click('#documentExportDialog [name=showComments]');
      await evaluate('globalThis.__pdfDownload=null');
      await click('#documentExportDialog [type=submit]');
      await waitFor('!!globalThis.__pdfDownload', 'PDF 下载');
      const result = await evaluate('globalThis.__pdfDownload', true),
        bytes = Buffer.from(result.bytes);
      assert.equal(result.name, `${name}-edited.pdf`);
      assert(bytes.subarray(0, 8).toString().startsWith('%PDF-1.4'));
      assert(bytes.length > 5000);
      if (name.includes('comment')) assert(bytes.includes('/IRT '));
      writeFileSync(`out/pdf/${name}.pdf`, bytes);
      await waitFor(`!document.querySelector('#documentExportDialog [type=submit]').disabled`, 'PDF 清理资源');
      await click('#documentExportDialog [data-close]');
    }
    await click('#exportDocument');
    await waitFor(`document.querySelector('#documentExportDialog')?.open`, 'PDF 取消窗口');
    await evaluate(
      `(() => { globalThis.__pdfDownload=null; document.querySelector('#documentExportDialog [type=submit]').click();document.querySelector('#documentExportDialog [data-close]').click(); })()`,
    );
    await waitFor(`document.querySelector('#documentExportDialog [role=status]')?.textContent==='导出已取消'`, '取消后无半成品');
    assert.equal(await evaluate('globalThis.__pdfDownload'), null);
    await click('#documentExportDialog [data-close]');
    await runSiteVectorPdfBrowserContract(context);
    await openFixture(context, '/demo/sample-hidden.pptx', 'handout.pptx');
    await click('#printDocument');
    await waitFor("document.querySelector('#printPanel')?.open", '打印预览');
    const choose = (key, value) => changeValue(context, '#printPanel [name=' + key + ']', value);
    await choose('count', '3');
    await click('#printPanel [name=frame]');
    await choose('output', 'html');
    const shot = await context.request('Page.captureScreenshot', { format: 'png' });
    writeFileSync('out/pdf/print-preview.png', Buffer.from(shot.result.data, 'base64'));
    assert.equal(await evaluate("document.querySelector('#printPanel nav span').textContent"), '1 / 1');
    await choose('first', '5');
    assert(await evaluate("document.querySelector('#printPanel button[type=submit]').disabled"));
    await choose('first', '1');
    for (const [mode, output] of [
      ['handout', 'html'],
      ['notes', 'pdf'],
      ['outline', 'html'],
    ]) {
      await choose('mode', mode);
      await choose('output', output);
      await evaluate('globalThis.__pdfDownload=null');
      await click('#printPanel button[type=submit]');
      await waitFor('!!globalThis.__pdfDownload', '打印文件 ' + mode);
      const file = await evaluate('globalThis.__pdfDownload', true);
      const bytes = Buffer.from(file.bytes);
      assert.equal(file.name, 'handout-edited-' + mode + '.' + output);
      assert(bytes.toString('utf8').startsWith(output === 'pdf' ? '%PDF-' : '<!doctype html>'));
      writeFileSync('out/pdf/print-' + mode + '.' + output, bytes);
    }
    await choose('output', 'pdf');
    await evaluate(
      "(()=>{globalThis.__pdfDownload=null;document.querySelector('#printPanel button[type=submit]').click();document.querySelector('#printPanel footer button').click()})()",
    );
    await waitFor("document.querySelector('#printPanel output').textContent==='导出已取消'", '取消后仍可预览');
    assert.equal(await evaluate('globalThis.__pdfDownload'), null);
    await click('#printPanel footer button');
    await waitFor("!document.querySelector('#printPanel')", '释放打印窗口');
  } finally {
    await evaluate('globalThis.__restorePdfDownload()');
  }
  console.log('  PDF 浏览器导出、三维投影、原生批注与取消通过');
}
