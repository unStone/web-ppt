/** 002 新建图表弹窗 + 保存计划按需接线 + 003 趋势线/误差线/数据表设计控件回归测试。 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { installDomEnv } from './lib/dom-env.mjs';
import { bundleBrowser } from './lib/bundle-browser.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/site-chart-authoring');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const dom = installDomEnv();
dom.dom.reconfigure({ url: 'https://web-ppt.test/editor.html' });
globalThis.location = dom.window.location;
globalThis.history = dom.window.history;
globalThis.Option = dom.window.Option;
globalThis.HTMLInputElement = dom.window.HTMLInputElement;
globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
globalThis.HTMLSelectElement = dom.window.HTMLSelectElement;
globalThis.HTMLAnchorElement = dom.window.HTMLAnchorElement;
document.documentElement.lang = 'zh-CN';
document.head.innerHTML =
  '<title>在线 PPT 编辑器 · Web-PPT</title><meta name="description" content="test" /><link rel="canonical" href="https://web-ppt.test/editor.html" />';

try {
  // 1. 静态边界断言：editor-chart-picker.ts 绝不静态导入 chart-authoring 实现（仅允许 import type + 动态 import）
  const pickerSource = readFileSync(join(root, 'packages/site/src/editor-chart-picker.ts'), 'utf8');
  assert.ok(
    !/^\s*import\s+(?!type\b)[^;]*['"]@web-ppt\/edit-core\/chart-authoring['"]/m.test(pickerSource),
    'editor-chart-picker.ts 不能静态导入 @web-ppt/edit-core/chart-authoring',
  );
  assert.ok(
    pickerSource.includes("import('@web-ppt/edit-core/chart-authoring')"),
    'editor-chart-picker.ts 必须按需动态加载 @web-ppt/edit-core/chart-authoring',
  );

  // 2. 打包待测模块（全部走源码 alias，避免读旧 dist）
  const entry = join(out, 'entry.mjs');
  writeFileSync(
    entry,
    `export * as core from ${JSON.stringify(join(root, 'packages/core/src/index.ts'))};
export * as authoring from ${JSON.stringify(join(root, 'packages/edit-core/src/chart-authoring/index.ts'))};
export * as chartDesign from ${JSON.stringify(join(root, 'packages/edit-core/src/chart-design/index.ts'))};
export * as editorChart from ${JSON.stringify(join(root, 'packages/editor/src/chart/index.ts'))};
export * as editor from ${JSON.stringify(join(root, 'packages/editor/src/index.ts'))};
export * as picker from ${JSON.stringify(join(root, 'packages/site/src/editor-chart-picker.ts'))};
export * as designUi from ${JSON.stringify(join(root, 'packages/site/src/editor-chart-design.ts'))};
export * as fileSave from ${JSON.stringify(join(root, 'packages/site/src/editor-file-save.ts'))};`,
  );
  const mod = await bundleBrowser({ root, entry, output: join(out, 'bundle.mjs') });
  const { core, authoring, chartDesign, editorChart, editor, picker, designUi, fileSave } = mod;

  const sampleBytes = new Uint8Array(readFileSync(join(root, 'fixtures/sample-chart-data.pptx')));

  // 3. 确认 23 种图表类型 100% 覆盖
  const expectedKinds = [...authoring.CLASSIC_CHART_KINDS, ...authoring.CHARTEX_KINDS];
  assert.equal(expectedKinds.length, 23, '应为 16 经典 + 7 现代 = 23 种图表');
  assert.deepEqual([...picker.ALL_CHART_PICKER_KINDS].sort(), [...expectedKinds].sort(), '选择器目录必须精确覆盖全部 23 种图表');

  // 4. 普通文稿未插入图表时，ensureChartAuthoringSaveReady 返回 0（零额外操作）
  {
    const session = await editor.openEditor(sampleBytes, { idPrefix: 'zero-' });
    assert.equal(await fileSave.ensureChartAuthoringSaveReady(session.editor.doc), 0);
    session.dispose();
  }

  // 5. 全量 23 种图表通过 openChartPickerDialog 交互创建 + 保存计划 + 重开验证
  for (const kind of expectedKinds) {
    const session = await editor.openEditor(sampleBytes, { idPrefix: `pick-${kind}-` });
    const slideId = session.editor.doc.slideOrder[1] ?? session.editor.doc.slideOrder[0];
    let insertedEvent = null;
    const dialogPromise = picker.openChartPickerDialog({
      editor: session.editor,
      slideId,
      lang: 'zh-CN',
      initialKind: 'bar',
      onInserted: (id, chosen) => {
        insertedEvent = { id, chosen };
      },
    });
    // 等待按需 import 与 dialog 挂载
    await new Promise((r) => setTimeout(r, 15));
    const dialog = document.querySelector('#chartPicker');
    assert.ok(dialog, `${kind}: 弹窗应已挂载`);
    const kindButton = dialog.querySelector(`[data-chart-kind="${kind}"]`);
    assert.ok(kindButton, `${kind}: 类型按钮应存在`);
    kindButton.click();

    const titleInput = dialog.querySelector('input[name="title"]');
    titleInput.value = `测试-${kind}`;

    // 对 bar 验证增行 / 增系列交互
    if (kind === 'bar') {
      dialog.querySelector('[data-add-row]').click();
      dialog.querySelector('[data-add-series]').click();
    }

    dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    const insertedId = await dialogPromise;
    assert.ok(insertedId, `${kind}: 应返回新建元素 ID`);
    assert.deepEqual(insertedEvent, { id: insertedId, chosen: kind }, `${kind}: onInserted 回调应准确`);
    assert.equal(document.querySelector('#chartPicker'), null, `${kind}: 提交后应移除弹窗`);

    // 撤销与重做闭环
    assert.ok(session.editor.doc.elements[insertedId], `${kind}: 元素应已写入 EditDoc`);
    assert.ok(Object.keys(session.editor.doc.chartResources ?? {}).length >= 1, `${kind}: 应登记 chartResources`);
    assert.ok(session.editor.undo(), `${kind}: 应可撤销`);
    assert.equal(session.editor.doc.elements[insertedId], undefined, `${kind}: 撤销后元素移除`);
    assert.ok(session.editor.redo(), `${kind}: 应可重做`);
    assert.ok(session.editor.doc.elements[insertedId], `${kind}: 重做后元素恢复`);

    // 保存计划预检与 prepareFileSave 端到端产出合法 PPTX
    const plannedParts = await fileSave.ensureChartAuthoringSaveReady(session.editor.doc);
    const isModern = authoring.CHARTEX_KINDS.includes(kind);
    assert.equal(plannedParts, isModern ? 5 : 3, `${kind}: 保存计划部件数应正确（现代图 5、经典图 3）`);

    const prepared = await fileSave.prepareFileSave(session);
    try {
      const files = unzipSync(prepared.bytes);
      const chartParts = Object.keys(files).filter((p) => p.startsWith('ppt/charts/chart') && p.endsWith('.xml'));
      const xlsxParts = Object.keys(files).filter((p) => p.startsWith('ppt/embeddings/') && p.endsWith('.xlsx'));
      assert.ok(chartParts.length >= 1, `${kind}: 保存产物应含图表 XML`);
      assert.ok(xlsxParts.length >= 1, `${kind}: 保存产物应含内嵌工作簿`);
      const reopened = await core.parse(prepared.bytes, { edit: true, keepPackage: true, lazy: false });
      assert.equal(reopened.slides.length, session.editor.doc.slideOrder.length, `${kind}: 重开页数应一致`);
    } finally {
      prepared.release();
      session.dispose();
    }
  }

  // 6. 弹窗取消、AbortSignal 取消、头部语言插槽归还与 [hidden] 字段联动、非法数值 fast-fail
  {
    const langHome = document.createElement('header');
    const langControl = document.createElement('span');
    langControl.id = 'siteLanguage';
    langHome.append(langControl);
    document.body.append(langHome);

    const session = await editor.openEditor(sampleBytes, { idPrefix: 'cancel-' });
    const slideId = session.editor.doc.slideOrder[0];
    const ac = new AbortController();
    const p1 = picker.openChartPickerDialog({ editor: session.editor, slideId, signal: ac.signal, lang: 'en' });
    await new Promise((r) => setTimeout(r, 15));
    const d1 = document.querySelector('#chartPicker');
    assert.ok(d1, 'Abort 前弹窗已打开');
    assert.equal(document.querySelector('#chartPickerTitle').textContent, 'Insert Chart', '英文模式标题正确');
    // 头部必须保持左右两个直接子项，语言入口借入右侧动作组插槽且位于关闭按钮前
    const head = d1.querySelector('header');
    assert.equal(head.children.length, 2, '头部应仅含标题块与右侧动作组两项');
    const actions = head.querySelector('.chart-head-actions');
    assert.ok(actions?.querySelector('[data-lang-slot]')?.contains(langControl), '语言入口应借入独立插槽');
    assert.equal(actions?.lastElementChild?.hasAttribute('data-close'), true, '关闭按钮应紧靠最右侧');
    assert.ok(
      d1.querySelector('style')?.textContent?.includes('#chartPicker [hidden]{display:none!important}'),
      '样式必须保护 [hidden] 显隐',
    );
    assert.equal(d1.querySelector('[data-of-pie]').hidden, true, '默认柱形图应隐藏复合饼图次图形态');
    d1.querySelector('[data-chart-kind="ofPie"]').click();
    assert.equal(d1.querySelector('[data-of-pie]').hidden, false, '切到复合饼图应显示次图形态');
    assert.equal(d1.querySelector('[data-bar-dir]').hidden, true, '切到复合饼图应隐藏柱形方向');
    ac.abort();
    assert.equal(await p1, null, 'AbortSignal 取消返回 null');
    assert.equal(document.querySelector('#chartPicker'), null, 'Abort 后弹窗已清理');
    assert.equal(langControl.parentElement, langHome, '弹窗关闭后语言入口应归还原位');
    langHome.remove();

    // 非法输入不关闭弹窗并报错
    const p2 = picker.openChartPickerDialog({ editor: session.editor, slideId, lang: 'zh-CN' });
    await new Promise((r) => setTimeout(r, 15));
    const dialog = document.querySelector('#chartPicker');
    const firstCell = dialog.querySelector('[data-cell-row="0"][data-cell-series="0"]');
    firstCell.type = 'text';
    firstCell.value = 'not-a-number';
    dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    assert.ok(dialog.querySelector('output').textContent.includes('插入图表失败'), '非法数字应提示错误');
    assert.ok(document.querySelector('#chartPicker'), '非法提交时弹窗保持打开');
    dialog.querySelector('[data-cancel]').click();
    assert.equal(await p2, null, '点击取消返回 null');
    assert.equal(session.editor.history.undoCount, 0, '取消不应产生历史记录');
    session.dispose();
  }

  // 7. 003 趋势线 / 误差线 / 数据表 UI 控件端到端测试（读出、提交、回显、撤销、重做、重置）
  {
    const session = await editor.openEditor(sampleBytes, { idPrefix: 'design-' });
    const editableCharts = editorChart.listEditableCharts(session.editor.doc);
    assert.ok(editableCharts.length >= 1, '固件应包含可编辑图表');
    const chartId = editableCharts[0].id;
    const data = editorChart.queryChartData(session.editor.doc, chartId);
    const notices = [];
    const notice = (msg, tone) => notices.push({ msg, tone });

    const mount = document.createElement('div');
    document.body.append(mount);
    const form1 = designUi.chartDesignControls(chartDesign, session, data, true, () => true, notice);
    mount.append(form1);

    // 7a) 配置多项式趋势线 + 固定值误差线 + 数据表
    const setVal = (form, name, val) => {
      const el = form.querySelector(`[name="${name}"]`);
      assert.ok(el, `应存在控件 ${name}`);
      if (el.type === 'checkbox') el.checked = Boolean(val);
      else el.value = String(val);
      el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    };

    setVal(form1, 'trendlineMode', 'set');
    setVal(form1, 'trendlineSeries', '0');
    setVal(form1, 'trendlineType', 'poly');
    setVal(form1, 'trendlineOrder', '3');
    setVal(form1, 'trendlineForward', '1.5');
    setVal(form1, 'trendlineEquation', true);
    setVal(form1, 'trendlineRSquare', true);
    setVal(form1, 'trendlineName', '三次拟合');
    setVal(form1, 'trendlineColor', '#2255AA');

    setVal(form1, 'errorBarsMode', 'set');
    setVal(form1, 'errorBarsSeries', '0');
    setVal(form1, 'errorBarsValueType', 'fixedVal');
    setVal(form1, 'errorBarsValue', '4.5');
    setVal(form1, 'errorBarsAmount', 'plus');
    setVal(form1, 'errorBarsNoEndCap', true);
    setVal(form1, 'errorBarsColor', '#AA3322');

    setVal(form1, 'dataTableMode', 'show');
    setVal(form1, 'dataTableKeys', true);
    setVal(form1, 'dataTableHorizontalBorders', true);
    setVal(form1, 'dataTableVerticalBorders', false);
    setVal(form1, 'dataTableOutline', true);

    form1.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(notices.at(-1)?.tone, 'success', `应用分析元素应成功，实际：${JSON.stringify(notices.at(-1))}`);

    const savedDesign = chartDesign.queryChartDesign(session.editor.doc, chartId);
    assert.deepEqual(savedDesign.trendlines, [
      {
        series: 0,
        type: 'poly',
        order: 3,
        forward: 1.5,
        equation: true,
        rSquare: true,
        name: '三次拟合',
        color: '#2255AA',
      },
    ]);
    assert.deepEqual(savedDesign.errorBars, [
      {
        series: 0,
        direction: 'y',
        amount: 'plus',
        valueType: 'fixedVal',
        value: 4.5,
        noEndCap: true,
        color: '#AA3322',
      },
    ]);
    assert.deepEqual(savedDesign.dataTable, {
      keys: true,
      horizontalBorders: true,
      verticalBorders: false,
      outline: true,
    });

    // 7b) 重建控件验证状态回显
    const form2 = designUi.chartDesignControls(chartDesign, session, data, true, () => true, notice);
    assert.equal(form2.querySelector('[name="trendlineMode"]').value, 'set');
    assert.equal(form2.querySelector('[name="trendlineType"]').value, 'poly');
    assert.equal(form2.querySelector('[name="trendlineOrder"]').value, '3');
    assert.equal(form2.querySelector('[name="trendlineName"]').value, '三次拟合');
    assert.equal(form2.querySelector('[name="errorBarsMode"]').value, 'set');
    assert.equal(form2.querySelector('[name="errorBarsValue"]').value, '4.5');
    assert.equal(form2.querySelector('[name="dataTableMode"]').value, 'show');
    assert.equal(form2.querySelector('[name="dataTableVerticalBorders"]').checked, false);

    // 7c) 切换为自定义误差线 + 移除趋势线 + 隐藏数据表
    setVal(form2, 'trendlineMode', 'none');
    setVal(form2, 'errorBarsValueType', 'cust');
    setVal(form2, 'errorBarsPlus', '1, 2, 3');
    setVal(form2, 'errorBarsMinus', '0.5, 1.5, 2.5');
    setVal(form2, 'dataTableMode', 'none');
    form2.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    const updated = chartDesign.queryChartDesign(session.editor.doc, chartId);
    assert.deepEqual(updated.trendlines, []);
    assert.deepEqual(updated.errorBars?.[0]?.plus, [1, 2, 3]);
    assert.deepEqual(updated.errorBars?.[0]?.minus, [0.5, 1.5, 2.5]);
    assert.equal(updated.dataTable, null);

    // 7d) 撤销 / 重做闭环 + 序列化保存验证
    assert.ok(session.editor.undo());
    assert.equal(chartDesign.queryChartDesign(session.editor.doc, chartId).trendlines?.length, 1);
    assert.equal(chartDesign.queryChartDesign(session.editor.doc, chartId).dataTable?.keys, true);
    assert.ok(session.editor.redo());
    assert.deepEqual(chartDesign.queryChartDesign(session.editor.doc, chartId).trendlines, []);
    assert.equal(chartDesign.queryChartDesign(session.editor.doc, chartId).dataTable, null);

    // 恢复原样式按钮
    form2.querySelector('button[type="button"]').click();
    assert.deepEqual(chartDesign.queryChartDesign(session.editor.doc, chartId), {});

    // 回到带趋势线/误差线/数据表的状态做保存校验
    session.editor.undo();
    session.editor.undo();
    const prepared = await fileSave.prepareFileSave(session);
    try {
      const files = unzipSync(prepared.bytes);
      const chartXml = new TextDecoder().decode(files['ppt/charts/chart1.xml']);
      assert.ok(chartXml.includes('<c:trendline>'), '保存 XML 应包含趋势线');
      assert.ok(chartXml.includes('<c:errBars>'), '保存 XML 应包含误差线');
      assert.ok(chartXml.includes('<c:dTable>'), '保存 XML 应包含数据表');
    } finally {
      prepared.release();
    }

    mount.remove();
    session.dispose();
  }

  console.log('图表创作与分析 UI 测试通过（23 种图表新建/保存/重开 + 趋势线/误差线/数据表控件与撤销闭环）');
} finally {
  dom.window.close();
}
