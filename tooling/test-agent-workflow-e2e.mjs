import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { bundleNode } from './lib/bundle-node.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/agent-workflow-e2e');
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

const cliPath = dist ? join(root, 'packages/agent-mcp/dist/cli.js') : join(out, 'cli.mjs');
if (!dist) {
  await bundleNode({ root, entry: join(root, 'packages/agent-mcp/src/cli.ts'), output: cliPath });
}
// 加载本机 Live 辅助模块用于模拟网页老师端（human peer）与 MCP 实时房间测试
const liveHarness = await bundleNode({
  root,
  entry: join(root, 'packages/agent-mcp/src/live/index.ts'),
  output: join(out, 'live-harness.mjs'),
});

const configPath = join(out, 'runtime.json');
await writeFile(
  configPath,
  JSON.stringify({
    measureModule: join(root, 'tooling/lib/agent-mcp-runtime.mjs'),
    rasterizerModule: join(root, 'tooling/lib/agent-mcp-runtime.mjs'),
  }),
);

function runCli(args, options = {}) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: root,
    encoding: 'utf8',
    input: options.input,
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function runCliAsync(args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', rejectPromise);
    child.once('close', (status) => resolvePromise({ status, stdout, stderr }));
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}\n原文：${text}`);
  }
}

async function waitForCondition(predicate, timeoutMs = 4000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`等待超时：${label}`);
}

/* ── 1. CLI icons + storyboard 生成多流程教学 PPTX（含自动 animationPlan） ── */

const iconsAll = runCli(['icons']);
equal(iconsAll.status, 0, iconsAll.stderr);
const iconsPayload = parseJson(iconsAll.stdout, 'iconsAll');
equal(iconsPayload.ok, true);
equal(iconsPayload.value.total, 36, '内置教学图标总数应为 36');

const iconsSearch = runCli(['icons', '--query', '显微镜', '--category', 'science']);
equal(iconsSearch.status, 0, iconsSearch.stderr);
const searchPayload = parseJson(iconsSearch.stdout, 'iconsSearch');
check(
  searchPayload.value.icons.some((icon) => icon.name === 'microscope'),
  '中文检索应命中 microscope',
);

const lessonOutline = {
  title: '细胞呼吸多流程实验课',
  slides: [
    {
      type: 'title',
      title: '细胞呼吸多流程实验课',
      subtitle: '从糖酵解到氧化磷酸化的教学演进',
      badge: '高中生物 · 实验专题',
      icon: 'flask',
      notes: '本课通过四步实验与互动问答梳理细胞呼吸全流程。',
    },
    {
      type: 'process-flow',
      title: '实验三步流程',
      subtitle: '逐步呈现节点、连线与核心现象',
      direction: 'horizontal',
      steps: [
        { title: '样本制备', description: '提取酵母菌悬浮液并分组', icon: 'flask', badge: '01' },
        { title: '恒温反应', description: '区分有氧与无氧培养条件', icon: 'clock', badge: '02' },
        { title: '产物检测', description: '检测二氧化碳与酒精生成', icon: 'chart', badge: '03' },
      ],
      summary: '每一步按节点→连线→下一节点顺序推进',
      notes: '[step:1] 先讲样本制备 [step:2] 再讲恒温反应条件 [step:3] 最后对照产物检测结果',
    },
    {
      type: 'step-solution',
      title: '能量产出推导',
      problemTitle: '核心问题',
      problem: '1 分子葡萄糖彻底氧化分解如何分阶段释放能量？',
      steps: [
        { label: '阶段一', content: '细胞质基质中进行糖酵解', formula: 'C6H12O6 → 2丙酮酸 + 少量ATP' },
        { label: '阶段二', content: '线粒体基质中丙酮酸彻底分解', formula: '2丙酮酸 + 6H2O → 6CO2 + [H]' },
        { label: '阶段三', content: '线粒体内膜氧化磷酸化释放大量能量', formula: '[H] + O2 → H2O + 大量ATP' },
      ],
      conclusion: '有氧呼吸三阶段共同完成高效能量转换',
    },
    {
      type: 'interactive-qa',
      title: '随堂互动检测',
      question: '哪一阶段产生 ATP 最多？',
      options: [
        { label: 'A', text: '第一阶段：糖酵解', explanation: '糖酵解仅产生少量 ATP。', correct: false },
        { label: 'B', text: '第三阶段：线粒体内膜', explanation: '正确！[H] 与氧结合释放大量能量。', correct: true },
      ],
      hint: '点击选项卡片展开解析',
    },
    {
      type: 'concept-cards',
      title: '核心概念速览',
      columns: 2,
      cards: [
        { title: '线粒体', description: '有氧呼吸主要场所', icon: 'atom', tag: '结构' },
        { title: 'ATP', description: '细胞直接能源物质', icon: 'bulb', tag: '能量' },
        { title: '酶催化', description: '温和条件高效反应', icon: 'gear', tag: '机制' },
        { title: '对照实验', description: '有氧无氧双组验证', icon: 'check', tag: '方法' },
      ],
    },
  ],
};

const outlineFile = join(out, 'lesson-outline.json');
const lessonPptx = join(out, 'lesson.pptx');
await writeFile(outlineFile, JSON.stringify(lessonOutline, null, 2));

const storyRes = runCli(['storyboard', '--outline', `@${outlineFile}`, '--out', lessonPptx, '--config', configPath]);
equal(storyRes.status, 0, storyRes.stderr);
const storyPayload = parseJson(storyRes.stdout, 'storyboard');
equal(storyPayload.ok, true);
equal(storyPayload.value.path, lessonPptx);
equal(storyPayload.value.bindings.length, 5);
equal(storyPayload.value.animationsApplied, true);
equal(storyPayload.value.lint.issues.length, 0, `storyboard 布局应零问题：${JSON.stringify(storyPayload.value.lint.issues)}`);
equal(
  storyPayload.value.animationLint.errorCount,
  0,
  `storyboard 动画应零错误：${JSON.stringify(storyPayload.value.animationLint.issues)}`,
);

/* ── 2. CLI animate（--read / --lint / --render-step / --recipe / --expand-steps） ── */

const animReadRes = runCli(['animate', lessonPptx, '--read']);
equal(animReadRes.status, 0, animReadRes.stderr);
const animRead = parseJson(animReadRes.stdout, 'animate --read');
check(animRead.value.slides.length === 5);
const flowSlideAnim = animRead.value.slides.find((s) => s.slideNumber === 2);
check(flowSlideAnim && flowSlideAnim.totalSteps >= 3, '第 2 页流程图应有至少 3 步原生动画');
const qaSlideAnim = animRead.value.slides.find((s) => s.slideNumber === 4);
check(qaSlideAnim && qaSlideAnim.interactiveSequences.length >= 2, '第 4 页互动问答应有触发器序列');

const animLintRes = runCli(['animate', lessonPptx, '--lint', '--fail-on-issues']);
equal(animLintRes.status, 0, animLintRes.stderr);
const animLint = parseJson(animLintRes.stdout, 'animate --lint');
equal(animLint.value.errorCount, 0);
equal(animLint.value.issueCount, 0);

const step0Svg = join(out, 'slide2-step0.svg');
const step2Svg = join(out, 'slide2-step2.svg');
const step2Png = join(out, 'slide2-step2.png');
const rStep0 = runCli([
  'animate',
  lessonPptx,
  '--render-step',
  '0',
  '--slide',
  '2',
  '--format',
  'svg',
  '--out',
  step0Svg,
  '--config',
  configPath,
]);
equal(rStep0.status, 0, rStep0.stderr);
const step0Payload = parseJson(rStep0.stdout, 'render-step 0');
check((await readFile(step0Svg, 'utf8')).includes('<svg'));

const rStep2 = runCli([
  'animate',
  lessonPptx,
  '--render-step',
  '2',
  '--slide',
  '2',
  '--format',
  'svg',
  '--out',
  step2Svg,
  '--config',
  configPath,
]);
equal(rStep2.status, 0, rStep2.stderr);
const step2Payload = parseJson(rStep2.stdout, 'render-step 2');
check(step0Payload.value.hiddenElementIds.length > step2Payload.value.hiddenElementIds.length, '第 0 步隐藏元素应多于第 2 步');

const rStep2Png = runCli([
  'animate',
  lessonPptx,
  '--render-step',
  '2',
  '--slide',
  '2',
  '--format',
  'png',
  '--scale',
  '1',
  '--out',
  step2Png,
  '--config',
  configPath,
]);
equal(rStep2Png.status, 0, rStep2Png.stderr);
const stepPngBytes = await readFile(step2Png);
equal(stepPngBytes[0], 0x89);
equal(stepPngBytes[1], 0x50);
equal(stepPngBytes[2], 0x4e);
equal(stepPngBytes[3], 0x47);

const morphPptx = join(out, 'lesson-morphed.pptx');
const morphRecipe = {
  kind: 'morph-evolve',
  durationMs: 700,
  changes: [{ target: { elementName: 'step-1-card' }, dy: -12 }],
  notes: '平滑演进后的流程图页',
};
const morphRes = runCli(['animate', lessonPptx, '--slide', '2', '--recipe', JSON.stringify(morphRecipe), '--out', morphPptx]);
equal(morphRes.status, 0, morphRes.stderr);
const morphInfo = parseJson(runCli(['info', morphPptx]).stdout, 'morphInfo');
equal(morphInfo.value.slideCount, 6, 'morph-evolve 应克隆并追加平滑演进页');

const expandedCliPptx = join(out, 'lesson-expanded-cli.pptx');
const expandCliRes = runCli(['animate', lessonPptx, '--expand-steps', '--out', expandedCliPptx]);
equal(expandCliRes.status, 0, expandCliRes.stderr);
const expandCliPayload = parseJson(expandCliRes.stdout, 'expand-steps');
check(expandCliPayload.value.outputSlideCount > expandCliPayload.value.sourceSlideCount, '按步展开页数应多于原页数');
equal(parseJson(runCli(['validate', expandedCliPptx]).stdout, 'validate expanded').value.valid, true);

/* ── 3. CLI 离线 replace 与 comments ────────────────────────────────── */

const descOffline = parseJson(runCli(['describe', lessonPptx, '--id-prefix', 'off-']).stdout, 'describe offline');
const slide2Offline = descOffline.value.slides[1];
const offlineIconEl = slide2Offline.elements.find((e) => e.name === 'step-1-icon');
const offlineTitleEl = slide2Offline.elements.find((e) => e.name === 'step-1-title');
check(offlineIconEl && offlineTitleEl, '流程图第 2 页应包含 step-1-icon 与 step-1-title');

const replacedOfflinePptx = join(out, 'lesson-replaced-offline.pptx');
const replaceIconRes = runCli([
  'replace',
  lessonPptx,
  '--id-prefix',
  'off-',
  '--id',
  offlineIconEl.id,
  '--icon',
  'microscope',
  '--color',
  '#0F766E',
  '--out',
  replacedOfflinePptx,
]);
equal(replaceIconRes.status, 0, replaceIconRes.stderr);
const replaceIconPayload = parseJson(replaceIconRes.stdout, 'replace icon');
equal(replaceIconPayload.value.replacement.preservedId, true);
equal(replaceIconPayload.value.replacement.mode, 'vector-in-place');

const commentedPptx = join(out, 'lesson-commented.pptx');
const addCmtRes = runCli([
  'comments',
  replacedOfflinePptx,
  '--id-prefix',
  'off-',
  '--add',
  '--slide',
  '2',
  '--author',
  '李老师',
  '--text',
  '请核对第一步实验说明',
  '--element',
  offlineTitleEl.id,
  '--step',
  '1',
  '--out',
  commentedPptx,
]);
equal(addCmtRes.status, 0, addCmtRes.stderr);
const addedComment = parseJson(addCmtRes.stdout, 'comments --add').value.comment;
equal(addedComment.status, 'open');
equal(addedComment.elementId, offlineTitleEl.id);
equal(addedComment.animationStep, 1);

const listedOpenOffline = parseJson(runCli(['comments', commentedPptx, '--list', '--status', 'open']).stdout, 'comments --list open');
equal(listedOpenOffline.value.total, 1);
const persistedCid = listedOpenOffline.value.comments[0].id;
equal(listedOpenOffline.value.comments[0].elementId, offlineTitleEl.id);
equal(listedOpenOffline.value.comments[0].animationStep, 1);

const repliedCommentPptx = join(out, 'lesson-comment-replied.pptx');
const replyCmtRes = runCli([
  'comments',
  commentedPptx,
  '--id-prefix',
  'off-',
  '--reply',
  '--slide',
  '2',
  '--id',
  persistedCid,
  '--author',
  'AI 助教',
  '--text',
  '收到，准备调整',
  '--out',
  repliedCommentPptx,
]);
equal(replyCmtRes.status, 0, replyCmtRes.stderr);

const listedAfterReply = parseJson(
  runCli(['comments', repliedCommentPptx, '--list', '--status', 'open']).stdout,
  'comments --list after reply',
);
equal(listedAfterReply.value.total, 1);
equal(listedAfterReply.value.comments[0].replies.length, 1);
const cidForResolve = listedAfterReply.value.comments[0].id;

const resolvedCommentPptx = join(out, 'lesson-comment-resolved.pptx');
const resolveCmtRes = runCli([
  'comments',
  repliedCommentPptx,
  '--id-prefix',
  'off-',
  '--resolve',
  '--slide',
  '2',
  '--id',
  cidForResolve,
  '--author',
  'AI 助教',
  '--reply',
  '已核对并同步',
  '--out',
  resolvedCommentPptx,
]);
equal(resolveCmtRes.status, 0, resolveCmtRes.stderr);
const listedResolved = parseJson(runCli(['comments', resolvedCommentPptx, '--list', '--status', 'resolved']).stdout, 'comments --list');
equal(listedResolved.value.total, 1);
equal(listedResolved.value.comments[0].replies.length, 2);

/* ── 4. serve 启动房间 + 模拟老师打锚点批注 + live 原位换 Icon/文字/解决批注 + 优雅落盘 ── */

const liveToken = 'e2e-room-token';
const serveChild = spawn(
  process.execPath,
  [cliPath, 'serve', lessonPptx, '--room', 'bio-lesson', '--port', '0', '--token', liveToken, '--persist'],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
);

let teacherPeer = null;
try {
  const readyLine = await new Promise((resolveReady, rejectReady) => {
    let buffer = '';
    let stderrBuf = '';
    const timer = setTimeout(() => rejectReady(new Error(`serve 启动超时，stderr=${stderrBuf}`)), 10_000);
    serveChild.stdout.setEncoding('utf8');
    serveChild.stderr.setEncoding('utf8');
    serveChild.stderr.on('data', (chunk) => {
      stderrBuf += chunk;
    });
    serveChild.stdout.on('data', (chunk) => {
      buffer += chunk;
      const idx = buffer.indexOf('\n');
      if (idx >= 0) {
        clearTimeout(timer);
        resolveReady(buffer.slice(0, idx));
      }
    });
    serveChild.once('exit', (code) => {
      clearTimeout(timer);
      rejectReady(new Error(`serve 提前退出（code=${code}），stderr=${stderrBuf}`));
    });
  });

  const serveReady = parseJson(readyLine, 'serve ready');
  equal(serveReady.ok, true);
  equal(serveReady.value.roomId, 'bio-lesson');
  equal(serveReady.value.tokenProtected, true);
  check(serveReady.value.wsUrl.startsWith('ws://127.0.0.1:'));
  check(serveReady.value.previewUrl.includes('room=bio-lesson'));

  const wsUrl = serveReady.value.wsUrl;

  // 模拟网页老师端连接房间并在第 2 页 step-1-icon / step-1-title 打锚点批注
  teacherPeer = await liveHarness.connectLiveAgentPeer({
    serverUrl: wsUrl,
    roomId: 'bio-lesson',
    name: '王老师',
    role: 'human',
    token: liveToken,
  });
  const teacherActivities = [];
  teacherPeer.onAiActivity((event) => teacherActivities.push(event));

  const liveDescRes = await runCliAsync(['live', 'describe', '--ws', wsUrl, '--room', 'bio-lesson', '--token', liveToken]);
  equal(liveDescRes.status, 0, liveDescRes.stderr);
  const liveDesc = parseJson(liveDescRes.stdout, 'live describe');
  const liveSlide2 = liveDesc.value.slides[1];
  const liveStep1Icon = liveSlide2.elements.find((e) => e.name === 'step-1-icon');
  const liveStep1Title = liveSlide2.elements.find((e) => e.name === 'step-1-title');
  check(liveStep1Icon && liveStep1Title, 'live describe 应找到 step-1-icon 与 step-1-title');

  const teacherPin = teacherPeer.addPinComment({
    slideNumber: 2,
    elementId: liveStep1Icon.id,
    animationStep: 1,
    author: '王老师',
    text: '请把第一步图标换成显微镜，标题改成「显微观察采样」',
  });
  check(teacherPin.id && teacherPin.status === 'open');
  await new Promise((r) => setTimeout(r, 60));

  const liveStatusRes = await runCliAsync(['live', 'status', '--ws', wsUrl, '--room', 'bio-lesson', '--token', liveToken]);
  equal(liveStatusRes.status, 0, liveStatusRes.stderr);
  const liveStatus = parseJson(liveStatusRes.stdout, 'live status');
  check(
    liveStatus.value.peers.some((p) => p.name === '王老师' && p.role === 'human'),
    '房间应显示在线老师',
  );

  const liveCommentsRes = await runCliAsync([
    'live',
    'comments',
    '--ws',
    wsUrl,
    '--room',
    'bio-lesson',
    '--token',
    liveToken,
    '--status',
    'open',
  ]);
  equal(liveCommentsRes.status, 0, liveCommentsRes.stderr);
  const liveComments = parseJson(liveCommentsRes.stdout, 'live comments');
  equal(liveComments.value.total, 1);
  equal(liveComments.value.comments[0].id, teacherPin.id);
  equal(liveComments.value.comments[0].elementId, liveStep1Icon.id);
  equal(liveComments.value.comments[0].animationStep, 1);

  // Agent 通过 live 原位换 SVG Icon
  const liveSwapIconRes = await runCliAsync([
    'live',
    'replace',
    '--ws',
    wsUrl,
    '--room',
    'bio-lesson',
    '--token',
    liveToken,
    '--name',
    '教学助手',
    '--id',
    liveStep1Icon.id,
    '--icon',
    'microscope',
    '--color',
    '#2563EB',
    '--step',
    '1',
    '--summary',
    '已将第一步图标原位替换为显微镜',
  ]);
  equal(liveSwapIconRes.status, 0, liveSwapIconRes.stderr);
  const liveSwapIcon = parseJson(liveSwapIconRes.stdout, 'live replace icon');
  equal(liveSwapIcon.value.replacement.preservedId, true);

  // Agent 通过 live 原位换文字
  const liveSwapTextRes = await runCliAsync([
    'live',
    'replace',
    '--ws',
    wsUrl,
    '--room',
    'bio-lesson',
    '--token',
    liveToken,
    '--name',
    '教学助手',
    '--id',
    liveStep1Title.id,
    '--text',
    '显微观察采样',
    '--auto-fit',
    '--summary',
    '已将第一步标题更新为显微观察采样',
  ]);
  equal(liveSwapTextRes.status, 0, liveSwapTextRes.stderr);

  // Agent 解决老师批注并回复
  const liveResolveRes = await runCliAsync([
    'live',
    'resolve-comment',
    '--ws',
    wsUrl,
    '--room',
    'bio-lesson',
    '--token',
    liveToken,
    '--slide',
    '2',
    '--id',
    teacherPin.id,
    '--author',
    '教学助手',
    '--reply',
    '已替换显微镜图标并更新标题',
    '--summary',
    '已处理王老师批注',
  ]);
  equal(liveResolveRes.status, 0, liveResolveRes.stderr);

  await waitForCondition(
    () => teacherActivities.length >= 3 && teacherPeer.listReviewComments({ status: 'resolved' }).some((c) => c.id === teacherPin.id),
    4000,
    '老师端同步收到 3 条 ai-activity 与已解决批注',
  );
  check(
    teacherActivities.some((ev) => ev.affectedElements.includes(liveStep1Icon.id)),
    'ai-activity 应高亮受影响的图标元素',
  );
  check(
    teacherActivities.some((ev) => ev.affectedElements.includes(liveStep1Title.id)),
    'ai-activity 应高亮受影响的标题元素',
  );

  await teacherPeer.close();
  teacherPeer = null;

  // 发送 SIGTERM 验证 serve 优雅落盘并退出码为 0
  const exitCode = await new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => rejectExit(new Error('serve 收到 SIGTERM 后未按期退出')), 8000);
    serveChild.once('exit', (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
    serveChild.kill('SIGTERM');
  });
  equal(exitCode, 0, 'serve 收到 SIGTERM 应优雅退出并返回 0');

  // 校验 --persist 已将实时房间改动写回 lesson.pptx
  const persistedDesc = parseJson(runCli(['describe', lessonPptx]).stdout, 'persisted describe');
  const persistedTitle = persistedDesc.value.slides[1].elements.find((e) => e.name === 'step-1-title');
  check(
    persistedTitle.paragraphs
      .map((p) => p.text)
      .join('')
      .includes('显微观察采样'),
    'serve --persist 退出落盘后应保留实时修改后的标题文字',
  );
  const persistedComments = parseJson(runCli(['comments', lessonPptx, '--list', '--status', 'resolved']).stdout, 'persisted comments');
  equal(persistedComments.value.total, 1, 'serve --persist 退出落盘后应保留已解决的批注');
} finally {
  if (teacherPeer) await teacherPeer.close().catch(() => undefined);
  if (serveChild.exitCode === null) serveChild.kill('SIGKILL');
}

/* ── 5. CLI export（展开动画步导出 standalone-html 与 pptx 并重开验证） ── */

const handoutHtml = join(out, 'lesson-handout.html');
const expHtmlRes = runCli([
  'export',
  lessonPptx,
  '--format',
  'standalone-html',
  '--expand-steps',
  '--show-notes',
  '--show-comments',
  '--out',
  handoutHtml,
  '--config',
  configPath,
]);
equal(expHtmlRes.status, 0, expHtmlRes.stderr);
const expHtmlPayload = parseJson(expHtmlRes.stdout, 'export standalone-html');
check(expHtmlPayload.value.pageCount > expHtmlPayload.value.slideCount, 'standalone-html 展开页数应多于原页数');
const htmlContent = await readFile(handoutHtml, 'utf8');
check(htmlContent.includes('<svg') && htmlContent.includes('显微观察采样'), 'standalone-html 应内联 SVG 并包含更新后的文字');
check(htmlContent.includes('已替换显微镜图标并更新标题'), 'standalone-html 开启 --show-comments 应包含批注附录');

const handoutPptx = join(out, 'lesson-handout-expanded.pptx');
const expPptxRes = runCli(['export', lessonPptx, '--format', 'pptx', '--expand-steps', '--out', handoutPptx]);
equal(expPptxRes.status, 0, expPptxRes.stderr);
const expPptxPayload = parseJson(expPptxRes.stdout, 'export pptx expand-steps');
check(expPptxPayload.value.slideCount > 5, '按步展开导出的 PPTX 页数应多于原 5 页');
equal(parseJson(runCli(['validate', handoutPptx]).stdout, 'validate handoutPptx').value.valid, true);
const reopenedAnim = parseJson(runCli(['animate', handoutPptx, '--read']).stdout, 'reopened expanded animations');
check(
  reopenedAnim.value.slides.every((s) => s.mainSequence.length === 0),
  '展开后的静帧 PPTX 不应残留未展开的主动画步',
);

const svgOutDir = join(out, 'exported-svgs');
const expSvgRes = runCli(['export', lessonPptx, '--format', 'svg', '--slides', '1,2', '--out', svgOutDir, '--config', configPath]);
equal(expSvgRes.status, 0, expSvgRes.stderr);
equal(parseJson(expSvgRes.stdout, 'export svg').value.pages.length, 2);
check((await readdir(svgOutDir)).length === 2);

/* ── 6. 真实 stdio MCP Client 全量 17 个新增工具与实时房间同步闭环 ──── */

const mcpLiveServer = liveHarness.createLiveRoomServer({ host: '127.0.0.1', port: 0, token: 'mcp-tok' });
const mcpLiveAddr = await mcpLiveServer.start();
const transport = new StdioClientTransport({ command: process.execPath, args: [cliPath, '--config', configPath], stderr: 'pipe' });
const mcpClient = new Client({ name: 'agent-workflow-e2e', version: '1.0.0' }, { capabilities: {} });

try {
  await mcpClient.connect(transport);
  const callTool = async (name, args) => {
    const res = await mcpClient.callTool({ name, arguments: args });
    check(!res.isError, `MCP ${name} 失败：${JSON.stringify(res)}`);
    return JSON.parse(res.content[0].text).value;
  };

  const icons = await callTool('ppt_icons', { query: '灯泡' });
  check(
    icons.icons.some((icon) => icon.name === 'bulb'),
    'MCP ppt_icons 中文检索应命中 bulb',
  );

  const mcpDeckPath = join(out, 'mcp-storyboard.pptx');
  const mcpStory = await callTool('ppt_storyboard', {
    outline: lessonOutline,
    path: mcpDeckPath,
    template: 'editorial',
  });
  equal(mcpStory.animationsApplied, true);
  equal(mcpStory.animationLint.errorCount, 0);

  const opened = await callTool('ppt_open', { path: mcpDeckPath });
  const sid = opened.sessionId;

  const animReadMcp = await callTool('ppt_animations_read', { sessionId: sid, slideNumber: 2 });
  check(animReadMcp.totalSteps >= 3, 'MCP ppt_animations_read 应读出流程图动画');

  const animLintMcp = await callTool('ppt_animation_lint', { sessionId: sid });
  equal(animLintMcp.errorCount, 0);

  const mcpStepSvg = join(out, 'mcp-step-1.svg');
  const renderedStep = await callTool('ppt_render_step', {
    sessionId: sid,
    slideNumber: 2,
    stepIndex: 1,
    format: 'svg',
    path: mcpStepSvg,
  });
  equal(renderedStep.path, mcpStepSvg);
  check((await readFile(mcpStepSvg, 'utf8')).includes('<svg'));

  const mcpDesc = await callTool('ppt_describe', { sessionId: sid });
  const mcpIconEl = mcpDesc.slides[1].elements.find((e) => e.name === 'step-1-icon');
  const mcpTitleEl = mcpDesc.slides[1].elements.find((e) => e.name === 'step-1-title');

  const replacedAssetMcp = await callTool('ppt_replace_asset', {
    sessionId: sid,
    elementId: mcpIconEl.id,
    source: { kind: 'icon', name: 'atom', color: '#7C3AED' },
  });
  equal(replacedAssetMcp.preservedId, true);

  const replacedTextMcp = await callTool('ppt_replace_text', {
    sessionId: sid,
    elementId: mcpTitleEl.id,
    text: 'MCP 原位更新标题',
    autoFit: true,
  });
  equal(replacedTextMcp.text, 'MCP 原位更新标题');

  const addedCmtMcp = await callTool('ppt_comments_add', {
    sessionId: sid,
    slideNumber: 2,
    elementId: mcpTitleEl.id,
    animationStep: 1,
    author: '陈老师',
    text: 'MCP 锚点批注',
  });
  const listedCmtMcp = await callTool('ppt_comments_list', { sessionId: sid, status: 'open' });
  equal(listedCmtMcp.total, 1);
  const resolvedCmtMcp = await callTool('ppt_comments_resolve', {
    sessionId: sid,
    slideNumber: 2,
    commentId: addedCmtMcp.id,
    reply: { author: 'MCP 助教', text: '已处理' },
  });
  equal(resolvedCmtMcp.comment.status, 'resolved');

  const animateMcp = await callTool('ppt_animate', {
    sessionId: sid,
    slideNumber: 5,
    recipe: {
      kind: 'sequence-focus',
      steps: [{ targets: [{ elementName: 'concept-1-card' }] }, { targets: [{ elementName: 'concept-2-card' }] }],
    },
  });
  equal(animateMcp.animationLint.errorCount, 0);

  const mcpExpandedPath = join(out, 'mcp-expanded.pptx');
  const expandedMcp = await callTool('ppt_expand_steps', { sessionId: sid, path: mcpExpandedPath });
  check(expandedMcp.outputSlideCount > expandedMcp.sourceSlideCount);

  const mcpHtmlPath = join(out, 'mcp-export.html');
  const exportedMcp = await callTool('ppt_export', {
    sessionId: sid,
    format: 'standalone-html',
    path: mcpHtmlPath,
    expandSteps: true,
    showComments: true,
  });
  equal(exportedMcp.path, mcpHtmlPath);
  check((await readFile(mcpHtmlPath, 'utf8')).includes('MCP 原位更新标题'));

  // MCP LiveRoom 绑定、自动同步与手动 sync/status/disconnect
  const liveConnected = await callTool('ppt_live_connect', {
    sessionId: sid,
    wsUrl: mcpLiveAddr.wsUrl,
    roomId: 'mcp-live-room',
    token: 'mcp-tok',
    pushCurrent: true,
  });
  equal(liveConnected.connected, true);
  check(liveConnected.pushedBytes > 0);

  const statusBefore = await callTool('ppt_live_status', { sessionId: sid });
  equal(statusBefore.connected, true);
  equal(statusBefore.roomId, 'mcp-live-room');

  // 通过标准 ppt_replace_text 改字触发 autoSync
  await callTool('ppt_replace_text', {
    sessionId: sid,
    elementId: mcpTitleEl.id,
    text: 'MCP 实时推送标题',
  });
  const syncedPush = await callTool('ppt_live_sync', {
    sessionId: sid,
    direction: 'push',
    summary: '同步 MCP 实时推送标题',
    affectedSlides: [mcpDesc.slides[1].id],
    affectedElements: [mcpTitleEl.id],
  });
  equal(syncedPush.direction, 'push');
  check(syncedPush.bytes > 0);

  const syncedPull = await callTool('ppt_live_sync', { sessionId: sid, direction: 'pull' });
  equal(syncedPull.direction, 'pull');

  const materializedPath = join(out, 'mcp-live-materialized.pptx');
  await mcpLiveServer.exportRoomSnapshot('mcp-live-room', materializedPath);
  const matDesc = parseJson(runCli(['describe', materializedPath]).stdout, 'materialized describe');
  const matTitle = matDesc.value.slides[1].elements.find((e) => e.name === 'step-1-title');
  check(
    matTitle.paragraphs
      .map((p) => p.text)
      .join('')
      .includes('MCP 实时推送标题'),
    'LiveRoom 物化快照应包含 MCP 同步的新标题',
  );

  const liveDisconnected = await callTool('ppt_live_disconnect', { sessionId: sid });
  equal(liveDisconnected.disconnected, true);

  await callTool('ppt_close', { sessionId: sid });
} finally {
  await mcpClient.close().catch(() => undefined);
  await mcpLiveServer.close().catch(() => undefined);
}

console.log(`✓ Agent 全链路端到端工作流测试通过（${assertions} 项断言${dist ? '，独立产物' : ''}）`);
