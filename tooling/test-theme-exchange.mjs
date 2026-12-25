import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { bundleNode } from './lib/bundle-node.mjs';
import { installDomEnv } from './lib/dom-env.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/theme-exchange');
mkdirSync(out, { recursive: true });
const entry = join(out, 'entry.mjs');
writeFileSync(
  entry,
  `export * as core from ${JSON.stringify(join(root, 'packages/core/src/index.ts'))};
export * as editCore from ${JSON.stringify(join(root, 'packages/edit-core/src/index.ts'))};
export * as generate from ${JSON.stringify(join(root, 'packages/edit-core/src/generate/index.ts'))};
export * as studio from ${JSON.stringify(join(root, 'packages/site/src/editor-theme-studio.ts'))};`,
);

const { core, editCore, generate, studio } = await bundleNode({
  root,
  entry,
  output: join(out, 'bundle.mjs'),
});

let passed = 0;
const check = (condition, label) => {
  assert.ok(condition, label);
  passed++;
};

// 1. 原创主题库完整性 + 全部主题 SetTheme 执行与撤销
check(studio.EXTENDED_THEMES.length >= 8, '原创主题库应至少包含 8 套主题');
const ids = new Set(studio.EXTENDED_THEMES.map((item) => item.id));
check(ids.size === studio.EXTENDED_THEMES.length, '原创主题 ID 不可重复');

const blankBytes = generate.createBlankPptx();
const parsed = await core.parse(blankBytes, { edit: true, keepPackage: true, lazy: false });
const doc = editCore.createDoc(parsed);
const editor = new editCore.Editor(doc);
const primaryTheme = editCore.listThemes(doc)[0];
check(Boolean(primaryTheme), '空白文稿应存在主主题');
const initialColors = structuredClone(primaryTheme.colors);
const initialFonts = structuredClone(primaryTheme.fonts);

for (const preset of studio.EXTENDED_THEMES) {
  check(Boolean(preset.name.zh && preset.name.en), `主题 ${preset.id} 具备中英文名称`);
  check(Boolean(preset.description.zh && preset.description.en), `主题 ${preset.id} 具备中英文描述`);
  const applied = studio.applyThemeToEditor(editor, preset);
  check(applied.direct === true, `应用 ${preset.id} 后应有直接主题覆盖`);
  check(applied.fonts.major.latin === preset.fontScheme.major.latin, `主题 ${preset.id} 主西文字体生效`);
  check(applied.fonts.major.ea === preset.fontScheme.major.ea, `主题 ${preset.id} 主东亚字体生效`);
  check(applied.fonts.minor.latin === preset.fontScheme.minor.latin, `主题 ${preset.id} 正文西文字体生效`);

  editor.undo();
  const reverted = editCore.queryTheme(doc, primaryTheme.id);
  assert.deepEqual(reverted.colors, initialColors, `撤销 ${preset.id} 后颜色应完全恢复`);
  assert.deepEqual(reverted.fonts, initialFonts, `撤销 ${preset.id} 后字体应完全恢复`);
  passed += 2;
}

// 2. .thmx 导出 → 确定性字节一致 → 重新解析往返一致 → 保存重开验证
const targetPreset = studio.EXTENDED_THEMES[1]; // 朱砂印艺（含衬线 + 无衬线字体）
studio.applyThemeToEditor(editor, targetPreset);
const activeState = editCore.queryTheme(doc, primaryTheme.id);
const thmxA = studio.exportThemeToThmxBytes(activeState);
const thmxB = studio.exportThemeToThmxBytes(activeState);
assert.deepEqual(thmxA, thmxB, '.thmx 导出必须确定性逐字节一致');
passed++;

const roundTripped = studio.parseThmxBytes(thmxA);
check(roundTripped.sourcePart === 'theme/theme/theme1.xml', '.thmx 标准主题路径应为 theme/theme/theme1.xml');
assert.deepEqual(roundTripped.clrScheme, targetPreset.clrScheme, '.thmx 导出并重解析后 12 色槽完全一致');
assert.deepEqual(roundTripped.fontScheme, targetPreset.fontScheme, '.thmx 导出并重解析后字体方案完全一致');
passed += 2;

// 导回另一份全新空白文稿并保存重开，核对持久化主题色与字体
const freshPres = await core.parse(generate.createBlankPptx(), { edit: true, keepPackage: true, lazy: false });
const freshDoc = editCore.createDoc(freshPres);
const freshEditor = new editCore.Editor(freshDoc);
studio.applyThemeToEditor(freshEditor, roundTripped);
const savedAfterThmx = await freshEditor.save();
const reopenedPres = await core.parse(savedAfterThmx, { edit: true, keepPackage: true, lazy: false });
const reopenedDoc = editCore.createDoc(reopenedPres);
const reopenedTheme = editCore.listThemes(reopenedDoc)[0];
assert.deepEqual(reopenedTheme.colors, activeState.colors, '.thmx 导入并保存重开后主题色一致');
assert.deepEqual(reopenedTheme.fonts.major.latin, targetPreset.fontScheme.major.latin, '.thmx 导入保存重开后主字体一致');
assert.deepEqual(reopenedTheme.fonts.major.ea, targetPreset.fontScheme.major.ea, '.thmx 导入保存重开后东亚字体一致');
passed += 3;
reopenedPres.dispose();
freshPres.dispose();

