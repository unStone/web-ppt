import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bundleBrowser } from './lib/bundle-browser.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/a11y-compare');
mkdirSync(out, { recursive: true });

const entry = join(out, 'entry.mjs');
writeFileSync(
  entry,
  `export * as core from ${JSON.stringify(join(root, 'packages/core/src/index.ts'))};
export * as edit from ${JSON.stringify(join(root, 'packages/edit-core/src/index.ts'))};
export * as describe from ${JSON.stringify(join(root, 'packages/edit-core/src/describe/index.ts'))};
export * as templates from ${JSON.stringify(join(root, 'packages/edit-core/src/templates/index.ts'))};
export * as a11y from ${JSON.stringify(join(root, 'packages/site/src/editor-a11y-audit.ts'))};
export * as a11yPanel from ${JSON.stringify(join(root, 'packages/site/src/editor-a11y-panel.ts'))};
export * as compare from ${JSON.stringify(join(root, 'packages/site/src/editor-compare-engine.ts'))};
export * as comparePanel from ${JSON.stringify(join(root, 'packages/site/src/editor-compare-panel.ts'))};
`,
);

const api = await bundleBrowser({ root, entry, output: join(out, 'bundle.mjs') });
const { core, edit, describe, templates, a11y, a11yPanel, compare, comparePanel } = api;

// 验证面板导出签名完整且在无 DOM 环境下可安全加载
assert.equal(typeof a11yPanel.openA11yPanel, 'function');
assert.equal(typeof comparePanel.openComparePanel, 'function');

// 合法 1x1 PNG 像素字节
const ONE_PX_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='),
  (c) => c.charCodeAt(0),
);

function setShapeText(editor, id, text) {
  const el = edit.effectiveElement(editor.doc, id);
  const current = el.kind === 'shape' && el.text ? edit.textBodyEditText(el.text) : '';
  const from = { p: 0, r: 0, off: 0 };
  const to = el.kind === 'shape' && el.text ? edit.textPositionAtIndex(el.text, current.length) : from;
  editor.exec({ type: 'EditText', id, ops: [{ type: 'replace', from, to, text }] });
}

function insertedElementId(result) {
  const patch = result.forward.find((p) => p.op === 'insert' && p.path[0] === 'elements');
  assert.ok(patch, '应返回新增元素 ID');
  return patch.path[1];
}

