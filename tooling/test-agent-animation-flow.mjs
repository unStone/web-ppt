/**
 * Agent 多流程动画引擎独立测试套件：
 * 覆盖：
 * 1) 95 项动画预设与贝塞尔路径封装、读出层（含外部触发器固件）spid→ElementId 确定性映射；
 * 2) 全部 5 种高层流程编排原语（sequence-focus / flow-build / trigger-reveal / morph-evolve / timeline-patch）
 *    以及纯数据 AnimationPlan 批量编译、保存重开零报错；
 * 3) 分步静态渲染 renderSlideAtStep(0..N)（SVG 与 Resvg PNG、dim 透明度、motion 终态、交互触发步、组 visibility 继承无覆盖）；
 * 4) 确定性动画 Lint（正例零告警 + 孤立退场 / 同位置未退场重叠 / 连线早于节点 / 目标或触发器缺失或隐藏 / 步数超限 / 未实现预设回退 全部反例）；
 * 5) 按动画点击步展开静帧讲义 expandSlideAnimationSteps（保存产物重开零报错、每帧可见元素与 dim/motion/分步备注验证、原 doc 零副作用）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { bundleNode } from './lib/bundle-node.mjs';
import { measureText, rasterize } from './lib/agent-mcp-runtime.mjs';
import { deck, label, nextShapeId, px, slideXml, solid, sp } from './lib/ooxml.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/agent-animation-flow');
mkdirSync(out, { recursive: true });

const entry = join(out, 'entry.mjs');
writeFileSync(
  entry,
  `export * as core from ${JSON.stringify(join(root, 'packages/core/src/index.ts'))};
export * as edit from ${JSON.stringify(join(root, 'packages/edit-core/src/index.ts'))};
export * as gallery from ${JSON.stringify(join(root, 'packages/edit-core/src/animations/index.ts'))};
export * as anim from ${JSON.stringify(join(root, 'packages/agent-mcp/src/animations/index.ts'))};
`,
);

const { core, edit, anim } = await bundleNode({ root, entry, output: join(out, 'bundle.mjs') });

let passedCount = 0;
function check(condition, message) {
  assert.ok(condition, message);
  passedCount++;
}
function checkEqual(actual, expected, message) {
  assert.equal(actual, expected, message);
  passedCount++;
}
function checkDeepEqual(actual, expected, message) {
  assert.deepEqual(actual, expected, message);
  passedCount++;
}

async function openEditor(bytes, idPrefix = 'af-') {
  const pres = await core.parse(bytes, { edit: true, keepPackage: true, lazy: false });
  const doc = edit.createDoc(pres, { idPrefix });
  const editor = new edit.Editor(doc);
  return {
    pres,
    doc,
    editor,
    dispose() {
      editor.dispose();
      edit.disposeDoc(doc);
      pres.dispose?.();
    },
  };
}

function makeGroupXml({ name, x, y, w, h, children }) {
  const gid = nextShapeId();
  return `<p:grpSp>
<p:nvGrpSpPr><p:cNvPr id="${gid}" name="${name}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="${px(x)}" y="${px(y)}"/><a:ext cx="${px(w)}" cy="${px(h)}"/><a:chOff x="${px(x)}" y="${px(y)}"/><a:chExt cx="${px(w)}" cy="${px(h)}"/></a:xfrm></p:grpSpPr>
${children.join('\n')}
</p:grpSp>`;
}

// ---------------------------------------------------------------------------
// 1. 预设封装与外部固件读出测试
// ---------------------------------------------------------------------------
{
  const allPresets = anim.listAnimationPresets();
  checkEqual(allPresets.length, 95, '应封装全部 95 项动画预设');
  const supported = anim.listAnimationPresets({ playbackSupportedOnly: true });
  const unsupported = allPresets.filter((p) => !p.playbackSupported);
  checkEqual(supported.length, 44, '应有 44 项浏览器原生支持预设');
  checkEqual(unsupported.length, 51, '应有 51 项浏览器回退预设');
  check(anim.getAnimationPreset('wipeIn')?.options.includes('left'), 'wipeIn 应支持 left 方向选项');
  checkEqual(anim.getAnimationPreset('appear')?.timed, false, 'appear 应为非计时瞬时预设');

  const paths = anim.listMotionPathPresets();
  check(Object.keys(paths).length >= 7, '应提供至少 7 种内置运动路径');
  const reversedArc = anim.reverseMotionPath(paths.arc);
  checkEqual(reversedArc.length, paths.arc.length, '反转三次贝塞尔路径应保持段数不变');

  // 读出仓库自带的触发器固件
  const triggerFixture = readFileSync(join(root, 'fixtures/sample-animation-trigger.pptx'));
  const opened = await openEditor(triggerFixture, 'trig-');
  try {
    const summary1 = anim.readPresentationAnimations(opened.doc);
    const summary2 = anim.readPresentationAnimations(opened.doc);
    checkDeepEqual(summary1, summary2, '连续两次读取动画摘要必须确定性一致');
    check(summary1.slides[0].interactiveSequences.length >= 1, '应读出触发器固件中的交互序列');
    const seq = summary1.slides[0].interactiveSequences[0];
    check(seq.triggerId !== null && !seq.triggerMissing, '触发器 spid 应映射回 EditDoc 稳定 elementId');
    check(
      seq.steps.every((s) => s.targetId !== null && !s.targetMissing),
      '交互序列目标 spid 应全部映射回稳定 elementId',
    );
  } finally {
    opened.dispose();
  }
}

// ---------------------------------------------------------------------------
// 2. sequence-focus：多步骤依次出现 + 上一步自动 dim + 同位置解说框交替显隐
// ---------------------------------------------------------------------------
{
  const hostBytes = deck({
    name: 'SequenceFocus',
    width: 1280,
    height: 720,
    slides: [
      slideXml(
        [
          sp({ x: 80, y: 30, w: 1120, h: 64, name: 'slide-title', fill: solid('1E3A8A'), text: label('核心流程演示', 2400, 'FFFFFF') }),
          sp({
            x: 80,
            y: 140,
            w: 320,
            h: 160,
            name: 'step-1-card',
            fill: solid('2563EB'),
            text: label('步骤 1：提出问题', 1600, 'FFFFFF'),
          }),
          sp({
            x: 480,
            y: 140,
            w: 320,
            h: 160,
            name: 'step-2-card',
            fill: solid('059669'),
            text: label('步骤 2：实验验证', 1600, 'FFFFFF'),
          }),
          sp({
            x: 880,
            y: 140,
            w: 320,
            h: 160,
            name: 'step-3-card',
            fill: solid('D97706'),
            text: label('步骤 3：归纳结论', 1600, 'FFFFFF'),
          }),
          // 三个同位置解说框：正确交替显隐时不应报重叠
          sp({
            x: 80,
            y: 380,
            w: 1120,
            h: 200,
            name: 'callout-1',
            fill: solid('EFF6FF'),
            text: label('解说 1：明确现象与假设', 1600, '1E3A8A'),
          }),
          sp({
            x: 80,
            y: 380,
            w: 1120,
            h: 200,
            name: 'callout-2',
            fill: solid('ECFDF5'),
            text: label('解说 2：控制单一变量采集数据', 1600, '065F46'),
          }),
          sp({
            x: 80,
            y: 380,
            w: 1120,
            h: 200,
            name: 'callout-3',
            fill: solid('FFFBEB'),
            text: label('解说 3：总结通用公式并迁移应用', 1600, '92400E'),
          }),
        ].join(''),
      ),
    ],
  });

  const opened = await openEditor(hostBytes, 'seq-');
  try {
    const slideId = opened.doc.slideOrder[0];
    const step2Id = anim.resolveElementRef(opened.doc, slideId, 'step-2-card');

    const result = anim.applyFlowRecipe(opened.editor, 1, {
      kind: 'sequence-focus',
      steps: [
        { targets: ['step-1-card'], callout: 'callout-1', entrancePreset: 'fadeIn' },
        { targets: [{ elementId: step2Id }], callout: { elementName: 'callout-2' }, entrancePreset: 'zoomIn' },
        { targets: ['step-3-card'], callout: 'callout-3', entrancePreset: 'flyIn', entranceOption: 'bottom' },
      ],
    });

    checkEqual(result.kind, 'sequence-focus', 'sequence-focus 返回类型正确');
    checkEqual(result.summary.totalClickGroups, 3, '3 步聚焦应生成 3 个点击批次');

    // Lint 必须零错误、零重叠、零孤立退场
    const lintReport = anim.lintAnimations(opened.doc);
    checkEqual(lintReport.ok, true, '合规 sequence-focus 应通过动画 lint');
    checkEqual(lintReport.issueCount, 0, `合规 sequence-focus 不应有任何告警，实际：${JSON.stringify(lintReport.issues)}`);

    // 保存并重开验证零报错与结构保留
    const savedBytes = await opened.editor.save();
    writeFileSync(join(out, 'sequence-focus.pptx'), savedBytes);
    const reopened = await openEditor(savedBytes, 'seq-re-');
    try {
      const reSummary = anim.readSlideAnimations(reopened.doc, 1);
      checkEqual(reSummary.totalClickGroups, 3, '保存重开后保持 3 个点击批次');
      checkEqual(reSummary.mainSequence.filter((s) => s.after === 'dim').length, 2, '前 2 个步骤应有自动 dim 标记');
      checkEqual(reSummary.mainSequence.filter((s) => s.kind === 'exit').length, 2, '前 2 个解说框应自动配对退场');

      // 分步渲染 0..3 验证每步真实可见性与 dim 透明度
      const r0 = await anim.renderSlideAtStep(reopened.doc, 1, 0, { measureText });
      const r1 = await anim.renderSlideAtStep(reopened.doc, 1, 1, { measureText });
      const r2 = await anim.renderSlideAtStep(reopened.doc, 1, 2, { measureText });
      const r3 = await anim.renderSlideAtStep(reopened.doc, 1, 3, { measureText });

      const idOf = (name) => anim.resolveElementRef(reopened.doc, reopened.doc.slideOrder[0], name);
      const titleId = idOf('slide-title');
      const c1 = idOf('step-1-card');
      const c2 = idOf('step-2-card');
      const c3 = idOf('step-3-card');
      const call1 = idOf('callout-1');
      const call2 = idOf('callout-2');
      const call3 = idOf('callout-3');

      check(r0.visibleElementIds.includes(titleId), '步 0：常驻标题可见');
      checkEqual(r0.visibleElementIds.length, 1, '步 0：仅常驻标题可见，6 个动画元素隐藏');
      check(r0.hiddenElementIds.includes(c1) && r0.hiddenElementIds.includes(call1), '步 0：卡片与解说框均隐藏');
      check(r0.data.includes('visibility="hidden"'), '步 0 SVG 应包含 visibility="hidden"');

      check(r1.visibleElementIds.includes(c1) && r1.visibleElementIds.includes(call1), '步 1：焦点 1 与解说 1 可见');
      check(r1.hiddenElementIds.includes(c2) && r1.hiddenElementIds.includes(call2), '步 1：焦点 2 与解说 2 仍隐藏');
      checkEqual(r1.dimmedElementIds.length, 0, '步 1：尚无变暗元素');

      check(
        r2.visibleElementIds.includes(c1) && r2.visibleElementIds.includes(c2) && r2.visibleElementIds.includes(call2),
        '步 2：焦点 1、焦点 2、解说 2 可见',
      );
      check(r2.hiddenElementIds.includes(call1), '步 2：解说 1 已自动退场隐藏');
      checkDeepEqual(r2.dimmedElementIds, [c1], '步 2：焦点 1 自动变暗(dim)');
      check(r2.data.includes('opacity="0.4"'), '步 2 SVG 应为变暗元素写入 opacity="0.4"');

      check(r3.visibleElementIds.includes(c3) && r3.visibleElementIds.includes(call3), '步 3：焦点 3 与解说 3 可见');
      check(r3.hiddenElementIds.includes(call1) && r3.hiddenElementIds.includes(call2), '步 3：前两步解说均已退场隐藏');
      check(
        r3.dimmedElementIds.includes(c1) && r3.dimmedElementIds.includes(c2) && !r3.dimmedElementIds.includes(c3),
        '步 3：焦点 1/2 变暗、焦点 3 保持高亮',
      );

      // 分步 PNG 渲染测试（真实 Resvg）
      const png0 = await anim.renderSlideAtStep(reopened.doc, 1, 0, { format: 'png', measureText, rasterize, scale: 1 });
      const png3 = await anim.renderSlideAtStep(reopened.doc, 1, 3, { format: 'png', measureText, rasterize, scale: 1 });
      const bytes0 = Buffer.from(png0.data, 'base64');
      const bytes3 = Buffer.from(png3.data, 'base64');
      checkEqual(bytes0.subarray(0, 4).toString('hex'), '89504e47', '分步 PNG 输出应具备合法 PNG 文件头');
      check(Buffer.compare(bytes0, bytes3) !== 0, '步 0 与步 3 的分步 PNG 渲染像素必须有实质差异');

      // 越界步号应抛出稳定 StepRenderError
      await assert.rejects(
        () => anim.renderSlideAtStep(reopened.doc, 1, 4, { measureText }),
        (err) => err instanceof anim.StepRenderError && err.reason === 'invalid-step-index',
      );
      passedCount++;
    } finally {
      reopened.dispose();
    }
  } finally {
    opened.dispose();
  }
}

// ---------------------------------------------------------------------------
// 3. flow-build：拓扑级联构建 + 插入新节点 / 重排后自动重算序号与擦除方向
// ---------------------------------------------------------------------------
{
  const flowBytes = deck({
    name: 'FlowBuild',
    width: 1280,
    height: 720,
    slides: [
      slideXml(
        [
          // 节点 A（左上）、节点 B（右上）、节点 C（右下）、节点 M（上方中间待插入）
          sp({ x: 80, y: 120, w: 220, h: 120, name: 'node-A', fill: solid('2563EB'), text: label('输入数据', 1600, 'FFFFFF') }),
          sp({ x: 320, y: 165, w: 120, h: 30, prst: 'rightArrow', name: 'edge-A-B', fill: solid('64748B') }),
          sp({ x: 460, y: 120, w: 220, h: 120, name: 'node-B', fill: solid('059669'), text: label('模型计算', 1600, 'FFFFFF') }),
          sp({ x: 555, y: 260, w: 30, h: 120, prst: 'downArrow', name: 'edge-B-C', fill: solid('64748B') }),
          sp({ x: 460, y: 400, w: 220, h: 120, name: 'node-C', fill: solid('D97706'), text: label('输出结果', 1600, 'FFFFFF') }),
          // 额外待插入节点与连线（在 C 左侧，模拟从右向左的蛇形回流）
          sp({ x: 320, y: 445, w: 120, h: 30, prst: 'leftArrow', name: 'edge-C-D', fill: solid('64748B') }),
          sp({ x: 80, y: 400, w: 220, h: 120, name: 'node-D', fill: solid('7C3AED'), text: label('反馈迭代', 1600, 'FFFFFF') }),
          // 节点 M（放在 A、B 下方待插入替换）
          sp({ x: 80, y: 270, w: 220, h: 90, name: 'node-M', fill: solid('0891B2'), text: label('预处理校验', 1600, 'FFFFFF') }),
          sp({ x: 175, y: 242, w: 30, h: 24, prst: 'downArrow', name: 'edge-A-M', fill: solid('64748B') }),
          sp({ x: 310, y: 240, w: 130, h: 30, prst: 'rightArrow', name: 'edge-M-B', fill: solid('64748B') }),
        ].join(''),
      ),
    ],
  });

  const opened = await openEditor(flowBytes, 'flow-');
  try {
    // 故意乱序传入 nodes，验证拓扑排序自动理顺为 A -> B -> C -> D
    const baseRecipe = {
      kind: 'flow-build',
      nodes: [
        { id: 'C', targets: ['node-C'] },
        { id: 'A', targets: ['node-A'] },
        { id: 'D', targets: ['node-D'] },
        { id: 'B', targets: ['node-B'] },
      ],
      edges: [
        { from: 'A', to: 'B', connector: 'edge-A-B' },
        { from: 'B', to: 'C', connector: 'edge-B-C' },
        { from: 'C', to: 'D', connector: 'edge-C-D' },
      ],
    };

    const res1 = anim.applyFlowRecipe(opened.editor, 1, baseRecipe);
    checkDeepEqual(res1.metadata.orderedNodeIds, ['A', 'B', 'C', 'D'], '拓扑排序应自动输出 A->B->C->D');
    checkEqual(res1.metadata.edgeDirections['A->B'], 'left', '从左到右连线自动推导 wipeIn=left');
    checkEqual(res1.metadata.edgeDirections['B->C'], 'top', '从上到下连线自动推导 wipeIn=top');
    checkEqual(res1.metadata.edgeDirections['C->D'], 'right', '从右到左蛇形连线自动推导 wipeIn=right');
    checkEqual(res1.summary.totalClickGroups, 4, '4 节点 edge-with-target 应生成 4 个点击组');
    checkEqual(anim.lintAnimations(opened.doc).issueCount, 0, 'flow-build 编译产物应零 lint 问题');

    // 插入新节点 M 拆分 A->B 为 A->M->B，重编译后自动重算步骤序号与擦除方向
    const withInserted = anim.insertFlowBuildNode(
      baseRecipe,
      { id: 'M', targets: ['node-M'] },
      { splitEdge: { from: 'A', to: 'B', incomingConnector: 'edge-A-M', outgoingConnector: 'edge-M-B' } },
    );
    const res2 = anim.applyFlowRecipe(opened.editor, 1, withInserted);
    checkDeepEqual(res2.metadata.orderedNodeIds, ['A', 'M', 'B', 'C', 'D'], '插入节点 M 后拓扑序应自动重算为 A->M->B->C->D');
    checkEqual(res2.metadata.edgeDirections['A->M'], 'top', '插入后的向下连线 A->M 自动推导 wipeIn=top');
    checkEqual(res2.metadata.edgeDirections['M->B'], 'left', '插入后的向右连线 M->B 自动推导 wipeIn=left');
    checkEqual(res2.summary.totalClickGroups, 5, '插入新节点后应重算为 5 个点击组');

    // 验证 reorderFlowBuildNodes（无边纯顺序调整）
    const reordered = anim.reorderFlowBuildNodes(
      {
        kind: 'flow-build',
        nodes: [
          { id: 'A', targets: ['node-A'] },
          { id: 'B', targets: ['node-B'] },
          { id: 'C', targets: ['node-C'] },
        ],
      },
      ['C', 'A', 'B'],
    );
    const res3 = anim.applyFlowRecipe(opened.editor, 1, reordered);
    checkDeepEqual(res3.metadata.orderedNodeIds, ['C', 'A', 'B'], '重排后应按新顺序构建');

    // 再写回 5 节点完整流程图并保存重开验证
    anim.applyFlowRecipe(opened.editor, 1, withInserted);
    const saved = await opened.editor.save();
    writeFileSync(join(out, 'flow-build.pptx'), saved);
    const reopened = await openEditor(saved, 'flow-re-');
    try {
      const reSummary = anim.readSlideAnimations(reopened.doc, 1);
      checkEqual(reSummary.totalClickGroups, 5, 'flow-build 保存重开后保持 5 个点击组');
      const edgeAM = reSummary.mainSequence.find((s) => s.targetName === 'edge-A-M');
      checkEqual(edgeAM?.preset, 'wipeIn', '重开后连线仍为 wipeIn');
      checkEqual(edgeAM?.option, 'top', '重开后连线擦除方向保留 top');
    } finally {
      reopened.dispose();
    }
  } finally {
    opened.dispose();
  }
}

// ---------------------------------------------------------------------------
// 4. trigger-reveal + morph-evolve + timeline-patch + AnimationPlan
// ---------------------------------------------------------------------------
{
  const multiBytes = deck({
    name: 'MultiRecipes',
    width: 1280,
    height: 720,
    slides: [
      // 第 1 页：互动问答 + 演进源页
      slideXml(
        [
          sp({ x: 80, y: 60, w: 600, h: 80, name: 'qa-stem', fill: solid('1E293B'), text: label('哪项属于化学变化？', 2000, 'FFFFFF') }),
          sp({ x: 80, y: 180, w: 240, h: 70, name: 'btn-A', fill: solid('2563EB'), text: label('选项 A：铁生锈', 1600, 'FFFFFF') }),
          sp({ x: 360, y: 180, w: 240, h: 70, name: 'btn-B', fill: solid('475569'), text: label('选项 B：冰融化', 1600, 'FFFFFF') }),
          sp({
            x: 80,
            y: 300,
            w: 520,
            h: 120,
            name: 'ans-A',
            fill: solid('DCFCE7'),
            text: label('正确！生成了氧化铁新物质', 1600, '166534'),
          }),
          sp({
            x: 80,
            y: 450,
            w: 520,
            h: 90,
            name: 'hint-B',
            fill: solid('FEE2E2'),
            text: label('提示：思考分子结构是否改变', 1600, '991B1B'),
          }),
          sp({
            x: 80,
            y: 560,
            w: 520,
            h: 90,
            name: 'ans-B',
            fill: solid('FEF3C7'),
            text: label('冰融化只是三态变化（物理变化）', 1600, '92400E'),
          }),
          sp({ x: 760, y: 180, w: 360, h: 200, name: 'focus-box', fill: solid('3B82F6'), text: label('核心概念卡片', 1800, 'FFFFFF') }),
          sp({
            x: 760,
            y: 420,
            w: 360,
            h: 120,
            name: 'old-note',
            fill: solid('E2E8F0'),
            text: label('演进后需移除的旧批注', 1400, '334155'),
          }),
        ].join(''),
      ),
      // 第 2 页：timeline-patch 与贝塞尔运动路径 / 段落动画测试页
      slideXml(
        [
          sp({
            x: 100,
            y: 120,
            w: 360,
            h: 220,
            name: 'para-box',
            fill: solid('EFF6FF'),
            text: '<a:p><a:r><a:t>第一要点 Alpha</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>子要点 Beta</a:t></a:r></a:p>',
          }),
          sp({ x: 560, y: 120, w: 220, h: 140, name: 'mover', fill: solid('F59E0B'), text: label('运动滑块', 1600, 'FFFFFF') }),
          sp({ x: 900, y: 120, w: 220, h: 140, name: 'paint-dest', fill: solid('10B981'), text: label('动画刷目标', 1600, 'FFFFFF') }),
        ].join(''),
      ),
    ],
  });

  const opened = await openEditor(multiBytes, 'multi-');
  try {
    // 用 AnimationPlan 一次性按顺序编排：
    // 1) 页 1 主序列聚焦题干 -> 2) 页 1 触发器展开解析 -> 3) 页 1 morph-evolve 插入新页 2 -> 4) 原页 2（现页 3）应用 timeline-patch
    const planResult = anim.applyAnimationPlan(opened.editor, {
      version: 1,
      items: [
        {
          slideNumber: 1,
          summary: '题干入场',
          recipe: { kind: 'sequence-focus', steps: [{ targets: ['qa-stem'], entrancePreset: 'fadeIn' }] },
        },
        {
          slideNumber: 1,
          summary: '互动选项触发解析',
          recipe: {
            kind: 'trigger-reveal',
            bindings: [
              { trigger: 'btn-A', targets: ['ans-A'], preset: 'zoomIn', restart: 'whenNotActive' },
              { trigger: 'btn-B', targets: ['hint-B', 'ans-B'], preset: 'fadeIn', revealMode: 'per-click', restart: 'always' },
            ],
          },
        },
        {
          slideNumber: 1,
          summary: '生成 morph 演进页',
          recipe: {
            kind: 'morph-evolve',
            durationMs: 900,
            morphBy: 'byObject',
            notes: '演进后放大核心概念卡片并清理旧批注',
            changes: [
              { target: 'focus-box', dx: -120, dy: 40, scale: 1.25, rot: 5, fillColor: '#1D4ED8' },
              { target: 'old-note', remove: true },
            ],
          },
        },
        {
          slideNumber: 2,
          summary: '时间轴精细补丁：插入/运动路径/调速/重排/动画刷',
          recipe: {
            kind: 'timeline-patch',
            operations: [
              {
                op: 'insert',
                step: {
                  target: 'para-box',
                  preset: 'fadeIn',
                  trigger: 'click',
                  durationMs: 800,
                  delayMs: 50,
                  iterate: 'word',
                  paragraphLevel: 0,
                },
              },
              {
                op: 'insert',
                step: {
                  target: 'mover',
                  preset: 'motion',
                  motionPreset: 'arc',
                  trigger: 'click',
                  durationMs: 1200,
                  repeat: 2,
                  locked: true,
                },
              },
              { op: 'update', index: 0, fields: { durationMs: 600 } },
              { op: 'retime', scale: 0.5 },
              { op: 'paint', source: 'mover', destination: 'paint-dest' },
              { op: 'move', from: 2, to: 1 },
            ],
          },
        },
      ],
    });

    checkEqual(planResult.applied, 4, 'AnimationPlan 应成功应用全部 4 项');
    checkEqual(opened.doc.slideOrder.length, 3, 'morph-evolve 后总页数应从 2 增至 3');

    // 验证页 1 触发器 + 主序列共存
    const s1 = anim.readSlideAnimations(opened.doc, 1);
    checkEqual(s1.mainSequence.length, 1, '页 1 保留了原有主序列');
    checkEqual(s1.interactiveSequences.length, 2, '页 1 应有 2 组交互触发序列');
    checkEqual(s1.interactiveSequences[0].restart, 'whenNotActive', '触发器 A 保留 restart=whenNotActive');
    checkEqual(s1.interactiveSequences[1].totalClickGroups, 2, '触发器 B per-click 应有 2 个点击批次');

    // 分步渲染验证交互触发：未点 btn-A 时 ans-A 隐藏，点 btn-A 后 ans-A 可见
    const btnAId = anim.resolveElementRef(opened.doc, opened.doc.slideOrder[0], 'btn-A');
    const ansAId = anim.resolveElementRef(opened.doc, opened.doc.slideOrder[0], 'ans-A');
    const beforeClick = await anim.renderSlideAtStep(opened.doc, 1, 1, { measureText });
    const afterClick = await anim.renderSlideAtStep(opened.doc, 1, 1, {
      measureText,
      interactiveSteps: { [btnAId]: 1 },
    });
    check(beforeClick.hiddenElementIds.includes(ansAId), '未点击触发器时 ans-A 隐藏');
    check(afterClick.visibleElementIds.includes(ansAId), '点击 btn-A 后 ans-A 变为可见');

    // 验证页 2（morph 演进页）
    const morphRes = planResult.results[2];
    checkEqual(morphRes.kind, 'morph-evolve', '第 3 项应为 morph-evolve 结果');
    checkEqual(morphRes.slideNumber, 2, '演进页紧跟在源页后，为第 2 页');
    checkEqual(morphRes.transition.type, 'morph', '演进页切换类型为 morph');
    checkEqual(morphRes.transition.durationMs, 900, '演进页 morph 时长为 900ms');
    checkEqual(morphRes.summary.totalSteps, 0, '演进页默认清空克隆过来的旧动画');
    const clonedFocus = edit.effectiveElement(
      opened.doc,
      morphRes.elementMap[anim.resolveElementRef(opened.doc, opened.doc.slideOrder[0], 'focus-box')],
    );
    check(Math.abs(clonedFocus.w - 360 * 1.25) < 0.5, '演进页 focus-box 宽度按 1.25× 缩放');
    checkEqual(clonedFocus.rot, 5, '演进页 focus-box 旋转角更新为 5°');
    checkEqual(
      opened.doc.slides[morphRes.slideId].children.some((id) => edit.effectiveElement(opened.doc, id).name === 'old-note'),
      false,
      '演进页中标记 remove:true 的 old-note 应被彻底移除',
    );

    // 验证页 3（原页 2，未被 morph 插入页码错位影响）
    const s3 = anim.readSlideAnimations(opened.doc, 3);
    check(s3.mainSequence.length >= 3, '原页 2（现页 3）timeline-patch 生效');
    const movedMotion = s3.mainSequence.find((s) => s.targetName === 'mover' && s.kind === 'motion');
    const paintedMotion = s3.mainSequence.find((s) => s.targetName === 'paint-dest' && s.kind === 'motion');
    check(movedMotion && paintedMotion, '动画刷应将 mover 的贝塞尔路径复制到 paint-dest');
    checkEqual(movedMotion.durationMs, 600, 'retime(0.5) 应把 1200ms 调速为 600ms');
    checkEqual(movedMotion.repeat, 2, 'motion 应保留 repeat=2');
    checkEqual(movedMotion.motionLocked, true, 'motion 应保留 locked=true');

    // 验证 motion 终态在分步渲染中产生实际位移
    const moverStep0 = await anim.renderSlideAtStep(opened.doc, 3, 0, { measureText });
    const moverStepEnd = await anim.renderSlideAtStep(opened.doc, 3, s3.totalClickGroups, { measureText });
    const moverId = anim.resolveElementRef(opened.doc, opened.doc.slideOrder[2], 'mover');
    check(Math.abs((moverStepEnd.settledTransforms[moverId]?.dx ?? 0) - 240) < 1, 'arc 运动路径终态 dx 应为 +240px');
    check(moverStep0.data !== moverStepEnd.data, '运动路径终态 SVG 坐标应与初始帧不同');

    // 保存整份 3 页文稿并重开解析验证零报错
    const saved = await opened.editor.save();
    writeFileSync(join(out, 'multi-recipes.pptx'), saved);
    const reopened = await openEditor(saved, 'multi-re-');
    try {
      checkEqual(reopened.doc.slideOrder.length, 3, '保存重开后保持 3 页');
      checkEqual(anim.readSlideAnimations(reopened.doc, 2).transition?.type, 'morph', '重开后演进页保留 morph 切换');
      checkEqual(anim.readSlideAnimations(reopened.doc, 1).interactiveSequences.length, 2, '重开后保留 2 组交互触发器');
    } finally {
      reopened.dispose();
    }
  } finally {
    opened.dispose();
  }
}

// ---------------------------------------------------------------------------
// 5. 组（Group）visibility 继承不覆盖回归测试
// ---------------------------------------------------------------------------
{
  const groupBytes = deck({
    name: 'GroupVisibility',
    width: 1280,
    height: 720,
    slides: [
      slideXml(
        [
          sp({ x: 60, y: 40, w: 400, h: 60, name: 'header', fill: solid('1E293B'), text: label('标题', 1800, 'FFFFFF') }),
          makeGroupXml({
            name: 'card-group',
            x: 120,
            y: 160,
            w: 300,
            h: 180,
            children: [
              sp({ x: 120, y: 160, w: 300, h: 180, name: 'group-bg', fill: solid('2563EB') }),
              sp({ x: 150, y: 200, w: 240, h: 100, name: 'group-label', fill: solid('FFFFFF'), text: label('组内文字', 1600, '1E3A8A') }),
            ],
          }),
        ].join(''),
      ),
    ],
  });

  const opened = await openEditor(groupBytes, 'grp-');
  try {
    anim.applyFlowRecipe(opened.editor, 1, {
      kind: 'sequence-focus',
      steps: [{ targets: ['card-group'], entrancePreset: 'fadeIn' }],
    });
    const r0 = await anim.renderSlideAtStep(opened.doc, 1, 0, { measureText });
    const r1 = await anim.renderSlideAtStep(opened.doc, 1, 1, { measureText });
    const groupId = anim.resolveElementRef(opened.doc, opened.doc.slideOrder[0], 'card-group');
    const childId = anim.resolveElementRef(opened.doc, opened.doc.slideOrder[0], 'group-label');
    check(r0.hiddenElementIds.includes(groupId) && r0.hiddenElementIds.includes(childId), '步 0：祖先组隐藏时后代子元素也必须判为隐藏');
    check(!/visibility\s*[:=]\s*["']?visible/i.test(r0.data), '步 0 SVG 绝不可写 visibility:visible 顶掉祖先组隐藏');
    check(r1.visibleElementIds.includes(groupId) && r1.visibleElementIds.includes(childId), '步 1：组入场后组及子元素均可见');
  } finally {
    opened.dispose();
  }
}

// ---------------------------------------------------------------------------
// 6. 动画 Lint 全部反例验证
// ---------------------------------------------------------------------------
{
  const lintBytes = deck({
    name: 'LintNegatives',
    width: 1280,
    height: 720,
    slides: [
      slideXml(
        [
          sp({ x: 80, y: 120, w: 200, h: 100, name: 'node-left', fill: solid('2563EB'), text: label('左节点', 1600, 'FFFFFF') }),
          sp({ x: 290, y: 155, w: 100, h: 30, prst: 'rightArrow', name: 'bad-connector', fill: solid('64748B') }),
          sp({ x: 400, y: 120, w: 200, h: 100, name: 'node-right', fill: solid('059669'), text: label('右节点', 1600, 'FFFFFF') }),
          // 同位置重叠卡片
          sp({ x: 80, y: 360, w: 400, h: 160, name: 'overlap-A', fill: solid('EFF6FF'), text: label('卡片 A', 1600, '1E3A8A') }),
          sp({ x: 90, y: 370, w: 400, h: 160, name: 'overlap-B', fill: solid('FEF3C7'), text: label('卡片 B 盖住 A', 1600, '92400E') }),
          // 孤立退场 / 隐藏目标 / 触发器 / 待删除目标
          sp({ x: 700, y: 120, w: 200, h: 100, name: 'orphan-box', fill: solid('DC2626'), text: label('孤立退场', 1600, 'FFFFFF') }),
          sp({ x: 700, y: 260, w: 200, h: 100, name: 'hidden-box', fill: solid('7C3AED'), text: label('隐藏元素', 1600, 'FFFFFF') }),
          sp({ x: 960, y: 120, w: 180, h: 70, name: 'hidden-btn', fill: solid('0F766E'), text: label('隐藏按钮', 1400, 'FFFFFF') }),
          sp({ x: 960, y: 260, w: 200, h: 100, name: 'will-delete', fill: solid('475569'), text: label('将被删除', 1400, 'FFFFFF') }),
          sp({ x: 960, y: 400, w: 200, h: 100, name: 'fallback-box', fill: solid('EA580C'), text: label('回退预设', 1400, 'FFFFFF') }),
        ].join(''),
      ),
    ],
  });

  const opened = await openEditor(lintBytes, 'lint-');
  try {
    const slideId = opened.doc.slideOrder[0];
    const idOf = (name) => anim.resolveElementRef(opened.doc, slideId, name);
    const willDeleteId = idOf('will-delete');

    // 故意编排全部 6 类缺陷：
    // - bad-connector 在步 1，node-left/node-right 在步 2/3 -> connector-before-node
    // - overlap-A 在步 4，overlap-B 在步 5 且 overlap-A 未退场 -> overlap-without-exit
    // - orphan-box 直接 fadeOut 未入场 -> orphan-exit
    // - hidden-box 隐藏但参与动画 -> hidden-target
    // - hidden-btn 隐藏但作为触发器 -> hidden-trigger
    // - will-delete 随后被删除 -> missing-target & missing-trigger
    // - fallback-box 用 boomerangIn -> unsupported-animation-preset
    anim.applyFlowRecipe(opened.editor, 1, {
      kind: 'timeline-patch',
      operations: [
        { op: 'insert', step: { target: 'bad-connector', preset: 'wipeIn', option: 'left', trigger: 'click' } },
        { op: 'insert', step: { target: 'node-left', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'node-right', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'overlap-A', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'overlap-B', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'orphan-box', preset: 'fadeOut', trigger: 'click' } },
        { op: 'insert', step: { target: 'hidden-box', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'fallback-box', preset: 'boomerangIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'will-delete', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'node-right', preset: 'fadeIn', trigger: 'click', triggerTarget: 'hidden-btn' } },
        { op: 'insert', step: { target: 'node-left', preset: 'fadeIn', trigger: 'click', triggerTarget: 'will-delete' } },
      ],
    });

    // 隐藏元素与删除元素以触发 hidden-* 和 missing-*
    opened.editor.exec(
      { type: 'SetElementHidden', id: idOf('hidden-box'), hidden: true },
      { type: 'SetElementHidden', id: idOf('hidden-btn'), hidden: true },
    );
    anim.removeElementCompletely(opened.editor, willDeleteId);

    const report = anim.lintAnimations(opened.doc, { maxClickGroups: 5 });
    checkEqual(report.ok, false, '含严重缺陷的动画页 lint 应返回 ok=false');
    const reasons = new Set(report.issues.map((issue) => issue.reason));
    for (const expected of [
      'connector-before-node',
      'overlap-without-exit',
      'orphan-exit',
      'hidden-target',
      'hidden-trigger',
      'missing-target',
      'missing-trigger',
      'too-many-steps',
      'unsupported-animation-preset',
    ]) {
      check(reasons.has(expected), `lint 应检出稳定 reason code: ${expected}，实际检出：${[...reasons].join(', ')}`);
    }

    // 确定性验证：两次 lint 输出逐字一致
    const report2 = anim.lintAnimations(opened.doc, { maxClickGroups: 5 });
    checkDeepEqual(report, report2, 'lintAnimations 输出必须完全确定性');
  } finally {
    opened.dispose();
  }
}

// ---------------------------------------------------------------------------
// 7. 按步展开讲义 expandSlideAnimationSteps（多页、dim、motion、分步备注、重开零报错）
// ---------------------------------------------------------------------------
{
  const handoutBytes = deck({
    name: 'HandoutExpand',
    width: 1280,
    height: 720,
    slides: [
      // 第 1 页：无动画封面
      slideXml(
        sp({
          x: 120,
          y: 240,
          w: 1040,
          h: 160,
          name: 'cover-title',
          fill: solid('1E3A8A'),
          text: label('第 1 章：课程封面', 3200, 'FFFFFF'),
        }),
      ),
      // 第 2 页：2 步 sequence-focus + dim + 解说交替 + [step:k] 讲稿
      slideXml(
        [
          sp({ x: 80, y: 40, w: 1120, h: 60, name: 'h-title', fill: solid('0F172A'), text: label('分步讲义页', 2200, 'FFFFFF') }),
          sp({ x: 80, y: 140, w: 460, h: 180, name: 'h-card-1', fill: solid('2563EB'), text: label('要点一', 1800, 'FFFFFF') }),
          sp({ x: 660, y: 140, w: 460, h: 180, name: 'h-card-2', fill: solid('059669'), text: label('要点二', 1800, 'FFFFFF') }),
          sp({ x: 80, y: 380, w: 1040, h: 160, name: 'h-note-1', fill: solid('EFF6FF'), text: label('解说一', 1600, '1E3A8A') }),
          sp({ x: 80, y: 380, w: 1040, h: 160, name: 'h-note-2', fill: solid('ECFDF5'), text: label('解说二', 1600, '065F46') }),
        ].join(''),
      ),
      // 第 3 页：1 步路径移动
      slideXml(sp({ x: 120, y: 220, w: 200, h: 120, name: 'h-mover', fill: solid('F59E0B'), text: label('移动块', 1800, 'FFFFFF') })),
    ],
  });

  const opened = await openEditor(handoutBytes, 'exp-');
  try {
    opened.editor.exec({
      type: 'SetNotes',
      id: opened.doc.slideOrder[1],
      text: '[step:0] 进入本页先看标题\n[step:1] 讲解要点一\n[step:2] 要点一变暗，重点讲解要点二',
    });
    anim.applyFlowRecipe(opened.editor, 2, {
      kind: 'sequence-focus',
      steps: [
        { targets: ['h-card-1'], callout: 'h-note-1' },
        { targets: ['h-card-2'], callout: 'h-note-2' },
      ],
    });
    anim.applyFlowRecipe(opened.editor, 3, {
      kind: 'timeline-patch',
      operations: [
        {
          op: 'insert',
          step: { target: 'h-mover', preset: 'motion', path: [{ kind: 'line', x: 300, y: 50 }], trigger: 'click', durationMs: 800 },
        },
      ],
    });

    const originalSlideCount = opened.doc.slideOrder.length;
    const expanded = await anim.expandSlideAnimationSteps(opened.doc);
    const expandedAgain = await anim.expandSlideAnimationSteps(opened.doc);

    // 原 doc 零副作用
    checkEqual(opened.doc.slideOrder.length, originalSlideCount, 'expandSlideAnimationSteps 不得修改原 EditDoc 页数');
    checkEqual(anim.readSlideAnimations(opened.doc, 2).totalClickGroups, 2, 'expandSlideAnimationSteps 不得修改原 EditDoc 动画');

    // 输出页数：第 1 页(1) + 第 2 页(步 0,1,2 -> 3 页) + 第 3 页(步 0,1 -> 2 页) = 6 页
    checkEqual(expanded.sourceSlideCount, 3, '源页数为 3');
    checkEqual(expanded.outputSlideCount, 6, '展开后输出页数应为 6');
    checkDeepEqual(expanded.expandedSlides, expandedAgain.expandedSlides, '两次展开的页步映射必须完全确定性一致');

    writeFileSync(join(out, 'expanded-handout.pptx'), expanded.bytes);

    // 重开展开产物：零报错、零残留动画、每帧静帧可见元素精确匹配
    const reopened = await openEditor(expanded.bytes, 'exp-re-');
    try {
      checkEqual(reopened.doc.slideOrder.length, 6, '重开展开后的 PPTX 应为 6 页');
      const namesOn = (pageNum) =>
        reopened.doc.slides[reopened.doc.slideOrder[pageNum - 1]].children.map((id) => edit.effectiveElement(reopened.doc, id).name).sort();

      // 验证每页均无动画残留
      for (let p = 1; p <= 6; p++) {
        checkEqual(anim.readSlideAnimations(reopened.doc, p).totalSteps, 0, `展开静帧第 ${p} 页不得残留动画`);
      }

      checkDeepEqual(namesOn(1), ['cover-title'], '输出页 1 为静态封面');
      checkDeepEqual(namesOn(2), ['h-title'], '输出页 2（源页 2 步 0）仅保留常驻标题');
      checkDeepEqual(namesOn(3), ['h-card-1', 'h-note-1', 'h-title'], '输出页 3（源页 2 步 1）保留要点一与解说一');
      checkDeepEqual(
        namesOn(4),
        ['h-card-1', 'h-card-2', 'h-note-2', 'h-title'],
        '输出页 4（源页 2 步 2）保留要点一、要点二、解说二，解说一已移除',
      );

      // 验证输出页 4 中变暗元素 h-card-1 的填充颜色已落盘半透明（rgba alpha≈0.4）
      const dimmedCardId = anim.resolveElementRef(reopened.doc, reopened.doc.slideOrder[3], 'h-card-1');
      const dimmedCard = edit.effectiveElement(reopened.doc, dimmedCardId);
      check(
        dimmedCard.kind === 'shape' && dimmedCard.fill?.type === 'solid' && /rgba\([^)]*,\s*0\.4\)/.test(dimmedCard.fill.color),
        `展开静帧中的 dim 元素填充色应落盘 0.4 透明，实际：${JSON.stringify(dimmedCard.kind === 'shape' ? dimmedCard.fill : null)}`,
      );

      // 验证分步讲稿备注已拆到对应页
      const noteStep1 = reopened.pres.slides[2].notes ?? '';
      const noteStep2 = reopened.pres.slides[3].notes ?? '';
      check(noteStep1.includes('讲解要点一') && !noteStep1.includes('重点讲解要点二'), '展开页 3 应匹配 [step:1] 讲稿');
      check(noteStep2.includes('重点讲解要点二') && !noteStep2.includes('先看标题'), '展开页 4 应匹配 [step:2] 讲稿');

      // 验证输出页 5（源页 3 步 0）与输出页 6（源页 3 步 1）中运动滑块位移终态生效
      const moverBefore = edit.effectiveElement(reopened.doc, reopened.doc.slides[reopened.doc.slideOrder[4]].children[0]);
      const moverAfter = edit.effectiveElement(reopened.doc, reopened.doc.slides[reopened.doc.slideOrder[5]].children[0]);
      check(Math.abs(moverAfter.x - moverBefore.x - 300) < 1, '展开静帧中 motion 终态 X 应平移 +300px');
      check(Math.abs(moverAfter.y - moverBefore.y - 50) < 1, '展开静帧中 motion 终态 Y 应平移 +50px');
    } finally {
      reopened.dispose();
    }

    // 仅展开指定页且跳过初始帧 k=0
    const partial = await anim.expandSlideAnimationSteps(opened.doc, [2], { includeInitialStep: false });
    checkEqual(partial.outputSlideCount, 4, '仅展开页 2 且跳过 k=0 时应输出 1 + 2 + 1 = 4 页');
  } finally {
    opened.dispose();
  }
}

// ---------------------------------------------------------------------------
// 8. 补充边界：highlight-existing、Resvg 像素级验证、Group 展开与自动开始页展开
// ---------------------------------------------------------------------------
{
  const edgeBytes = deck({
    name: 'EdgeCases',
    width: 1280,
    height: 720,
    slides: [
      // 页 1：highlight-existing 常驻元素逐项强调 + 前步变暗 + Resvg 像素校验
      slideXml(
        [
          sp({ x: 100, y: 200, w: 200, h: 200, name: 'box-1', fill: solid('0000FF') }),
          sp({ x: 500, y: 200, w: 200, h: 200, name: 'box-2', fill: solid('00AA00') }),
        ].join(''),
      ),
      // 页 2：Group 入场 + autoStartGroups === 1 自动开始页
      slideXml(
        [
          sp({ x: 60, y: 40, w: 300, h: 60, name: 'auto-title', fill: solid('1E293B'), text: label('自动开始页', 1800, 'FFFFFF') }),
          makeGroupXml({
            name: 'exp-group',
            x: 100,
            y: 160,
            w: 320,
            h: 180,
            children: [
              sp({ x: 100, y: 160, w: 320, h: 180, name: 'exp-group-bg', fill: solid('2563EB') }),
              sp({
                x: 130,
                y: 200,
                w: 260,
                h: 100,
                name: 'exp-group-text',
                fill: solid('FFFFFF'),
                text: label('组合节点', 1600, '1E3A8A'),
              }),
            ],
          }),
          sp({ x: 520, y: 160, w: 320, h: 180, name: 'auto-next', fill: solid('059669'), text: label('第二步', 1600, 'FFFFFF') }),
        ].join(''),
      ),
    ],
  });

  const opened = await openEditor(edgeBytes, 'edge-');
  try {
    // 1) highlight-existing：初始两元素都可见，步 2 后 box-1 变暗
    anim.applyFlowRecipe(opened.editor, 1, {
      kind: 'sequence-focus',
      mode: 'highlight-existing',
      steps: [{ targets: ['box-1'] }, { targets: ['box-2'] }],
    });
    checkEqual(anim.lintAnimations(opened.doc, { slideNumbers: [1] }).issueCount, 0, 'highlight-existing 模式应零 lint 告警');

    const p0 = await anim.renderSlideAtStep(opened.doc, 1, 0, { format: 'png', measureText, rasterize, scale: 1 });
    const p2 = await anim.renderSlideAtStep(opened.doc, 1, 2, { format: 'png', measureText, rasterize, scale: 1 });
    checkEqual(p0.hiddenElementIds.length, 0, 'highlight-existing 步 0 所有元素必须可见');
    const img0 = PNG.sync.read(Buffer.from(p0.data, 'base64'));
    const img2 = PNG.sync.read(Buffer.from(p2.data, 'base64'));
    const samplePixel = (img, x, y) => {
      const i = (y * img.width + x) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2]];
    };
    const [r0, g0, b0] = samplePixel(img0, 200, 300);
    const [r2, g2, b2] = samplePixel(img2, 200, 300);
    check(r0 < 20 && g0 < 20 && b0 > 235, `步 0 时 box-1 应为满饱和蓝色，实际 rgb(${r0},${g0},${b0})`);
    check(r2 > 130 && g2 > 130 && b2 > 235, `步 2 时 box-1 变暗后应呈浅蓝，实际 rgb(${r2},${g2},${b2})`);

    // 2) Group 入场：Resvg 像素隐藏验证 + 按步展开讲义验证
    anim.applyFlowRecipe(opened.editor, 2, {
      kind: 'sequence-focus',
      steps: [{ targets: ['exp-group'] }, { targets: ['auto-next'] }],
    });

    // 验证 Resvg 渲染页 2 步 0 时，组内蓝色矩形完全不可见（纯白底）
    const grpPng0 = await anim.renderSlideAtStep(opened.doc, 2, 0, { format: 'png', measureText, rasterize, scale: 1 });
    const grpImg0 = PNG.sync.read(Buffer.from(grpPng0.data, 'base64'));
    const [gr0, gg0, gb0] = samplePixel(grpImg0, 115, 250);
    check(gr0 > 245 && gg0 > 245 && gb0 > 245, `步 0 隐藏组在 Resvg 光栅化中必须完全隐形为白底，实际 rgb(${gr0},${gg0},${gb0})`);

    // 展开页 2：步 0（仅标题，整组移除）、步 1（标题+组）、步 2（全部） -> 页 1 保留 1 页 + 页 2 展开 3 页 = 4 页
    const expandedEdge = await anim.expandSlideAnimationSteps(opened.doc, [2]);
    checkEqual(expandedEdge.outputSlideCount, 4, '页 1 保留 1 页 + 页 2 展开步 0、1、2 共 3 页 = 4 页');
    const reopenedEdge = await openEditor(expandedEdge.bytes, 'edge-re-');
    try {
      const namesAt = (idx) =>
        reopenedEdge.doc.slides[reopenedEdge.doc.slideOrder[idx]].children
          .map((id) => edit.effectiveElement(reopenedEdge.doc, id).name)
          .sort();
      checkDeepEqual(namesAt(1), ['auto-title'], '展开步 0：祖先组及其后代全部被移除');
      checkDeepEqual(namesAt(2), ['auto-title', 'exp-group'], '展开步 1：保留组节点并移除尚未入场的 auto-next');
      checkDeepEqual(namesAt(3), ['auto-next', 'auto-title', 'exp-group'], '展开步 2：保留全部节点');
    } finally {
      reopenedEdge.dispose();
    }
  } finally {
    opened.dispose();
  }

  // 3) 真实自动开始固件（sample-animation-autostart.pptx）：验证 autoStartGroups === 1 读出与按步展开
  const autoFixture = readFileSync(join(root, 'fixtures/sample-animation-autostart.pptx'));
  const openedAuto = await openEditor(autoFixture, 'auto-');
  try {
    const autoSummary = anim.readPresentationAnimations(openedAuto.doc);
    const autoSlide = autoSummary.slides.find((s) => s.autoStartGroups === 1);
    check(autoSlide !== undefined, '应从 sample-animation-autostart.pptx 读出 autoStartGroups === 1 的自动开始页');
    const expandedAuto = await anim.expandSlideAnimationSteps(openedAuto.doc, [autoSlide.slideNumber]);
    const expandedAutoEntries = expandedAuto.expandedSlides.filter((e) => e.sourceSlideNumber === autoSlide.slideNumber);
    checkEqual(expandedAutoEntries[0].stepIndex, 1, '自动开始页展开的首帧应从 stepIndex=1 开始（跳过进页即播的步 0）');
    const reopenedAuto = await openEditor(expandedAuto.bytes, 'auto-re-');
    try {
      checkEqual(reopenedAuto.doc.slideOrder.length, expandedAuto.outputSlideCount, '自动开始页展开产物重开解析零报错');
    } finally {
      reopenedAuto.dispose();
    }
  } finally {
    openedAuto.dispose();
  }
}

// ---------------------------------------------------------------------------
// 9. Verifier 专项回归：只读源页展开/克隆、paragraphLevel 读出串位、morph 移除清理、highlight-existing 零缩放叠加
// ---------------------------------------------------------------------------
{
  // 9.1 只读复杂时间树固件（sample-animation-effects.pptx 与 sample-editor-animations.pptx）展开与 morph-evolve 不崩溃
  for (const fixtureName of ['fixtures/sample-animation-effects.pptx', 'fixtures/sample-editor-animations.pptx']) {
    const fixtureBytes = readFileSync(join(root, fixtureName));
    const openedRo = await openEditor(fixtureBytes, 'ro-');
    try {
      const expandedRo = await anim.expandSlideAnimationSteps(openedRo.doc);
      check(expandedRo.outputSlideCount >= expandedRo.sourceSlideCount, `${fixtureName} 展开应成功输出静帧页`);
      const reopenedRo = await openEditor(expandedRo.bytes, 'ro-re-');
      try {
        for (let p = 1; p <= reopenedRo.doc.slideOrder.length; p++) {
          checkEqual(anim.readSlideAnimations(reopenedRo.doc, p).totalSteps, 0, `${fixtureName} 展开第 ${p} 页重开后 totalSteps 必须为 0`);
        }
      } finally {
        reopenedRo.dispose();
      }

      // 同时验证对只读源页执行 morph-evolve(clearClonedAnimations: true) 不崩溃且演进页清空动画
      const animatedSlide = anim.readPresentationAnimations(openedRo.doc).slides.find((s) => s.totalSteps > 0);
      if (animatedSlide) {
        const morphRo = anim.applyFlowRecipe(openedRo.editor, animatedSlide.slideNumber, {
          kind: 'morph-evolve',
          changes: [],
          clearClonedAnimations: true,
        });
        checkEqual(morphRo.summary.totalSteps, 0, `${fixtureName} 只读页 morph-evolve 后演进页应清空动画`);
        const savedRo = await openedRo.editor.save();
        const reopenedMorph = await openEditor(savedRo, 'ro-morph-');
        try {
          checkEqual(
            anim.readSlideAnimations(reopenedMorph.doc, morphRo.slideNumber).totalSteps,
            0,
            `${fixtureName} 只读页 morph-evolve 保存重开后演进页 totalSteps 必须为 0`,
          );
        } finally {
          reopenedMorph.dispose();
        }
      }
    } finally {
      openedRo.dispose();
    }
  }

  // 9.2 含 paragraphLevel 展开时同元素多步（fadeIn + fadeOut）preset 不得串位（主序列与交互序列均测）
  const paraDeck = deck({
    name: 'ParaHintAlign',
    width: 1280,
    height: 720,
    slides: [
      slideXml(
        [
          sp({
            x: 80,
            y: 80,
            w: 400,
            h: 200,
            name: 'para-box',
            fill: solid('EFF6FF'),
            text: '<a:p><a:r><a:t>段落一</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>段落二</a:t></a:r></a:p>',
          }),
          sp({ x: 560, y: 80, w: 220, h: 120, name: 'mover', fill: solid('2563EB'), text: label('测试对象', 1600, 'FFFFFF') }),
          sp({ x: 560, y: 260, w: 220, h: 80, name: 'trig-btn', fill: solid('059669'), text: label('触发按钮', 1600, 'FFFFFF') }),
          sp({ x: 860, y: 80, w: 220, h: 120, name: 'trig-card', fill: solid('D97706'), text: label('解析卡片', 1600, 'FFFFFF') }),
        ].join(''),
      ),
    ],
  });
  const openedPara = await openEditor(paraDeck, 'para-');
  try {
    anim.applyFlowRecipe(openedPara.editor, 1, {
      kind: 'timeline-patch',
      operations: [
        { op: 'insert', step: { target: 'para-box', preset: 'fadeIn', trigger: 'click', paragraphLevel: 1 } },
        { op: 'insert', step: { target: 'mover', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'mover', preset: 'fadeOut', trigger: 'click' } },
        { op: 'insert', step: { target: 'para-box', preset: 'fadeIn', trigger: 'click', paragraphLevel: 1, triggerTarget: 'trig-btn' } },
        { op: 'insert', step: { target: 'trig-card', preset: 'zoomIn', trigger: 'click', triggerTarget: 'trig-btn' } },
        { op: 'insert', step: { target: 'trig-card', preset: 'fadeOut', trigger: 'click', triggerTarget: 'trig-btn' } },
      ],
    });
    const summary = anim.readSlideAnimations(openedPara.doc, 1);
    const moverSteps = summary.mainSequence.filter((s) => s.targetName === 'mover');
    checkEqual(moverSteps.length, 2, '主序列 mover 应有 2 步');
    checkEqual(moverSteps[0].kind, 'entrance', 'mover 第 1 步应为 entrance');
    checkEqual(moverSteps[0].preset, 'fadeIn', 'mover 第 1 步 preset 应为 fadeIn');
    checkEqual(moverSteps[1].kind, 'exit', 'mover 第 2 步应为 exit');
    checkEqual(moverSteps[1].preset, 'fadeOut', 'mover 第 2 步 preset 必须为 fadeOut，不得串位成 fadeIn');

    const seqSteps = summary.interactiveSequences[0].steps.filter((s) => s.targetName === 'trig-card');
    checkEqual(seqSteps.length, 2, '交互序列 trig-card 应有 2 步');
    checkEqual(seqSteps[0].preset, 'zoomIn', '交互序列 trig-card 第 1 步应为 zoomIn');
    checkEqual(seqSteps[1].kind, 'exit', '交互序列 trig-card 第 2 步应为 exit');
    checkEqual(seqSteps[1].preset, 'fadeOut', '交互序列 trig-card 第 2 步 preset 必须为 fadeOut');
  } finally {
    openedPara.dispose();
  }

  // 9.3 morph-evolve(clearClonedAnimations: false) 同时 remove 元素时自动清理悬空 target 与 triggerTarget
  const openedMorph = await openEditor(paraDeck, 'mrem-');
  try {
    anim.applyFlowRecipe(openedMorph.editor, 1, {
      kind: 'timeline-patch',
      operations: [
        { op: 'insert', step: { target: 'mover', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'trig-card', preset: 'fadeIn', trigger: 'click' } },
        { op: 'insert', step: { target: 'para-box', preset: 'fadeIn', trigger: 'click', triggerTarget: 'trig-btn' } },
      ],
    });
    const morphRes = anim.applyFlowRecipe(openedMorph.editor, 1, {
      kind: 'morph-evolve',
      clearClonedAnimations: false,
      changes: [
        { target: 'mover', remove: true },
        { target: 'trig-btn', remove: true },
      ],
    });
    const morphLint = anim.lintAnimations(openedMorph.doc, { slideNumbers: [morphRes.slideNumber] });
    checkEqual(morphLint.ok, true, `morph-evolve 保留动画并移除元素后新页不应有 error，实际：${JSON.stringify(morphLint.issues)}`);
    checkEqual(morphLint.countsByReason['missing-target'] ?? 0, 0, '新页不得残留 missing-target');
    checkEqual(morphLint.countsByReason['missing-trigger'] ?? 0, 0, '新页不得残留 missing-trigger');
    checkEqual(morphRes.summary.totalSteps, 1, '移除 mover 与 trig-btn 后新页仅保留 trig-card 1 条有效动画');
    const savedMorph = await openedMorph.editor.save();
    const reopenedMorph = await openEditor(savedMorph, 'mrem-re-');
    try {
      checkEqual(anim.readSlideAnimations(reopenedMorph.doc, morphRes.slideNumber).totalSteps, 1, '保存重开后仍保留 1 条有效动画');
    } finally {
      reopenedMorph.dispose();
    }
  } finally {
    openedMorph.dispose();
  }

  // 9.4 highlight-existing 的 dimPrevious 不叠加二次缩放，终态保持单次 scale 且零位移
  const hlDeck = deck({
    name: 'HighlightNoScaleDrift',
    width: 1280,
    height: 720,
    slides: [
      slideXml(
        [
          sp({ x: 100, y: 200, w: 200, h: 200, name: 'hl-1', fill: solid('0000FF') }),
          sp({ x: 500, y: 200, w: 200, h: 200, name: 'hl-2', fill: solid('00AA00') }),
        ].join(''),
      ),
    ],
  });
  const openedHl = await openEditor(hlDeck, 'hl-');
  try {
    anim.applyFlowRecipe(openedHl.editor, 1, {
      kind: 'sequence-focus',
      mode: 'highlight-existing',
      steps: [{ targets: ['hl-1'] }, { targets: ['hl-2'] }],
    });
    const hl1Id = anim.resolveElementRef(openedHl.doc, openedHl.doc.slideOrder[0], 'hl-1');
    const state1 = anim.computeSlideStepState(openedHl.doc, 1, 1);
    const state2 = anim.computeSlideStepState(openedHl.doc, 1, 2);
    const t1 = state1.settledByElementId[hl1Id];
    const t2 = state2.settledByElementId[hl1Id];
    checkEqual(t1.scaleX, t2.scaleX, 'highlight-existing 的 dimPrevious 不得叠加二次 X 缩放');
    checkEqual(t1.scaleY, t2.scaleY, 'highlight-existing 的 dimPrevious 不得叠加二次 Y 缩放');
    check(Math.abs(t2.dx) < 1e-6 && Math.abs(t2.dy) < 1e-6, 'dimPrevious 折返路径终态位移必须严格为 0');
    checkEqual(t2.dimmed, true, '步 2 时 hl-1 必须处于 dimmed 状态');
    checkEqual(t2.opacity, 0.4, '步 2 时 hl-1 透明度必须为 0.4');
    checkEqual(anim.lintAnimations(openedHl.doc).issueCount, 0, 'highlight-existing 零 lint 问题（无回退预设警告）');
  } finally {
    openedHl.dispose();
  }
}

console.log(`✓ Agent 多流程动画全链路测试通过（${passedCount} 项断言，产物见 out/agent-animation-flow/）`);
