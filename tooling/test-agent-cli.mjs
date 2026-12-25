import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { bundleNode } from './lib/bundle-node.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/agent-cli');
const dist = process.argv.includes('--dist');
await mkdir(out, { recursive: true });

let assertions = 0;
const check = (condition, message) => {
  assert.ok(condition, message);
  assertions++;
};
const equal = (actual, expected, message) => {
  assert.equal(actual, expected, message);
  assertions++;
};
const deepEqual = (actual, expected, message) => {
  assert.deepEqual(actual, expected, message);
  assertions++;
};

const manifest = JSON.parse(await readFile(join(root, 'packages/agent-mcp/package.json'), 'utf8'));
const cliPath = dist ? join(root, 'packages/agent-mcp/dist/cli.js') : join(out, 'cli.mjs');
if (!dist) {
  await bundleNode({ root, entry: join(root, 'packages/agent-mcp/src/cli.ts'), output: cliPath });
}

const sourceFixture = join(out, 'source.pptx');
const pptFixture = join(root, 'fixtures/showcase.ppt');
const lintFixture = join(root, 'fixtures/sample-agent-lint.pptx');
const tableFixture = join(root, 'fixtures/sample-editor-table-structure.pptx');
const templateFixture = join(root, 'fixtures/sample-template-fill.pptx');
await copyFile(join(root, 'fixtures/sample-agent-mcp.pptx'), sourceFixture);

// 子进程无网络守卫 preload，确保所有 CLI 子命令零网络调用
const noNetPreload = join(out, 'no-net-preload.mjs');
await writeFile(
  noNetPreload,
  `import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
const block = (name) => () => { throw new Error('禁止网络调用：' + name); };
globalThis.fetch = block('fetch');
http.request = block('http.request');
https.request = block('https.request');
net.connect = block('net.connect');
tls.connect = block('tls.connect');
`,
);

const configPath = join(out, 'runtime.json');
await writeFile(
  configPath,
  JSON.stringify({
    measureModule: join(root, 'tooling/lib/agent-mcp-runtime.mjs'),
    rasterizerModule: join(root, 'tooling/lib/agent-mcp-runtime.mjs'),
  }),
);

