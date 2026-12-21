import { changeValue, openFixture, captureSaveAndReopen } from './site-editor-browser-helpers.mjs';
import { writeFileSync } from 'node:fs';
export async function runPresentingContract(context) {
  const { evaluate, waitFor, click, request } = context;
  await openFixture(context, '/demo/sample-hidden.pptx', 'show-options.pptx');
  await evaluate(
    `(()=>{window.__windowOpen=window.open;window.open=function(...args){return window.__audience=window.__windowOpen.apply(window,args)}})()`,
  );
  try {
    await click('#showTools');
    await waitFor("!!document.querySelector('#showSettings[open]')", '放映配置');
    await click('[data-launch=presenter]');
    await waitFor("window.__audience?.document.querySelector('.show-screen')?.dataset.page==='1'", '真实观众窗口');
    await waitFor("document.querySelector('#showStage [role=status]')?.textContent.includes('第二屏')", '无第二屏手动移窗');
    await click('[data-show-action=next]');
    await waitFor(
      "window.__audience.document.querySelector('.show-screen').dataset.page==='4' && document.querySelector('#showStage .show-screen').dataset.page==='4'",
      '推进同步且跳过隐藏页',
    );
    await click('[data-show-action=pen]');
    const { x, y } = await evaluate(
      "(()=>{const b=document.querySelector('#showStage .show-screen>svg').getBoundingClientRect();return {x:b.x+b.width*.2,y:b.y+b.height*.4}})()",
    );
    await request('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, x, y, clickCount: 1 });
    for (let i = 1; i <= 12; i++)
      await request('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 1, x: x + i * 14, y: y + 30 * Math.sin(i / 4) });
    await request('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, x: x + 175, y, clickCount: 1 });
    await waitFor("!!window.__audience.document.querySelector('.show-screen>svg polyline')", '真实窗口同步笔迹');
    const shot = await request('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync('out/site-editor-browser/presenter.png', Buffer.from(shot.result.data, 'base64'));
    await evaluate('window.__audience.close()');
    await waitFor("document.querySelector('#showStage [role=status]')?.textContent.includes('关闭')", '关闭观众窗口');
    await click('[data-show-action=audience]');
    await waitFor("window.__audience?.document.querySelector('.show-screen')?.dataset.page==='4'", '重开保持进度');
    await click('[data-show-action=end]');
    await click('[data-show-action=keep]');
    await waitFor("!document.querySelector('#showStage')", '保留笔迹');
    await captureSaveAndReopen(context, 'ink-reopened.pptx');
    await click('#showTools');
    await waitFor("!!document.querySelector('#showSettings[open]')", '自定义放映');
    await changeValue(context, '#showSettings [name=name]', 'Review');
    await changeValue(context, '#showSettings [name=pages]', '4,1,4');
    await click('[data-launch=add]');
    await click('[data-launch=save]');
    const saved = await captureSaveAndReopen(context, 'site-custom-show.pptx', true);
    writeFileSync('out/site-editor-browser/site-custom-show.pptx', saved);
    await click('#showTools');
    await waitFor(
      "document.querySelector('#showSettings [name=range]')?.value==='0' && document.querySelector('#showSettings [name=pages]').value==='4,1,4'",
      '自定义放映重开',
    );
    await click('[data-launch=cancel]');
  } finally {
    await evaluate('window.open=window.__windowOpen;window.__audience?.close();delete window.__audience;delete window.__windowOpen');
  }
}