// 支持 PowerPoint 常见的 sysClr/@lastClr 主题 XML
const enc = new TextEncoder();
const sysClrThmx = zipSync({
  'theme/theme/theme1.xml': enc.encode(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office SysClr">
  <a:themeElements>
    <a:clrScheme name="Office SysClr">
      <a:dk1><a:sysClr val="windowText" lastClr="112233"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FAFBFD"/></a:lt1>
      <a:dk2><a:srgbClr val="223344"/></a:dk2>
      <a:lt2><a:srgbClr val="E5E9F0"/></a:lt2>
      <a:accent1><a:srgbClr val="1155CC"/></a:accent1>
      <a:accent2><a:srgbClr val="228844"/></a:accent2>
      <a:accent3><a:srgbClr val="CC6611"/></a:accent3>
      <a:accent4><a:srgbClr val="8833AA"/></a:accent4>
      <a:accent5><a:srgbClr val="008899"/></a:accent5>
      <a:accent6><a:srgbClr val="AA2244"/></a:accent6>
      <a:hlink><a:srgbClr val="0044BB"/></a:hlink>
      <a:folHlink><a:srgbClr val="663388"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Office SysClr">
      <a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`,
  ),
});
const parsedSysClr = studio.parseThmxBytes(sysClrThmx);
check(parsedSysClr.name === 'Office SysClr', '应读取 sysClr 主题名');
check(parsedSysClr.clrScheme.dk1 === '#112233' && parsedSysClr.clrScheme.lt1 === '#FAFBFD', '应解析 sysClr/@lastClr');

// 3. 非法 / 损坏 .thmx 拒绝且返回稳定 reason
const expectReason = (fn, reason, label) => {
  let caught = null;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof studio.ThemeExchangeError, `${label} 应抛出 ThemeExchangeError`);
  assert.equal(caught.reason, reason, `${label} reason 应为 ${reason}，实际为 ${caught.reason}`);
  passed++;
};

expectReason(() => studio.parseThmxBytes(new Uint8Array([1, 2, 3, 4])), 'zip-safety', '截断非 ZIP 输入');
expectReason(
  () => studio.parseThmxBytes(zipSync({ 'readme.txt': enc.encode('not a theme') })),
  'missing-theme-xml',
  '缺少 theme XML 的 ZIP',
);
expectReason(
  () => studio.parseThmxBytes(zipSync({ 'theme/theme/theme1.xml': enc.encode('<broken><xml') })),
  'invalid-theme-xml',
  '损坏 XML',
);
expectReason(
  () =>
    studio.parseThmxBytes(
      zipSync({
        'theme/theme/theme1.xml': enc.encode(
          '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements/></a:theme>',
        ),
      }),
    ),
  'missing-color-scheme',
  '缺少 clrScheme',
);
expectReason(
  () =>
    studio.parseThmxBytes(
      zipSync({
        'theme/theme/theme1.xml': enc.encode(
          '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Bad"><a:dk1><a:srgbClr val="ZZZZZZ"/></a:dk1></a:clrScheme></a:themeElements></a:theme>',
        ),
      }),
    ),
  'invalid-color-value',
  '非法色值',
);

// 4. .potx Content-Type 转换、检测、幂等性与重开校验
const savedPptx = await editor.save();
check(studio.isPotxPackage(savedPptx) === false, '普通 .pptx 不应判为 .potx');

const potxBytes = studio.convertPptxToPotxBytes(savedPptx);
check(studio.isPotxPackage(potxBytes) === true, '转换后的字节应识别为 .potx');
check(studio.convertPptxToPotxBytes(potxBytes) === potxBytes, '已是 .potx 时转换应幂等返回原字节');

// .potx 既可被 core.parse 直接打开，也可无损转回 .pptx
const parsedPotx = await core.parse(potxBytes, { lazy: false });
check(parsedPotx.slides.length === 1, '.potx 应可被 core.parse 正常重开');
parsedPotx.dispose();

const backToPptx = studio.convertPotxToPptxBytes(potxBytes);
check(studio.isPotxPackage(backToPptx) === false, '.potx 转回 .pptx 后不再是模板类型');
const parsedBack = await core.parse(backToPptx, { edit: true, keepPackage: true, lazy: false });
check(parsedBack.slides.length === 1, '转回的 .pptx 应可编辑重开');
parsedBack.dispose();

expectReason(() => studio.convertPptxToPotxBytes(new Uint8Array([0, 1, 2])), 'zip-safety', '.potx 转换拒绝非 ZIP');
expectReason(
  () => studio.convertPptxToPotxBytes(zipSync({ 'ppt/presentation.xml': enc.encode('<p:presentation/>') })),
  'missing-content-types',
  '.potx 转换拒绝缺失 Content_Types',
);
expectReason(
  () =>
    studio.convertPptxToPotxBytes(
      zipSync({
        '[Content_Types].xml': enc.encode(
          '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml"/></Types>',
        ),
      }),
    ),
  'unsupported-content-type',
  '.potx 转换拒绝含宏主类型',
);

// 5. openThemeStudioDialog DOM 交互闭环（预设应用 + .thmx 导出 + .potx 另存 + 英文模式 + 只读保护 + 关闭清理）
const { dom } = installDomEnv();
try {
  const downloads = [];
  const notices = [];
  let onPotxDownloaded;
  const potxDownloaded = new Promise((resolve) => {
    onPotxDownloaded = resolve;
  });
  const controller = new AbortController();
  const dialogPromise = studio.openThemeStudioDialog({
    editor,
    documentName: '季度汇报.pptx',
    lang: 'zh',
    signal: controller.signal,
    onNotice: (text, isError) => notices.push({ text, isError: Boolean(isError) }),
    onDownload: (blob, name) => {
      downloads.push({ blob, name });
      if (name.endsWith('.potx')) onPotxDownloaded();
    },
  });

  const dialog = document.querySelector('#themeStudioDialog');
  check(Boolean(dialog), '主题库弹窗应成功挂载');
  const cards = dialog.querySelectorAll('[data-theme-preset]');
  check(cards.length === studio.EXTENDED_THEMES.length, '弹窗应渲染全部原创主题卡片');

  // 点击第一套主题并验证模型更新
  cards[0].click();
  check(
    editCore.queryTheme(doc, primaryTheme.id).fonts.major.latin === studio.EXTENDED_THEMES[0].fontScheme.major.latin,
    '点击主题卡片应执行 SetTheme',
  );

  // 点击导出 .thmx
  dialog.querySelector('[data-theme-action="export-thmx"]').click();
  check(downloads.length === 1 && downloads[0].name === '季度汇报.thmx', '应触发 .thmx 下载');
  const downloadedThmx = new Uint8Array(await downloads[0].blob.arrayBuffer());
  check(studio.parseThmxBytes(downloadedThmx).clrScheme.accent1 === studio.EXTENDED_THEMES[0].clrScheme.accent1, '下载的 .thmx 内容有效');

  // 点击另存为 .potx（等待确定性下载回调，不依赖固定延时）
  dialog.querySelector('[data-theme-action="save-potx"]').click();
  await potxDownloaded;
  check(downloads.length === 2 && downloads[1].name === '季度汇报.potx', '应触发 .potx 下载');
  const downloadedPotx = new Uint8Array(await downloads[1].blob.arrayBuffer());
  check(studio.isPotxPackage(downloadedPotx) === true, '下载的 .potx 具备标准 template.main+xml');

  // 关闭弹窗并验证 DOM 清理
  controller.abort();
  await dialogPromise;
  check(document.querySelector('#themeStudioDialog') === null, '关闭后应移除弹窗节点');
  check(
    notices.every((item) => !item.isError),
    '正常交互过程不应出现错误提示',
  );

  // 英文模式与只读文档保护
  const readonlyPres = await core.parse(blankBytes, { edit: false, lazy: false });
  const readonlyEditor = new editCore.Editor(editCore.createDoc(readonlyPres));
  expectReason(() => studio.applyThemeToEditor(readonlyEditor, studio.EXTENDED_THEMES[0]), 'readonly-document', '只读文档拒绝应用主题');
  const enController = new AbortController();
  const enDialogPromise = studio.openThemeStudioDialog({
    editor: readonlyEditor,
    lang: 'en',
    signal: enController.signal,
  });
  const enDialog = document.querySelector('#themeStudioDialog');
  check(enDialog?.querySelector('#themeStudioDialogTitle')?.textContent === 'Theme Studio & Template Exchange', '英文模式标题正确');
  check(enDialog?.querySelector('[data-theme-preset]')?.disabled === true, '只读文档下预设按钮应禁用');
  check(enDialog?.querySelector('[data-theme-action="import-thmx"]')?.disabled === true, '只读文档下导入 .thmx 按钮应禁用');
  enController.abort();
  await enDialogPromise;
  readonlyPres.dispose();
} finally {
  dom.window.close();
}

parsed.dispose();
console.log(`主题库与 .thmx / .potx 交换契约通过（${passed} 项断言）`);
