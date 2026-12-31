import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { bundleNode } from './lib/bundle-node.mjs';
import { measureText } from './lib/agent-mcp-runtime.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/agent-assets-storyboard');
await mkdir(out, { recursive: true });

const entry = join(out, 'entry.mjs');
await writeFile(
  entry,
  `export * as core from ${JSON.stringify(join(root, 'packages/core/src/index.ts'))};
export * as edit from ${JSON.stringify(join(root, 'packages/edit-core/src/index.ts'))};
export * as animations from ${JSON.stringify(join(root, 'packages/edit-core/src/animations/index.ts'))};
export * as lint from ${JSON.stringify(join(root, 'packages/edit-core/src/lint/index.ts'))};
export * as save from ${JSON.stringify(join(root, 'packages/edit-core/src/save/index.ts'))};
export * as templates from ${JSON.stringify(join(root, 'packages/edit-core/src/templates/index.ts'))};
export * as assets from ${JSON.stringify(join(root, 'packages/agent-mcp/src/assets/index.ts'))};`,
);

const { core, edit, animations, lint, save, templates, assets } = await bundleNode({
  root,
  entry,
  output: join(out, 'bundle.mjs'),
});

function makePng(width, height, rgba) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgba[0];
    png.data[i + 1] = rgba[1];
    png.data[i + 2] = rgba[2];
    png.data[i + 3] = rgba[3];
  }
  return new Uint8Array(PNG.sync.write(png));
}

async function openBlankEditor(templateId = 'editorial', idPrefix = 'assets-test-') {
  const bytes = templates.createPptxFromTemplate(templateId);
  const pres = await core.parse(bytes, { edit: true, keepPackage: true, lazy: false });
  const doc = edit.createDoc(pres, { idPrefix });
  const editor = new edit.Editor(doc);
  return { doc, editor, slideId: doc.slideOrder[0] };
}

let assertions = 0;
const ok = (cond, msg) => {
  assert(cond, msg);
  assertions++;
};
const eq = (actual, expected, msg) => {
  assert.equal(actual, expected, msg);
  assertions++;
};
const deepEq = (actual, expected, msg) => {
  assert.deepEqual(actual, expected, msg);
  assertions++;
};

// ============================================================================
// 1. SVG 矢量解析器 -> CustomGeometry + OOXML 保存重开 + 全部路径指令与图元
// ============================================================================

const complexSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs><title>ignored</title></defs>
  <rect x="0" y="0" width="100" height="100" fill="none" stroke="none"/>
  <g transform="translate(2, 2)" fill="#2563eb" stroke="none">
    <rect x="4" y="4" width="24" height="18" rx="4" ry="4"/>
    <circle cx="50" cy="14" r="10"/>
    <ellipse cx="80" cy="14" rx="12" ry="8"/>
  </g>
  <g fill="none" stroke="#1e293b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
    <line x1="6" y1="36" x2="94" y2="36"/>
    <polyline points="6,46 22,58 38,46"/>
    <polygon points="50,44 64,60 50,60" fill="#f59e0b" stroke="#1e293b"/>
    <path d="M10 70 L20 70 l5 5 H35 h5 V82 v-4 C45 70 50 90 55 82 S65 70 70 82 c2 4 4-4 6 0 s4 4 6 0"/>
    <path d="M10 92 Q20 82 30 92 T50 92 q5-5 10 0 t10 0"/>
    <path d="M74 74 A10 6 30 0190 84 a8 8 0 10-8 8 Z M78 78 l4 0 l0 4 z"/>
  </g>
</svg>`;

const parsedA = assets.parseSvgToCustomGeometry(complexSvg);
const parsedB = assets.parseSvgToCustomGeometry(complexSvg);
deepEq(parsedA, parsedB, 'SVG 转换必须完全确定性');
eq(parsedA.pathCount, 9, '应跳过透明占位 rect 并转换全部 9 条可见矢量路径');
ok(parsedA.hasFill && parsedA.hasStroke, '混合填色与描边路径应同时保留 fill 与 stroke 语义');
for (const path of parsedA.geometry.paths) {
  ok(Number.isInteger(path.width) && Number.isInteger(path.height), `路径坐标空间须为正整数：${path.id}`);
  for (const cmd of path.commands) {
    for (const pt of cmd.points) {
      ok(Number.isInteger(pt.x.value) && /^-?\d+$/.test(pt.x.expression), `ECMA-376 XSD 要求点 x 为整数：${pt.id} -> ${pt.x.expression}`);
      ok(Number.isInteger(pt.y.value) && /^-?\d+$/.test(pt.y.expression), `ECMA-376 XSD 要求点 y 为整数：${pt.id} -> ${pt.y.expression}`);
    }
  }
}

// 紧凑小数与紧凑弧标志测试（.5.5 与 01 连写）、非零 viewBox 原点与退化弧
const compactArcSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4.5.5a5 5 0 0110 0l2.5 2.5z"/></svg>`;
const compactParsed = assets.parseSvgToCustomGeometry(compactArcSvg, { color: '#4f46e5' });
eq(compactParsed.pathCount, 1, '紧凑小数与紧凑弧标志必须正确解析');
eq(compactParsed.stroke.type === 'none' ? '' : compactParsed.stroke.color, 'rgb(79,70,229)', 'currentColor 应映射到覆盖颜色');
ok(compactParsed.geometry.paths[0].closed, '结尾 z 应置位 closed');

const edgeSvg = `<svg viewBox="-12 -12 24 24" fill="#10b981"><path d="M-10 -10 A-8 -8 0 0 1 10 -10 A0 5 0 0 1 10 10 A5 5 0 0 1 10 10 L-10 10 Z Z"/></svg>`;
const edgeParsed = assets.parseSvgToCustomGeometry(edgeSvg);
eq(edgeParsed.pathCount, 1, '负半径/零半径/同端点弧与重复 Z 应规范化');
ok(edgeParsed.geometry.paths[0].closed, '重复 Z 结尾应仅置位 closed');
ok(
  edgeParsed.geometry.paths[0].commands.every((c) => c.type !== 'close'),
  '末尾重复 Z 不应产生多余中间 close 命令',
);