// =========================================================================
// 一、014 无障碍检查器：全部 7 类规则正反例 + 确定性 + SetAltText 撤销闭环
// =========================================================================
{
  const templateBytes = templates.createPptxFromTemplate('aurora');
  const pres = await core.parse(templateBytes, { edit: true, keepPackage: true, lazy: false });
  const doc = edit.createDoc(pres, { idPrefix: 'a11y-' });
  const editor = new edit.Editor(doc);

  const slide1 = doc.slideOrder[0];
  // 模板默认含封面页；显式新增一页带标题占位符的内容页用于跨页标题与布局测试
  const contentLayoutId =
    doc.layoutOrder.find((id) =>
      doc.layouts[id].children.some((cid) => ['title', 'ctrTitle'].includes(doc.elements[cid]?.meta.ph?.type ?? '')),
    ) ?? doc.layoutOrder[0];
  const addSlide2 = editor.exec({ type: 'AddSlide', layoutId: contentLayoutId, at: { after: slide1 } });
  const slide2 = [...addSlide2.createdSlides][0];
  assert.ok(slide2, '应成功新增第 2 页');
  const slide1Title = describe
    .describePresentation(doc)
    .slides[0].elements.find((e) => e.placeholder && ['title', 'ctrTitle'].includes(e.placeholder.type));
  assert.ok(slide1Title, 'aurora 模板第 1 页应含标题占位符');
  setShapeText(editor, slide1Title.id, '季度复盘');

  // 1) missing-alt-text：插入图片（缺替代文字）→ 检出 → SetAltText 修复 → 消除 → Undo 恢复
  const imgId = insertedElementId(
    editor.exec({
      type: 'AddImage',
      slideId: slide1,
      bytes: ONE_PX_PNG,
      mime: 'image/png',
      rect: { x: 80, y: 200, w: 120, h: 90 },
    }),
  );

  const beforeImgFix = JSON.stringify(doc);
  const report1 = a11y.auditPresentationAccessibility(doc);
  assert.equal(JSON.stringify(doc), beforeImgFix, '无障碍检查不得修改 EditDoc');
  assert.equal(report1.version, 1);
  assert.equal(report1.issueCount, report1.errorCount + report1.warningCount);
  assert.deepEqual(report1, a11y.auditPresentationAccessibility(doc), '同输入应确定性产出一致报告');

  const missingAlt = report1.issues.find((i) => i.code === 'missing-alt-text' && i.elementId === imgId);
  assert.ok(missingAlt, '新插入无 altText 图片应报 missing-alt-text');
  assert.equal(missingAlt.severity, 'error');
  assert.equal(missingAlt.fixable, true);

  editor.exec({ type: 'SetAltText', id: imgId, title: null, descr: '架构示意图' });
  const afterImgFix = a11y.auditPresentationAccessibility(doc);
  assert.equal(
    afterImgFix.issues.some((i) => i.code === 'missing-alt-text' && i.elementId === imgId),
    false,
    '补齐替代文字后不应再报 missing-alt-text',
  );
  editor.undo();
  assert.equal(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'missing-alt-text' && i.elementId === imgId),
    true,
    '撤销 SetAltText 后应恢复 missing-alt-text 问题',
  );
  editor.redo();

  // 2) missing-slide-title & 3) duplicate-slide-title
  const slide2Title = describe
    .describePresentation(doc)
    .slides[1].elements.find((e) => e.placeholder && ['title', 'ctrTitle'].includes(e.placeholder.type));
  assert.ok(slide2Title, '第 2 页应含标题占位符');
  setShapeText(editor, slide2Title.id, '');
  assert.ok(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'missing-slide-title' && i.slideNumber === 2),
    '空标题页应报 missing-slide-title',
  );

  setShapeText(editor, slide2Title.id, '季度复盘');
  const dupReport = a11y.auditPresentationAccessibility(doc);
  assert.equal(
    dupReport.issues.some((i) => i.code === 'missing-slide-title' && i.slideNumber === 2),
    false,
    '填入标题后不应报 missing-slide-title',
  );
  const dupIssue = dupReport.issues.find((i) => i.code === 'duplicate-slide-title' && i.slideNumber === 2);
  assert.ok(dupIssue, '与第 1 页同名标题应报 duplicate-slide-title');
  assert.equal(dupIssue.details?.firstSlideNumber, 1);

  setShapeText(editor, slide2Title.id, '核心指标');
  assert.equal(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'duplicate-slide-title' && i.slideNumber === 2),
    false,
    '修改为唯一标题后不应报 duplicate-slide-title',
  );

  // 4) reading-order-mismatch：先加下方文字框再加视觉靠上的文字框
  const lowerBox = insertedElementId(
    editor.exec({ type: 'AddShape', slideId: slide2, preset: 'rect', rect: { x: 100, y: 400, w: 300, h: 60 } }),
  );
  setShapeText(editor, lowerBox, '底部说明');
  const upperBox = insertedElementId(
    editor.exec({ type: 'AddShape', slideId: slide2, preset: 'rect', rect: { x: 100, y: 160, w: 300, h: 60 } }),
  );
  setShapeText(editor, upperBox, '上方摘要');
  assert.ok(
    a11y
      .auditPresentationAccessibility(doc)
      .issues.some((i) => i.code === 'reading-order-mismatch' && i.slideNumber === 2 && i.elementId === upperBox),
    '视觉靠上但 DOM 顺序靠后应报 reading-order-mismatch',
  );
  // 调整位置使其视觉顺序与 DOM 顺序一致
  editor.exec({ type: 'SetXfrm', id: upperBox, x: 100, y: 480, w: 300, h: 60 });
  assert.equal(
    a11y
      .auditPresentationAccessibility(doc)
      .issues.some((i) => i.code === 'reading-order-mismatch' && i.slideNumber === 2 && i.elementId === upperBox),
    false,
    '视觉顺序与 DOM 顺序一致后不应再报 reading-order-mismatch',
  );

  // 5) table-missing-header-row & 6) table-merged-cells
  const tableId = insertedElementId(
    editor.exec({
      type: 'AddTable',
      slideId: slide2,
      rows: 3,
      cols: 3,
      rect: { x: 440, y: 200, w: 360, h: 160 },
    }),
  );
  const currentTableStyle = edit.queryTableStyle(doc, tableId).value;
  editor.exec({
    type: 'SetTableStyle',
    id: tableId,
    styleId: currentTableStyle?.styleId ?? '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}',
    firstRow: false,
    lastRow: false,
    bandRow: true,
    firstCol: false,
    lastCol: false,
    bandCol: false,
  });
  assert.ok(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'table-missing-header-row' && i.elementId === tableId),
    '关闭 firstRow 后应报 table-missing-header-row',
  );
  editor.exec({
    type: 'SetTableStyle',
    id: tableId,
    styleId: currentTableStyle?.styleId ?? '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}',
    firstRow: true,
    lastRow: false,
    bandRow: true,
    firstCol: false,
    lastCol: false,
    bandCol: false,
  });
  assert.equal(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'table-missing-header-row' && i.elementId === tableId),
    false,
    '启用 firstRow 后不应报 table-missing-header-row',
  );

  const tableGrid = edit.queryTableGrid(doc, tableId);
  editor.exec({
    type: 'MergeCells',
    id: tableId,
    from: { row: tableGrid.rows[1].id, column: tableGrid.columns[0].id },
    to: { row: tableGrid.rows[1].id, column: tableGrid.columns[1].id },
  });
  assert.ok(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'table-merged-cells' && i.elementId === tableId),
    '合并单元格后应报 table-merged-cells',
  );
  editor.undo();
  assert.equal(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'table-merged-cells' && i.elementId === tableId),
    false,
    '撤销合并后不应报 table-merged-cells',
  );

  // 7) low-contrast（静态纯色检查正反例 + 外部 lintReport 合并去重）
  editor.exec({ type: 'SetFill', id: lowerBox, fill: { type: 'solid', color: '#ffffff' } });
  editor.exec({
    type: 'SetRunProps',
    id: lowerBox,
    range: { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 } },
    props: { color: '#dddddd', size: 14 },
  });
  assert.ok(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'low-contrast' && i.elementId === lowerBox),
    '白底浅灰字应触发静态 low-contrast',
  );
  editor.exec({
    type: 'SetRunProps',
    id: lowerBox,
    range: { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 4 } },
    props: { color: '#111111', size: 14 },
  });
  assert.equal(
    a11y.auditPresentationAccessibility(doc).issues.some((i) => i.code === 'low-contrast' && i.elementId === lowerBox),
    false,
    '白底深黑字不应触发 low-contrast',
  );

  // 并入外部 @web-ppt/edit-core/lint 报告（含重复条目去重验证）
  const withExternalLint = a11y.auditPresentationAccessibility(doc, {
    lang: 'en',
    lintReport: {
      version: 1,
      checks: ['low-contrast'],
      totalSlides: doc.slideOrder.length,
      totalElements: 10,
      issues: [
        {
          reason: 'low-contrast',
          slideNumber: 2,
          elementId: lowerBox,
          bounds: { x: 100, y: 400, width: 300, height: 60 },
          cell: null,
          measurements: { ratio: 1.85, threshold: 4.5, fontSize: 14 },
        },
        {
          reason: 'low-contrast',
          slideNumber: 2,
          elementId: lowerBox,
          bounds: { x: 100, y: 400, width: 300, height: 60 },
          cell: null,
          measurements: { ratio: 1.85, threshold: 4.5, fontSize: 14 },
        },
      ],
    },
  });
  const extHits = withExternalLint.issues.filter((i) => i.code === 'low-contrast' && i.elementId === lowerBox);
  assert.equal(extHits.length, 1, '外部 lint low-contrast 同元素应去重合并');
  assert.equal(extHits[0].details?.source, 'lint');
  assert.match(extHits[0].message, /WCAG 4\.5:1/, 'en 模式应输出英文提示');

  // 验证纯 Presentation 输入同样能执行全部审计
  const rawPres = {
    width: 960,
    height: 540,
    source: 'pptx',
    slides: [
      {
        background: { type: 'solid', color: '#ffffff' },
        elements: [
          {
            kind: 'image',
            id: 10,
            name: 'Hero Photo',
            x: 60,
            y: 260,
            w: 200,
            h: 120,
            rot: 0,
            flipH: false,
            flipV: false,
            src: 'data:image/png;base64,',
            crop: null,
          },
          {
            kind: 'shape',
            id: 11,
            name: 'Pale Caption',
            x: 60,
            y: 80,
            w: 300,
            h: 50,
            rot: 0,
            flipH: false,
            flipV: false,
            path: null,
            fill: { type: 'solid', color: '#ffffff' },
            stroke: null,
            text: {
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
                  runs: [{ text: 'Too faint', size: 14, b: false, i: false, u: false, strike: false, fonts: ['Arial'], color: '#e5e5e5' }],
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const presReport = a11y.auditPresentationAccessibility(rawPres);
  for (const expectedCode of ['missing-alt-text', 'missing-slide-title', 'reading-order-mismatch', 'low-contrast']) {
    assert.ok(
      presReport.issues.some((i) => i.code === expectedCode),
      `纯 Presentation 审计应检出 ${expectedCode}`,
    );
  }

  edit.disposeDoc(doc);
  pres.dispose?.();
}

// =========================================================================
// 二、015 演示文稿比较：两稿差异 + 逐项接受变更 → 撤销完整恢复闭环
// =========================================================================
{
  const seedBytes = templates.createPptxFromTemplate('editorial');
  const presBase = await core.parse(seedBytes, { edit: true, keepPackage: true, lazy: false });
  const presTarget = await core.parse(seedBytes, { edit: true, keepPackage: true, lazy: false });
  const baseDoc = edit.createDoc(presBase, { idPrefix: 'base-' });
  const targetDoc = edit.createDoc(presTarget, { idPrefix: 'base-' });
  const baseEditor = new edit.Editor(baseDoc);
  const targetEditor = new edit.Editor(targetDoc);

  // 准备一致的基线内容：第 1 页放 3 个具名元素 + 备注；显式新增第 2 页供删页对比
  const prepareCommon = (ed) => {
    const s1 = ed.doc.slideOrder[0];
    const s2Res = ed.exec({ type: 'AddSlide', layoutId: ed.doc.layoutOrder[0], at: { after: s1 } });
    const s2 = [...s2Res.createdSlides][0];
    const s2Box = insertedElementId(ed.exec({ type: 'AddShape', slideId: s2, preset: 'rect', rect: { x: 80, y: 120, w: 320, h: 60 } }));
    setShapeText(ed, s2Box, '旧版第二页专属内容');
    const textId = insertedElementId(ed.exec({ type: 'AddShape', slideId: s1, preset: 'rect', rect: { x: 80, y: 120, w: 320, h: 60 } }));
    ed.exec({ type: 'SetName', id: textId, name: '主标题框' });
    setShapeText(ed, textId, '原始方案第一版');

    const moveId = insertedElementId(
      ed.exec({ type: 'AddShape', slideId: s1, preset: 'roundRect', rect: { x: 80, y: 220, w: 200, h: 80 } }),
    );
    ed.exec({ type: 'SetName', id: moveId, name: '指标卡片' });
    setShapeText(ed, moveId, 'KPI 100');

    const obsoleteId = insertedElementId(
      ed.exec({ type: 'AddShape', slideId: s1, preset: 'rect', rect: { x: 420, y: 220, w: 180, h: 60 } }),
    );
    ed.exec({ type: 'SetName', id: obsoleteId, name: '待删草稿框' });
    setShapeText(ed, obsoleteId, '草稿内容');

    ed.exec({ type: 'SetNotes', id: s1, text: '初稿演讲词' });
    return { s1, s2, textId, moveId, obsoleteId };
  };

  const baseRefs = prepareCommon(baseEditor);
  const targetRefs = prepareCommon(targetEditor);

  // 初始两份相同文稿对比应 0 变更
  const identical = compare.comparePresentations(baseDoc, targetDoc);
  assert.equal(identical.version, 1);
  assert.equal(identical.summary.totalChanges, 0);
  assert.equal(identical.summary.unchangedSlides, baseDoc.slideOrder.length);

  // 在修改版 targetDoc 施加 6 类典型改动：改字、移动/缩放、改备注、删元素、加元素、删页 + 加页
  setShapeText(targetEditor, targetRefs.textId, '正式发布方案第二版');
  targetEditor.exec({ type: 'SetXfrm', id: targetRefs.moveId, x: 160, y: 260, w: 260, h: 100 });
  targetEditor.exec({ type: 'SetNotes', id: targetRefs.s1, text: '终稿演讲词（补充数据来源）' });
  targetEditor.exec({ type: 'RemoveElement', id: targetRefs.obsoleteId });
  const addedElId = insertedElementId(
    targetEditor.exec({ type: 'AddShape', slideId: targetRefs.s1, preset: 'ellipse', rect: { x: 640, y: 120, w: 140, h: 80 } }),
  );
  targetEditor.exec({ type: 'SetName', id: addedElId, name: '新增结论徽章' });
  setShapeText(targetEditor, addedElId, 'NEW');

  // 删除第 2 页并追加一页全新的附录页
  targetEditor.exec({ type: 'RemoveSlide', id: targetRefs.s2 });
  const addedSlideRes = targetEditor.exec({ type: 'AddSlide', layoutId: targetDoc.layoutOrder[0], at: { after: targetRefs.s1 } });
  const newSlideId = [...addedSlideRes.createdSlides][0];
  const appendixBox = insertedElementId(
    targetEditor.exec({ type: 'AddShape', slideId: newSlideId, preset: 'rect', rect: { x: 100, y: 140, w: 400, h: 80 } }),
  );
  setShapeText(targetEditor, appendixBox, '附录：性能基准对比表');

  // 捕获基线快照，供撤销后 100% 一致性校验
  const baselineSnapshot = JSON.stringify(describe.describePresentation(baseDoc));
  const diff = compare.comparePresentations(baseDoc, targetDoc);
  assert.deepEqual(diff, compare.comparePresentations(baseDoc, targetDoc), '比较引擎输出必须确定性一致');
  assert.equal(JSON.stringify(describe.describePresentation(baseDoc)), baselineSnapshot, '比较不修改基线文稿');

  assert.equal(diff.summary.modifiedSlides >= 1, true);
  assert.equal(diff.summary.addedSlides, 1);
  assert.equal(diff.summary.removedSlides, 1);

  const slide1Diff = diff.slides.find((s) => s.baseSlideId === baseRefs.s1);
  assert.ok(slide1Diff, '第 1 页应被配对为 modified');
  assert.equal(slide1Diff.status, 'modified');
  assert.equal(slide1Diff.notesChanged, true);
  assert.ok(slide1Diff.notesPatch, '备注变更应生成可执行补丁');

  const textDiffItem = slide1Diff.elements.find((e) => e.baseElementId === baseRefs.textId);
  assert.ok(textDiffItem && textDiffItem.textChanged && textDiffItem.textPatch, '应检出文字修改与补丁');
  assert.ok(
    textDiffItem.textDiff.some((seg) => seg.op === 'delete') && textDiffItem.textDiff.some((seg) => seg.op === 'insert'),
    '应包含字符级 delete/insert diff 片段',
  );

  const moveDiffItem = slide1Diff.elements.find((e) => e.baseElementId === baseRefs.moveId);
  assert.ok(moveDiffItem && moveDiffItem.geometryChanged && moveDiffItem.geometryPatch, '应检出位置/尺寸修改与补丁');

  const removedDiffItem = slide1Diff.elements.find((e) => e.baseElementId === baseRefs.obsoleteId);
  assert.ok(removedDiffItem && removedDiffItem.status === 'removed' && removedDiffItem.patch, '应检出已删除元素与删除补丁');

  const addedDiffItem = slide1Diff.elements.find((e) => e.status === 'added' && e.name === '新增结论徽章');
  assert.ok(addedDiffItem, '应检出新增元素');

  const removedSlideDiff = diff.slides.find((s) => s.status === 'removed' && s.baseSlideId === baseRefs.s2);
  assert.ok(removedSlideDiff && removedSlideDiff.slidePatch, '应检出已删除页与删页补丁');

  // 逐项接受变更（全部通过 EditDoc 命令进入撤销栈）
  assert.equal(compare.applyComparePatch(baseEditor, textDiffItem.textPatch), true);
  assert.equal(compare.applyComparePatch(baseEditor, moveDiffItem.geometryPatch), true);
  assert.equal(compare.applyComparePatch(baseEditor, slide1Diff.notesPatch), true);
  assert.equal(compare.applyComparePatch(baseEditor, removedDiffItem.patch), true);
  assert.equal(compare.applyComparePatch(baseEditor, removedSlideDiff.slidePatch), true);

  // 验证接受后的文档状态
  const afterAcceptDesc = describe.describePresentation(baseDoc);
  const s1After = afterAcceptDesc.slides.find((s) => s.id === baseRefs.s1);
  assert.equal(s1After.notes, '终稿演讲词（补充数据来源）');
  assert.equal(
    s1After.elements
      .find((e) => e.id === baseRefs.textId)
      .paragraphs.map((p) => p.text)
      .join('\n'),
    '正式发布方案第二版',
  );
  const movedAfter = s1After.elements.find((e) => e.id === baseRefs.moveId).bounds;
  assert.deepEqual(
    {
      x: Math.round(movedAfter.x),
      y: Math.round(movedAfter.y),
      width: Math.round(movedAfter.width),
      height: Math.round(movedAfter.height),
    },
    { x: 160, y: 260, width: 260, height: 100 },
  );
  assert.equal(
    s1After.elements.some((e) => e.id === baseRefs.obsoleteId),
    false,
    '接受删除后元素应移除',
  );
  assert.equal(baseDoc.slideOrder.includes(baseRefs.s2), false, '接受删页后第 2 页应移除');

  // 再次比较：上述 5 项差异应全部清零
  const diffAfterAccept = compare.comparePresentations(baseDoc, targetDoc);
  const s1AfterDiff = diffAfterAccept.slides.find((s) => s.baseSlideId === baseRefs.s1);
  assert.equal(s1AfterDiff.notesChanged, false);
  assert.equal(
    s1AfterDiff.elements.some((e) => e.baseElementId === baseRefs.textId),
    false,
  );
  assert.equal(
    s1AfterDiff.elements.some((e) => e.baseElementId === baseRefs.moveId),
    false,
  );
  assert.equal(
    s1AfterDiff.elements.some((e) => e.baseElementId === baseRefs.obsoleteId),
    false,
  );
  assert.equal(diffAfterAccept.summary.removedSlides, 0);

  // 撤销全部 5 步，必须 100% 回到原基线快照
  for (let i = 0; i < 5; i++) {
    assert.ok(baseEditor.undo(), `第 ${i + 1} 次撤销应成功`);
  }
  assert.equal(
    JSON.stringify(describe.describePresentation(baseDoc)),
    baselineSnapshot,
    '全部撤销后基线文稿应与初始 describe 快照逐字段一致',
  );

  // 重做第 1 步验证重做链无损
  assert.ok(baseEditor.redo(), '重做第 1 步应成功');
  assert.equal(
    describe
      .describePresentation(baseDoc)
      .slides.find((s) => s.id === baseRefs.s1)
      .elements.find((e) => e.id === baseRefs.textId)
      .paragraphs.map((p) => p.text)
      .join('\n'),
    '正式发布方案第二版',
  );

  edit.disposeDoc(baseDoc);
  edit.disposeDoc(targetDoc);
  presBase.dispose?.();
  presTarget.dispose?.();
}

console.log('test-a11y-compare 通过：014 无障碍检查（7类正反例+修复撤销）与 015 文稿比较（Diff+接受+撤销闭环）全部通过');
