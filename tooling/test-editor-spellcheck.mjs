/** 拼写检查根因修复测试：insertReplacementText 与 getTargetRanges() 选区映射、跨 run、空替换、边界与撤销恢复。 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installDomEnv } from './lib/dom-env.mjs';
import { bundleBrowser } from './lib/bundle-browser.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/editor-spellcheck');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const dom = installDomEnv();

const shapeText = (element) => element.text?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join('')).join('\n') ?? '';

function selectOffsets(window, marker, from, to = from) {
  const text = marker.firstChild;
  if (!text || from > (text.textContent?.length ?? 0) || to > (text.textContent?.length ?? 0)) {
    throw new Error(`测试选区越界：${from}..${to}/${text?.textContent ?? '<empty>'}`);
  }
  const range = window.document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

/** 构造带 getTargetRanges() 与可选 dataTransfer 的 insertReplacementText beforeinput 事件。 */
function makeReplacementEvent(window, { data = null, transferText, targetRange }) {
  const event = new window.InputEvent('beforeinput', {
    bubbles: true,
    composed: true,
    cancelable: true,
    inputType: 'insertReplacementText',
    data,
  });
  Object.defineProperty(event, 'getTargetRanges', {
    value: () => (targetRange ? [targetRange] : []),
  });
  if (transferText !== undefined) {
    Object.defineProperty(event, 'dataTransfer', {
      value: {
        getData: (type) => (type === 'text/plain' ? transferText : ''),
      },
    });
  }
  return event;
}