// 非法 SVG / 实体注入拒绝
for (const bad of ['', '<div/>', '<svg/>', '<!DOCTYPE svg [<!ENTITY x "a">]><svg viewBox="0 0 10 10"><rect width="1" height="1"/></svg>']) {
  assert.throws(
    () => assets.parseSvgToCustomGeometry(bad),
    (err) => err.reason === 'invalid-svg',
  );
  assertions++;
}

// 写入 EditDoc -> 保存 .pptx -> 重开校验原生 CustomGeometry 与 subPaths 渲染
{
  const { doc, editor, slideId } = await openBlankEditor('editorial', 'svg-roundtrip-');
  const inserted = assets.insertSvgVectorShape(editor, {
    slideId,
    svg: complexSvg,
    rect: { x: 100, y: 120, w: 220, h: 220 },
    name: 'complex-svg-icon',
  });
  ok(doc.elements[inserted.elementId], 'insertSvgVectorShape 应写入原生形状');
  const projected = edit.effectiveElement(doc, inserted.elementId);
  eq(projected.kind, 'shape', 'SVG 矢量写入必须是原生 shape 元素');
  ok(projected.subPaths && projected.subPaths.length === 9, '混合填色/描边多路径应投影为 1.1.0 subPaths');

  const saved = await save.serializeEditDoc(doc);
  const reopened = await core.parse(saved.bytes, { edit: true, keepPackage: true, lazy: false });
  const roundtripEl = reopened.slides[0].elements.find((e) => e.name === 'complex-svg-icon');
  ok(roundtripEl && roundtripEl.kind === 'shape', '保存重开后应保留原生矢量形状');
  ok(roundtripEl.editInfo?.customGeometry?.paths.length === 9, '保存重开后应完整保留 9 条 custGeom 路径');
  ok(roundtripEl.subPaths && roundtripEl.subPaths.length === 9, '保存重开后应完整保留 subPaths');
  const svgOut = core.renderSlideToSvg(reopened, reopened.slides[0], { textMode: 'svg', measureText });
  ok(!svgOut.includes('data-render-error'), 'SVG 矢量形状渲染零错误');
  ok(svgOut.includes('<path d="M '), '渲染产物包含有效矢量路径');
  reopened.dispose();
  editor.dispose();
  edit.disposeDoc(doc);
}

// ============================================================================
// 2. 32+ 内置教学矢量图标库检索与全量渲染验证
// ============================================================================

const allIcons = assets.listBuiltinIcons();
ok(allIcons.length >= 32, `内置教学图标数量应 >= 32，实际 ${allIcons.length}`);

const requiredIconQueries = [
  ['arrow-right', 'arrow-right'],
  ['arrow-down', 'arrow-down'],
  ['idea', 'bulb'],
  ['灯泡', 'bulb'],
  ['microscope', 'microscope'],
  ['显微镜', 'microscope'],
  ['flask', 'flask'],
  ['book', 'book'],
  ['formula', 'formula'],
  ['check', 'check'],
  ['cross', 'cross'],
  ['warning', 'warning'],
  ['gear', 'gear'],
  ['target', 'target'],
  ['clock', 'clock'],
  ['chart', 'chart'],
  ['user', 'user'],
  ['users', 'users'],
  ['branch', 'branch'],
  ['database', 'database'],
  ['cloud', 'cloud'],
  ['file', 'file'],
  ['star', 'star'],
  ['search', 'search'],
  ['question', 'question'],
  ['play', 'play'],
  ['pause', 'pause'],
  ['link', 'link'],
  ['layers', 'layers'],
  ['compass', 'compass'],
  ['atom', 'atom'],
  ['cpu', 'cpu'],
  ['flag', 'flag'],
  ['pencil', 'pencil'],
  ['sparkles', 'sparkles'],
];
for (const [query, expectedName] of requiredIconQueries) {
  const found = assets.getBuiltinIcon(query);
  eq(found?.name, expectedName, `图标检索 ${query} 应命中 ${expectedName}`);
}

const scienceHits = assets.searchBuiltinIcons('实验', { category: 'science' });
ok(
  scienceHits.length >= 2 && scienceHits.some((i) => i.name === 'microscope') && scienceHits.some((i) => i.name === 'flask'),
  '按分类和中文关键词检索应命中显微镜与烧瓶',
);

// 全量 36 个图标写入幻灯片并渲染、保存、重开
{
  const { doc, editor, slideId } = await openBlankEditor('editorial', 'icon-grid-');
  allIcons.forEach((icon, idx) => {
    const col = idx % 9;
    const row = Math.floor(idx / 9);
    const res = assets.insertSvgVectorShape(editor, {
      slideId,
      svg: icon.svg,
      rect: { x: 40 + col * 130, y: 40 + row * 150, w: 64, h: 64 },
      color: '#4f46e5',
      name: `icon-${icon.name}`,
    });
    ok(res.parsed.pathCount >= 1, `图标 ${icon.name} 至少含 1 条路径`);
  });
  const saved = await save.serializeEditDoc(doc);
  const reopened = await core.parse(saved.bytes, { edit: true, keepPackage: true, lazy: false });
  const svgOut = core.renderSlideToSvg(reopened, reopened.slides[0], { textMode: 'svg', measureText });
  ok(!svgOut.includes('data-render-error'), '全部 36 个内置图标渲染必须零错误');
  for (const icon of allIcons) {
    const el = reopened.slides[0].elements.find((e) => e.name === `icon-${icon.name}`);
    ok(el && el.kind === 'shape' && el.path && el.path.includes('M '), `图标 ${icon.name} 保存重开后路径完整`);
  }
  reopened.dispose();
  editor.dispose();
  edit.disposeDoc(doc);
}