function runCli(args, options = {}) {
  const result = spawnSync(process.execPath, ['--import', noNetPreload, cliPath, ...args], {
    cwd: root,
    encoding: 'utf8',
    input: options.input,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}\n原文：${text}`);
  }
}

// 1. help / --help / --version / 参数错误 / URL 拒绝
const help = runCli(['--help']);
equal(help.status, 0, help.stderr);
check(help.stdout.includes('web-ppt-agent') && help.stdout.includes('validate') && help.stdout.includes('diff'));
const helpSub = runCli(['help']);
equal(helpSub.status, 0);
equal(helpSub.stdout, help.stdout);
const ver = runCli(['--version']);
equal(ver.status, 0);
equal(ver.stdout.trim(), manifest.version);

const badCmd = runCli(['nonexistent-cmd']);
equal(badCmd.status, 2);
equal(parseJson(badCmd.stderr, 'badCmd').error.reason, 'invalid-args');

const badFlag = runCli(['info', sourceFixture, '--unknown-flag']);
equal(badFlag.status, 2);
equal(parseJson(badFlag.stderr, 'badFlag').error.reason, 'invalid-args');

const urlRejected = runCli(['info', 'https://example.invalid/deck.pptx']);
equal(urlRejected.status, 2);
equal(parseJson(urlRejected.stderr, 'urlRejected').error.reason, 'invalid-path');

// 2. info（.pptx 与 .ppt）及 --pretty
const infoRes = runCli(['info', sourceFixture]);
equal(infoRes.status, 0, infoRes.stderr);
const info = parseJson(infoRes.stdout, 'info');
equal(info.ok, true);
equal(info.value.source, 'pptx');
equal(info.value.slideCount, 1);
check(info.value.width > 0 && info.value.height > 0);
check(info.value.counts.elements === 3);
check(Array.isArray(info.value.fonts.declared));
check(Array.isArray(info.value.layouts) && Array.isArray(info.value.masters));

const infoPretty = runCli(['info', sourceFixture, '--pretty']);
equal(infoPretty.status, 0);
check(infoPretty.stdout.includes('\n  "ok": true'));
deepEqual(parseJson(infoPretty.stdout, 'infoPretty'), info);

const pptInfoRes = runCli(['info', pptFixture]);
equal(pptInfoRes.status, 0, pptInfoRes.stderr);
const pptInfo = parseJson(pptInfoRes.stdout, 'pptInfo');
equal(pptInfo.value.source, 'ppt');
check(pptInfo.value.slideCount >= 1);

// 3. describe 与 --max-chars / --id-prefix 确定性
const desc1 = runCli(['describe', sourceFixture, '--id-prefix', 'cli-det-']);
const desc2 = runCli(['describe', sourceFixture, '--id-prefix', 'cli-det-']);
equal(desc1.status, 0, desc1.stderr);
equal(desc1.stdout, desc2.stdout, '同前缀跨进程 describe 输出必须逐字节一致');
const desc = parseJson(desc1.stdout, 'describe');
equal(desc.ok, true);
const titleEl = desc.value.slides[0].elements.find((element) => element.name === '页面标题');
check(titleEl && titleEl.id.startsWith('cli-det-'));

const tinyBudget = runCli(['describe', sourceFixture, '--max-chars', '10']);
equal(tinyBudget.status, 1);
equal(parseJson(tinyBudget.stderr, 'tinyBudget').error.reason, 'budget-too-small');

// 4. element（describe / fill / run + shorthand --range / body）
const elDesc = runCli(['element', sourceFixture, '--id', titleEl.id, '--query', 'describe', '--id-prefix', 'cli-det-']);
equal(elDesc.status, 0, elDesc.stderr);
equal(parseJson(elDesc.stdout, 'elDesc').value.id, titleEl.id);

const elRun = runCli(['element', sourceFixture, '--id', titleEl.id, '--query', 'run', '--range', '0,2', '--id-prefix', 'cli-det-']);
equal(elRun.status, 0, elRun.stderr);
check(parseJson(elRun.stdout, 'elRun').value.value.size.value > 0);

const elMissing = runCli(['element', sourceFixture, '--query', 'describe']);
equal(elMissing.status, 2);

// 5. lint（默认几何、显式缺测字拒绝、--config 完整、--fail-on-issues 退出码 1 且 stdout 合法 JSON）
const lintGeom = runCli(['lint', sourceFixture]);
equal(lintGeom.status, 0, lintGeom.stderr);
equal(parseJson(lintGeom.stdout, 'lintGeom').ok, true);

const lintNoMeasure = runCli(['lint', sourceFixture, '--checks', 'text-overflow']);
equal(lintNoMeasure.status, 1);
equal(parseJson(lintNoMeasure.stderr, 'lintNoMeasure').error.reason, 'measurement-required');

const lintWithConfig = runCli(['lint', lintFixture, '--checks', 'text-overflow,off-canvas', '--config', configPath, '--fail-on-issues']);
equal(lintWithConfig.status, 1);
const lintReport = parseJson(lintWithConfig.stdout, 'lintWithConfig');
equal(lintReport.ok, true);
check(lintReport.value.issues.length > 0);
check(lintWithConfig.stderr.includes('lint 检出'));

// 6. render（缺测字拒绝、SVG 单页、PNG 单页、all 目录）
const renderNoConfig = runCli(['render', sourceFixture, '--slide', '1', '--format', 'svg']);
equal(renderNoConfig.status, 1);
equal(parseJson(renderNoConfig.stderr, 'renderNoConfig').error.reason, 'node-measure-required');

const svgOut = join(out, 'render-1.svg');
const renderSvg = runCli(['render', sourceFixture, '--slide', '1', '--format', 'svg', '--out', svgOut, '--config', configPath]);
equal(renderSvg.status, 0, renderSvg.stderr);
equal(parseJson(renderSvg.stdout, 'renderSvg').value.path, svgOut);
check((await readFile(svgOut, 'utf8')).includes('<svg'));

const pngOut = join(out, 'render-1.png');
const renderPng = runCli([
  'render',
  sourceFixture,
  '--slide',
  '1',
  '--format',
  'png',
  '--scale',
  '1',
  '--out',
  pngOut,
  '--config',
  configPath,
]);
equal(renderPng.status, 0, renderPng.stderr);
const pngBytes = await readFile(pngOut);
equal(pngBytes[0], 0x89);
equal(pngBytes[1], 0x50);
equal(pngBytes[2], 0x4e);
equal(pngBytes[3], 0x47);

const allDir = join(out, 'render-all');
const renderAll = runCli(['render', sourceFixture, '--slide', 'all', '--format', 'svg', '--out', allDir, '--config', configPath]);
equal(renderAll.status, 0, renderAll.stderr);
equal(parseJson(renderAll.stdout, 'renderAll').value.slides.length, 1);
check((await readdir(allDir)).includes('slide-1.svg'));

// 7. edit（--dry-run、@file 写盘、stdin `-` 管道、缺 --out 拒绝）
const editNoOut = runCli(['edit', sourceFixture, '--commands', '[]']);
equal(editNoOut.status, 2);

const sourceBefore = await readFile(sourceFixture);
const dryEdit = runCli([
  'edit',
  sourceFixture,
  '--id-prefix',
  'cli-det-',
  '--commands',
  JSON.stringify([{ type: 'SetName', id: titleEl.id, name: '预览名称' }]),
  '--dry-run',
]);
equal(dryEdit.status, 0, dryEdit.stderr);
equal(parseJson(dryEdit.stdout, 'dryEdit').value.dryRun, true);
deepEqual(await readFile(sourceFixture), sourceBefore, '--dry-run 不得改动源文件');

const commandsFile = join(out, 'ops.json');
const editedPath = join(out, 'edited.pptx');
await writeFile(
  commandsFile,
  JSON.stringify([
    { type: 'SetName', id: titleEl.id, name: 'CLI 编辑标题' },
    { type: 'ReplaceText', scope: { kind: 'document' }, from: '可编辑', to: 'CLI 已修改' },
    { type: 'SetNotes', id: desc.value.slides[0].id, text: 'CLI 演讲者备注' },
  ]),
);
const fileEdit = runCli(['edit', sourceFixture, '--id-prefix', 'cli-det-', '--commands', `@${commandsFile}`, '--out', editedPath]);
equal(fileEdit.status, 0, fileEdit.stderr);
const fileEditPayload = parseJson(fileEdit.stdout, 'fileEdit');
equal(fileEditPayload.value.saved.path, editedPath);
equal(fileEditPayload.value.saved.saveMode, 'patch');

const stdinOutPath = join(out, 'edited-stdin.pptx');
const stdinEdit = runCli(['edit', sourceFixture, '--id-prefix', 'cli-det-', '--commands', '-', '--out', stdinOutPath], {
  input: JSON.stringify({
    commands: [
      { type: 'SetName', id: titleEl.id, name: 'STDIN 标题' },
      { type: 'DuplicateSlide', id: desc.value.slides[0].id },
    ],
  }),
});
equal(stdinEdit.status, 0, stdinEdit.stderr);
equal(parseJson(stdinEdit.stdout, 'stdinEdit').value.saved.path, stdinOutPath);

const editUrlOut = runCli(['edit', sourceFixture, '--commands', '[]', '--out', 'https://example.invalid/out.pptx']);
equal(editUrlOut.status, 2);
equal(parseJson(editUrlOut.stderr, 'editUrlOut').error.reason, 'invalid-path');

// 8. fill（缺 --config 拒绝、内置模板 @file、本地模板 stdin、生成后 info + validate 全通）
const outlineFile = join(out, 'outline.json');
const outline = {
  version: 1,
  slides: [
    { type: 'title', title: 'CLI Generated Deck', subtitle: 'Deterministic native PPTX' },
    {
      type: 'content',
      title: 'Key Results',
      body: [
        { text: 'Zero desktop Office dependency', level: 0, bullet: true },
        { text: 'Verified via validate and info', level: 0, bullet: true },
      ],
      notes: 'Speaker note for slide 2',
    },
  ],
};
await writeFile(outlineFile, JSON.stringify(outline));

const fillNoConfig = runCli(['fill', '--template', 'editorial', '--outline', `@${outlineFile}`, '--out', join(out, 'no-cfg.pptx')]);
equal(fillNoConfig.status, 1);
equal(parseJson(fillNoConfig.stderr, 'fillNoConfig').error.reason, 'measurement-required');

const filledPath = join(out, 'filled-editorial.pptx');
const fillOk = runCli(['fill', '--template', 'editorial', '--outline', `@${outlineFile}`, '--out', filledPath, '--config', configPath]);
equal(fillOk.status, 0, fillOk.stderr);
const filledPayload = parseJson(fillOk.stdout, 'fillOk');
equal(filledPayload.value.path, filledPath);
equal(filledPayload.value.bindings.length, 2);
equal(filledPayload.value.lint.issues.length, 0);

const filledLocalPath = join(out, 'filled-local.pptx');
const fillLocal = runCli(
  ['fill', '--template', templateFixture, '--outline', '-', '--out', filledLocalPath, '--config', configPath, '--allow-issues'],
  { input: JSON.stringify(outline) },
);
equal(fillLocal.status, 0, fillLocal.stderr);
check(parseJson(fillLocal.stdout, 'fillLocal').value.bytes > 0);

const filledInfo = runCli(['info', filledPath]);
equal(filledInfo.status, 0, filledInfo.stderr);
equal(parseJson(filledInfo.stdout, 'filledInfo').value.slideCount, 2);
equal(parseJson(filledInfo.stdout, 'filledInfo').value.counts.notesSlides, 1);

const filledValidate = runCli(['validate', filledPath]);
equal(filledValidate.status, 0, filledValidate.stderr);
equal(parseJson(filledValidate.stdout, 'filledValidate').value.valid, true);

// 9. a11y（覆盖 missing-alt-text、duplicate-slide-title、table 问题与 --fail-on-issues）
const a11yFilled = runCli(['a11y', filledPath]);
equal(a11yFilled.status, 0, a11yFilled.stderr);
const a11yFilledReport = parseJson(a11yFilled.stdout, 'a11yFilled');
equal(a11yFilledReport.value.version, 1);
equal(a11yFilledReport.value.issueCount, 0, `规范生成文稿不应有无障碍问题：${JSON.stringify(a11yFilledReport.value.issues)}`);

const a11ySource = runCli(['a11y', sourceFixture, '--fail-on-issues']);
equal(a11ySource.status, 1);
const a11ySourceReport = parseJson(a11ySource.stdout, 'a11ySource');
check(a11ySourceReport.value.issues.some((issue) => issue.code === 'missing-alt-text'));

const dupOutline = {
  version: 1,
  slides: [
    { type: 'title', title: 'Same Title' },
    { type: 'content', title: 'Same Title', body: [{ text: 'Body text' }] },
  ],
};
const dupDeckPath = join(out, 'dup-title.pptx');
const fillDup = runCli(['fill', '--template', 'editorial', '--outline', '-', '--out', dupDeckPath, '--config', configPath], {
  input: JSON.stringify(dupOutline),
});
equal(fillDup.status, 0, fillDup.stderr);
const a11yDup = runCli(['a11y', dupDeckPath]);
equal(a11yDup.status, 0);
check(parseJson(a11yDup.stdout, 'a11yDup').value.issues.some((issue) => issue.code === 'duplicate-slide-title'));

const a11yTable = runCli(['a11y', tableFixture]);
equal(a11yTable.status, 0, a11yTable.stderr);
check(
  parseJson(a11yTable.stdout, 'a11yTable').value.issues.some(
    (issue) => issue.code === 'table-merged-cells' || issue.code === 'table-missing-header-row',
  ),
);

// 10. diff（自身对比零变化、编辑后文本/备注/新增页差异 + 跨进程确定性）
const diffSame = runCli(['diff', sourceFixture, sourceFixture]);
equal(diffSame.status, 0, diffSame.stderr);
const sameReport = parseJson(diffSame.stdout, 'diffSame');
equal(sameReport.value.version, 1);
equal(sameReport.value.summary.modifiedSlides, 0);
equal(sameReport.value.summary.unchangedSlides, 1);

const diffEdited1 = runCli(['diff', sourceFixture, editedPath]);
const diffEdited2 = runCli(['diff', sourceFixture, editedPath]);
equal(diffEdited1.status, 0, diffEdited1.stderr);
equal(diffEdited1.stdout, diffEdited2.stdout, 'diff 输出必须确定性一致');
const editedDiff = parseJson(diffEdited1.stdout, 'diffEdited');
equal(editedDiff.value.summary.modifiedSlides, 1);
check(editedDiff.value.slides[0].notesChange?.after === 'CLI 演讲者备注');
check(editedDiff.value.slides[0].modifiedElements.some((el) => el.changes.includes('name') && el.changes.includes('text')));

const diffAdded = runCli(['diff', sourceFixture, stdinOutPath]);
equal(diffAdded.status, 0, diffAdded.stderr);
equal(parseJson(diffAdded.stdout, 'diffAdded').value.summary.addedSlides, 1);

// 11. validate（合法 pptx / ppt、非法魔数、损坏 ZIP）
const valPptx = runCli(['validate', sourceFixture]);
equal(valPptx.status, 0, valPptx.stderr);
equal(parseJson(valPptx.stdout, 'valPptx').value.valid, true);
equal(parseJson(valPptx.stdout, 'valPptx').value.checks.zip, true);

const valPpt = runCli(['validate', pptFixture]);
equal(valPpt.status, 0, valPpt.stderr);
equal(parseJson(valPpt.stdout, 'valPpt').value.valid, true);
equal(parseJson(valPpt.stdout, 'valPpt').value.checks.zip, 'skipped');

const badMagicPath = join(out, 'not-a-ppt.bin');
await writeFile(badMagicPath, Buffer.from('hello world'));
const valBadMagic = runCli(['validate', badMagicPath]);
equal(valBadMagic.status, 1);
const badMagicPayload = parseJson(valBadMagic.stdout, 'valBadMagic');
equal(badMagicPayload.value.valid, false);
equal(badMagicPayload.value.errors[0].stage, 'magic');
equal(badMagicPayload.value.errors[0].reason, 'unknown-format');

const badZipPath = join(out, 'broken.pptx');
await writeFile(badZipPath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0xff, 0xff]));
const valBadZip = runCli(['validate', badZipPath]);
equal(valBadZip.status, 1);
const badZipPayload = parseJson(valBadZip.stdout, 'valBadZip');
equal(badZipPayload.value.valid, false);
equal(badZipPayload.value.errors[0].stage, 'zip');

// 12. 显式 `mcp --config` 子命令兼容 stdio MCP Server
const transport = new StdioClientTransport({ command: process.execPath, args: [cliPath, 'mcp', '--config', configPath], stderr: 'pipe' });
const client = new Client({ name: 'agent-cli-mcp-compat', version: '1.0.0' }, { capabilities: {} });
try {
  await client.connect(transport);
  equal(client.getServerVersion()?.version, manifest.version);
  const listed = await client.listTools();
  equal(listed.tools.length, 12);
} finally {
  await client.close();
}

// 核对工作目录未残留原子写入临时文件
check(!(await readdir(out)).some((name) => name.endsWith('.tmp')), '不得残留原子写入临时文件');

console.log(`Agent CLI 全子命令与 MCP 兼容通过（${assertions} 项断言${dist ? '，独立产物' : ''}）`);
