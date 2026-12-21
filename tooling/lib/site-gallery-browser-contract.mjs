import { openFixture, selectPaneObject, changeValue, captureSaveAndReopen } from './site-editor-browser-helpers.mjs';
import { writeFileSync } from 'node:fs';

export async function galleryBrowserContract(context) {
  const { request, click, waitFor, evaluate } = context;
  await openFixture(context, '/fixtures/sample-editor-bullets.pptx', 'gallery-input.pptx');
  await selectPaneObject(context, '项目符号编辑');
  const root = '#animationGallery';
  const field = (name) => root + ' [name="' + name + '"]';
  await click('#openGallery');
  await waitFor("document.querySelector('#animationGallery [name=effect]')?.options.length===96", '动画库加载');
  await changeValue(context, field('effect'), 'flyIn');
  await changeValue(context, field('option'), 'topRight');
  await changeValue(context, field('duration'), '730');
  await click(root + ' .primary');
  await waitFor("document.querySelector('#animationGallery ol')?.textContent.includes('730 ms')", '时间轴添加');
  await changeValue(context, field('effect'), 'motion');
  await waitFor("document.querySelector('#animationGallery aside')?.hidden===false", '运动路径工具');
  await evaluate(`[...document.querySelectorAll('#animationGallery aside button')].find(n=>n.textContent==='绘制曲线').click()`);
  const { x, y } = await evaluate(
    `(()=>{const b=document.querySelector('#animationGallery aside svg').getBoundingClientRect();return{x:b.x+b.width*.76,y:b.y+b.height*.68}})()`,
  );
  for (const type of ['mousePressed', 'mouseReleased'])
    await request('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await waitFor('!!document.querySelector(\'#animationGallery [data-control="1"]\')', '路径控制点');
  await click(root + ' .primary');
  await waitFor("document.querySelectorAll('#animationGallery li').length===2", '路径加入时间轴');
  const screenshot = await request('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync('out/site-editor-browser/animation-gallery.png', Buffer.from(screenshot.result.data, 'base64'));
  await click(root + ' li:last-child button:nth-child(2)');
  await waitFor("document.querySelector('#animationGallery li')?.textContent.includes('运动路径')", '动画重排');
  await click(root + ' footer button:last-child');
  await click('#undo');
  await click('#redo');
  await captureSaveAndReopen(context, 'gallery-reopened.pptx');
  await click('#openGallery');
  await waitFor(
    "document.querySelectorAll('#animationGallery li').length===2 && document.querySelector('#animationGallery li').textContent.includes('运动路径')",
    '重开后保留动画和顺序',
  );
  await click(root + ' footer button:last-child');
}