// ============================================================================
// 3. 原位替换引擎：换图 / 换 Icon / 跨类型迁移 / 改字保样式 / 本地扫描
// ============================================================================

const assetDir = join(out, 'local-assets');
await rm(assetDir, { recursive: true, force: true });
await mkdir(join(assetDir, 'nested'), { recursive: true });
const widePng = makePng(160, 80, [37, 99, 235, 255]);
const tallPng = makePng(80, 160, [22, 163, 74, 255]);
const widePngPath = join(assetDir, 'wide.png');
const tallPngPath = join(assetDir, 'tall.png');
const disguisedPngPath = join(assetDir, 'nested', 'photo.dat');
const svgFilePath = join(assetDir, 'badge.svg');
await writeFile(widePngPath, widePng);
await writeFile(tallPngPath, tallPng);
await writeFile(disguisedPngPath, tallPng);
await writeFile(svgFilePath, assets.getBuiltinIcon('atom').svg, 'utf8');
await writeFile(join(assetDir, 'readme.txt'), 'not an asset', 'utf8');

// 3a) scanLocalAssets（含魔数检测与 URL 拒绝）
{
  const flat = await assets.scanLocalAssets(assetDir);
  eq(flat.total, 3, '非递归扫描应发现 2 张 PNG + 1 个 SVG，忽略 txt');
  const rec = await assets.scanLocalAssets(assetDir, { recursive: true });
  eq(rec.total, 4, '递归扫描应按魔数识别 nested/photo.dat 为 image/png');
  const datEntry = rec.assets.find((a) => a.relativePath === 'nested/photo.dat');
  eq(datEntry?.kind, 'raster', '按魔数识别非标准扩展名图片');
  eq(datEntry?.width, 80);
  eq(datEntry?.height, 160);
  const svgEntry = rec.assets.find((a) => a.name === 'badge.svg');
  eq(svgEntry?.kind, 'svg');
  eq(svgEntry?.width, 24);
  eq(svgEntry?.height, 24);
  await assert.rejects(
    () => assets.scanLocalAssets('https://example.invalid/assets'),
    (err) => err.reason === 'invalid-path',
  );
  assertions++;
}

// 3b) 图片原位 ReplaceImage（保 ID、保动画、contain/cover 无失真、拒绝 URL）
{
  const { doc, editor, slideId } = await openBlankEditor('editorial', 'replace-img-');
  const beforeIds = new Set(doc.slides[slideId].children);
  editor.exec({ type: 'AddImage', slideId, bytes: widePng, mime: 'image/png', rect: { x: 100, y: 120, w: 200, h: 200 } });
  const imgId = doc.slides[slideId].children.find((id) => !beforeIds.has(id));
  const animEd = animations.createAnimationEditor(editor);
  animEd.set(slideId, [{ target: imgId, preset: 'fadeIn', trigger: 'click', durationMs: 500, delayMs: 0 }]);

  await assert.rejects(
    () => assets.replaceAssetInPlace(editor, { elementId: imgId, source: { kind: 'file', path: 'https://evil.invalid/a.png' } }),
    (err) => err.reason === 'invalid-path',
  );
  assertions++;

  // contain 模式：160x80 放进 200x200 框 -> 应变成 200x100 居中
  const r1 = await assets.replaceAssetInPlace(editor, {
    elementId: imgId,
    source: { kind: 'file', path: widePngPath },
    fit: 'contain',
  });
  eq(r1.mode, 'image-in-place');
  eq(r1.elementId, imgId, '图片原位替换必须保留原元素 ID');
  eq(r1.preservedId, true);
  ok(Math.abs(r1.bounds.w - 200) < 0.01 && Math.abs(r1.bounds.h - 100) < 0.01, 'contain 模式必须保持 2:1 纵横比');
  eq(animEd.query(slideId)[0].target, imgId, '图片原位替换不得丢失动画绑定');

  // cover 模式：80x160 放进 200x100 框 -> 框尺寸不变且自动计算中心裁剪，lint image-distorted 零问题
  const r2 = await assets.replaceAssetInPlace(editor, {
    elementId: imgId,
    source: { kind: 'file', path: tallPngPath },
    fit: 'cover',
  });
  eq(r2.elementId, imgId);
  ok(Math.abs(r2.bounds.w - 200) < 0.01 && Math.abs(r2.bounds.h - 100) < 0.01, 'cover 模式保持原外框不变');
  const distReport = await lint.lintPresentation(doc, { checks: ['image-distorted'] });
  deepEq(distReport.issues, [], 'cover 替换后 image-distorted 必须为零');

  editor.dispose();
  edit.disposeDoc(doc);
}