try {
  const entry = join(out, 'entry.mjs');
  writeFileSync(
    entry,
    `export * as editor from ${JSON.stringify(join(root, 'packages/editor/src/index.ts'))};
export * as plan from ${JSON.stringify(join(root, 'packages/editor/src/text-input-plan.ts'))};`,
  );
  const { editor: lib, plan: planMod } = await bundleBrowser({ root, entry, output: join(out, 'bundle.mjs') });

  // 1. 纯函数 planTextInput 单元测试
  {
    const sampleBody = {
      anchor: 'top',
      wrap: true,
      insets: [0, 0, 0, 0],
      fontScale: 1,
      paragraphs: [
        {
          align: 'left',
          lvl: 0,
          marL: 0,
          indent: 0,
          bullet: null,
          lineHeight: 1.2,
          spaceBefore: 0,
          spaceAfter: 0,
          runs: [{ text: 'helo world', size: 18, b: false, i: false, u: false, strike: false, fonts: ['Arial'], color: '#000000' }],
        },
      ],
    };
    const p1 = planMod.planTextInput(
      sampleBody,
      { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 } },
      'insertReplacementText',
      'hello',
    );
    assert.deepEqual(p1, {
      type: 'edit',
      ops: [{ type: 'replace', from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 }, text: 'hello' }],
      nextIndex: 5,
      insertedFrom: null,
      label: '拼写替换',
    });

    // 倒置选区（from > to）归一化
    const pReversed = planMod.planTextInput(
      sampleBody,
      { from: { p: 0, r: 0, off: 4 }, to: { p: 0, r: 0, off: 0 } },
      'insertReplacementText',
      'hello',
    );
    assert.deepEqual(pReversed?.ops, [{ type: 'replace', from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 }, text: 'hello' }]);

    // 空替换（删除错词）
    const pEmpty = planMod.planTextInput(
      sampleBody,
      { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 } },
      'insertReplacementText',
      '',
    );
    assert.equal(pEmpty?.nextIndex, 0);
    assert.equal(pEmpty?.ops[0].text, '');

    // null data 或含换行安全拒绝（不抛错）
    assert.equal(
      planMod.planTextInput(sampleBody, { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 } }, 'insertReplacementText', null),
      null,
    );
    assert.equal(
      planMod.planTextInput(sampleBody, { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 } }, 'insertReplacementText', 'a\nb'),
      null,
    );
  }

  // 2. 端到端 DOM 编辑器测试（默认 spellcheck 仍为 false；启用后全路径通过 EditText 同步）
  const bytes = new Uint8Array(readFileSync(join(root, 'fixtures/sample-edit-basic.pptx')));
  const session = await lib.openEditor(bytes, { idPrefix: 'spell-' });
  const record = Object.values(session.editor.doc.elements).find(
    (candidate) => candidate.src.kind === 'shape' && shapeText(candidate.src) === '可编辑',
  );
  assert.ok(record, '应找到可编辑文本形状');

  // 预置英文错词文本：helo wrld!
  session.editor.exec({
    type: 'EditText',
    id: record.id,
    ops: [{ type: 'replace', from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 3 }, text: 'helo wrld!' }],
  });
  const baseUndo = session.editor.history.undoCount;

  const container = document.createElement('div');
  document.body.append(container);
  const view = session.mount(container, { mode: 'edit' });
  const partition = container.querySelector(`[data-edit-id="${record.id}"]`);
  partition.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, composed: true }));

  let editable = container.querySelector(`[data-ppt-text-editor="${record.id}"]`);
  assert.ok(editable, '应进入文字编辑覆盖层');
  assert.equal(editable.spellcheck, false, '默认仍保持 spellcheck=false，不破坏历史快照与默认行为');
  editable.spellcheck = true;

  const domText = () =>
    [...container.querySelectorAll(`[data-ppt-text-editor="${record.id}"] [data-r]`)]
      .map((run) => (run.localName === 'svg' ? '\uFFFC' : (run.textContent ?? '')))
      .join('');

  // 2a) 单行纠错：光标停在末尾，但 getTargetRanges() 指向开头的 "helo"（模拟右键菜单纠错）
  {
    const marker = editable.querySelector('[data-r="0.0"]');
    selectOffsets(dom.window, marker, 10, 10);
    const targetRange = {
      startContainer: marker.firstChild,
      startOffset: 0,
      endContainer: marker.firstChild,
      endOffset: 4,
      collapsed: false,
    };
    const ev = makeReplacementEvent(dom.window, { data: 'hello', targetRange });
    editable.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, 'insertReplacementText 应被拦截走模型提交');
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello wrld!');
    assert.equal(domText(), 'hello wrld!');
    assert.equal(session.editor.history.undoCount, baseUndo + 1, '应产生 1 个独立撤销单元');
  }

  // 2b) Chromium/WebKit dataTransfer 路径：data 为 null，通过 dataTransfer.getData('text/plain') 替换 "wrld" -> "world"
  {
    editable = container.querySelector(`[data-ppt-text-editor="${record.id}"]`);
    const marker = editable.querySelector('[data-r="0.0"]');
    selectOffsets(dom.window, marker, 0, 0);
    const targetRange = {
      startContainer: marker.firstChild,
      startOffset: 6,
      endContainer: marker.firstChild,
      endOffset: 10,
      collapsed: false,
    };
    const ev = makeReplacementEvent(dom.window, { data: null, transferText: 'world', targetRange });
    editable.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello world!');
    assert.equal(domText(), 'hello world!');
    assert.equal(session.editor.history.undoCount, baseUndo + 2);
  }

  // 2c) 跨 run 替换：把 "wor" 设为粗体拆成多个 run，再用 getTargetRanges() 跨两个 [data-r] 替换为 "planet"
  {
    session.editor.exec({
      type: 'SetRunProps',
      id: record.id,
      range: { from: { p: 0, r: 0, off: 6 }, to: { p: 0, r: 0, off: 9 } },
      props: { b: true },
    });
    editable = container.querySelector(`[data-ppt-text-editor="${record.id}"]`);
    const runs = [...editable.querySelectorAll('[data-r]')];
    assert.ok(runs.length >= 3, `应已拆为至少 3 个 run，实际 ${runs.length}`);
    // run[1] 是 "wor"，run[2] 是 "ld!"；目标范围从 run[1] 偏移 0 到 run[2] 偏移 2（即 "world"）
    const targetRange = {
      startContainer: runs[1].firstChild,
      startOffset: 0,
      endContainer: runs[2].firstChild,
      endOffset: 2,
      collapsed: false,
    };
    const ev = makeReplacementEvent(dom.window, { data: 'planet', targetRange });
    editable.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello planet!');
    assert.equal(domText(), 'hello planet!');
  }

  // 2d) 空替换（删除边界标点 "!"）
  {
    editable = container.querySelector(`[data-ppt-text-editor="${record.id}"]`);
    const runs = [...editable.querySelectorAll('[data-r]')];
    const lastRun = runs.at(-1);
    const len = lastRun.firstChild.textContent.length;
    const targetRange = {
      startContainer: lastRun.firstChild,
      startOffset: len - 1,
      endContainer: lastRun.firstChild,
      endOffset: len,
      collapsed: false,
    };
    const ev = makeReplacementEvent(dom.window, { data: '', targetRange });
    editable.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello planet');
    assert.equal(domText(), 'hello planet');
  }

  // 2e) 无 getTargetRanges() 时回退当前选区（行首边界替换 "hello" -> "hi"）
  {
    editable = container.querySelector(`[data-ppt-text-editor="${record.id}"]`);
    const firstRun = editable.querySelector('[data-r="0.0"]');
    selectOffsets(dom.window, firstRun, 0, 5);
    const ev = makeReplacementEvent(dom.window, { data: 'hi', targetRange: undefined });
    editable.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hi planet');
    assert.equal(domText(), 'hi planet');
  }

  // 2f) 越界 / 外部节点 StaticRange：安全拦截，不篡改 DOM 也不误改模型
  {
    editable = container.querySelector(`[data-ppt-text-editor="${record.id}"]`);
    const outside = document.createElement('span');
    outside.textContent = 'outside';
    document.body.append(outside);
    const before = shapeText(session.editor.effectiveElement(record.id));
    const ev = makeReplacementEvent(dom.window, {
      data: 'BAD',
      targetRange: {
        startContainer: outside.firstChild,
        startOffset: 0,
        endContainer: outside.firstChild,
        endOffset: 3,
        collapsed: false,
      },
    });
    editable.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, '外部非法范围应被拦截避免篡改');
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), before, '外部范围不应修改模型');
    assert.equal(domText(), before, '外部范围不应修改 DOM');
    outside.remove();
  }

  // 2g) 多步撤销与重做恢复（DOM 与模型始终一致）
  {
    assert.ok(session.editor.undo());
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello planet');
    assert.equal(domText(), 'hello planet');

    assert.ok(session.editor.undo());
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello planet!');
    assert.equal(domText(), 'hello planet!');

    assert.ok(session.editor.undo());
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello world!');
    assert.equal(domText(), 'hello world!');

    assert.ok(session.editor.redo());
    assert.equal(shapeText(session.editor.effectiveElement(record.id)), 'hello planet!');
    assert.equal(domText(), 'hello planet!');
  }

  view.destroy();
  container.remove();
  session.dispose();
  console.log('拼写检查 insertReplacementText 测试通过（单行/dataTransfer/跨 run/空替换/边界越界/撤销恢复）');
} finally {
  dom.window.close();
}
