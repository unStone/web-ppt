import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { openFixture, captureSaveAndReopen } from './site-editor-browser-helpers.mjs';
export async function runMergeContract(context) {
  const { waitFor, evaluate, request, click } = context;
  await openFixture(context, '/fixtures/merge/operands.pptx', 'operands.pptx');
  await waitFor("document.querySelectorAll('#canvasMount [data-edit-id]').length>=2", '合并形状输入');
  const boxes = await evaluate(
    `Array.from(document.querySelectorAll('#canvasMount [data-edit-id]'),node=>{const b=node.getBoundingClientRect();return {x:b.left+b.width*.3,y:b.top+b.height*.5}}).slice(0,2)`,
  );
  for (const [i, point] of boxes.entries()) {
    for (const type of ['mousePressed', 'mouseReleased'])
      await request('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1, modifiers: i ? 8 : 0 });
  }
  await waitFor("document.querySelector('#mergeInspector select').options.length===2", '合并首选对象');
  await click('#objectTaskTab');
  assert.ok(await evaluate("document.querySelector('#mergePrimary').selectedOptions[0].textContent.includes('Primary')"));
  const shot = await request('Page.captureScreenshot', { format: 'png' });
  writeFileSync('out/site-editor-browser/merge.png', Buffer.from(shot.result.data, 'base64'));
  await click('#mergeInspector [data-merge=subtract]');
  await waitFor("document.querySelectorAll('[data-pane-element]').length===1", '剪除后对象树');
  assert(await evaluate("document.querySelector('#canvasMount').textContent.includes('Primary')"));
  await click('#undo');
  await waitFor("document.querySelectorAll('[data-pane-element]').length===2", '撤销剪除');
  await click('#redo');
  await waitFor("document.querySelectorAll('[data-pane-element]').length===1", '重做剪除');
  await captureSaveAndReopen(context, 'merged.pptx');
  await waitFor("document.querySelectorAll('[data-pane-element]').length===1", '合并保存重开');
}