// 3c) 形状/图标原位替换（严格保 ID、x/y/w/h、z-order、target 与 triggerTarget 动画绑定）
{
  const { doc, editor, slideId } = await openBlankEditor('editorial', 'replace-vec-');
  const addSibling = (name, x) => {
    const prev = new Set(doc.slides[slideId].children);
    editor.exec({ type: 'AddShape', slideId, preset: 'rect', rect: { x, y: 100, w: 80, h: 80 } });
    const id = doc.slides[slideId].children.find((i) => !prev.has(i));
    editor.exec({ type: 'SetName', id, name });
    return id;
  };
  const belowId = addSibling('below', 50);
  const iconRes = assets.insertSvgVectorShape(editor, {
    slideId,
    svg: assets.getBuiltinIcon('bulb').svg,
    rect: { x: 200, y: 140, w: 120, h: 80 },
    color: '#2563eb',
    name: 'step-icon',
  });
  const aboveId = addSibling('above', 400);
  const iconId = iconRes.elementId;
  const origZ = edit.writableLayerSiblingIds(doc, doc.elements[iconId]).indexOf(iconId);

  const animEd = animations.createAnimationEditor(editor);
  animEd.set(slideId, [
    { target: iconId, preset: 'fadeIn', trigger: 'click', durationMs: 400, delayMs: 0 },
    { target: aboveId, triggerTarget: iconId, restart: 'always', preset: 'appear', trigger: 'click', durationMs: 1, delayMs: 0 },
  ]);

  const replaced = await assets.replaceAssetInPlace(editor, {
    elementId: iconId,
    source: { kind: 'icon', name: 'microscope', color: '#dc2626' },
    fit: 'contain',
  });
  eq(replaced.mode, 'vector-in-place');
  eq(replaced.elementId, iconId, '图标原位替换绝不可改变 elementId');
  eq(replaced.preservedId, true);
  eq(replaced.bounds.x, 200);
  eq(replaced.bounds.y, 140);
  eq(replaced.bounds.w, 120);
  eq(replaced.bounds.h, 80);
  eq(replaced.zIndex, origZ, '图标原位替换必须保持精确 z-order');

  const stepsAfter = animEd.query(slideId);
  eq(stepsAfter.length, 2);
  eq(stepsAfter[0].target, iconId, '主动画 target 必须保持绑定原 ID');
  eq(stepsAfter[1].triggerTarget, iconId, '交互触发器 triggerTarget 必须保持绑定原 ID');
  ok(belowId && aboveId);

  const saved = await save.serializeEditDoc(doc);
  const reopened = await core.parse(saved.bytes, { lazy: false });
  ok(
    reopened.slides[0].animations?.length === 1 && reopened.slides[0].interactiveSequences?.length === 1,
    '保存重开后主动画与交互触发器均完整保留',
  );
  reopened.dispose();
  editor.dispose();
  edit.disposeDoc(doc);
}

// 3d) 跨类型替换：图片 -> SVG 图标 & 图标 -> 图片（验证位置、z-order 与扩展/旧版动画自动重映射）
{
  // 扩展时间线（含 target + triggerTarget）
  const { doc, editor, slideId } = await openBlankEditor('editorial', 'cross-ext-');
  const prev1 = new Set(doc.slides[slideId].children);
  editor.exec({ type: 'AddShape', slideId, preset: 'rect', rect: { x: 40, y: 40, w: 60, h: 60 } });
  const bottomId = doc.slides[slideId].children.find((i) => !prev1.has(i));

  const prev2 = new Set(doc.slides[slideId].children);
  editor.exec({ type: 'AddImage', slideId, bytes: widePng, mime: 'image/png', rect: { x: 180, y: 160, w: 140, h: 140 } });
  const imgId = doc.slides[slideId].children.find((i) => !prev2.has(i));
  editor.exec({ type: 'SetName', id: imgId, name: 'hero-slot' }, { type: 'SetXfrm', id: imgId, rot: 15 });

  const prev3 = new Set(doc.slides[slideId].children);
  editor.exec({ type: 'AddShape', slideId, preset: 'rect', rect: { x: 400, y: 40, w: 60, h: 60 } });
  const topId = doc.slides[slideId].children.find((i) => !prev3.has(i));

  const origZ = edit.writableLayerSiblingIds(doc, doc.elements[imgId]).indexOf(imgId);
  const animEd = animations.createAnimationEditor(editor);
  animEd.set(slideId, [
    { target: imgId, preset: 'fadeIn', trigger: 'click', durationMs: 450, delayMs: 0 },
    { target: topId, triggerTarget: imgId, restart: 'always', preset: 'fadeIn', trigger: 'click', durationMs: 350, delayMs: 0 },
  ]);

  // 图片 -> SVG 图标
  const toVec = await assets.replaceAssetInPlace(editor, {
    elementId: imgId,
    source: { kind: 'icon', name: 'flask', color: '#0ea5e9' },
  });
  eq(toVec.mode, 'image-to-vector');
  eq(toVec.preservedId, false);
  ok(!doc.elements[imgId] && !!doc.elements[toVec.elementId], '旧图片节点应移除，新矢量节点应存在');
  eq(toVec.zIndex, origZ, '跨类型替换为图标后必须精确落回原 z-order');
  eq(toVec.animationsRemapped, 2, '应重映射 target 与 triggerTarget 共 2 处引用');
  const vecEff = edit.effectiveElement(doc, toVec.elementId);
  eq(vecEff.name, 'hero-slot', '应保留原语义名称');
  eq(vecEff.rot, 15, '应保留原旋转角度');
  const remappedExt = animEd.query(slideId);
  eq(remappedExt[0].target, toVec.elementId);
  eq(remappedExt[1].triggerTarget, toVec.elementId);

  // 图标 -> 光栅图片
  const toImg = await assets.replaceAssetInPlace(editor, {
    elementId: toVec.elementId,
    source: { kind: 'file', path: tallPngPath },
    fit: 'cover',
  });
  eq(toImg.mode, 'vector-to-image');
  eq(toImg.zIndex, origZ, '图标换回图片后仍保持原 z-order');
  eq(toImg.animationsRemapped, 2, '换回图片后动画引用应再次重映射到新图片 ID');
  const remappedBack = animEd.query(slideId);
  eq(remappedBack[0].target, toImg.elementId);
  eq(remappedBack[1].triggerTarget, toImg.elementId);
  ok(bottomId);

  const saved = await save.serializeEditDoc(doc);
  const reopened = await core.parse(saved.bytes, { lazy: false });
  eq(reopened.slides[0].animations?.length, 1);
  eq(reopened.slides[0].interactiveSequences?.length, 1);
  reopened.dispose();
  editor.dispose();
  edit.disposeDoc(doc);
}

