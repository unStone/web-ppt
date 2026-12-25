import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import ts from '@typescript/typescript6';
import { installDomEnv } from './lib/dom-env.mjs';

const { window, dom } = installDomEnv();
for (const name of ['Event', 'CustomEvent', 'HTMLInputElement', 'HTMLTextAreaElement', 'SVGElement', 'AbortController', 'DOMException']) {
  if (window[name]) Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
}
document.documentElement.lang = 'zh-CN';

let fullscreenCalls = 0;
window.HTMLElement.prototype.requestFullscreen = function () {
  fullscreenCalls++;
  return Promise.resolve();
};
window.HTMLElement.prototype.scrollIntoView = function () {};

const root = resolve('.');
const out = resolve(root, 'out/site-views');
mkdirSync(out, { recursive: true });
const paths = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile).config.compilerOptions.paths;
const alias = Object.fromEntries(Object.entries(paths).map(([name, [target]]) => [name, resolve(root, target)]));
const bundleFile = resolve(out, 'views-bundle.mjs');

await build({
  stdin: {
    contents: `
      export { createPptxFromTemplate } from '@web-ppt/edit-core/templates';
      export { openEditor } from '@web-ppt/editor';
      export { querySlideNotes } from '@web-ppt/edit-core';
      export {
        projectOutline,
        createOutlineView,
        commitOutlineParagraphText,
        adjustOutlineParagraphLevel,
        addOutlineSlideAfter,
      } from './packages/site/src/editor-outline-view';
      export { createNotesView } from './packages/site/src/editor-notes-view';
      export { createReadingView } from './packages/site/src/editor-reading-view';
      export { createEditorViewSwitcher } from './packages/site/src/editor-view-switcher';
    `,
    resolveDir: root,
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: bundleFile,
  alias,
  logLevel: 'error',
});

const { createPptxFromTemplate, openEditor, querySlideNotes, projectOutline, createEditorViewSwitcher } = await import(
  pathToFileURL(bundleFile).href
);

function dispatchKey(target, key, init = {}) {
  const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const seedSession = await openEditor(createPptxFromTemplate('aurora'));
const contentLayoutId = seedSession.editor.doc.layoutOrder[1] ?? seedSession.editor.doc.layoutOrder[0];
seedSession.editor.exec({
  type: 'AddSlide',
  layoutId: contentLayoutId,
  at: { after: seedSession.editor.doc.slideOrder[0] },
});
const savedBytes = await seedSession.editor.save();
seedSession.dispose();

const session = await openEditor(savedBytes);
const { editor } = session;

assert.equal(editor.doc.slideOrder.length, 2, '测试文稿应包含 2 页（标题页 + 标题和内容页）');
const firstSlideId = editor.doc.slideOrder[0];
const secondSlideId = editor.doc.slideOrder[1];

const workspace = document.createElement('div');
const normalViewport = document.createElement('div');
normalViewport.id = 'canvasViewport';
const fakeCanvas = document.createElement('div');
fakeCanvas.tabIndex = -1;
normalViewport.append(fakeCanvas);
workspace.append(normalViewport);
document.body.append(workspace);

let activeSession = session;
let currentSlideId = firstSlideId;
let writable = true;
const shownSlides = [];
const modeTransitions = [];
const errors = [];

const fakeView = {
  get slideId() {
    return currentSlideId;
  },
  element: fakeCanvas,
};

const switcher = createEditorViewSwitcher({
  normalElement: normalViewport,
  snapshot: () => ({
    session: activeSession,
    view: activeSession ? fakeView : null,
    writable,
    slideId: currentSlideId,
  }),
  showSlide(id) {
    currentSlideId = id;
    shownSlides.push(id);
    switcher.sync();
  },
  onModeChange(next, prev) {
    modeTransitions.push([prev, next]);
  },
  onError(error) {
    errors.push(error);
  },
});

const unsubscribe = editor.subscribe(() => switcher.sync());

try {
  // 1. 初始状态与选区/滚动保存准备
  assert.equal(switcher.mode, 'normal');
  assert.equal(normalViewport.hidden, false);
  const initialOutline = projectOutline(editor.doc);
  assert.equal(initialOutline.length, editor.doc.slideOrder.length);
  const slide0 = initialOutline[0];
  assert.ok(slide0.title, '第 1 页应识别出标题元素');
  assert.ok(slide0.body.length >= 1, '第 1 页应识别出正文段落');

  normalViewport.scrollLeft = 42;
  normalViewport.scrollTop = 96;
  editor.select({ kind: 'elements', ids: [slide0.title.elementId], enteredGroup: null });

  // 2. 切入大纲视图：验证互斥显隐、编辑标题 + 撤销、Tab/Shift+Tab 调级 + 撤销、Enter 新建段落与新建页 + 撤销
  switcher.setMode('outline');
  assert.equal(switcher.mode, 'outline');
  assert.equal(normalViewport.hidden, true);
  const hostEl = workspace.querySelector('[data-editor-view-host]');
  assert.ok(hostEl && !hostEl.hidden, '大纲视图应挂载在独占容器并可见');

  const titleInput = hostEl.querySelector(`input[data-outline-role="title"][data-slide-id="${firstSlideId}"]`);
  assert.ok(titleInput, '应渲染第 1 页标题输入框');
  const originalTitle = titleInput.value;
  titleInput.focus();
  titleInput.value = '2026 年度规划总览';
  titleInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(projectOutline(editor.doc)[0].title.text, '2026 年度规划总览', '标题编辑应通过 EditText 写入模型');

  // 撤销标题修改并同步
  assert.ok(editor.undo());
  assert.equal(projectOutline(editor.doc)[0].title.text, originalTitle, '撤销后标题应恢复原值');
  assert.equal(hostEl.querySelector(`input[data-outline-role="title"][data-slide-id="${firstSlideId}"]`).value, originalTitle);
  assert.ok(editor.redo());
  assert.equal(projectOutline(editor.doc)[0].title.text, '2026 年度规划总览');

  // 正文段落 Tab 降级 / Shift+Tab 升级 + 撤销
  const firstBodyItem = projectOutline(editor.doc)[0].body[0];
  const initialLevel = firstBodyItem.level;
  const bodySelector = `input[data-outline-role="body"][data-element-id="${firstBodyItem.elementId}"][data-paragraph-index="${firstBodyItem.paragraphIndex}"]`;
  const bodyInput = hostEl.querySelector(bodySelector);
  assert.ok(bodyInput, '应渲染正文段落输入框');
  bodyInput.focus();
  dispatchKey(bodyInput, 'Tab');
  assert.equal(projectOutline(editor.doc)[0].body[0].level, initialLevel + 1, 'Tab 应通过 SetParaProps 将段落降级 +1');
  assert.equal(hostEl.querySelector(bodySelector).dataset.level, String(initialLevel + 1));

  const bodyAfterDemote = hostEl.querySelector(bodySelector);
  dispatchKey(bodyAfterDemote, 'Tab', { shiftKey: true });
  assert.equal(projectOutline(editor.doc)[0].body[0].level, initialLevel, 'Shift+Tab 应将段落升级回原级别');

  // 撤销恢复到降级态，再撤销恢复到初始态
  assert.ok(editor.undo());
  assert.equal(projectOutline(editor.doc)[0].body[0].level, initialLevel + 1);
  assert.ok(editor.undo());
  assert.equal(projectOutline(editor.doc)[0].body[0].level, initialLevel);

  // 正文按 Enter 新增段落 + 撤销
  const bodyCountBefore = projectOutline(editor.doc)[0].body.length;
  const bodyInputForSplit = hostEl.querySelector(bodySelector);
  bodyInputForSplit.focus();
  dispatchKey(bodyInputForSplit, 'Enter');
  assert.equal(projectOutline(editor.doc)[0].body.length, bodyCountBefore + 1, '正文按 Enter 应拆分新增段落');
  assert.ok(editor.undo());
  assert.equal(projectOutline(editor.doc)[0].body.length, bodyCountBefore, '撤销后新增段落应回退');

  // 标题按 Enter 快捷新建幻灯片 + 撤销
  const slideCountBefore = editor.doc.slideOrder.length;
  const titleForEnter = hostEl.querySelector(`input[data-outline-role="title"][data-slide-id="${firstSlideId}"]`);
  titleForEnter.focus();
  dispatchKey(titleForEnter, 'Enter');
  assert.equal(editor.doc.slideOrder.length, slideCountBefore + 1, '标题按 Enter 应经 AddSlide 新建页');
  const createdSlideId = editor.doc.slideOrder[1];
  assert.equal(currentSlideId, createdSlideId, '新建页后应切换到新页');
  assert.ok(editor.undo());
  assert.equal(editor.doc.slideOrder.length, slideCountBefore, '撤销后新建页应被移除');
  currentSlideId = firstSlideId;
  switcher.sync();

  // 点击页码按钮切页
  const slide2Btn = hostEl.querySelector(`button[data-outline-select-slide="${secondSlideId}"]`);
  assert.ok(slide2Btn, '应渲染第 2 页页码切换按钮');
  slide2Btn.click();
  assert.equal(currentSlideId, secondSlideId);

  // 只读态守卫
  writable = false;
  switcher.sync();
  const readonlyTitle = hostEl.querySelector(`input[data-outline-role="title"][data-slide-id="${firstSlideId}"]`);
  assert.equal(readonlyTitle.readOnly, true, '只读态下标题输入框必须为 readOnly');
  assert.equal(hostEl.querySelector('[data-outline-add-slide]').disabled, true, '只读态下新建页按钮必须禁用');
  readonlyTitle.value = '不应写入';
  readonlyTitle.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(projectOutline(editor.doc)[0].title.text, '2026 年度规划总览', '只读态修改绝不能写入模型');
  writable = true;
  currentSlideId = firstSlideId;
  switcher.sync();

  // 锁定元素守卫：锁定后大纲输入框只读，撤销锁定后恢复可编辑
  editor.exec({ type: 'SetLocked', id: slide0.title.elementId, locked: true });
  assert.equal(
    hostEl.querySelector(`input[data-outline-role="title"][data-slide-id="${firstSlideId}"]`).readOnly,
    true,
    '锁定元素在大纲中应为只读',
  );
  assert.ok(editor.undo());
  assert.equal(
    hostEl.querySelector(`input[data-outline-role="title"][data-slide-id="${firstSlideId}"]`).readOnly,
    false,
    '撤销锁定后大纲输入框应恢复可编辑',
  );

  // 测试切出大纲前自动 flush 未失焦输入
  const titleBeforeLeave = hostEl.querySelector(`input[data-outline-role="title"][data-slide-id="${firstSlideId}"]`);
  titleBeforeLeave.focus();
  titleBeforeLeave.value = '切视图自动提交标题';

  // 3. 切入备注页视图：验证切出大纲自动提交、SVG 预览、备注编辑 + 撤销 + 切页自动保存
  switcher.setMode('notes');
  assert.equal(switcher.mode, 'notes');
  assert.equal(projectOutline(editor.doc)[0].title.text, '切视图自动提交标题', '切出大纲前应自动 flush 未提交标题');

  const notesPreview = hostEl.querySelector('[data-notes-preview]');
  assert.ok(notesPreview.querySelector('svg'), '备注页上半区应渲染当前页 SVG 预览');
  const notesTextarea = hostEl.querySelector('[data-notes-editor]');
  assert.ok(notesTextarea, '备注页下半区应渲染备注编辑器');
  assert.equal(notesTextarea.readOnly, false);

  // 编辑第 1 页备注并验证脏态与 Ctrl+Enter 提交
  notesTextarea.value = '开场介绍背景与年度目标';
  notesTextarea.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(hostEl.querySelector('[data-notes-status]').dataset.tone, 'dirty');
  dispatchKey(notesTextarea, 'Enter', { ctrlKey: true });
  assert.equal(querySlideNotes(editor.doc, [firstSlideId]).value, '开场介绍背景与年度目标', 'Ctrl+Enter 应通过 SetNotes 写入');
  assert.equal(hostEl.querySelector('[data-notes-status]').dataset.tone, 'normal');

  // 撤销备注并同步
  assert.ok(editor.undo());
  assert.equal(querySlideNotes(editor.doc, [firstSlideId]).value, '');
  assert.equal(notesTextarea.value, '', '外部撤销后备注框应同步清空');

  // 再次输入不点保存，直接点「下一页」验证自动 flush 且不丢字
  notesTextarea.value = '切页前自动落盘的备注';
  notesTextarea.dispatchEvent(new window.Event('input', { bubbles: true }));
  hostEl.querySelector('[data-notes-next]').click();
  assert.equal(currentSlideId, secondSlideId, '点击下一页应切换到第 2 页');
  assert.equal(querySlideNotes(editor.doc, [firstSlideId]).value, '切页前自动落盘的备注', '切页前应自动保存上一页备注');
  assert.equal(hostEl.querySelector('[data-notes-page]').textContent, `2 / ${editor.doc.slideOrder.length}`);

  // 切换语言验证中英切换洁净
  switcher.setLang('en');
  assert.equal(hostEl.querySelector('[data-notes-save]').textContent, 'Save Notes');
  switcher.setLang('zh');
  assert.equal(hostEl.querySelector('[data-notes-save]').textContent, '保存备注');

  // 4. 切入阅读视图：验证不触发全屏、翻页、Esc 返回原编辑页与监听器彻底释放
  currentSlideId = firstSlideId;
  switcher.sync();
  switcher.setMode('reading');
  assert.equal(switcher.mode, 'reading');
  assert.equal(fullscreenCalls, 0, '阅读视图绝不能劫持浏览器全屏');
  const readingPage = hostEl.querySelector('[data-reading-page]');
  assert.equal(readingPage.textContent, `1 / ${editor.doc.slideOrder.length}`);

  // 键盘向后翻页与向前翻页
  dispatchKey(document, 'ArrowRight');
  assert.equal(readingPage.textContent, `2 / ${editor.doc.slideOrder.length}`, 'ArrowRight 应推进到第 2 页');
  dispatchKey(document, 'ArrowLeft');
  assert.equal(readingPage.textContent, `1 / ${editor.doc.slideOrder.length}`, 'ArrowLeft 应返回第 1 页');
  hostEl.querySelector('[data-reading-next]').click();
  assert.equal(readingPage.textContent, `2 / ${editor.doc.slideOrder.length}`, '点击下一页按钮应翻页');

  // 触屏手势滑动翻页（向右滑回第 1 页，向左滑到第 2 页）
  const readingCanvas = hostEl.querySelector('.wpt-reading-canvas');
  readingCanvas.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 60, clientY: 120, bubbles: true }));
  readingCanvas.dispatchEvent(new window.MouseEvent('pointerup', { clientX: 180, clientY: 124, bubbles: true }));
  assert.equal(readingPage.textContent, `1 / ${editor.doc.slideOrder.length}`, '触屏右滑应返回上一页');
  readingCanvas.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 200, clientY: 120, bubbles: true }));
  readingCanvas.dispatchEvent(new window.MouseEvent('pointerup', { clientX: 80, clientY: 118, bubbles: true }));
  assert.equal(readingPage.textContent, `2 / ${editor.doc.slideOrder.length}`, '触屏左滑应进入下一页');

  // Esc 退出阅读视图，自动回到进入前的原编辑页、恢复滚动与选区
  dispatchKey(document, 'Escape');
  assert.equal(switcher.mode, 'normal', 'Escape 应退出阅读视图并回到普通视图');
  assert.equal(normalViewport.hidden, false);
  assert.equal(hostEl.hidden, true);
  assert.equal(hostEl.childElementCount, 0, '退出阅读视图后容器应清空无残留 DOM');
  assert.equal(currentSlideId, firstSlideId, '退出阅读视图应返回原编辑页');
  assert.equal(normalViewport.scrollLeft, 42, '切回普通视图应恢复水平滚动位置');
  assert.equal(normalViewport.scrollTop, 96, '切回普通视图应恢复垂直滚动位置');
  assert.deepEqual(editor.selection, { kind: 'elements', ids: [slide0.title.elementId], enteredGroup: null }, '切回普通视图应恢复选区');

  // 退出后再次按键盘键，验证阅读视图监听已彻底卸载无幽灵回调
  const transitionCountAfterExit = modeTransitions.length;
  dispatchKey(document, 'ArrowRight');
  dispatchKey(document, 'Escape');
  assert.equal(modeTransitions.length, transitionCountAfterExit, '退出阅读视图后键盘监听不得残留');

  // 5. 文稿切换 reset() 与无文稿防御、最终 destroy() 无泄漏
  switcher.setMode('notes');
  const notesBeforeReset = hostEl.querySelector('[data-notes-editor]');
  notesBeforeReset.value = '换稿前未提交草稿不应写入';
  notesBeforeReset.dispatchEvent(new window.Event('input', { bubbles: true }));
  switcher.reset();
  assert.equal(switcher.mode, 'normal');
  assert.equal(normalViewport.hidden, false);
  assert.equal(querySlideNotes(editor.doc, [firstSlideId]).value, '切页前自动落盘的备注', 'reset 不应把旧草稿强行写回');

  activeSession = null;
  switcher.setMode('outline');
  assert.equal(switcher.mode, 'normal', '无文稿时不应切入非普通视图');

  activeSession = session;
  switcher.setMode('outline');
  switcher.destroy();
  assert.equal(switcher.mode, 'normal');
  assert.equal(normalViewport.hidden, false);
  assert.equal(workspace.querySelector('[data-editor-view-host]'), null, 'destroy 应彻底移除自建宿主容器');
  assert.equal(errors.length, 0, `全程不应产生未处理错误：${errors.map(String).join('; ')}`);

  console.log('018 大纲、备注页、阅读视图与四视图切换器测试全部通过');
} finally {
  unsubscribe();
  switcher.destroy();
  session.dispose();
  dom.window.close();
}