// 3e) 旧版 SetAnimations 跨类型重映射验证
{
  const { doc, editor, slideId } = await openBlankEditor('editorial', 'cross-legacy-');
  const prev = new Set(doc.slides[slideId].children);
  editor.exec({ type: 'AddImage', slideId, bytes: widePng, mime: 'image/png', rect: { x: 100, y: 100, w: 120, h: 120 } });
  const imgId = doc.slides[slideId].children.find((i) => !prev.has(i));
  editor.exec({
    type: 'SetAnimations',
    slideId,
    steps: [{ target: imgId, kind: 'entrance', effect: 'fade', trigger: 'click', durationMs: 400, delayMs: 0 }],
  });

  const toVec = await assets.replaceAssetInPlace(editor, {
    elementId: imgId,
    source: { kind: 'file', path: svgFilePath, color: '#9333ea' },
  });
  eq(toVec.mode, 'image-to-vector');
  eq(toVec.animationsRemapped, 1);
  const legacyAfter = edit.querySlideAnimations(doc, [slideId]).value;
  eq(legacyAfter.length, 1);
  eq(legacyAfter[0].target, toVec.elementId, '旧版 animations 必须自动重映射到新矢量元素');
  editor.dispose();
  edit.disposeDoc(doc);
}

// 3e-2) 真实固件带文本占位符跨类型替换为图片（必须彻底移除旧占位符，保 z-order 与动画重映射）
{
  const fixtureBytes = await readFile(join(root, 'fixtures/sample-agent-mcp.pptx'));
  const pres = await core.parse(fixtureBytes, { edit: true, keepPackage: true, lazy: false });
  const doc = edit.createDoc(pres, { idPrefix: 'phreal-' });
  const editor = new edit.Editor(doc);
  const slideId = doc.slideOrder[0];
  const phId = doc.slides[slideId].children.find((id) => {
    const rec = doc.elements[id];
    return rec?.meta.ph && rec.src.kind === 'shape' && rec.src.text;
  });
  ok(phId, 'sample-agent-mcp.pptx 首页应包含带文本的占位符形状');
  const origZ = edit.writableLayerSiblingIds(doc, doc.elements[phId]).indexOf(phId);
  const animEd = animations.createAnimationEditor(editor);
  animEd.set(slideId, [{ target: phId, preset: 'fadeIn', trigger: 'click', durationMs: 400, delayMs: 0 }]);

  const replaced = await assets.replaceAssetInPlace(editor, {
    elementId: phId,
    source: { kind: 'file', path: widePngPath },
    fit: 'contain',
  });
  eq(replaced.mode, 'vector-to-image');
  eq(replaced.preservedId, false);
  ok(!doc.elements[phId], '带文本占位符跨类型替换为图片后，旧占位符结构必须被彻底移除');
  ok(!!doc.elements[replaced.elementId], '替换后的新图片元素必须存在');
  eq(replaced.zIndex, origZ, '彻底移除旧占位符后新图片必须精确落位到原 z-order');
  eq(replaced.animationsRemapped, 1, '占位符上的动画绑定必须重映射到新图片');
  eq(animEd.query(slideId)[0].target, replaced.elementId);

  const saved = await save.serializeEditDoc(doc);
  const reopened = await core.parse(saved.bytes, { lazy: false });
  eq(reopened.slides[0].animations?.length, 1, '保存重开后重映射动画完整保留');
  reopened.dispose();
  editor.dispose();
  edit.disposeDoc(doc);
}

// 3f) replaceTextInPlace（保样式、按段改字、autoFit FitTextShape、表格单元格）
{
  const { doc, editor, slideId } = await openBlankEditor('editorial', 'replace-text-');
  const prev = new Set(doc.slides[slideId].children);
  editor.exec({ type: 'AddShape', slideId, preset: 'rect', rect: { x: 80, y: 80, w: 320, h: 60 } });
  const boxId = doc.slides[slideId].children.find((i) => !prev.has(i));
  editor.exec(
    {
      type: 'EditText',
      id: boxId,
      ops: [
        {
          type: 'replaceFragment',
          from: { p: 0, r: 0, off: 0 },
          to: { p: 0, r: 0, off: 0 },
          fragment: {
            paragraphs: [
              { text: '第一段原标题', marks: [{ from: 0, to: 6, props: {} }] },
              { text: '第二段原说明', marks: [{ from: 0, to: 6, props: {} }] },
            ],
          },
        },
      ],
    },
    {
      type: 'SetRunProps',
      id: boxId,
      range: { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 6 } },
      props: { color: '#dc2626', size: 24, b: true },
    },
    {
      type: 'SetRunProps',
      id: boxId,
      range: { from: { p: 1, r: 0, off: 0 }, to: { p: 1, r: 0, off: 6 } },
      props: { color: '#1d4ed8', size: 16, i: true },
    },
    {
      type: 'SetParaProps',
      id: boxId,
      range: { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 6 } },
      props: { align: 'center' },
    },
  );

  // 定点替换第 2 段并检查第 1 段未动且第 2 段保留斜体蓝色
  const rPara = assets.replaceTextInPlace(editor, {
    elementId: boxId,
    paragraphIndex: 1,
    text: '第二段精准更新后的教学要点',
  });
  eq(rPara.paragraphCount, 2);
  const elAfterPara = edit.effectiveElement(doc, boxId);
  eq(elAfterPara.text.paragraphs[0].runs[0].text, '第一段原标题');
  eq(elAfterPara.text.paragraphs[1].runs[0].text, '第二段精准更新后的教学要点');
  eq(elAfterPara.text.paragraphs[1].runs[0].color, 'rgb(29,78,216)', '定点改字必须保留原段落颜色');
  eq(elAfterPara.text.paragraphs[1].runs[0].i, true, '定点改字必须保留斜体样式');

  // 整框替换更多段落 + autoFit: true 触发 FitTextShape 自动增高
  const beforeH = edit.effectiveElement(doc, boxId).h;
  const rGrow = assets.replaceTextInPlace(editor, {
    elementId: boxId,
    paragraphs: ['更新标题', '第一条推导步骤说明文字很长用于验证高度自适应增长', '第二条补充推导说明', '第三条课堂结论与总结'],
    autoFit: true,
  });
  eq(rGrow.paragraphCount, 4);
  eq(rGrow.fitted, true);
  const elAfterGrow = edit.effectiveElement(doc, boxId);
  eq(elAfterGrow.text.paragraphs[0].runs[0].color, 'rgb(220,38,38)', '整框改字必须保留首段红色');
  eq(elAfterGrow.text.paragraphs[0].runs[0].b, true, '整框改字必须保留首段加粗');
  eq(elAfterGrow.text.paragraphs[0].align, 'center', '整框改字必须保留首段居中对齐');
  ok(elAfterGrow.h > beforeH, `autoFit:true 应触发 FitTextShape 自动增高：${beforeH} -> ${elAfterGrow.h}`);

  // 表格单元格原位改字保样式
  const prevTbl = new Set(doc.slides[slideId].children);
  editor.exec({ type: 'AddTable', slideId, rows: 2, cols: 2, rect: { x: 80, y: 360, w: 400, h: 140 } });
  const tblId = doc.slides[slideId].children.find((i) => !prevTbl.has(i));
  editor.exec(
    {
      type: 'EditText',
      id: tblId,
      cell: { r: 0, c: 1 },
      ops: [{ type: 'replace', from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 0 }, text: '旧指标' }],
    },
    {
      type: 'SetRunProps',
      id: tblId,
      cell: { r: 0, c: 1 },
      range: { from: { p: 0, r: 0, off: 0 }, to: { p: 0, r: 0, off: 3 } },
      props: { color: '#047857', b: true },
    },
  );
  const rCell = assets.replaceTextInPlace(editor, { elementId: tblId, cell: { r: 0, c: 1 }, text: '新指标值' });
  eq(rCell.text, '新指标值');
  const cellRun = edit.effectiveElement(doc, tblId).rows[0].cells[1].text.paragraphs[0].runs[0];
  eq(cellRun.text, '新指标值');
  eq(cellRun.color, 'rgb(4,120,87)', '表格单元格改字应保留颜色');
  eq(cellRun.b, true, '表格单元格改字应保留加粗');

  editor.dispose();
  edit.disposeDoc(doc);
}

// ============================================================================
// 4. 教学型 Storyboard 生成器：全部 6 种教学页型 + 3 种兼容页型 + 3 套主题模板 + lint 零问题
// ============================================================================

const teachingOutline = {
  title: '光合作用与实验探究示范课',
  slides: [
    {
      type: 'title',
      badge: '高一生物 · 核心概念课',
      title: '光合作用的机理与实验探究',
      subtitle: '从光反应到碳反应：多流程可视化教学课件',
      icon: 'microscope',
      notes: '开场 2 分钟引入主题，结合日常绿叶现象提问。',
    },
    {
      type: 'section',
      sectionNumber: '01',
      title: '实验流程与反应路径',
      subtitle: '横向、纵向与蛇形流程拆解核心步骤',
      icon: 'flask',
    },
    {
      type: 'process-flow',
      direction: 'horizontal',
      title: '绿叶色素提取与分离流程（横向 4 步）',
      subtitle: '纸层析法标准实验操作步骤',
      steps: [
        { title: '称取与剪碎', description: '称取 5g 新鲜菠菜叶剪碎，加入 SiO2 与 CaCO3。', icon: 'pencil' },
        { title: '研磨提取', description: '加入无水乙醇充分研磨，提取叶绿体中全部色素。', icon: 'flask' },
        { title: '画滤液细线', description: '用毛细吸管吸取滤液，在滤纸条上均匀画细线。', icon: 'compass' },
        { title: '层析观察', description: '插入层析液中，观察四条色素带分离位置与宽窄。', icon: 'microscope' },
      ],
      summary: '关键要点：滤液细线切勿触及层析液，否则色素直接溶解无法分层。',
    },
    {
      type: 'process-flow',
      direction: 'vertical',
      title: '科学探究四环节（纵向流程）',
      steps: [
        { title: '提出问题', description: '植物释放氧气究竟来自水还是二氧化碳？', icon: 'question' },
        { title: '作出假设', description: '利用同位素标记法分别追踪氧元素去向。', icon: 'bulb' },
        { title: '对照实验', description: '设置 H2^18O 与 C^18O2 两组平行实验。', icon: 'atom' },
        { title: '得出结论', description: '释放的氧气全部来自水的光解过程。', icon: 'check' },
      ],
    },
    {
      type: 'process-flow',
      direction: 'snake',
      title: '光反应到碳反应完整链路（蛇形 6 步）',
      subtitle: '追踪能量转化与物质流向',
      steps: [
        { title: '光能捕获', description: '类囊体膜上色素吸收可见光。', icon: 'sparkles' },
        { title: '水的光解', description: 'H2O 分解产生 O2、H+ 与电子。', icon: 'flask' },
        { title: 'ATP 合成', description: '质子梯度驱动 ATP 合酶储能。', icon: 'cpu' },
        { title: 'CO2 固定', description: 'C5 与 CO2 结合生成两分子 C3。', icon: 'branch' },
        { title: 'C3 还原', description: '消耗 ATP 与 NADPH 还原为有机物。', icon: 'gear' },
        { title: 'C5 再生', description: '卡尔文循环持续运转积累淀粉。', icon: 'target' },
      ],
    },
    {
      type: 'step-solution',
      title: '典型例题分步推导：净光合速率计算',
      subtitle: '区分总光合速率、净光合速率与呼吸速率',
      problemTitle: '课堂例题',
      problem:
        '某植物在 25℃ 光照条件下测得 O2 释放速率为 4.5 mg/h，黑暗条件下 O2 吸收速率为 1.5 mg/h。求总光合产氧速率及每日光照 12 小时后的净积累量。',
      steps: [
        { label: '识别已知量', content: '净光合速率 P净 = 4.5 mg/h；呼吸速率 R = 1.5 mg/h。', tip: '光照测得为表观净值' },
        { label: '求总光合速率', content: '总光合速率等于净光合速率与呼吸速率之和。', formula: 'P总 = P净 + R = 4.5 + 1.5 = 6.0 mg/h' },
        { label: '算全天净积累', content: '白天 12h 净积累减去夜间 12h 呼吸消耗。', formula: 'ΔO2 = 4.5×12 - 1.5×12 = 36.0 mg' },
      ],
      conclusion: '总光合速率为 6.0 mg/h；一昼夜净积累对应产氧 36.0 mg，植物能够正常生长。',
    },
    {
      type: 'compare-grid',
      title: '光反应与暗反应核心维度对比',
      subtitle: '把握场所、条件与能量转化差异',
      columns: [
        {
          title: '光反应阶段',
          subtitle: '依赖光照的能量转换',
          icon: 'sparkles',
          points: [
            '场所：叶绿体类囊体薄膜',
            '条件：光、色素、酶与水',
            '物质变化：水光解生成 O2 与 NADPH',
            '能量变化：光能转化为活跃化学能',
          ],
        },
        {
          title: '暗反应（碳反应）',
          subtitle: '卡尔文循环碳固定',
          icon: 'layers',
          highlight: true,
          highlightLabel: '高频考点',
          points: [
            '场所：叶绿体基质',
            '条件：多种酶、ATP、NADPH 与 CO2',
            '物质变化：CO2 固定与 C3 还原生成糖类',
            '能量变化：活跃化学能转化为稳定化学能',
          ],
        },
        {
          title: '两者偶联关系',
          subtitle: '物质与能量的闭环',
          icon: 'link',
          points: ['光反应为暗反应提供 ATP 与 NADPH', '暗反应返还 ADP、Pi 与 NADP+', '任一阶段受阻都会迅速制约整体速率'],
        },
      ],
      takeaway: '记忆口诀：光反应在膜上“发电储能”，暗反应在基质中“固碳造糖”。',
    },
    {
      type: 'timeline',
      title: '光合作用发现史关键里程碑',
      subtitle: '沿着科学家实验逻辑理解概念演进',
      milestones: [
        { date: '1771', title: '普利斯特利', description: '发现植物可以更新因蜡烛燃烧变污浊的空气。', icon: 'clock' },
        { date: '1779', title: '英格豪斯', description: '证明绿叶只有在光照条件下才能更新空气。', icon: 'bulb' },
        { date: '1864', title: '萨克斯', description: '半叶遮光碘液检测，证明光合产物含淀粉。', icon: 'search' },
        { date: '1941', title: '鲁宾与卡门', description: '同位素标记法证实释放的 O2 全部来自水。', icon: 'atom' },
        { date: '1950s', title: '卡尔文', description: '利用 ^14C 探明 CO2 转化为有机物的碳循环。', icon: 'flag' },
      ],
    },
    {
      type: 'interactive-qa',
      title: '课堂互动检测：突然停止光照的瞬时变化',
      subtitle: '点击左侧选项触发对应解析卡片',
      question: '正在稳定进行光合作用的绿叶，若突然完全停止光照而 CO2 供应不变，叶绿体中 C3 与 C5 含量在短时间内如何变化？',
      options: [
        {
          label: 'A',
          text: 'C3 升高，C5 降低',
          explanation: '停止光照后 ATP/NADPH 骤减，C3 还原受阻但 CO2 固定仍在消耗 C5，故 C3 升、C5 降。',
          correct: true,
        },
        {
          label: 'B',
          text: 'C3 降低，C5 升高',
          explanation: '该现象对应“光照不变而突然降低 CO2 浓度”的情形，与本题条件相反。',
          correct: false,
        },
        {
          label: 'C',
          text: 'C3 与 C5 同时升高',
          explanation: 'C3 与 C5 处于同一碳循环守恒池内，单一输入骤断不会使两者同步上升。',
          correct: false,
        },
        { label: 'D', text: 'C3 与 C5 均保持不变', explanation: '光反应产物供应中断会立即打破还原与固定之间的动态平衡。', correct: false },
      ],
      hint: '思考技巧：先判断断供的“上游产物”属于哪个步骤，再看“来源”与“去路”增减。',
    },
    {
      type: 'concept-cards',
      title: '影响光合速率的六大环境与内部因子',
      subtitle: '3×2 知识卡片系统梳理',
      columns: 3,
      cards: [
        { title: '光照强度', description: '决定光反应 ATP 与 NADPH 供给，存在光补偿点与饱和点。', icon: 'sparkles', tag: '光因子' },
        { title: 'CO2 浓度', description: '直接影响暗反应碳固定速率，温室常通过增施气肥增产。', icon: 'cloud', tag: '原料' },
        { title: '环境温度', description: '通过影响酶活性改变反应速率，存在最适温度窗口。', icon: 'gear', tag: '酶活性' },
        { title: '水分供应', description: '缺水导致气孔关闭，间接限制 CO2 进入叶片内部。', icon: 'flask', tag: '气孔' },
        { title: '矿质元素', description: 'Mg 是叶绿素核心原子，N 与 P 参与酶和 ATP 构建。', icon: 'database', tag: '营养' },
        { title: '色素与叶龄', description: '成熟功能叶色素完整、酶系活跃，光合效率最高。', icon: 'chart', tag: '内因' },
      ],
    },
    {
      type: 'content',
      title: '本节课堂总结与课后作业',
      subtitle: '回顾知识主线',
      bullets: [
        '掌握光反应与暗反应的场所、物质流向与能量转换关系',
        '熟练区分总光合速率、净光合速率与呼吸速率的计算公式',
        '课后任务：绘制一份“影响因素变化 → C3/C5 瞬时响应”思维导图',
      ],
      summary: '下节课预告：细胞呼吸与光合作用的综合曲线分析。',
    },
  ],
};

// 对 3 套官方模板逐一生成并跑完整 lint 复验
for (const templateId of ['editorial', 'aurora', 'midnight']) {
  const deck = await assets.generateTeachingDeck(teachingOutline, {
    template: templateId,
    measureText,
    requireClean: true,
  });

  ok(deck.bytes instanceof Uint8Array && deck.bytes.length > 0, `${templateId}: 产出有效 PPTX 字节`);
  eq(deck.description.totalSlides, teachingOutline.slides.length, `${templateId}: 页数匹配`);
  eq(deck.bindings.length, teachingOutline.slides.length);
  eq(deck.animationPlan.version, 1);
  eq(deck.animationPlan.items.length, teachingOutline.slides.length);
  deepEq(deck.lint.issues, [], `${templateId}: 生成产物必须零越界、零重叠、零溢出`);

  // 验证每页 animationPlan 引用的每个 elementName 都能 1-to-1 命中该页真实元素
  const collectRefs = (recipe) => {
    const refs = [];
    if (recipe.kind === 'sequence-focus') {
      for (const s of recipe.steps) {
        refs.push(...s.targets);
        if (s.callout) refs.push(...(Array.isArray(s.callout) ? s.callout : [s.callout]));
      }
    } else if (recipe.kind === 'flow-build') {
      for (const n of recipe.nodes) refs.push(...n.targets);
      for (const e of recipe.edges ?? []) refs.push(...(Array.isArray(e.connector) ? e.connector : [e.connector]));
    } else if (recipe.kind === 'trigger-reveal') {
      for (const b of recipe.bindings) {
        refs.push(b.trigger, ...b.targets);
      }
    }
    return refs;
  };

  for (let i = 0; i < deck.animationPlan.items.length; i++) {
    const item = deck.animationPlan.items[i];
    const binding = deck.bindings[i];
    const slideDesc = deck.description.slides[i];
    eq(item.slideNumber, i + 1);
    eq(item.slideId, binding.slideId);
    const namesOnSlide = new Set(slideDesc.elements.map((e) => e.name));
    const refs = collectRefs(item.recipe);
    ok(refs.length > 0, `${templateId} 第 ${i + 1} 页应产出非空动画引用`);
    for (const ref of refs) {
      const targetName = typeof ref === 'string' ? ref : ref.elementName;
      ok(namesOnSlide.has(targetName), `${templateId} 第 ${i + 1} 页 animationPlan 引用 ${targetName} 必须命中页面元素`);
    }
  }

  // 检查关键语义名锚点与 recipe 种类
  eq(deck.animationPlan.items[2].recipe.kind, 'flow-build', 'process-flow 对应 flow-build');
  ok(deck.bindings[2].elements.some((e) => e.name === 'step-1-card'));
  ok(deck.bindings[2].elements.some((e) => e.name === 'step-1-icon'));
  ok(deck.bindings[2].elements.some((e) => e.name === 'step-1-to-step-2-arrow'));
  eq(deck.animationPlan.items[5].recipe.kind, 'sequence-focus', 'step-solution 对应 sequence-focus');
  eq(deck.animationPlan.items[6].recipe.kind, 'sequence-focus', 'compare-grid 对应 sequence-focus');
  eq(deck.animationPlan.items[7].recipe.kind, 'flow-build', 'timeline 对应 flow-build');
  eq(deck.animationPlan.items[8].recipe.kind, 'trigger-reveal', 'interactive-qa 对应 trigger-reveal');
  eq(deck.animationPlan.items[9].recipe.kind, 'sequence-focus', 'concept-cards 对应 sequence-focus');

  // 重开验证渲染零错误 + 额外复检 editorial 全量 low-contrast
  const reopened = await core.parse(deck.bytes, { edit: true, keepPackage: true, lazy: false });
  eq(reopened.slides.length, teachingOutline.slides.length);
  for (let i = 0; i < reopened.slides.length; i++) {
    const svg = core.renderSlideToSvg(reopened, reopened.slides[i], { textMode: 'svg', measureText });
    ok(!svg.includes('data-render-error'), `${templateId} 第 ${i + 1} 页渲染必须零错误`);
  }
  if (templateId === 'editorial') {
    const reopenedDoc = edit.createDoc(reopened, { idPrefix: 'verify-editorial-' });
    const fullLint = await lint.lintPresentation(reopenedDoc, {
      checks: ['off-canvas', 'element-overlap', 'text-overflow', 'low-contrast', 'placeholder-prompt-left', 'image-distorted'],
      measureText,
    });
    deepEq(fullLint.issues, [], 'editorial 模板教学课件必须连同 low-contrast 在内全部零问题');
    edit.disposeDoc(reopenedDoc);
    await writeFile(join(out, 'teaching-demo-editorial.pptx'), deck.bytes);
  } else {
    reopened.dispose();
  }
}

// 确定性验证：同样输入生成两次，bindings 名称序列与 animationPlan 完全一致
{
  const run1 = await assets.generateTeachingDeck(teachingOutline, { template: 'editorial', measureText });
  const run2 = await assets.generateTeachingDeck(teachingOutline, { template: 'editorial', measureText });
  deepEq(run1.animationPlan, run2.animationPlan, '教学 Storyboard 的 animationPlan 必须完全确定性');
  deepEq(
    run1.bindings.map((b) => b.elements.map((e) => e.name)),
    run2.bindings.map((b) => b.elements.map((e) => e.name)),
    '教学 Storyboard 的元素语义名锚点必须完全确定性',
  );
}

console.log(`✓ agent-assets-storyboard 全部通过（${assertions} 项断言，36 个内置图标 + 6 种教学页型 × 3 套模板零 lint 问题）`);
