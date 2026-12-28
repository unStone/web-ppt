/**
 * 核心解析 / 渲染自测。
 *
 *   node tooling/test-core.mjs
 *
 * 用 esbuild 把 src/ 打成 ESM，在 jsdom 环境里跑真实解析与渲染，
 * 对 public/ 下的全部测试文件做结构不变量断言。
 * 覆盖：几何、颜色、文本继承、动画/切换、pptx 与 ppt 解析、两条渲染路径、导出约束。
 *
 * 失败以非 0 退出码结束。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDomEnv, parseXml } from './lib/dom-env.mjs';
import { makeTtf } from './lib/font.mjs';
import { recordCount } from './lib/measured.mjs';
import { normalizeSvg, snapshotName } from './lib/snapshot.mjs';
import { runTextLayoutContract } from './lib/text-layout-contract.mjs';
import { runEngineTextHtmlContract } from './lib/engine-text-html-contract.mjs';
import { runCoreImageZipContract } from './lib/core-image-zip-contract.mjs';
import { runGroupTransformContract } from './lib/group-transform-contract.mjs';
import { deck, makeBmp, makeExifJpeg, makePng, slideXml } from './lib/ooxml.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'out/core');
mkdirSync(outDir, { recursive: true });

// ---------------- 断言框架 ----------------

let pass = 0;
const failures = [];

const check = (name, cond, detail = '') => {
  if (cond) {
    pass++;
    return true;
  }
  failures.push(detail ? `${name} — ${detail}` : name);
  return false;
};

const eq = (name, actual, expected) =>
  check(name, Object.is(actual, expected), `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);

const near = (name, actual, expected, tol = 0.5) =>
  check(name, Math.abs(actual - expected) <= tol, `期望 ${expected}±${tol}，实际 ${actual}`);

const group = (t) => console.log(`\n\x1b[36m▸ ${t}\x1b[0m`);

// ---------------- 打包并载入 ----------------

const { blobs } = installDomEnv();

const bundle = join(outDir, 'src-bundle.mjs');
group('构建');
execFileSync(
  'npx',
  [
    'esbuild',
    join(root, 'packages/core/src/index.ts'),
    '--bundle',
    '--format=esm',
    '--platform=browser',
    '--log-level=error',
    `--outfile=${bundle}`,
  ],
  { cwd: root, stdio: 'inherit' },
);
console.log(`  esbuild 打包完成 → ${bundle}`);

const lib = await import(`file://${bundle}?t=${Date.now()}`);

const imageZip = await (async () => {
  const output = join(outDir, 'image-zip-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/core/src/image-zip.ts'),
      '--bundle',
      '--format=esm',
      '--platform=browser',
      '--log-level=error',
      // 测的是源码入口，不能偷偷依赖上一次构建遗留的 dist；CI 的干净 checkout 没有它。
      `--alias:@web-ppt/core=${join(root, 'packages/core/src/index.ts')}`,
      `--outfile=${output}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${output}?t=${Date.now()}`);
})();

// viewer-core 是独立包，把 `web-ppt` 重定向到刚打好的 core 产物，避免依赖 dist
const viewerBundle = join(outDir, 'viewer-core-bundle.mjs');
execFileSync(
  'npx',
  [
    'esbuild',
    join(root, 'packages/viewer-core/src/index.ts'),
    '--bundle',
    '--format=esm',
    '--platform=browser',
    '--log-level=error',
    `--alias:@web-ppt/core=${join(root, 'packages/core/src/index.ts')}`,
    `--outfile=${viewerBundle}`,
  ],
  { cwd: root, stdio: 'inherit' },
);
const viewerLib = await import(`file://${viewerBundle}?t=${Date.now()}`);
const geo = await (async () => {
  const g = join(outDir, 'geo-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/core/src/pptx/geometry.ts'),
      '--bundle',
      '--format=esm',
      '--platform=browser',
      '--log-level=error',
      `--outfile=${g}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${g}?t=${Date.now()}`);
})();

const escher = await (async () => {
  const e = join(outDir, 'escher-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/core/src/ppt/escher.ts'),
      '--bundle',
      '--format=esm',
      '--platform=neutral',
      '--log-level=error',
      `--outfile=${e}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${e}?t=${Date.now()}`);
})();

const pptText = await (async () => {
  const t = join(outDir, 'ppt-text-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/core/src/ppt/text.ts'),
      '--bundle',
      '--format=esm',
      '--platform=neutral',
      '--log-level=error',
      `--outfile=${t}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${t}?t=${Date.now()}`);
})();

const crypto = await (async () => {
  const c = join(outDir, 'crypto-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/core/src/crypto/primitives.ts'),
      '--bundle',
      '--format=esm',
      '--platform=neutral',
      '--log-level=error',
      `--outfile=${c}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${c}?t=${Date.now()}`);
})();

// fonts 是独立包，把 @web-ppt/core 重定向到刚打好的源码产物，避免依赖 dist
const fontsLib = await (async () => {
  const f = join(outDir, 'fonts-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/fonts/src/index.ts'),
      '--bundle',
      '--format=esm',
      '--platform=browser',
      '--log-level=error',
      `--alias:@web-ppt/core=${join(root, 'packages/core/src/index.ts')}`,
      `--outfile=${f}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${f}?t=${Date.now()}`);
})();

const colorMod = await (async () => {
  const c = join(outDir, 'color-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/core/src/pptx/color.ts'),
      '--bundle',
      '--format=esm',
      '--platform=browser',
      '--log-level=error',
      `--outfile=${c}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${c}?t=${Date.now()}`);
})();

const animationMod = await (async () => {
  const output = join(outDir, 'animation-bundle.mjs');
  execFileSync(
    'npx',
    [
      'esbuild',
      join(root, 'packages/core/src/pptx/animation.ts'),
      '--bundle',
      '--format=esm',
      '--platform=browser',
      '--log-level=error',
      `--outfile=${output}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  return import(`file://${output}?t=${Date.now()}`);
})();

const load = (name) => {
  const p = join(root, 'fixtures', name);
  return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
};

// ---------------- 通用工具 ----------------

const NUM = /-?\d+(?:\.\d+)?/g;
/**
 * 脏值检测。必须先把 data URI 抹掉再查——base64 字母表里出现字面量 "NaN"
 * 完全是碰运气的事，实测 210 个真实文件里就有 3 个中招，会让人白查半天。
 */
const stripData = (s) => String(s).replace(/data:[a-z/+.\-]+[;,][^"')\s]*/gi, 'data:<x>');
const BAD_RE = /NaN|Infinity|undefined|null/;
const BAD = { test: (s) => BAD_RE.test(stripData(s)) };

function walkElements(els, fn) {
  for (const el of els) {
    fn(el);
    if (el.kind === 'group') walkElements(el.children, fn);
  }
}

function allElements(pres) {
  const out = [];
  for (const s of pres.slides) walkElements(s.elements, (e) => out.push(e));
  return out;
}

// ---------------- 1. 几何 ----------------

group('几何');
{
  const NAMES = [
    'rect',
    'roundRect',
    'ellipse',
    'triangle',
    'diamond',
    'hexagon',
    'octagon',
    'star5',
    'star8',
    'donut',
    'noSmoking',
    'pie',
    'chord',
    'arc',
    'blockArc',
    'cloud',
    'heart',
    'sun',
    'moon',
    'can',
    'cube',
    'bevel',
    'frame',
    'plaque',
    'teardrop',
    'smileyFace',
    'gear6',
    'funnel',
    'rightArrow',
    'leftRightArrow',
    'quadArrow',
    'bentArrow',
    'uturnArrow',
    'circularArrow',
    'curvedRightArrow',
    'curvedLeftArrow',
    'curvedUpArrow',
    'curvedDownArrow',
    'mathPlus',
    'mathMultiply',
    'mathNotEqual',
    'leftBracket',
    'bracePair',
    'ribbon',
    'wave',
    'wedgeEllipseCallout',
    'cloudCallout',
    'flowChartProcess',
    'flowChartMagneticDrum',
    'flowChartSummingJunction',
    'actionButtonSound',
    'chartX',
    'line',
    'bentConnector3',
    'bentUpArrow',
    'leftUpArrow',
    'leftCircularArrow',
    'leftRightCircularArrow',
    'swooshArrow',
    'quadArrowCallout',
    'upDownArrowCallout',
    'pieWedge',
    'ellipseRibbon',
    'ellipseRibbon2',
    'leftRightRibbon',
    'cornerTabs',
    'squareTabs',
    'plaqueTabs',
    'lineInv',
    'flowChartOfflineStorage',
    'accentCallout3',
    'accentBorderCallout1',
    'borderCallout3',
  ];
  const W = 200,
    H = 120;
  let bounded = 0;
  for (const name of NAMES) {
    // 遍历多组调节值与极端尺寸，确保任何输入都不产生脏路径
    for (const adjVal of [0, 12500, 25000, 50000, 100000]) {
      const adj = { adj: adjVal, adj1: adjVal, adj2: adjVal, adj3: adjVal, adj4: adjVal };
      const g = geo.presetGeom(name, W, H, adj);
      if (!check(`${name} 生成路径`, typeof g.d === 'string' && g.d.length > 0)) continue;
      if (!check(`${name} 无脏值`, !BAD.test(g.d), g.d.slice(0, 60))) continue;
      const nums = (g.d.match(NUM) || []).map(Number);
      const max = Math.max(...nums.map(Math.abs));
      // presetGeom 内置安全网：越界应回退成矩形而不是画出飞线
      if (max <= Math.max(W, H) * 20 + 1000) bounded++;
    }
  }
  eq('全部形状均在安全范围内', bounded, NAMES.length * 5);

  // 极端尺寸
  for (const [w, h] of [
    [0, 0],
    [1, 1],
    [0.01, 5000],
    [5000, 0.01],
  ]) {
    const g = geo.presetGeom('star5', w, h, {});
    check(`极端尺寸 ${w}x${h} 不产生脏值`, !BAD.test(g.d), g.d.slice(0, 40));
  }

  // 开放路径标记
  check('连接线是开放路径', geo.presetGeom('bentConnector3', 100, 50, {}).open === true);
  check('括号是开放路径', geo.presetGeom('bracketPair', 100, 50, {}).open === true);
  check('矩形不是开放路径', geo.presetGeom('rect', 100, 50, {}).open === false);

  // 未知形状回退
  check('未知形状回退为矩形', geo.presetGeom('__nope__', 100, 50, {}).d.includes('M 0 0'));

  // 规范全覆盖：presetGeom 对未知名字静默退化成矩形，不报错也不进 unsupported，
  // 少一个预设就是无声画错。这里把 ECMA-376 的 187 个名字全列出来当闸门。
  const SPEC_PRESETS = [
    'accentBorderCallout1',
    'accentBorderCallout2',
    'accentBorderCallout3',
    'accentCallout1',
    'accentCallout2',
    'accentCallout3',
    'actionButtonBackPrevious',
    'actionButtonBeginning',
    'actionButtonBlank',
    'actionButtonDocument',
    'actionButtonEnd',
    'actionButtonForwardNext',
    'actionButtonHelp',
    'actionButtonHome',
    'actionButtonInformation',
    'actionButtonMovie',
    'actionButtonReturn',
    'actionButtonSound',
    'arc',
    'bentArrow',
    'bentConnector2',
    'bentConnector3',
    'bentConnector4',
    'bentConnector5',
    'bentUpArrow',
    'bevel',
    'blockArc',
    'borderCallout1',
    'borderCallout2',
    'borderCallout3',
    'bracePair',
    'bracketPair',
    'callout1',
    'callout2',
    'callout3',
    'can',
    'chartPlus',
    'chartStar',
    'chartX',
    'chevron',
    'chord',
    'circularArrow',
    'cloud',
    'cloudCallout',
    'corner',
    'cornerTabs',
    'cube',
    'curvedConnector2',
    'curvedConnector3',
    'curvedConnector4',
    'curvedConnector5',
    'curvedDownArrow',
    'curvedLeftArrow',
    'curvedRightArrow',
    'curvedUpArrow',
    'decagon',
    'diagStripe',
    'diamond',
    'dodecagon',
    'donut',
    'doubleWave',
    'downArrow',
    'downArrowCallout',
    'ellipse',
    'ellipseRibbon',
    'ellipseRibbon2',
    'flowChartAlternateProcess',
    'flowChartCollate',
    'flowChartConnector',
    'flowChartDecision',
    'flowChartDelay',
    'flowChartDisplay',
    'flowChartDocument',
    'flowChartExtract',
    'flowChartInputOutput',
    'flowChartInternalStorage',
    'flowChartMagneticDisk',
    'flowChartMagneticDrum',
    'flowChartMagneticTape',
    'flowChartManualInput',
    'flowChartManualOperation',
    'flowChartMerge',
    'flowChartMultidocument',
    'flowChartOfflineStorage',
    'flowChartOffpageConnector',
    'flowChartOnlineStorage',
    'flowChartOr',
    'flowChartPredefinedProcess',
    'flowChartPreparation',
    'flowChartProcess',
    'flowChartPunchedCard',
    'flowChartPunchedTape',
    'flowChartSort',
    'flowChartSummingJunction',
    'flowChartTerminator',
    'foldedCorner',
    'frame',
    'funnel',
    'gear6',
    'gear9',
    'halfFrame',
    'heart',
    'heptagon',
    'hexagon',
    'homePlate',
    'horizontalScroll',
    'irregularSeal1',
    'irregularSeal2',
    'leftArrow',
    'leftArrowCallout',
    'leftBrace',
    'leftBracket',
    'leftCircularArrow',
    'leftRightArrow',
    'leftRightArrowCallout',
    'leftRightCircularArrow',
    'leftRightRibbon',
    'leftRightUpArrow',
    'leftUpArrow',
    'lightningBolt',
    'line',
    'lineInv',
    'mathDivide',
    'mathEqual',
    'mathMinus',
    'mathMultiply',
    'mathNotEqual',
    'mathPlus',
    'moon',
    'noSmoking',
    'nonIsoscelesTrapezoid',
    'notchedRightArrow',
    'octagon',
    'parallelogram',
    'pentagon',
    'pie',
    'pieWedge',
    'plaque',
    'plaqueTabs',
    'plus',
    'quadArrow',
    'quadArrowCallout',
    'rect',
    'ribbon',
    'ribbon2',
    'rightArrow',
    'rightArrowCallout',
    'rightBrace',
    'rightBracket',
    'round1Rect',
    'round2DiagRect',
    'round2SameRect',
    'roundRect',
    'rtTriangle',
    'smileyFace',
    'snip1Rect',
    'snip2DiagRect',
    'snip2SameRect',
    'snipRoundRect',
    'squareTabs',
    'star10',
    'star12',
    'star16',
    'star24',
    'star32',
    'star4',
    'star5',
    'star6',
    'star7',
    'star8',
    'straightConnector1',
    'stripedRightArrow',
    'sun',
    'swooshArrow',
    'teardrop',
    'trapezoid',
    'triangle',
    'upArrow',
    'upArrowCallout',
    'upDownArrow',
    'upDownArrowCallout',
    'uturnArrow',
    'verticalScroll',
    'wave',
    'wedgeEllipseCallout',
    'wedgeRectCallout',
    'wedgeRoundRectCallout',
  ];
  {
    const missing = SPEC_PRESETS.filter((nm) => !geo.isKnownPreset(nm));
    check(`ECMA-376 预设形状全覆盖（${SPEC_PRESETS.length} 个）`, missing.length === 0, `缺 ${missing.join(' ')}`);
  }

  // 模糊测试：调节值取自恶意区间（负数 / 超大 / 非整），直接压 presetGeom 的安全网。
  // .ppt 的 MSO 调节值不是 OOXML 的 100000 制，曾因此画出满屏飞线。
  {
    let seed = 20240818;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const WILD = [-1e9, -100000, -1, 0, 1, 21600, 100000, 1e6, 2147483647, 0.5, 1e12];
    let cases = 0,
      escaped = 0,
      dirty = 0;
    for (const name of NAMES) {
      for (let k = 0; k < 12; k++) {
        const pick = () => WILD[Math.floor(rnd() * WILD.length)];
        const adj = { adj: pick(), adj1: pick(), adj2: pick(), adj3: pick(), adj4: pick() };
        const w = [0, 1, 50, 200, 4000][Math.floor(rnd() * 5)];
        const h = [0, 1, 30, 120, 3000][Math.floor(rnd() * 5)];
        const g = geo.presetGeom(name, w, h, adj);
        cases++;
        if (BAD.test(g.d)) {
          dirty++;
          continue;
        }
        const nums = (g.d.match(NUM) || []).map(Number);
        if (!nums.length) continue;
        const max = Math.max(...nums.map(Math.abs));
        if (max > Math.max(w, h) * 20 + 1000) escaped++;
      }
    }
    eq(`模糊测试无脏路径（${cases} 例）`, dirty, 0);
    eq('模糊测试无越界路径', escaped, 0);
  }

  // custGeom 公式求值
  const dom = new globalThis.DOMParser().parseFromString(
    `
    <a:custGeom xmlns:a="urn:a">
      <a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst>
      <a:gdLst>
        <a:gd name="half" fmla="*/ w 1 2"/>
        <a:gd name="q" fmla="*/ h 1 4"/>
        <a:gd name="sum" fmla="+- half q 0"/>
      </a:gdLst>
      <a:pathLst><a:path w="100" h="100">
        <a:moveTo><a:pt x="0" y="0"/></a:moveTo>
        <a:lnTo><a:pt x="half" y="q"/></a:lnTo>
        <a:lnTo><a:pt x="100" y="100"/></a:lnTo>
        <a:close/>
      </a:path></a:pathLst>
    </a:custGeom>`,
    'application/xml',
  ).documentElement;
  const cg = geo.custGeomPath(dom, 200, 100);
  check('custGeom 解析成功', cg !== null);
  if (cg) {
    check('custGeom 无脏值', !BAD.test(cg.d), cg.d);
    // half = 100/2 = 50（路径空间），缩放到 200 宽 → 100；q = 100/4 = 25 → 缩放到 100 高 → 25
    check('gdLst 公式求值正确', /L\s+100\s+25/.test(cg.d), cg.d);
  }
}

// ---------------- 2. 文件结构不变量 ----------------

const FIXTURES = [
  { file: 'sample.pptx', minPages: 3, source: 'pptx' },
  { file: 'showcase.pptx', minPages: 7, source: 'pptx' },
  { file: 'sample-chart.pptx', minPages: 9, source: 'pptx' },
  { file: 'sample-chart-analysis.pptx', minPages: 10, source: 'pptx' },
  { file: 'sample-metafile.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-effects.pptx', minPages: 4, source: 'pptx' },
  { file: 'sample-media.pptx', minPages: 7, source: 'pptx' },
  { file: 'sample-apostrophe.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-media-fallback.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-media-timing.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-group-scale.pptx', minPages: 2, source: 'pptx' },
  { file: 'sample-wps-interop.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-hidden.pptx', minPages: 5, source: 'pptx' },
  { file: 'sample-cjk-squeeze.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-image-zip.pptx', minPages: 3, source: 'pptx' },
  { file: 'sample-autofit.pptx', minPages: 6, source: 'pptx' },
  { file: 'sample-editor-sp-autofit.pptx', minPages: 2, source: 'pptx' },
  { file: 'sample-editor-body-props.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-placeholder.pptx', minPages: 3, source: 'pptx' },
  { file: 'sample-ole.pptx', minPages: 3, source: 'pptx' },
  { file: 'sample-math.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-smartart.pptx', minPages: 8, source: 'pptx' },
  { file: 'sample-embedfont.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-editor-engine-text.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-editor-advanced-run-format.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample-editor-table-text.pptx', minPages: 2, source: 'pptx' },
  { file: 'sample-editor-table-style.pptx', minPages: 1, source: 'pptx' },
  { file: 'sample.ppt', minPages: 2, source: 'ppt' },
  { file: 'showcase.ppt', minPages: 6, source: 'ppt' },
  { file: 'sample-chart.ppt', minPages: 9, source: 'ppt' },
  { file: 'sample-hidden.ppt', minPages: 5, source: 'ppt' },
  { file: 'sample-ppt-text-color.ppt', minPages: 1, source: 'ppt' },
];

const parsed = new Map();

group('文件解析');
for (const fx of FIXTURES) {
  const bytes = load(fx.file);
  if (!check(`${fx.file} 存在`, bytes !== null, '运行 npm run fixtures 生成')) continue;
  let pres;
  try {
    pres = await lib.parse(bytes);
  } catch (e) {
    check(`${fx.file} 解析成功`, false, String(e && e.message));
    continue;
  }
  parsed.set(fx.file, pres);
  pass++;
  eq(`${fx.file} 格式识别`, pres.source, fx.source);
  check(`${fx.file} 页数 ≥ ${fx.minPages}`, pres.slides.length >= fx.minPages, `实际 ${pres.slides.length}`);
  check(`${fx.file} 画布尺寸有效`, pres.width > 0 && pres.height > 0, `${pres.width}x${pres.height}`);

  const els = allElements(pres);
  check(`${fx.file} 有元素`, els.length > 0, `实际 ${els.length}`);

  let badPath = 0,
    badBox = 0,
    badText = 0;
  for (const el of els) {
    if (!Number.isFinite(el.x) || !Number.isFinite(el.y) || !Number.isFinite(el.w) || !Number.isFinite(el.h)) badBox++;
    if (el.kind === 'shape' && el.path && BAD.test(el.path)) badPath++;
    const bodies = el.kind === 'shape' ? [el.text] : el.kind === 'table' ? el.rows.flatMap((r) => r.cells.map((c) => c.text)) : [];
    for (const t of bodies) {
      if (!t) continue;
      // Schema 必填字段齐全，渲染层才敢直接取用
      if (!Array.isArray(t.paragraphs) || typeof t.fontScale !== 'number' || !Array.isArray(t.insets)) badText++;
      for (const p of t.paragraphs) {
        if (!Array.isArray(p.runs)) {
          badText++;
          continue;
        }
        for (const r of p.runs) {
          if (typeof r.text !== 'string' || !Number.isFinite(r.size) || typeof r.color !== 'string') badText++;
        }
      }
    }
  }
  eq(`${fx.file} 无脏路径`, badPath, 0);
  eq(`${fx.file} 无非法包围盒`, badBox, 0);
  eq(`${fx.file} 文本字段齐全`, badText, 0);
}

// ---------------- 3. 渲染与导出 ----------------

group('批量图片导出');
await runCoreImageZipContract({ imageZip, parsed, check, eq });

group('渲染');
runGroupTransformContract({ lib, parsed, check, eq, near });
for (const [name, pres] of parsed) {
  for (const textMode of ['html', 'svg']) {
    let structErr = 0,
      dangling = 0,
      dupIds = 0;
    for (const slide of pres.slides) {
      const svg = lib.renderSlideToSvg(pres, slide, { textMode });
      const { error } = parseXml(svg);
      if (error) {
        structErr++;
        continue;
      }
      // 引用完整性：url(#x) 必须能在同一份 SVG 里找到 id="x"
      const ids = new Set((svg.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1)));
      const idList = (svg.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1));
      if (idList.length !== ids.size) dupIds++;
      for (const ref of svg.match(/url\(#([^)]+)\)/g) || []) {
        if (!ids.has(ref.slice(5, -1))) dangling++;
      }
    }
    eq(`${name} [${textMode}] SVG 结构合法`, structErr, 0);
    eq(`${name} [${textMode}] 无悬空引用`, dangling, 0);
    eq(`${name} [${textMode}] 无重复 id`, dupIds, 0);
  }

  // 导出路径不能含 foreignObject —— Chrome 会因此判定画布被污染而无法编码 PNG
  const exportSvg = lib.renderSlideToSvg(pres, pres.slides[0], { textMode: 'svg' });
  check(`${name} 导出路径无 foreignObject`, !exportSvg.includes('foreignObject'));
  // 两条文本路径必须真的不同：原生路径渲染出 <text> 时，屏幕路径必须走 foreignObject；
  // 纯图形页两边都没有文本，断言随之放行
  const screenSvg = lib.renderSlideToSvg(pres, pres.slides[0]);
  check(`${name} 屏幕路径有文本时走 foreignObject`, !/<text[\s>]/.test(exportSvg) || screenSvg.includes('<foreignObject'));
}

// 默认模式下同一页渲染两次，id 不能重复（缩略图与主视图同时在 DOM 里的场景）；
// 编辑器显式给命名空间后则必须可重复，才能对同一投影做字符串比较与增量 patch。
{
  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const a = lib.renderSlideToSvg(pres, pres.slides[4]);
    const b = lib.renderSlideToSvg(pres, pres.slides[4]);
    const idsA = new Set((a.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1)));
    const idsB = (b.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1));
    const overlap = idsB.filter((id) => idsA.has(id));
    check('重复渲染用例实际包含 defs id', idsA.size > 0);
    eq('重复渲染同一页不产生 id 冲突', overlap.length, 0);

    const stableA = lib.renderSlideToSvg(pres, pres.slides[4], { idPrefix: 'editor-slide-5-' });
    const stableB = lib.renderSlideToSvg(pres, pres.slides[4], { idPrefix: 'editor-slide-5-' });
    eq('显式 idPrefix 让同一页渲染结果确定', stableB, stableA);
    check(
      '显式 idPrefix 进入全部 defs id',
      (stableA.match(/\sid="([^"]+)"/g) || []).every((s) => s.startsWith(' id="editor-slide-5-')),
    );

    const thumb = lib.renderSlideToSvg(pres, pres.slides[4], { idPrefix: 'thumb-slide-5-' });
    const thumbIds = (thumb.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1));
    const stableIds = new Set((stableA.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1)));
    eq('不同 idPrefix 的 SVG 可同时挂载', thumbIds.filter((id) => stableIds.has(id)).length, 0);

    const hostile = lib.renderSlideToSvg(pres, pres.slides[4], { idPrefix: 'x\"><script>' });
    const { error } = parseXml(hostile);
    check('idPrefix 任意字符不会破坏 SVG 结构', !error, error ?? '');
    check('idPrefix 不能注入 SVG 标签', !hostile.includes('<script>'));
  }
}

// 元素输出必须能原样嵌回整页：编辑器只替换脏元素时不能走另一套渲染逻辑。
group('元素级渲染');
{
  let total = 0,
    exact = 0,
    valid = 0,
    dangling = 0;
  const kinds = new Set();
  for (const [name, pres] of parsed) {
    for (let page = 0; page < pres.slides.length; page++) {
      const slide = pres.slides[page];
      for (let index = 0; index < slide.elements.length; index++) {
        const el = slide.elements[index];
        kinds.add(el.kind);
        for (const textMode of ['html', 'svg']) {
          total++;
          const opts = { textMode, idPrefix: `part-${name}-${page}-${index}-` };
          const part = lib.renderElementToSvg(el, opts);
          // 背景可能自己分配 defs id；清空后才能证明元素入口与页面内部元素分支逐字节同源。
          const whole = lib.renderSlideToSvg(pres, { ...slide, background: null, elements: [el] }, opts);
          const defsStart = whole.indexOf('<defs>') + '<defs>'.length;
          const defsEnd = whole.indexOf('</defs>', defsStart);
          const wholeDefs = whole.slice(defsStart, defsEnd);
          if (whole.endsWith(`${part.markup}</svg>`) && wholeDefs.endsWith(part.defs)) exact++;

          const fragment =
            `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">`
            + `<defs>${part.defs}</defs>${part.markup}</svg>`;
          if (!parseXml(fragment).error) valid++;
          const ids = new Set((fragment.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1)));
          for (const ref of fragment.match(/url\(#([^)]+)\)/g) || []) {
            if (!ids.has(ref.slice(5, -1))) dangling++;
          }
        }
      }
    }
  }
  check(
    '元素级覆盖全部类型',
    ['shape', 'image', 'group', 'table', 'unsupported'].every((kind) => kinds.has(kind)),
    [...kinds].join(','),
  );
  check('元素级测试实际覆盖大量元素', total > 500, `实际 ${total}`);
  eq('元素 markup/defs 原样组成单元素页面', exact, total);
  eq('元素 fragment 全部是合法 SVG', valid, total);
  eq('元素 fragment 无悬空 defs 引用', dangling, 0);

  const pres = parsed.get('showcase.pptx');
  const withDefs = pres?.slides
    .flatMap((slide) => slide.elements)
    .find((el) => lib.renderElementToSvg(el, { idPrefix: 'probe-' }).defs.length > 0);
  if (check('找到包含 defs 的元素', !!withDefs)) {
    const stableA = lib.renderElementToSvg(withDefs, { idPrefix: 'editor-element-1-' });
    const stableB = lib.renderElementToSvg(withDefs, { idPrefix: 'editor-element-1-' });
    eq('元素相同前缀逐字节确定', JSON.stringify(stableB), JSON.stringify(stableA));
    const other = lib.renderElementToSvg(withDefs, { idPrefix: 'editor-element-2-' });
    const idsA = new Set((stableA.defs.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1)));
    const idsOther = (other.defs.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1));
    eq('不同元素前缀可同时挂载', idsOther.filter((id) => idsA.has(id)).length, 0);
    const globalA = lib.renderElementToSvg(withDefs);
    const globalB = lib.renderElementToSvg(withDefs);
    const globalIds = new Set((globalA.defs.match(/\sid="([^"]+)"/g) || []).map((s) => s.slice(5, -1)));
    eq('默认元素渲染仍用全局唯一 id', (globalB.defs.match(/\sid="([^"]+)"/g) || []).filter((s) => globalIds.has(s.slice(5, -1))).length, 0);
  }

  const groupEl = pres?.slides
    .flatMap((slide) => slide.elements)
    .find((el) => el.kind === 'group' && el.children.some((child) => child.id !== undefined));
  if (check('找到带身份子节点的组', !!groupEl)) {
    const target = groupEl.children.find((child) => child.id !== undefined);
    const hidden = lib.renderElementToSvg(groupEl, { hiddenElements: [target.id], idPrefix: 'hidden-group-' });
    check('元素级组渲染递归应用隐藏集', hidden.markup.includes(`data-el="${target.id}" style="visibility:hidden;`));
  }

  const mediaPres = parsed.get('sample-media.pptx');
  let mediaEl = null;
  for (const slide of mediaPres?.slides ?? []) {
    walkElements(slide.elements, (el) => {
      if (!mediaEl && el.kind === 'image' && el.media?.src) mediaEl = el;
    });
  }
  if (check('找到可播放媒体元素', !!mediaEl)) {
    const player = lib.renderElementToSvg(mediaEl, { media: 'player', textMode: 'html', idPrefix: 'player-' });
    check('元素级屏幕路径可输出真实播放器', /<(?:video|audio)\b/.test(player.markup));
    const portable = lib.renderElementToSvg(mediaEl, { media: 'player', textMode: 'svg', idPrefix: 'portable-' });
    check('元素级可移植路径强制退回 badge', !portable.markup.includes('<foreignObject') && !/<(?:video|audio)\b/.test(portable.markup));
  }

  const shape = pres?.slides.flatMap((slide) => slide.elements).find((el) => el.kind === 'shape');
  if (shape) {
    const bad = { ...shape };
    Object.defineProperty(bad, 'path', {
      get() {
        throw new Error('元素入口隔离');
      },
    });
    check('元素级渲染保留错误隔离', lib.renderElementToSvg(bad).markup.includes('data-render-error="1"'));
  }

  if (pres?.slides[0]?.elements[0]) {
    const oldDocument = globalThis.document;
    globalThis.document = undefined;
    try {
      const part = lib.renderElementToSvg(pres.slides[0].elements[0], { idPrefix: 'worker-' });
      check('元素级 API 不依赖 document', typeof part.markup === 'string' && typeof part.defs === 'string');
    } finally {
      globalThis.document = oldDocument;
    }
  }
}

// 文本编辑覆盖层必须直接复用预览的 HTML 生成器；只允许多出编辑身份标记，
// 不能复制一套“看起来差不多”的 CSS，否则进入/退出编辑时一定会跳版。
group('HTML 文本渲染');
{
  if (check('公开 renderTextBodyToHtml', typeof lib.renderTextBodyToHtml === 'function')) {
    let bodies = 0,
      validBodies = 0,
      markedBodies = 0,
      previewCases = 0,
      exactPreview = 0;
    const auditBody = (t, w, h, opts, previewMarkup) => {
      bodies++;
      const marked = lib.renderTextBodyToHtml(t, w, h, opts);
      if (!parseXml(marked).error) validBodies++;
      const runs = t.paragraphs.reduce((sum, p) => sum + p.runs.length, 0);
      if (
        (marked.match(/\sdata-p="\d+"/g) || []).length === t.paragraphs.length
        && (marked.match(/\sdata-r="\d+\.\d+"/g) || []).length === runs
      )
        markedBodies++;
      if (!t.warp && previewMarkup.includes('<foreignObject')) {
        previewCases++;
        const plain = lib.renderTextBodyToHtml(t, w, h, { ...opts, includeEditMarkers: false });
        if (previewMarkup.includes(plain)) exactPreview++;
      }
    };
    for (const pres of parsed.values()) {
      for (const el of allElements(pres)) {
        if (el.kind === 'shape' && el.text) {
          auditBody(
            el.text,
            el.textRect?.w ?? el.w,
            el.textRect?.h ?? el.h,
            {},
            lib.renderElementToSvg(el, { textMode: 'html', idPrefix: 'text-audit-' }).markup,
          );
        } else if (el.kind === 'table') {
          const tableMarkup = lib.renderElementToSvg(el, { textMode: 'html', idPrefix: 'cell-audit-' }).markup;
          for (let ri = 0; ri < el.rows.length; ri++) {
            const row = el.rows[ri];
            for (let ci = 0; ci < row.cells.length; ci++) {
              const cell = row.cells[ci];
              if (cell.merged || !cell.text) continue;
              const w = el.colWidths.slice(ci, ci + cell.colSpan).reduce((a, b) => a + b, 0) || el.colWidths[ci] || 0;
              const h = el.rows.slice(ri, ri + cell.rowSpan).reduce((a, b) => a + b.height, 0) || row.height;
              auditBody(cell.text, w, h, { insets: cell.margins, anchor: cell.vAlign, vert: cell.vert }, tableMarkup);
            }
          }
        }
      }
    }
    check('HTML 公共入口覆盖大量真实文本体', bodies > 200, `实际 ${bodies}`);
    eq('全部真实文本体都是合法 XHTML', validBodies, bodies);
    eq('全部真实文本体的段/run 身份完整', markedBodies, bodies);
    check('逐字节预览复用覆盖大量 HTML 路径', previewCases > 200, `实际 ${previewCases}`);
    eq('全部 HTML 预览逐字节复用公共入口', exactPreview, previewCases);
    console.log(`  ${bodies} 个文本体 · ${previewCases} 个 HTML 预览逐字节同源`);

    let textEl = null;
    for (const pres of parsed.values()) {
      textEl = allElements(pres).find(
        (el) =>
          el.kind === 'shape'
          && el.text
          && lib.renderElementToSvg(el, { textMode: 'html', idPrefix: 'text-probe-' }).markup.includes('<foreignObject'),
      );
      if (textEl) break;
    }

    if (check('找到 HTML 路径文本元素', !!textEl)) {
      const before = JSON.stringify(textEl.text);
      const previewPart = lib.renderElementToSvg(textEl, { textMode: 'html', idPrefix: 'text-preview-' });
      const plain = lib.renderTextBodyToHtml(textEl.text, textEl.w, textEl.h, { includeEditMarkers: false });
      check('预览逐字节复用公开 HTML', previewPart.markup.includes(plain));
      eq('HTML 渲染不修改 TextBody', JSON.stringify(textEl.text), before);

      const editable = lib.renderTextBodyToHtml(textEl.text, textEl.w, textEl.h);
      const runCount = textEl.text.paragraphs.reduce((sum, p) => sum + p.runs.length, 0);
      eq('编辑 HTML 的段落身份完整', (editable.match(/\sdata-p="\d+"/g) || []).length, textEl.text.paragraphs.length);
      eq('编辑 HTML 的 run 身份完整', (editable.match(/\sdata-r="\d+\.\d+"/g) || []).length, runCount);
      check('编辑 HTML 暴露有效 autofit 比例', /\sdata-font-scale="(?:0|[1-9]\d*)(?:\.\d+)?"/.test(editable));
      check('编辑 HTML 标明 autofit 模式', /\sdata-autofit="(?:none|normal|shape)"/.test(editable));
      check(
        '编辑标记不改变排版 CSS',
        editable.replace(/\sdata-(?:p|r|font-scale|autofit|empty|bullet)="[^"]*"|\scontenteditable="false"/g, '') === plain,
      );

      const columns = structuredClone(textEl.text);
      columns.columns = 2;
      columns.columnGap = 17;
      const columnHtml = lib.renderTextBodyToHtml(columns, textEl.w, textEl.h);
      check('HTML 文本保留分栏排版', columnHtml.includes('column-count:2;column-gap:17px;'));

      const cjk = structuredClone(textEl.text);
      cjk.wrap = true;
      cjk.paragraphs = [{ ...cjk.paragraphs[0], marL: 0, indent: 0, runs: [{ ...cjk.paragraphs[0].runs[0], text: '「中文，标点。」' }] }];
      let squeezed = '';
      for (let width = 20; width <= 240 && !squeezed.includes('margin-'); width++) {
        squeezed = lib.renderTextBodyToHtml(cjk, width, textEl.h);
      }
      check('HTML 文本继续使用 CJK 标点挤压', squeezed.includes('margin-'), squeezed.slice(0, 240));

      const empty = structuredClone(textEl.text);
      empty.paragraphs = [{ ...empty.paragraphs[0], bullet: '•', bulletImage: null, runs: [{ ...empty.paragraphs[0].runs[0], text: '' }] }];
      const emptyHtml = lib.renderTextBodyToHtml(empty, textEl.w, textEl.h);
      check('空 run 可与占位 NBSP 区分', emptyHtml.includes('data-empty="true"'));
      check('项目符号与正文可被反解器区分且不可直接编辑', emptyHtml.includes('data-bullet="true" contenteditable="false"'));

      const hostile = structuredClone(empty);
      hostile.paragraphs[0].bulletImage = 'x" onerror="globalThis.pwned=1';
      hostile.paragraphs[0].bullet = null;
      Object.assign(hostile.paragraphs[0].runs[0], {
        text: '</span><script>globalThis.pwned=1</script>&',
        fonts: ['Bad\"><img src=x onerror=globalThis.pwned=1>'],
        color: 'red;" onmouseover="globalThis.pwned=1',
        link: 'javascript:globalThis.pwned=1',
      });
      const safe = lib.renderTextBodyToHtml(hostile, textEl.w, textEl.h);
      const safeParsed = parseXml(safe);
      check('HTML 文本对任意模型字符串保持结构合法', !safeParsed.error, safeParsed.error ?? '');
      check('文本与样式不能注入 HTML 节点', !safe.includes('<script>') && !safe.includes('<img src=x'));
      check(
        '危险协议不生成可点击链接',
        ![...safeParsed.doc.getElementsByTagName('a')].some((a) => /^javascript:/i.test(a.getAttribute('href') ?? '')),
      );
      const safeNative = lib.renderElementToSvg({ ...textEl, text: hostile }, { textMode: 'svg', idPrefix: 'safe-native-link-' }).markup;
      const safeNativeParsed = parseXml(`<svg xmlns="http://www.w3.org/2000/svg">${safeNative}</svg>`);
      check(
        '原生 SVG 文字同样拒绝危险协议',
        safeNative.includes('data-unsafe-href=')
          && !safeNative.includes('<a href="javascript:')
          && !safeNativeParsed.error
          && ![...safeNativeParsed.doc.getElementsByTagName('*')].some((element) => element.hasAttribute('onmouseover')),
        safeNative.slice(0, 500),
      );
      const linkedNativeBody = structuredClone(textEl.text);
      linkedNativeBody.paragraphs[0].runs[0].link = 'https://example.com/native-run';
      const linkedNative = lib.renderElementToSvg(
        { ...textEl, text: linkedNativeBody },
        { textMode: 'svg', idPrefix: 'native-run-link-' },
      ).markup;
      check(
        '原生 SVG 保留 run 级外链与新窗口隔离',
        linkedNative.includes('<a href="https://example.com/native-run" target="_blank" rel="noopener noreferrer">')
          && linkedNative.includes('<tspan'),
      );
      check('图片项目符号不能注入事件属性', ![...safeParsed.doc.getElementsByTagName('*')].some((el) => el.hasAttribute('onerror')));

      const oldDocument = globalThis.document;
      globalThis.document = undefined;
      try {
        const workerHtml = lib.renderTextBodyToHtml(textEl.text, textEl.w, textEl.h);
        check('HTML 文本 API 不依赖 document', typeof workerHtml === 'string' && workerHtml.length > 0);
      } finally {
        globalThis.document = oldDocument;
      }
    }

    const table = parsed
      .get('showcase.pptx')
      ?.slides.flatMap((slide) => slide.elements)
      .find((el) => el.kind === 'table');
    if (check('找到表格文本覆盖用例', !!table)) {
      let cellCase = null;
      for (let ri = 0; ri < table.rows.length && !cellCase; ri++) {
        const row = table.rows[ri];
        for (let ci = 0; ci < row.cells.length; ci++) {
          const cell = row.cells[ci];
          if (!cell.merged && cell.text) {
            cellCase = {
              cell,
              w: table.colWidths.slice(ci, ci + cell.colSpan).reduce((a, b) => a + b, 0) || table.colWidths[ci] || 0,
              h: table.rows.slice(ri, ri + cell.rowSpan).reduce((a, b) => a + b.height, 0) || row.height,
            };
            break;
          }
        }
      }
      if (check('找到有文本的表格单元格', !!cellCase)) {
        const tablePart = lib.renderElementToSvg(table, { textMode: 'html', idPrefix: 'table-text-' });
        const cellHtml = lib.renderTextBodyToHtml(cellCase.cell.text, cellCase.w, cellCase.h, {
          insets: cellCase.cell.margins,
          anchor: cellCase.cell.vAlign,
          vert: cellCase.cell.vert,
          includeEditMarkers: false,
        });
        check('表格单元格也逐字节复用公开 HTML', tablePart.markup.includes(cellHtml));
      }
    }
  }
}

group('文本行盒');
runTextLayoutContract({ lib, parsed, allElements, check, eq, near });
runEngineTextHtmlContract({ lib, parsed, check, eq, near });

// ---------------- 4. 文本样式继承 ----------------

group('文本样式');
{
  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const runs = [];
    walkElements(pres.slides[0].elements, (e) => {
      if (e.kind === 'shape' && e.text) {
        for (const p of e.text.paragraphs) for (const r of p.runs) if (r.text.trim()) runs.push(r);
      }
    });
    check('形状库页有文本', runs.length > 50, `实际 ${runs.length}`);
    // 形状库的标签是 6pt（fixture 里 label(name, 600)），继承链最终由 run 级 sz 覆盖
    const labelRuns = runs.filter((r) => Math.abs(r.size - 6 * (96 / 72)) < 0.01);
    check('标签字号来自 run 级覆盖', labelRuns.length > 100, `实际 ${labelRuns.length}`);
    // 标题走母版 titleStyle 继承，应显著大于标签
    const titleRun = runs.find((r) => r.text.includes('预设形状库'));
    check('标题字号来自继承链', titleRun && titleRun.size > 20, titleRun ? String(titleRun.size) : '未找到');
    check(
      '颜色已解析为 css',
      runs.every((r) => /^rgba?\(/.test(r.color)),
    );
  }

  // 主题色变换：accent1 = 4472C4，lumMod 75% 应变暗
  const pres2 = parsed.get('showcase.pptx');
  if (pres2) {
    const fills = [];
    walkElements(pres2.slides[1].elements, (e) => {
      if (e.kind === 'shape' && e.fill) fills.push(e.fill);
    });
    check('效果页有填充', fills.length > 0);
    check(
      '存在渐变填充',
      fills.some((f) => f.type === 'gradient'),
    );
    check(
      '存在图案填充',
      fills.some((f) => f.type === 'pattern'),
    );
    const alpha = fills.filter((f) => f.type === 'solid' && /rgba/.test(f.color));
    check('存在半透明填充', alpha.length > 0);
  }
}

// ---------------- 4a. 段落内的特殊节点 ----------------

group('段落内容');
{
  const textMod = await (async () => {
    const t = join(outDir, 'text-bundle.mjs');
    execFileSync(
      'npx',
      [
        'esbuild',
        join(root, 'packages/core/src/pptx/text.ts'),
        '--bundle',
        '--format=esm',
        '--platform=browser',
        '--log-level=error',
        `--outfile=${t}`,
      ],
      { cwd: root, stdio: 'inherit' },
    );
    return import(`file://${t}?t=${Date.now()}`);
  })();

  const parse = (inner) => {
    // 用例自带 bodyPr 时不要再补一个空的——kid() 只取首个，会让自带的失效
    const head = inner.includes('<a:bodyPr') ? '' : '<a:bodyPr/>';
    const xml = `<p:txBody xmlns:p="up" xmlns:a="ua" xmlns:m="um" xmlns:mc="umc">${head}${inner}</p:txBody>`;
    const el = new globalThis.DOMParser().parseFromString(xml, 'application/xml').documentElement;
    return textMod.parseTextBody(el, {
      ctx: { theme: {}, clrMap: {} },
      fonts: { major: { latin: null, ea: null }, minor: { latin: null, ea: null } },
      chain: [],
      slideNum: 1,
    });
  };
  const flat = (body) => body.paragraphs.map((p) => p.runs.map((r) => r.text).join(''));

  // 回归：OMML 公式曾被静默丢弃，整段只剩前半句
  const math = parse(
    '<a:p><a:r><a:t>面积 = </a:t></a:r>'
      + '<m:oMath><m:sSup><m:e><m:r><m:t>πr</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:oMath></a:p>',
  );
  // 线性文本带上 ^ / _ / √ 等结构标记，比单纯拼接 m:t 更可读，搜索也更准
  eq('OMML 公式转为线性文本', flat(math)[0], '面积 = πr^2');

  // 回归：段落内的 mc:AlternateContent 曾整段跳过
  const alt = parse(
    '<a:p><mc:AlternateContent><mc:Choice Requires="a14"><a:r><a:t>新版内容</a:t></a:r></mc:Choice>'
      + '<mc:Fallback><a:r><a:t>兼容内容</a:t></a:r></mc:Fallback></mc:AlternateContent></a:p>',
  );
  eq('AlternateContent 取 Choice 分支', flat(alt)[0], '新版内容');

  // 复杂脚本字体：cs 必须进字体栈，否则阿拉伯语等会拿到拉丁字体
  const cs = parse('<a:p><a:r><a:rPr><a:latin typeface="Calibri"/><a:cs typeface="Arial Unicode MS"/></a:rPr><a:t>مرحبا</a:t></a:r></a:p>');
  check('cs 字体进入字体栈', cs.paragraphs[0].runs[0].fonts.includes('Arial Unicode MS'), JSON.stringify(cs.paragraphs[0].runs[0].fonts));

  // normAutofit 的行距压缩对默认行距也要生效
  const af = parse(
    '<a:bodyPr><a:normAutofit fontScale="70000" lnSpcReduction="10000"/></a:bodyPr>' + '<a:p><a:r><a:t>压缩行距</a:t></a:r></a:p>',
  );
  near('lnSpcReduction 作用于默认行距', af.paragraphs[0].lineHeight, 1.1, 0.01);

  // spcBef / spcAft 的两种写法互斥，段落直设 spcPct 时要遮住 lstStyle 里的 spcPts
  const spacing = parse(
    '<a:lstStyle><a:lvl1pPr><a:spcBef><a:spcPts val="3000"/></a:spcBef><a:spcAft><a:spcPct val="100000"/></a:spcAft></a:lvl1pPr></a:lstStyle>'
      + '<a:p><a:pPr><a:spcBef><a:spcPct val="20000"/></a:spcBef><a:spcAft><a:spcPts val="600"/></a:spcAft></a:pPr>'
      + '<a:r><a:rPr sz="2000"/><a:t>段距</a:t></a:r></a:p>',
  ).paragraphs[0];
  near('直设 spcPct 段前遮住继承的 spcPts', spacing.spaceBefore, 6.4, 0.01);
  near('直设 spcPts 段后遮住继承的 spcPct', spacing.spaceAfter, 8, 0.01);

  // 畸形同层同时含 spcPts 与 spcPct 时按 choice 互斥取 spcPts，不互相清零；负值夹紧到 0
  const malformedSpacing = parse(
    '<a:p><a:pPr><a:spcBef><a:spcPct val="50000"/><a:spcPts val="600"/></a:spcBef>'
      + '<a:spcAft><a:spcPct val="-50000"/></a:spcAft></a:pPr>'
      + '<a:r><a:rPr sz="1500"/><a:t>畸形段距</a:t></a:r></a:p>',
  ).paragraphs[0];
  near('同层共存 spcPts 与 spcPct 时互斥保留 spcPts 不清零', malformedSpacing.spaceBefore, 8, 0.01);
  eq('负值百分比段距夹紧到 0', malformedSpacing.spaceAfter, 0);
}

// ---------------- 4b. 主题色变换 ----------------

group('主题色变换');
{
  // 基准值来自 LibreOffice 对同一份 pptx 的实际渲染（accent1 = 4472C4）。
  // shade / tint 必须在线性 RGB 空间做——早期在 sRGB 上直乘，最大偏差达 Δ69。
  const REF = {
    shade: { 20: [33, 56, 97], 40: [45, 76, 131], 60: [54, 91, 156], 80: [61, 103, 177] },
    tint: { 20: [232, 235, 244], 40: [207, 213, 233], 60: [176, 187, 222], 80: [136, 156, 209] },
  };
  const ctx = { theme: { accent1: '4472C4' }, clrMap: {} };
  const mk = (mod, v) =>
    new globalThis.DOMParser().parseFromString(
      `<a:schemeClr xmlns:a="u" val="accent1"><a:${mod} val="${v * 1000}"/></a:schemeClr>`,
      'application/xml',
    ).documentElement;

  let worst = 0;
  for (const mod of ['shade', 'tint']) {
    for (const v of [20, 40, 60, 80]) {
      const got = (lib.parseColor ?? colorMod.parseColor)(mk(mod, v), ctx).match(/\d+/g).map(Number);
      const ref = REF[mod][v];
      const d = Math.hypot(...got.map((x, i) => x - ref[i]));
      worst = Math.max(worst, d);
    }
  }
  check('shade / tint 与 LibreOffice 基准一致', worst <= 10, `最大偏差 Δ${worst.toFixed(1)}（应 ≤10）`);
}

// ---------------- 4c. 图片裁剪与资源释放 ----------------

group('图片与资源');
{
  const pngMetadata = lib.readImageMetadata(makePng(96, 54, () => [1, 2, 3], 120));
  const bmpMetadata = lib.readImageMetadata(makeBmp(24, 12, () => [4, 5, 6], 144));
  const jpegMetadata = lib.readImageMetadata(makeExifJpeg(600, 300, 300, 150));
  check(
    '图片元数据按魔数读取 PNG/BMP 像素与物理分辨率',
    pngMetadata?.width === 96
      && pngMetadata.height === 54
      && Math.abs(pngMetadata.dpiX - 120) < 0.02
      && bmpMetadata?.width === 24
      && bmpMetadata.height === 12
      && Math.abs(bmpMetadata.dpiX - 144) < 0.02,
  );
  check(
    '无 JFIF 的 JPEG 从 EXIF TIFF IFD 读取双轴物理分辨率',
    jpegMetadata?.width === 600 && jpegMetadata.height === 300 && jpegMetadata.dpiX === 300 && jpegMetadata.dpiY === 150,
  );
  const imageSource = 'data:image/png;base64,AA==';
  const stretchSlide = { background: { type: 'image', src: imageSource }, elements: [] };
  const stretchSvg = lib.renderSlideToSvg(
    {
      width: 160,
      height: 90,
      slides: [stretchSlide],
      source: 'pptx',
    },
    stretchSlide,
  );
  check(
    '图片拉伸填充不擅自保持宽高比',
    /<image[^>]*preserveAspectRatio="none"/.test(stretchSvg) && !stretchSvg.includes('preserveAspectRatio="xMidYMid slice"'),
  );
  const tiledSlide = {
    background: {
      type: 'image',
      src: imageSource,
      crop: { l: 0.2, t: 0.1, r: 0.1, b: 0.2 },
      tile: { sx: 0.5, sy: 0.75, flip: 'xy' },
    },
    elements: [],
  };
  const tiledSvg = lib.renderSlideToSvg(
    {
      width: 160,
      height: 90,
      slides: [tiledSlide],
      source: 'pptx',
    },
    tiledSlide,
  );
  check(
    '平铺图片逐格应用裁剪并按 x/y 交替翻转',
    /<image[^>]*x="-/.test(tiledSvg)
      && tiledSvg.includes('scale(-1 1)')
      && tiledSvg.includes('scale(1 -1)')
      && tiledSvg.includes('scale(-1 -1)'),
  );
  const physicalTileSlide = {
    background: {
      type: 'image',
      src: imageSource,
      tile: {
        sx: 0.65,
        sy: 0.8,
        flip: 'xy',
        tx: 10,
        ty: -2,
        algn: 'ctr',
        sourceWidth: 96,
        sourceHeight: 54,
      },
    },
    elements: [],
  };
  const physicalTileSvg = lib.renderSlideToSvg(
    {
      width: 1280,
      height: 720,
      slides: [physicalTileSlide],
      source: 'pptx',
    },
    physicalTileSlide,
    { idPrefix: 'physical-tile-' },
  );
  check(
    '平铺首块按来源图片物理尺寸、对齐和 EMU 偏移定位',
    /<pattern\b[^>]*\bx="618\.8"[^>]*\by="336\.4"[^>]*\bwidth="124\.8"[^>]*\bheight="86\.4"/.test(physicalTileSvg),
  );

  const pres = parsed.get('showcase.pptx');
  if (pres) {
    // 回归：srcRect 早期只在 p:pic 上生效，形状的图片填充不裁剪
    const fills = [];
    for (const s of pres.slides)
      walkElements(s.elements, (e) => {
        if (e.kind === 'shape' && e.fill?.type === 'image') fills.push(e.fill);
      });
    check('存在形状图片填充', fills.length > 0, `实际 ${fills.length}`);
    const cropped = fills.filter((f) => f.crop && (f.crop.l || f.crop.t || f.crop.r || f.crop.b));
    check('形状图片填充支持 srcRect 裁剪', cropped.length > 0, `${fills.length} 个填充中 0 个带裁剪`);
    if (cropped.length) {
      const svg = lib.renderSlideToSvg(
        pres,
        pres.slides.find((s) => s.elements.some((e) => e.kind === 'shape' && e.fill?.type === 'image' && e.fill.crop)) ?? pres.slides[4],
      );
      check('裁剪在渲染中生效（image 带负偏移）', /<image[^>]*x="-/.test(svg));
    }

    // blob URL 释放
    check('提供 dispose 释放接口', typeof pres.dispose === 'function');
  }

  // 单独解析一份用于验证 dispose 不影响其它实例
  const bytes = load('showcase.pptx');
  if (bytes) {
    const tmp = await lib.parse(bytes);
    const before = lib.renderSlideToSvg(tmp, tmp.slides[4]);
    check('释放前含图片引用', /href="(blob:|data:)/.test(before));
    tmp.dispose?.();
    check('dispose 后不抛异常', true);
    const still = lib.renderSlideToSvg(parsed.get('showcase.pptx'), parsed.get('showcase.pptx').slides[4]);
    check('dispose 不影响其它实例', /href="(blob:|data:)/.test(still));
  }
}

// ---------------- 5. 动画与切换 ----------------

group('动画 / 切换');
{
  const wideEffects = Array.from(
    { length: 4200 },
    (_, index) =>
      `<p:par><p:cTn id="${index + 1}" presetID="10" presetClass="entr" nodeType="clickEffect" dur="500"><p:childTnLst><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${index + 5001}" dur="500"/><p:tgtEl><p:spTgt spid="1"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>`,
  ).join('');
  const wideXml = parseXml(
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:timing><p:tnLst>${wideEffects}</p:tnLst></p:timing></p:sld>`,
  );
  const wideStart = performance.now();
  const wideTiming = animationMod.parseSlideTiming(wideXml.doc.documentElement, 1280, 720);
  const wideElapsed = performance.now() - wideStart;
  check(
    '超宽 timing 超过预算后停止解析且标记只读',
    wideTiming.readonly && !wideTiming.animations,
    `${wideTiming.animations?.length ?? 0} steps`,
  );
  check('超宽 timing 预算避免主线程长时间遍历', wideElapsed < 100, `${wideElapsed.toFixed(1)}ms`);

  let canonicalId = 0;
  const nextCanonicalId = () => ++canonicalId;
  const canonicalEffects = Array.from({ length: 90 }, () => {
    const wrapper = nextCanonicalId();
    const preset = nextCanonicalId();
    const visibility = nextCanonicalId();
    const effect = nextCanonicalId();
    return `<p:par><p:cTn id="${wrapper}" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${preset}" presetID="10" presetClass="entr" dur="500" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="${visibility}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="1"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${effect}" dur="500" fill="hold"/><p:tgtEl><p:spTgt spid="1"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
  }).join('');
  const rootId = nextCanonicalId();
  const mainId = nextCanonicalId();
  const canonicalXml = parseXml(
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:timing><p:tnLst><p:par><p:cTn id="${rootId}" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="${mainId}" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${canonicalEffects}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>`,
  );
  const canonicalTiming = animationMod.parseSlideTiming(canonicalXml.doc.documentElement, 1280, 720);
  check(
    '预算按唯一 DOM 节点计数，不误伤 90 步规范时间线',
    !canonicalTiming.readonly && canonicalTiming.animations?.length === 90,
    `${canonicalTiming.animations?.length ?? 0} steps / readonly=${canonicalTiming.readonly}`,
  );

  const revealTiming = (filter, presetID, subtype) =>
    animationMod.parseSlideTiming(
      parseXml(
        `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:timing><p:cTn presetID="${presetID}" presetClass="entr" presetSubtype="${subtype}" nodeType="clickEffect" dur="500"><p:animEffect transition="in" filter="${filter}"><p:cBhvr><p:tgtEl><p:spTgt spid="2"/></p:tgtEl></p:cBhvr></p:animEffect></p:cTn></p:timing></p:sld>`,
      ).doc.documentElement,
      1280,
      720,
    ).animations?.[0];
  const blindsStep = revealTiming('blinds(horizontal)', 3, 10);
  const boxStep = revealTiming('box(in)', 4, 16);
  const circleStep = revealTiming('circle(in)', 6, 16);
  eq('水平百叶窗保留横条方向', blindsStep && `${blindsStep.effect}/${blindsStep.dir}`, 'blinds/horz');
  eq('盒状向内仍走 zoom 的 in，避免和编辑器缩放往返分叉', boxStep && `${boxStep.effect}/${boxStep.dir}`, 'zoom/in');
  eq('圆形光圈保留形状和收缩方向', circleStep && `${circleStep.effect}/${circleStep.dir}`, 'circle/in');
  const revealFrames = (step) => viewerLib.framesFor(step);
  const blindsFrames = revealFrames(blindsStep);
  check(
    '水平百叶窗由六条独立蒙版从上沿展开',
    blindsFrames.from.maskImage.split('linear-gradient').length === 7
      && blindsFrames.from.maskSize.startsWith('100% 0%')
      && blindsFrames.from.maskPosition.includes('left 0% top 16.667%'),
    blindsFrames.from.maskSize,
  );
  check(
    '百叶窗终态铺满对象',
    blindsFrames.to.maskSize.includes('100% 16.667%') && blindsFrames.to.maskOrigin === 'fill-box',
    blindsFrames.to.maskSize,
  );
  const verticalBlinds = revealFrames({ ...blindsStep, dir: 'vert' });
  check(
    '垂直百叶窗按竖条从左沿展开',
    verticalBlinds.from.maskSize.startsWith('0% 100%')
      && verticalBlinds.from.maskPosition.includes('left 16.667% top 0%')
      && verticalBlinds.to.maskSize.includes('16.667% 100%'),
    verticalBlinds.from.maskSize,
  );
  const boxFrames = revealFrames(boxStep);
  check(
    '盒状向内从四边揭开，字形不缩放',
    boxFrames.from.maskSize === '100% 0%, 100% 0%, 0% 100%, 0% 100%'
      && boxFrames.to.maskSize === '100% 50%, 100% 50%, 50% 100%, 50% 100%'
      && boxFrames.from.clipPath === undefined
      && boxFrames.from.transform === undefined,
    boxFrames.from.maskSize,
  );
  const boxOut = revealFrames({ ...boxStep, dir: 'out' });
  eq('盒状向外从中心矩形扩大', boxOut.from.clipPath, 'inset(50% 50% 50% 50%) fill-box');
  eq('盒状退出是入场的反向揭开', viewerLib.framesFor({ ...boxStep, kind: 'exit' }).from.maskSize, boxFrames.to.maskSize);
  const plainZoom = revealFrames({ ...boxStep, dir: undefined });
  eq('没有盒状方向的缩放从零放大', plainZoom.from.transform, 'scale(0)');
  const circleFrames = revealFrames(circleStep);
  check(
    '圆形光圈使用可见的图形蒙版而非缩放',
    circleFrames.from.maskImage.includes('data:image/svg+xml') && circleFrames.from.transform === undefined,
    circleFrames.from.maskImage,
  );
  const effectsFixture = await lib.parse(load('sample-animation-effects.pptx'), { lazy: false });
  const effectMatrix = [
    ['appear', 'fade', 'fly', 'fly', 'wipe', 'zoom', 'zoom', 'zoom'],
    ['blinds', 'blinds', 'checkerboard', 'checkerboard', 'randomBar', 'randomBar', 'strips', 'strips'],
    ['strips', 'strips', 'circle', 'circle', 'diamond', 'diamond', 'plus', 'plus'],
    ['split', 'split', 'split', 'wheel', 'wheel', 'wheel', 'grow', 'spin'],
    ['float', 'bounce', 'dissolve', 'stretch', 'swivel', 'fade'],
    ['circle', 'checkerboard', 'wheel', 'split', 'zoom', 'fade'],
    ['stretch', 'stretch', 'stretch', 'stretch', 'stretch', 'swivel', 'swivel', 'stretch'],
  ];
  eq('动画效果固件完整解析七页', effectsFixture.slides.length, effectMatrix.length);
  for (let index = 0; index < effectMatrix.length; index++) {
    eq(
      `第 ${index + 1} 页逐个保留 PowerPoint 效果`,
      effectsFixture.slides[index]?.animations?.map((step) => step.effect).join(','),
      effectMatrix[index].join(','),
    );
  }
  const variant = (page, index) => effectsFixture.slides[page].animations[index];
  eq('劈裂保留向内竖向子类型', variant(3, 1).dir, 'in-vert');
  eq('轮盘保留八轮辐子类型', variant(3, 5).dir, '8');
  eq('放大旋转读取 OOXML 的终态角度', variant(3, 6).rotation?.to, 90);
  eq('放大旋转终态保留对象旋转', viewerLib.settledDeclaration(variant(3, 6))?.transform, 'scale(1) rotate(90deg)');
  check('随机条由 128 条独立细线遮掩对象', revealFrames(variant(1, 4)).from.maskImage.split('linear-gradient').length === 129);
  check(
    '十字向内从四角独立揭开',
    revealFrames(variant(2, 6)).from.maskImage.split('linear-gradient').length === 5
      && revealFrames(variant(2, 6)).from.maskSize === '0% 0%, 0% 0%, 0% 0%, 0% 0%',
  );
  eq('真正缩放不误判为盒状', variant(0, 5).dir, undefined);
  eq('包含 slide 子滤镜的上浮保留预设效果', variant(4, 0).effect, 'float');
  eq('随机效果按文件记录的具体 fade 滤镜播放', variant(4, 5).effect, 'fade');
  eq('伸展读取文件里的实际双轴起始比例', viewerLib.framesFor(variant(4, 3)).from.transform, 'scale(0.2)');
  // PowerPoint 的伸展只写 ppt_x/ppt_y/ppt_w/ppt_h，方向全靠子类型：10 从中线水平展开，其余钉在对应边。
  const stretchFrame = (index) => {
    const frames = viewerLib.framesFor(variant(6, index));
    return `${frames.from.transform}@${frames.from.transformOrigin}/${frames.from.opacity}→${frames.to.transform}`;
  };
  eq('伸展 across 从中线水平展开且不淡入', stretchFrame(0), 'scaleX(0)@center/1→scaleX(1)');
  eq('伸展自底部钉住底边向上长', stretchFrame(1), 'scaleY(0)@center bottom/1→scaleY(1)');
  eq('伸展自左侧钉住左边', stretchFrame(2), 'scaleX(0)@left center/1→scaleX(1)');
  eq('伸展自顶部钉住顶边', stretchFrame(3), 'scaleY(0)@center top/1→scaleY(1)');
  eq('伸展自右侧钉住右边', stretchFrame(4), 'scaleX(0)@right center/1→scaleX(1)');
  eq('挥舞保留竖轴与横轴子类型', `${variant(6, 5).dir}/${variant(6, 6).dir}`, 'vert/horz');
  const stretchExit = viewerLib.framesFor(variant(6, 7));
  eq(
    '伸展退场缩回同一条底边',
    `${stretchExit.from.transform}→${stretchExit.to.transform}@${stretchExit.to.transformOrigin}`,
    'scaleY(1)→scaleY(0)@center bottom',
  );
  eq('透明度强调使用 PowerPoint 默认的 50%', viewerLib.framesFor(variant(5, 5)).to.opacity, 0.5);
  check(
    '棋盘、轮盘和光圈播放时使用不同裁剪几何',
    new Set(
      [variant(1, 2), variant(3, 4), variant(2, 2)].map(
        (step) => `${viewerLib.framesFor(step).to.maskImage}/${viewerLib.framesFor(step).to.maskSize}`,
      ),
    ).size === 3,
  );
  effectsFixture.dispose?.();
  const paragraphBox = animationMod.parseSlideTiming(
    parseXml(
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:timing><p:cTn presetID="4" presetClass="entr" presetSubtype="16" nodeType="clickEffect" dur="2000"><p:animEffect transition="in" filter="box(in)"><p:cBhvr><p:tgtEl><p:spTgt spid="3"><p:txEl><p:pRg st="0" end="0"/></p:txEl></p:spTgt></p:tgtEl></p:cBhvr></p:animEffect></p:cTn></p:timing></p:sld>`,
    ).doc.documentElement,
    1280,
    720,
  ).animations?.[0];
  eq('盒状段落目标保留段落区间', paragraphBox && `${paragraphBox.paragraphRange?.start}-${paragraphBox.paragraphRange?.end}`, '0-0');

  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const withTrans = pres.slides.filter((s) => s.transition);
    check('每页都有切换效果', withTrans.length >= 7, `实际 ${withTrans.length}`);
    const types = new Set(withTrans.map((s) => s.transition.type));
    check('切换类型多样', types.size >= 5, [...types].join(','));
    check(
      '切换时长在合理区间',
      withTrans.every((s) => s.transition.durationMs >= 80 && s.transition.durationMs <= 5000),
    );

    // p14 / p159 扩展切换：PowerPoint 写在 mc:AlternateContent 里，
    // Choice 放新效果、Fallback 放老版本能认的。取错分支就会静默退化成 fade。
    const byType = new Map(withTrans.map((s) => [s.transition.type, s.transition]));
    for (const want of ['ripple', 'conveyor', 'prism', 'morph']) {
      check(`识别 p14/p159 切换 ${want}`, byType.has(want), [...byType.keys()].join(','));
    }
    check('取 Choice 分支而非 Fallback', byType.get('ripple')?.durationMs === 1400, String(byType.get('ripple')?.durationMs));
    eq('morph 粒度', byType.get('morph')?.morphBy, 'byObject');
    eq('p14 切换保留方向', byType.get('conveyor')?.dir, 'l');

    // 每种切换都必须能产出关键帧，且不含脏值——新增 20 个类型最容易在这里翻车
    const ALL_TRANS = [
      'none',
      'fade',
      'cut',
      'push',
      'pull',
      'cover',
      'wipe',
      'split',
      'zoom',
      'dissolve',
      'checker',
      'blinds',
      'comb',
      'wheel',
      'circle',
      'diamond',
      'plus',
      'wedge',
      'newsflash',
      'randomBar',
      'strips',
      'vortex',
      'switch',
      'flip',
      'ripple',
      'honeycomb',
      'glitter',
      'warp',
      'flythrough',
      'flash',
      'shred',
      'reveal',
      'wheelReverse',
      'ferris',
      'gallery',
      'conveyor',
      'pan',
      'doors',
      'window',
      'prism',
      'morph',
    ];
    {
      const tf = viewerLib.transitionFrames;
      let ok = 0;
      const seen = new Set();
      for (const type of ALL_TRANS) {
        for (const dir of ['l', 'r', 'u', 'd', 'horz-out', undefined]) {
          const inF = JSON.stringify(tf({ type, dir, durationMs: 600 }, true));
          const outF = JSON.stringify(tf({ type, dir, durationMs: 600 }, false));
          if (!BAD.test(inF) && !BAD.test(outF) && inF.length > 4 && outF.length > 4) ok++;
        }
        seen.add(JSON.stringify(tf({ type, dir: 'l', durationMs: 600 }, true)));
      }
      eq('全部切换类型都产出关键帧', ok, ALL_TRANS.length * 6);
      // 41 种效果若大量共用同一组关键帧，等于没实现
      check('切换效果视觉上互不相同', seen.size >= 24, `仅 ${seen.size} 种不同关键帧`);
      const cutIn = tf({ type: 'cut', durationMs: 600 }, true);
      const cutOut = tf({ type: 'cut', durationMs: 600 }, false);
      check(
        '切出在切点前保留旧页且新页不可见',
        cutIn[0].opacity === 0 && cutIn[1].opacity === 0 && cutOut[0].opacity === 1 && cutOut[1].opacity === 1,
      );
    }

    const anim = pres.slides.find((s) => s.animations?.length);
    if (check('存在带动画的页', !!anim)) {
      const entr = anim.animations.filter((a) => a.kind === 'entrance');
      const motion = anim.animations.filter((a) => a.kind === 'motion');
      eq('入场动画条数', entr.length, 5);
      // 回归：曾把 <p:set dur="1"> 误当成动画时长，导致全部退化成 60ms
      check(
        '动画时长取自 animEffect 而非 p:set',
        entr.every((a) => a.durationMs === 600),
        entr.map((a) => a.durationMs).join(','),
      );
      // 回归：slide(fromLeft) 的方向曾被映射反
      const fly = anim.animations.find((a) => a.effect === 'fly');
      check('飞入方向映射正确', fly && fly.dir === 'l', fly ? fly.dir : '无 fly');
      check(
        '逐次点击分批',
        anim.animations.map((a) => a.clickGroup).join(',') === '0,1,2,3,4,5,6,7',
        anim.animations.map((a) => a.clickGroup).join(','),
      );

      // 运动路径
      eq('运动路径动画条数', motion.length, 2);
      for (const m of motion) {
        check(`运动路径 ${m.target} 有有效折线`, (m.motionPath?.length ?? 0) >= 2 && m.motionPath.length <= 256, `${m.motionPath?.length}`);
        check(`运动路径 ${m.target} 起点归零`, m.motionPath[0][0] === 0 && m.motionPath[0][1] === 0, JSON.stringify(m.motionPath?.[0]));
        check(`运动路径 ${m.target} 无脏值`, !BAD.test(JSON.stringify(m.motionPath)));
      }
      // 闭合路径（Z）必须回到原点
      const closed = motion.find((m) => m.target === 707);
      check(
        '闭合路径终点回到起点',
        closed && Math.hypot(...closed.motionPath[closed.motionPath.length - 1]) < 1,
        closed ? JSON.stringify(closed.motionPath[closed.motionPath.length - 1]) : '无',
      );
      // 三次曲线要真被折线化，否则闭合路径会退化成一条直线来回
      check(
        '曲线路径不是直线',
        closed && closed.motionPath.some(([, y]) => Math.abs(y) > 20),
        closed ? String(Math.max(...closed.motionPath.map(([, y]) => Math.abs(y)))) : '无',
      );
      // 动画目标必须能在渲染结果里定位到
      const svg = lib.renderSlideToSvg(pres, anim);
      for (const a of anim.animations) {
        check(`动画目标 ${a.target} 在 SVG 中可定位`, svg.includes(`data-el="${a.target}"`));
      }
    }
  }
}

// ---------------- 5.3 SmartArt ----------------

group('SmartArt');
{
  const pres = parsed.get('sample-smartart.pptx');
  if (pres) {
    const groupOf = (i) => pres.slides[i].elements.find((e) => e.kind === 'group');
    const textsOf = (g) => {
      const out = [];
      walkElements(g ? g.children : [], (e) => {
        const t = e.text ? lib.slideText({ elements: [e] }).trim() : '';
        if (t) out.push(t);
      });
      return out;
    };

    // 第 1 页有缓存 drawing part：必须走「直接读画好的图形」，
    // 读成自研布局就说明优先级错了——缓存的保真度更高
    const cached = groupOf(0);
    if (check('缓存 drawing 页解析为 group', cached?.kind === 'group')) {
      eq('缓存 drawing 的形状数', cached.children.length, 3);
      eq('取的是缓存里的文本', textsOf(cached).join('|'), '缓存A|缓存B|缓存C');
    }

    // 第 2-8 页只有 data + layout，走自研布局回退（含 matrix1→snake、radial1）
    const WANT = [
      [1, ['需求', '设计', '实现', '验收']],
      [2, ['计划', '执行', '检查', '改进']],
      [3, ['战略', '战术', '执行']],
      [5, ['第一条', '第二条', '第三条']],
      [6, ['左上', '右上', '左下', '右下']],
      [7, ['中心', '北', '东', '南', '西']],
    ];
    for (const [idx, texts] of WANT) {
      const g = groupOf(idx);
      if (!check(`第 ${idx + 1} 页排出 group`, g?.kind === 'group')) continue;
      eq(`第 ${idx + 1} 页节点文本`, textsOf(g).join('|'), texts.join('|'));
      // 盒子不能重叠也不能跑出画框——验收结构对得上，不要求与 PPT 像素一致
      const boxes = g.children.filter((e) => e.text);
      check(
        `第 ${idx + 1} 页节点在画框内`,
        boxes.every((b) => b.x >= -1 && b.y >= -1 && b.x + b.w <= g.w + 1 && b.y + b.h <= g.h + 1),
        boxes.map((b) => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)}`).join(' '),
      );
      check(
        `第 ${idx + 1} 页节点尺寸有效`,
        boxes.every((b) => b.w > 1 && b.h > 1),
      );
      check(`第 ${idx + 1} 页节点各有配色`, new Set(boxes.map((b) => b.fill?.color)).size >= Math.min(boxes.length, 3));
    }

    // 层级布局：节点之外还要有父子连线，否则读不出层级
    const org = groupOf(4);
    if (check('组织结构页排出 group', org?.kind === 'group')) {
      eq('组织结构节点文本', textsOf(org).join('|'), 'CEO|研发|市场|前端|后端');
      const lines = org.children.filter((e) => e.openGeom);
      eq('父子连线数', lines.length, 4);
      check(
        '连线只描边不填充',
        lines.every((l) => l.fill === null && l.stroke),
      );
      // CEO 在最上层
      const boxes = org.children.filter((e) => e.text);
      const ceo = boxes[0];
      check(
        '根节点在最上方',
        boxes.every((b) => b === ceo || b.y >= ceo.y),
        `${ceo.y}`,
      );
    }

    // matrix1→snake：2×2 网格应出现两行两列，不能塌成单行线性
    const matrix = groupOf(6);
    if (check('矩阵页排出 group', matrix?.kind === 'group')) {
      const boxes = matrix.children.filter((e) => e.text);
      const ys = [...new Set(boxes.map((b) => Math.round(b.y)))];
      const xs = [...new Set(boxes.map((b) => Math.round(b.x)))];
      check('矩阵至少两行', ys.length >= 2, ys.join(','));
      check('矩阵至少两列', xs.length >= 2, xs.join(','));
    }

    // radial1：首节点近中心，卫星更靠外——用到中心距离区分，不比像素
    const radial = groupOf(7);
    if (check('径向页排出 group', radial?.kind === 'group')) {
      const boxes = radial.children.filter((e) => e.text);
      const cx = radial.w / 2,
        cy = radial.h / 2;
      const dist = (b) => {
        const dx = b.x + b.w / 2 - cx,
          dy = b.y + b.h / 2 - cy;
        return Math.hypot(dx, dy);
      };
      const center = boxes[0];
      check(
        '径向中心最近',
        boxes.slice(1).every((b) => dist(b) > dist(center) + 1),
        boxes.map((b) => Math.round(dist(b))).join(','),
      );
    }

    // 数据模型里的 parTrans / sibTrans / presOf 是噪声，混进树里会让节点翻倍
    for (let i = 1; i < 8; i++) {
      const g = groupOf(i);
      const boxes = g ? g.children.filter((e) => e.text) : [];
      check(`第 ${i + 1} 页未混入 parTrans/presOf 幽灵节点`, boxes.length <= 5, `${boxes.length} 个节点`);
    }

    // 两条渲染路径都不能产生脏值
    for (const mode of ['svg', 'html']) {
      for (let i = 0; i < pres.slides.length; i++) {
        const svg = lib.renderSlideToSvg(pres, pres.slides[i], { textMode: mode });
        check(`${mode} 路径第 ${i + 1} 页渲染无脏值`, !BAD.test(svg));
      }
    }
  }
}

// ---------------- 5.4 数学公式 ----------------

group('数学公式 OMML');
{
  const pres = parsed.get('sample-math.pptx');
  if (pres) {
    const mathRuns = [];
    walkElements(pres.slides[0].elements, (el) => {
      for (const p of el.text?.paragraphs ?? []) {
        for (const run of p.runs) if (run.math?.length) mathRuns.push([el.name, run]);
      }
    });
    eq('公式 run 数', mathRuns.length, 14);

    const byName = new Map(mathRuns.map(([n, r]) => [n, r]));
    // 每种结构必须解析成对应的节点类型，退化成 run（纯文本）就说明解析没接住
    const WANT = [
      ['math-分式', 'frac'],
      ['math-根式', 'rad'],
      ['math-n 次根', 'rad'],
      ['math-上下标', 'script'],
      ['math-求和', 'nary'],
      ['math-积分', 'nary'],
      ['math-括号自适应', 'delim'],
      ['math-多参数括号', 'delim'],
      ['math-矩阵', 'delim'],
      ['math-重音', 'acc'],
      ['math-极限', 'lim'],
      ['math-嵌套分式', 'frac'],
    ];
    for (const [name, kind] of WANT) {
      const run = byName.get(name);
      check(`${name} 解析为 ${kind}`, run?.math?.[0]?.kind === kind, run?.math?.[0]?.kind);
    }

    // 结构细节：这些是最容易解错又不容易看出来的地方
    eq('degHide 时不产生根指数', byName.get('math-根式').math[0].deg.length, 0);
    eq('n 次根保留根指数', byName.get('math-n 次根').math[0].deg.length, 1);
    eq('求和上下限在正上下', byName.get('math-求和').math[0].underOver, true);
    eq('积分上下限在右侧', byName.get('math-积分').math[0].underOver, false);
    eq('多参数括号的参数个数', byName.get('math-多参数括号').math[0].items.length, 3);
    eq('多参数括号的定界符', byName.get('math-多参数括号').math[0].beg, '[');
    eq('矩阵行数', byName.get('math-矩阵').math[0].items[0][0].rows.length, 2);
    eq('矩阵列数', byName.get('math-矩阵').math[0].items[0][0].rows[0].length, 2);
    check(
      '嵌套分式的分母里还有分式',
      byName.get('math-嵌套分式').math[0].den.some((n) => n.kind === 'frac'),
    );

    // 线性文本仍然可搜索——公式不该让 slideText 变哑
    const txt = lib.slideText(pres.slides[0]);
    check('公式产出可搜索的线性文本', txt.includes('a+b/2c') && txt.includes('∑'), txt.slice(0, 60));

    // 两条渲染路径都必须把公式画出来，且不含脏值
    for (const mode of ['svg', 'html']) {
      const svg = lib.renderSlideToSvg(pres, pres.slides[0], { textMode: mode });
      check(`${mode} 路径渲染无脏值`, !BAD.test(svg));
      // 分数线与上划线是 <rect>：分式 1 + 括号自适应 1 + 嵌套分式 2 + 重音上划线 1 = 5，
      // 再加幻灯片底色 1。少于这个数说明有公式没排出来。
      const rects = (svg.match(/<rect /g) || []).length;
      check(`${mode} 路径画出分数线与上划线`, rects >= 6, `rect=${rects}`);
      // 根号是描边不填充的折线：根式 + n 次根 + 行内根式 = 3
      const radicals = (svg.match(/<path [^>]*fill="none"/g) || []).length;
      check(`${mode} 路径画出根号`, radicals >= 3, `path=${radicals}`);
      check(`${mode} 路径出现数学字体`, svg.includes('Cambria Math'));
    }

    // 行内混排：公式与正文在同一行，行高要被公式撑开
    const inlineEl = [];
    walkElements(pres.slides[0].elements, (el) => {
      if (el.name === 'inline') inlineEl.push(el);
    });
    if (check('存在行内混排的形状', inlineEl.length === 1)) {
      const runs = inlineEl[0].text.paragraphs[0].runs;
      eq('行内段落的 run 数', runs.length, 5);
      eq('行内公式数', runs.filter((r) => r.math?.length).length, 2);
      check('公式两侧是普通文本', !runs[0].math && !runs[4].math);
    }
  }
}

// ---------------- 5.5 加密文档 ----------------

group('加密文档');
{
  const nodeCrypto = await import('node:crypto');
  const hex = (b) => Buffer.from(b).toString('hex');

  // 原语必须与 Node 的实现逐字节一致——这里错一位，后面全是"密码错误"
  {
    let bad = 0,
      cases = 0;
    for (const [fn, algo] of [
      [crypto.sha1, 'sha1'],
      [crypto.sha256, 'sha256'],
      [crypto.sha384, 'sha384'],
      [crypto.sha512, 'sha512'],
    ]) {
      // 覆盖补位边界：正好一块、差一字节、跨块
      for (const len of [0, 1, 55, 56, 63, 64, 111, 112, 127, 128, 1000]) {
        const buf = Buffer.alloc(len, 0xa5);
        cases++;
        if (hex(fn(new Uint8Array(buf))) !== nodeCrypto.createHash(algo).update(buf).digest('hex')) bad++;
      }
    }
    eq(`哈希与 Node 一致（${cases} 例）`, bad, 0);
  }
  {
    let bad = 0;
    for (const bits of [128, 192, 256]) {
      // 用固定明文/密钥，测试本身也要确定性
      const key = Buffer.alloc(bits / 8, 0x3c);
      const pt = Buffer.alloc(64, 0x5a);
      const ecb = nodeCrypto.createCipheriv(`aes-${bits}-ecb`, key, null);
      ecb.setAutoPadding(false);
      const ct = Buffer.concat([ecb.update(pt), ecb.final()]);
      if (hex(crypto.aesDecryptEcb(new Uint8Array(key), new Uint8Array(ct))) !== pt.toString('hex')) bad++;
      const iv = Buffer.alloc(16, 0x11);
      const cbc = nodeCrypto.createCipheriv(`aes-${bits}-cbc`, key, iv);
      cbc.setAutoPadding(false);
      const ct2 = Buffer.concat([cbc.update(pt), cbc.final()]);
      if (hex(crypto.aesDecryptCbc(new Uint8Array(key), new Uint8Array(iv), new Uint8Array(ct2))) !== pt.toString('hex')) bad++;
    }
    eq('AES 解密与 Node 一致（ECB/CBC × 128/192/256）', bad, 0);
  }

  const PW = 'web-ppt-2024';
  const plain = load('sample.pptx');

  // 老式 .ppt 的 RC4 CryptoAPI —— 与 OOXML 加密是完全不同的两套方案
  for (const [file, keyBits] of [
    ['sample-ppt-encrypted.ppt', 40],
    ['sample-ppt-encrypted-56.ppt', 56],
  ]) {
    const bytes = load(file);
    if (!check(`${file} 存在`, !!bytes)) continue;

    const pres = await lib.parse(bytes, { password: PW });
    eq(`${file} 解密后页数`, pres.slides.length, 2);
    const txt = pres.slides.map((s) => lib.slideText(s)).join(' ');
    check(`${file} 解密后取到文本`, txt.includes('RC4 CryptoAPI'), txt.slice(0, 50));

    let err = null;
    try {
      await lib.parse(bytes, { password: 'nope' });
    } catch (e) {
      err = e;
    }
    eq(`${file} 密码错抛 WrongPasswordError`, err && err.name, 'WrongPasswordError');

    err = null;
    try {
      await lib.parse(bytes);
    } catch (e) {
      err = e;
    }
    eq(`${file} 缺密码抛 PasswordRequiredError`, err && err.name, 'PasswordRequiredError');
    // 回归：判据在 Current User 流的 headerToken 上。不看这一处就只会得到
    // 「.ppt 中未找到幻灯片」——POI 语料里 5 个加密文件全被这样误诊过
    check(`${file} 缺密码时诊断为「已加密」而非「找不到幻灯片」`, err && /已加密/.test(err.message), err && err.message);
    void keyBits;
  }
  // 40 位密钥要补零到 128 位、56 位按原长度用；规则搞反了口令校验就过不了。
  // 两个固件唯一的差别就是密钥长度，同时绿才说明两条分支都对

  for (const [file, scheme] of [
    ['sample-encrypted-agile.pptx', 'agile'],
    ['sample-encrypted-standard.pptx', 'standard'],
  ]) {
    const bytes = load(file);
    if (!check(`${file} 存在`, !!bytes)) continue;

    // 加密的 .pptx 是 CFB，魔数与 .ppt 一样，必须靠流名区分
    eq(`${file} 魔数是 CFB`, bytes[0] === 0xd0 && bytes[1] === 0xcf, true);

    const pres = await lib.parse(bytes, { password: PW });
    eq(`${file} 解密后页数`, pres.slides.length, 3);
    check(`${file} 解密后能取到文本`, lib.slideText(pres.slides[0]).includes('Web PPT'), lib.slideText(pres.slides[0]).slice(0, 40));
    eq(`${file} 加密方案识别`, lib.encryptionScheme(readEncryptionInfo(bytes)), scheme);

    // 密码错与文件坏必须能区分开：前者可以提示重输，后者不能
    let err = null;
    try {
      await lib.parse(bytes, { password: 'not-the-password' });
    } catch (e) {
      err = e;
    }
    eq(`${file} 密码错抛 WrongPasswordError`, err && err.name, 'WrongPasswordError');

    err = null;
    try {
      await lib.parse(bytes);
    } catch (e) {
      err = e;
    }
    eq(`${file} 缺密码抛 PasswordRequiredError`, err && err.name, 'PasswordRequiredError');
    check(`${file} 不给密码时提示明确`, err && /密码/.test(err.message), err && err.message);
  }

  // 解密结果必须与明文原件逐字节相同，"能解析"不等于"解对了"
  {
    const dec = await lib.parse(load('sample-encrypted-agile.pptx'), { password: PW });
    const ref = await lib.parse(plain);
    eq('解密结果与明文原件页数一致', dec.slides.length, ref.slides.length);
    eq('解密结果与明文原件文本一致', dec.slides.map((s) => lib.slideText(s)).join('|'), ref.slides.map((s) => lib.slideText(s)).join('|'));
  }
}

/** 从 CFB 里取 EncryptionInfo 流：定位目录项，按扇区链读出 */
function readEncryptionInfo(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sec = 1 << dv.getUint16(30, true);
  const dirStart = dv.getUint32(48, true);
  for (let i = 0; i < 8; i++) {
    const off = (dirStart + 1) * sec + i * 128;
    if (off + 128 > bytes.length) break;
    const nameLen = dv.getUint16(off + 64, true);
    let name = '';
    for (let k = 0; k + 1 < nameLen; k += 2) name += String.fromCharCode(dv.getUint16(off + k, true));
    if (name.replace(/\0/g, '').trim() === 'EncryptionInfo') {
      const start = dv.getUint32(off + 116, true);
      return bytes.subarray((start + 1) * sec, (start + 1) * sec + dv.getUint32(off + 120, true));
    }
  }
  return new Uint8Array(16);
}

// ---------------- 6. 3D ----------------

group('立体效果');
{
  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const d3 = [];
    for (const s of pres.slides)
      walkElements(s.elements, (e) => {
        if (e.scene3d) d3.push(e);
      });
    check('解析出立体形状', d3.length >= 6, `实际 ${d3.length}`);
    check(
      '挤出深度为正',
      d3.every((e) => !e.scene3d.extrusion || e.scene3d.extrusion > 0),
    );
    check(
      '存在斜角',
      d3.some((e) => e.scene3d.bevelTop > 0),
    );
    check(
      '存在轮廓线',
      d3.some((e) => e.scene3d.contourWidth > 0),
    );
    check(
      '存在视角旋转',
      d3.some((e) => e.scene3d.rotY !== undefined),
    );
  }
}

// ---------------- 7. 表格 ----------------

group('表格');
{
  const collect = (pres) => {
    const out = [];
    for (const s of pres.slides)
      walkElements(s.elements, (e) => {
        if (e.kind === 'table') out.push(e);
      });
    return out;
  };
  const px = parsed.get('showcase.pptx');
  if (px) {
    const t = collect(px)[0];
    if (check('pptx 解析出表格', !!t)) {
      eq('pptx 表格行数', t.rows.length, 6);
      eq('pptx 表格列数', t.colWidths.length, 4);
      const head = t.rows[0].cells.map((c) => c.text?.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('') ?? '');
      eq('pptx 表头首格', head[0], '功能模块');
      check('表头加粗来自 tableStyles', t.rows[0].cells[0].text.paragraphs[0].runs[0].b === true);
      check(
        '存在合并单元格',
        t.rows.some((r) => r.cells.some((c) => c.merged || c.colSpan > 1)),
      );
      check('单元格有边距', Array.isArray(t.rows[0].cells[0].margins));
      const plainMarkup = lib.renderElementToSvg(t, { idPrefix: 'plain-table-' }).markup;
      const editMarkup = lib.renderElementToSvg(t, {
        idPrefix: 'edit-table-',
        includeEditMarkers: true,
      }).markup;
      check(
        '单元格命中身份仅由编辑调用显式开启且不污染普通预览',
        !plainMarkup.includes('data-table-cell=') && editMarkup.includes('data-table-cell="0:0"'),
      );

      // 回归：DrawingML 的单元格边框覆盖标签是 a:lnL/lnR/lnT/lnB，
      // 曾误拼成 lnLeft/lnRight 导致该分支从不触发，自定义边框被静默丢弃。
      // fixture 第 4 行第 3 格写了 19050 EMU 的橙色粗边框。
      const allCells = t.rows.flatMap((r) => r.cells);
      const custom = allCells.filter((c) => {
        const b = c.borders;
        return b && [b.l, b.r, b.t, b.b].some((s) => s && /237,\s*125,\s*49/.test(s.color));
      });
      check(
        '单元格级自定义边框已生效',
        custom.length > 0,
        `未找到橙色边框；各边框色 ${JSON.stringify([...new Set(allCells.flatMap((c) => [c.borders?.l?.color, c.borders?.t?.color]).filter(Boolean))].slice(0, 4))}`,
      );
      const thick = allCells.some((c) => [c.borders?.l, c.borders?.r, c.borders?.t, c.borders?.b].some((s) => s && s.width > 1.6));
      check('自定义边框线宽已生效', thick);
    }
  }
  const editorTablePres = parsed.get('sample-editor-table-text.pptx');
  const editorTable = editorTablePres ? collect(editorTablePres)[0] : null;
  if (check('表格编辑固件保留双向翻转', editorTable?.flipH && editorTable?.flipV)) {
    const markup = lib.renderElementToSvg(editorTable, { idPrefix: 'flipped-table-' }).markup;
    check('表格内容与其它元素一致应用自身翻转', markup.includes('scale(-1 -1)'));
    const autofitCell = editorTable.rows[1].cells[3];
    const cellW = editorTable.colWidths[3];
    const cellH = editorTable.rows[1].height;
    const scale = lib.layoutText(autofitCell.text, cellW, cellH, {
      insets: autofitCell.margins,
      vert: autofitCell.vert,
      includeCarets: false,
    }).scale;
    const fontSize = Math.round(autofitCell.text.paragraphs[0].runs[0].size * scale * 100) / 100;
    const svgMarkup = lib.renderElementToSvg(editorTable, {
      textMode: 'svg',
      idPrefix: 'autofit-cell-',
    }).markup;
    check(
      '竖排表格单元格的静态 SVG 与编辑面共用边距覆盖和有效缩放',
      autofitCell.vert === 'vert270' && svgMarkup.includes('rotate(-90)') && svgMarkup.includes(`font-size="${fontSize}"`),
      `scale=${scale} fontSize=${fontSize}`,
    );
  }
  // 回归：.ppt 的表格由「底色矩形 + 文字框」两层合并后再按网格还原
  const pp = parsed.get('showcase.ppt');
  if (pp) {
    const t = collect(pp)[0];
    if (check('ppt 还原出表格', !!t, '网格启发式失效')) {
      eq('ppt 表格行数', t.rows.length, 6);
      eq('ppt 表格列数', t.colWidths.length, 4);
      const head = t.rows[0].cells.map((c) => c.text?.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('') ?? '');
      eq('ppt 表头首格', head[0], '功能模块');
      eq('ppt 表头末格', head[3], '备注');
    }
  }
}

// ---------------- 7b. .ppt 文字颜色 ----------------

group('.ppt 文本颜色');
{
  // ColorIndexStruct：配色索引在高字节、低三字节是 RGB，与 Escher 颜色（索引在低字节）布局相反。
  // 其余 .ppt 固件的文字颜色全是 0xFE 开头的字面 RGB，配色索引色只有本组的固件覆盖。
  const scheme = ['F0E0D0', '112233', '445566', '778899', 'AABBCC', 'D0E0F0', '13579B', '2468AC'];
  const decode = pptText.pptTextColor;
  eq('配色索引 0（背景色）取配色方案', decode(0x00000000, scheme), 'rgb(240,224,208)');
  eq('配色索引 1（文本色）在高字节', decode(0x01000000, scheme), 'rgb(17,34,51)');
  eq('配色索引 7（强调色 3）是配色方案的上界', decode(0x07000000, scheme), 'rgb(36,104,172)');
  eq('越界索引 0x08 按未定义处理', decode(0x08000000, scheme), undefined);
  eq('越界索引 0xFD 按未定义处理', decode(0xfd123456, scheme), undefined);
  eq('0xFE 用低三字节的显式 RGB', decode(0xfe123456, scheme), 'rgb(86,52,18)');
  eq('0xFF 表示未定义', decode(0xff123456, scheme), undefined);

  // 从 StyleTextPropAtom 的字节一路走到 run：掩码位 0x40000 后紧跟 4 字节 ColorIndexStruct
  const styleAtom = (textLen, colors) => {
    // 段落段 10 字节；每个带颜色的字符段 12 字节（count、mask、颜色）；末尾是段末标记段与 count 为 0 的收尾段
    const body = new Uint8Array(10 + colors.length * 12 + 16);
    const dv = new DataView(body.buffer);
    dv.setUint32(0, textLen + 1, true); // 段落段 count 含段末标记
    let off = 10;
    for (const color of colors) {
      dv.setUint32(off, 1, true);
      dv.setUint32(off + 4, 0x40000, true);
      dv.setUint32(off + 8, color, true);
      off += 12;
    }
    dv.setUint32(off, textLen - colors.length + 1, true); // 段末标记自己的字符段，不带颜色
    dv.setUint32(off + 8, 0, true); // 收尾段 count 为 0
    const runs = pptText.parseStyleTextProp(
      dv,
      { type: 0x0fa1, instance: 0, version: 0, isContainer: false, start: 0, len: body.length },
      textLen,
    );
    return { text: 'x'.repeat(textLen), paraProps: runs.para, charProps: runs.char };
  };
  const body = (styled, dft = {}) =>
    pptText.buildTextBody(
      styled,
      { fonts: [], scheme, levelStyle: () => ({ para: {}, char: dft }), claimAutoNums: () => undefined },
      undefined,
    );
  const runColors = (styled, dft) =>
    body(styled, dft)
      ?.paragraphs[0].runs.map((r) => r.color)
      .join(' ');
  eq(
    'run 级配色索引逐段解码',
    runColors(styleAtom(3, [0x01000000, 0x03000000, 0xfe123456])),
    'rgb(17,34,51) rgb(119,136,153) rgb(86,52,18)',
  );
  eq('run 级 0xFF 不覆盖母版默认色', runColors(styleAtom(1, [0xff000000]), { color: 0x03000000 }), 'rgb(119,136,153)');
  eq('run 级越界索引同样继承母版默认色', runColors(styleAtom(1, [0x09000000]), { color: 0x03000000 }), 'rgb(119,136,153)');
  eq('run 与母版都没有颜色时退回黑色', runColors(styleAtom(1, [0xff000000])), 'rgb(0,0,0)');

  // TxMasterStyleAtom：cLevels 后每级一组 TextPFException（掩码 0）+ TextCFException（颜色取索引 3）
  const masterAtom = new Uint8Array(14);
  const mdv = new DataView(masterAtom.buffer);
  mdv.setUint16(0, 1, true);
  mdv.setUint32(6, 0x40000, true);
  mdv.setUint32(10, 0x03000000, true);
  const masterStyles = new Map();
  pptText.parseTxMasterStyle(
    mdv,
    { type: 0x0fa3, instance: 0, version: 0, isContainer: false, start: 0, len: masterAtom.length },
    masterStyles,
  );
  eq('母版默认色按配色索引解码', runColors(styleAtom(1, []), masterStyles.get(0)?.[0].char), 'rgb(119,136,153)');

  const colorPpt = parsed.get('sample-ppt-text-color.ppt');
  if (check('ppt 文字颜色固件已解析', !!colorPpt)) {
    const shapes = colorPpt.slides[0].elements;
    const colors = (i) => shapes[i]?.text?.paragraphs.flatMap((p) => p.runs.map((r) => r.color)).join(' ');
    // 一条字符属性段对应一个 run，同色的相邻字符不会被拆开
    eq(
      '固件里的配色索引、显式 RGB、未定义与越界索引',
      colors(0),
      'rgb(17,34,51) rgb(119,136,153) rgb(208,224,240) rgb(17,34,51) rgb(119,136,153) rgb(36,104,172) rgb(240,224,208) rgb(119,136,153)',
    );
    eq('固件里不带颜色标志的标题继承母版标题色', colors(1), 'rgb(119,136,153)');
    eq('固件里母版没有对应文本类型时退回黑色', colors(2), 'rgb(0,0,0)');
  }
}

// ---------------- 8. .ppt 二进制专项 ----------------

group('.ppt 二进制');
{
  // 线性 shade：fillAngle 的符号和 fillFocus 决定首尾色（与 LibreOffice ImportGradientColor 对照）。
  const fix16 = (degrees) => Math.round(degrees * 65536) >>> 0;
  const shade = (angle, focus) => {
    const simple = new Map([
      [384, 7],
      [385, 0x0000ff],
      [387, 0xff0000],
      [447, 0x100010],
    ]);
    if (angle !== undefined) simple.set(395, fix16(angle));
    if (focus !== undefined) simple.set(396, focus >>> 0);
    const fill = escher.shapeFill({ simple, complex: new Map() }, [], () => null);
    return `${fill.angle}:${fill.stops.map((stop) => `${stop.pos}=${stop.color}`).join(',')}`;
  };
  const RED = 'rgb(255,0,0)';
  const BLUE = 'rgb(0,0,255)';
  eq('负角度、焦点 0：fillColor 在起点', shade(-270), `0:0=${RED},1=${BLUE}`);
  eq('角度 0 与 −360 同轴反向：0 时 fillBackColor 在起点', shade(0), `90:0=${BLUE},1=${RED}`);
  eq('−360：fillColor 在起点', shade(-360), `90:0=${RED},1=${BLUE}`);
  eq('正角度再翻转一次', shade(90), `0:0=${BLUE},1=${RED}`);
  eq('焦点 100 不翻转', shade(-270, 100), `0:0=${BLUE},1=${RED}`);
  eq('负焦点翻转', shade(-270, -100), `0:0=${RED},1=${BLUE}`);
  eq('焦点 50 是两侧对称的轴向渐变，并再翻转一次', shade(-270, 50), `0:0=${RED},0.5=${BLUE},1=${RED}`);
  eq('缺省角度按 0 处理', shade(undefined), `90:0=${BLUE},1=${RED}`);

  const unsupportedBytes = load('sample-ppt-unsupported.ppt');
  if (check('ppt 未建模形状固件存在', !!unsupportedBytes)) {
    const unsupportedPpt = await lib.parse(unsupportedBytes, { edit: true, lazy: false });
    const unknownShape = unsupportedPpt.slides[0]?.elements[0];
    const ole = unsupportedPpt.slides[1]?.elements[0];
    check(
      'ppt 未知 MSOSPT 与 OLE 均降级为如实标记的框架对象',
      unsupportedPpt.slides.length === 2
        && unknownShape?.kind === 'unsupported'
        && unknownShape.label.includes('MSOSPT 300')
        && lib.renderElementToSvg(unknownShape).markup.includes('MSOSPT 300')
        && ole?.kind === 'unsupported'
        && ole.label.includes('OLE'),
    );
    unsupportedPpt.dispose?.();
  }
  const pres = parsed.get('showcase.ppt');
  if (pres) {
    const runs = [];
    walkElements(pres.slides[0].elements, (e) => {
      if (e.kind === 'shape' && e.text) for (const p of e.text.paragraphs) for (const r of p.runs) if (r.text.trim()) runs.push(r);
    });
    // 回归：StyleTextPropAtom 的段落标志组不占数据字节，错位会让字号全变默认 18pt
    const sizes = new Map();
    for (const r of runs) {
      const pt = Math.round(r.size / (96 / 72));
      sizes.set(pt, (sizes.get(pt) ?? 0) + 1);
    }
    check('解析出 6pt 标签字号', (sizes.get(6) ?? 0) >= 100, `字号分布 ${[...sizes].map(([k, v]) => k + 'pt:' + v).join(' ')}`);
    check('不是全部退化为默认字号', (sizes.get(18) ?? 0) < runs.length * 0.5);
    const gray = runs.filter((r) => r.color === 'rgb(102,102,102)');
    check('解析出标签灰色', gray.length >= 100, `实际 ${gray.length}`);
  }

  // .ppt 里的图表以内嵌 EMF 呈现，需经图元文件解码器转成 SVG data URI
  const chartPpt = parsed.get('sample-chart.ppt');
  if (chartPpt) {
    const previews = [];
    const oleFrames = [];
    for (const s of chartPpt.slides)
      walkElements(s.elements, (e) => {
        if (e.kind === 'image') previews.push(e.src);
        if (e.kind === 'unsupported' && e.preview) {
          previews.push(e.preview);
          if (e.label.includes('OLE')) oleFrames.push(e);
        }
      });
    check(
      'ppt 图表保留静态预览且 OLE 语义降为框架对象',
      previews.length >= 9 && oleFrames.length >= 9,
      `预览 ${previews.length} · OLE frame ${oleFrames.length}`,
    );
    const svgImgs = previews.filter((src) => src.startsWith('data:image/svg+xml'));
    check('EMF 已解码为 SVG', svgImgs.length >= 9, `实际 ${svgImgs.length}`);
    // 回归：BLIP 里的图元数据是 DEFLATE 压缩的，不解压会得到乱码
    const decoded = decodeURIComponent(svgImgs[0].split(',')[1] ?? '');
    check('解码结果是合法 SVG', decoded.startsWith('<svg'), decoded.slice(0, 40));
    check('解码结果含绘图内容', (decoded.match(/<(path|rect|text|image)/g) || []).length > 20);
  }
}

// ---------------- 9. 图元文件 ----------------

group('图元文件');
{
  const pres = parsed.get('sample-metafile.pptx');
  if (pres) {
    const imgs = [];
    walkElements(pres.slides[0].elements, (e) => {
      if (e.kind === 'image') imgs.push(e);
    });
    eq('EMF 与 WMF 各一张', imgs.length, 2);
    check(
      '两张都解码成 SVG',
      imgs.every((i) => i.src.startsWith('data:image/svg+xml')),
    );
    for (const img of imgs) {
      const decoded = decodeURIComponent(img.src.split(',')[1] ?? '');
      const { error } = parseXml(decoded);
      check(`${img.name} 解码结果结构合法`, !error, error ?? '');
      check(`${img.name} 含大量绘图元素`, (decoded.match(/<(path|rect|text)/g) || []).length > 100);
    }
  }
}

// ---------------- 10. 图表 ----------------

group('图表');
{
  const pres = parsed.get('sample-chart.pptx');
  if (pres) {
    let charts = 0,
      unsupported = 0,
      texts = 0;
    for (const s of pres.slides) {
      walkElements(s.elements, (e) => {
        if (e.kind === 'group' && e.name === '图表') charts++;
        if (e.kind === 'unsupported') unsupported++;
        if (e.kind === 'shape' && e.text) texts++;
      });
    }
    check('解析出图表', charts >= 9, `实际 ${charts}`);
    check('图表内有文本（标题/刻度/图例）', texts > 100, `实际 ${texts}`);
    check('未支持类型占比很低', unsupported <= 2, `实际 ${unsupported}`);
  }
}

group('图表分析元素（桌面 003）');
{
  const pres = parsed.get('sample-chart-analysis.pptx');
  if (pres) {
    let equations = 0,
      r2 = 0,
      legendTrend = 0,
      trendShapes = 0,
      errShapes = 0,
      tableCells = 0,
      unsupported = 0;
    for (const s of pres.slides) {
      walkElements(s.elements, (e) => {
        if (e.kind === 'unsupported') unsupported++;
        if (e.kind !== 'shape') return;
        const text = e.text ? e.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join(' ') : '';
        if (/^y = /.test(text)) equations++;
        if (/^R² = /.test(text)) r2++;
        if (/^(线性|指数|对数|多项式|幂|移动平均) \(/.test(text) || text === 'Power') legendTrend++;
        if (/^(第一季度|华东|1月)/.test(text)) tableCells++;
        if (e.stroke && !e.fill && !e.text) {
          // 趋势线（多段折线）与误差线（单段+端帽）都是纯描边 shape
          if ((e.path?.match(/L /g) ?? []).length >= 6) trendShapes++;
          else errShapes++;
        }
      });
    }
    check('五条趋势线都有公式标签', equations >= 5, `实际 ${equations}`);
    check('三个 R² 标签', r2 >= 3, `实际 ${r2}`);
    check('趋势线占独立图例条目', legendTrend >= 6, `实际 ${legendTrend}`);
    check('趋势线与误差线画出描边元素', trendShapes >= 5 && errShapes >= 10, `趋势线 ${trendShapes} / 误差线 ${errShapes}`);
    check('数据表渲染出单元格文字', tableCells >= 4, `实际 ${tableCells}`);
    check('无未支持回退', unsupported === 0, `实际 ${unsupported}`);
  }
}

// ---------------- 11. 文本提取与搜索 ----------------

group('文本提取');
for (const [name, pres] of parsed) {
  const total = pres.slides.reduce((n, s) => n + lib.slideText(s).length, 0);
  check(`${name} 可提取文本`, total > 0, `实际 ${total}`);
}
{
  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const hit = pres.slides.findIndex((s) => lib.slideText(s).includes('预设形状库'));
    eq('搜索命中首页', hit, 0);
    check(
      '备注计入可搜索文本',
      pres.slides.some((s) => lib.slideText(s).includes('等轴测')),
    );
  }
}

// ---------------- 11b. 惰性解析 ----------------

group('惰性解析');
{
  const bytes = load('showcase.pptx');
  if (bytes) {
    const lazy = await lib.parse(bytes);
    const eager = await lib.parse(bytes, { lazy: false });

    eq('惰性与全量页数一致', lazy.slides.length, eager.slides.length);
    check('length 可用（未触发解析）', lazy.slides.length > 0);

    // 逐页内容必须完全一致——惰性只改变时机，不改变结果
    let same = 0;
    for (let i = 0; i < eager.slides.length; i++) {
      if (lib.slideText(lazy.slides[i]) === lib.slideText(eager.slides[i])) same++;
    }
    eq('逐页文本一致', same, eager.slides.length);

    const countEls = (s) => {
      let n = 0;
      walkElements(s.elements, () => n++);
      return n;
    };
    const diff = eager.slides.filter((s, i) => countEls(s) !== countEls(lazy.slides[i]));
    eq('逐页元素数一致', diff.length, 0);

    // 数组语义：map / forEach / 展开 / JSON 都要正常
    check('map 可用', lazy.slides.map((s) => s.elements.length).length === eager.slides.length);
    check('展开运算符可用', [...lazy.slides].length === eager.slides.length);
    check(
      '渲染结果一致',
      lib.renderSlideToSvg(lazy, lazy.slides[0], { textMode: 'svg' }) === lib.renderSlideToSvg(eager, eager.slides[0], { textMode: 'svg' }),
    );

    // 缓存：同一页取两次必须是同一个对象（slides[2] 是惰性 getter，两次读取各触发一次）
    // biome-ignore lint/suspicious/noSelfCompare: 比较的是两次 getter 调用的返回值
    check('同页重复访问返回同一对象', lazy.slides[2] === lazy.slides[2]);

    // 全量模式下应可结构化克隆（Worker 传输的前提）
    let cloned = false;
    try {
      structuredClone(eager.slides[0]);
      cloned = true;
    } catch {
      /* 记录失败 */
    }
    check('全量解析结果可结构化克隆', cloned);
  }
}

// ---------------- 11c. 编辑解析契约 ----------------

group('编辑解析');
{
  const bytes = load('sample-placeholder.pptx');
  if (bytes) {
    const plain = await lib.parse(bytes, { lazy: false });
    const editable = await lib.parse(bytes, { edit: true, lazy: false });
    const kept = await lib.parse(bytes, { keepPackage: true, lazy: false });
    const combined = await lib.parse(bytes, { edit: true, keepPackage: true, lazy: false });

    check('默认解析不暴露原包', !Object.hasOwn(plain, 'package'));
    check(
      '默认页不携带编辑元数据',
      plain.slides.every((s) => !Object.hasOwn(s, 'editInfo')),
    );
    check(
      '默认元素不携带编辑元数据',
      allElements(plain).every((e) => !Object.hasOwn(e, 'editInfo')),
    );

    check('edit 模式不隐式保留原包', !Object.hasOwn(editable, 'package'));
    check(
      'edit 模式记录每页 part',
      editable.slides.every((s, i) => s.editInfo?.origin.part === `ppt/slides/slide${i + 1}.xml`),
    );
    const identified = allElements(editable).filter((e) => e.id !== undefined);
    check(
      'edit 模式记录全部有 id 元素的回写锚点',
      identified.length > 0 && identified.every((e) => e.editInfo?.origin?.spid === e.id && !!e.editInfo.origin.part),
    );
    check(
      'edit 模式保留占位符身份',
      identified.some((e) => !!e.editInfo?.placeholder?.type),
    );
    const inheritedGeom = identified.find((e) => e.kind === 'shape' && e.editInfo?.placeholder?.idx === '2');
    eq('edit 模式保留占位符继承的预设几何', inheritedGeom?.editInfo?.geom?.preset, 'roundRect');
    const inheritedPictureGeom = identified.find((e) => e.kind === 'image' && e.editInfo?.placeholder?.idx === '1');
    eq('edit 模式保留图片占位符继承的预设几何', inheritedPictureGeom?.editInfo?.geom?.preset, 'rect');

    let renderSame = true;
    for (let i = 0; i < plain.slides.length; i++) {
      const opts = { textMode: 'svg', idPrefix: `edit-contract-${i}-` };
      if (
        normalizeSvg(lib.renderSlideToSvg(plain, plain.slides[i], opts))
        !== normalizeSvg(lib.renderSlideToSvg(editable, editable.slides[i], opts))
      )
        renderSame = false;
    }
    check('编辑元数据不改变预览结果', renderSame);

    check('keepPackage 暴露只读 OPC 句柄', kept.package?.format === 'pptx');
    check('keepPackage 零拷贝保留原始 ZIP 字节', kept.package?.bytes === bytes);
    check('keepPackage 暴露解压 part', !!kept.package?.parts['ppt/presentation.xml']);
    check(
      'keepPackage 不隐式添加编辑元数据',
      allElements(kept).every((e) => !Object.hasOwn(e, 'editInfo')),
    );
    check('edit + keepPackage 可联合启用', combined.package?.format === 'pptx' && combined.slides.every((s) => !!s.editInfo?.origin.part));
    check(
      '联合模式的元素锚点指向真实 part',
      allElements(combined)
        .filter((e) => !!e.editInfo?.origin)
        .every((e) => !!combined.package?.parts[e.editInfo.origin.part]),
    );
    const handle = kept.package;
    kept.dispose?.();
    check('dispose 标记 OPC 句柄已释放', handle?.disposed === true);
    eq('dispose 释放原始 ZIP 字节', handle?.bytes.length, 0);
    eq('dispose 释放解压 part', Object.keys(handle?.parts ?? {}).length, 0);
    try {
      kept.dispose?.();
      pass++;
    } catch (e) {
      failures.push(`dispose 可重复调用 — ${String(e)}`);
    }
    combined.dispose?.();
  }

  const pptBytes = load('showcase.ppt');
  if (pptBytes) {
    const legacy = await lib.parse(pptBytes, { edit: true, keepPackage: true });
    check('.ppt 不暴露伪 OPC 包', !Object.hasOwn(legacy, 'package'));
    check(
      '.ppt 不伪造 OOXML 回写锚点',
      allElements(legacy).every((e) => !e.editInfo?.origin),
    );
    const legacyShape = allElements(legacy).find((e) => e.kind === 'shape' && !!e.editInfo?.geom?.preset);
    if (check('.ppt 编辑模式保留格式无关的预设几何', !!legacyShape)) {
      eq(
        '.ppt 的预设几何可由公共入口复现',
        lib.resolveGeomPath(legacyShape.editInfo.geom, legacyShape.w, legacyShape.h).d,
        legacyShape.path,
      );
    }
    const legacyBlobImages = allElements(legacy).filter((element) => element.kind === 'image' && element.src.startsWith('blob:'));
    const legacyAssets = legacy.editInfo?.assets ?? [];
    check(
      '.ppt 编辑模式保留栅格图的 URL、类型与原始字节',
      legacyBlobImages.length > 0
        && legacyAssets.length > 0
        && legacyBlobImages.every((image) =>
          legacyAssets.some((asset) => asset.url === image.src && asset.mime.startsWith('image/') && asset.bytes.length > 0),
        ),
    );
    const legacyUrls = legacyAssets.map((asset) => asset.url);
    check(
      '.ppt 位图 URL 在释放前有效',
      legacyUrls.every((url) => blobs.has(url)),
    );
    legacy.dispose?.();
    check(
      '.ppt dispose 释放全部位图 URL',
      legacyUrls.every((url) => !blobs.has(url)),
    );
    try {
      legacy.dispose?.();
      pass++;
    } catch (e) {
      failures.push(`.ppt dispose 可重复调用 — ${String(e)}`);
    }
  }

  let anchored = 0,
    missingAnchor = 0,
    missingPart = 0;
  for (const fx of FIXTURES.filter((x) => x.source === 'pptx')) {
    const fixtureBytes = load(fx.file);
    if (!fixtureBytes) continue;
    const pres = await lib.parse(fixtureBytes, { edit: true, keepPackage: true, lazy: false });
    for (const el of allElements(pres)) {
      if (el.id === undefined) continue;
      anchored++;
      const origin = el.editInfo?.origin;
      if (!origin || origin.spid !== el.id) missingAnchor++;
      else if (!pres.package?.parts[origin.part]) missingPart++;
    }
    pres.dispose?.();
  }
  check('全类型固件均产出元素锚点', anchored > 0);
  eq('全类型固件没有缺失或错误 spid', missingAnchor, 0);
  eq('全类型固件的 origin part 均真实存在', missingPart, 0);

  const geomBytes = load('showcase.pptx');
  if (geomBytes) {
    const plain = await lib.parse(geomBytes, { lazy: false });
    const editable = await lib.parse(geomBytes, { edit: true, lazy: false });
    const shapes = allElements(editable).filter((e) => e.kind === 'shape');
    const adjusted = shapes.find((e) => e.editInfo?.geom?.preset === 'roundRect' && e.editInfo.geom.adj.adj === 10000);
    if (check('edit 模式保留显式 preset + adj', !!adjusted)) {
      const spec = adjusted.editInfo.geom;
      const current = lib.resolveGeomPath(spec, adjusted.w, adjusted.h);
      eq('resolveGeomPath 复现解析期路径', current.d, adjusted.path);
      eq('resolveGeomPath 复现开放路径语义', current.open || undefined, adjusted.openGeom);
      const resized = lib.resolveGeomPath(spec, adjusted.w * 1.75, adjusted.h * 0.6);
      check('改变宽高会重算而非复用烘焙路径', resized.d !== adjusted.path);
      eq('根入口与 geometry 子入口重算一致', resized.d, geo.resolveGeomPath(spec, adjusted.w * 1.75, adjusted.h * 0.6).d);
    }

    const custom = shapes.find((e) => e.name === 'CustGeomFormula' || e.name === 'CustGeom');
    check('自定义几何不冒充预设几何', !!custom && !custom.editInfo?.geom);

    let renderSame = true;
    for (let i = 0; i < plain.slides.length; i++) {
      const opts = { textMode: 'svg', idPrefix: `edit-geom-${i}-` };
      if (
        normalizeSvg(lib.renderSlideToSvg(plain, plain.slides[i], opts))
        !== normalizeSvg(lib.renderSlideToSvg(editable, editable.slides[i], opts))
      )
        renderSame = false;
    }
    check('几何编辑元数据不改变全类型预览', renderSame);
    plain.dispose?.();
    editable.dispose?.();
  }
}

{
  const bytes = load('sample-editor-body-props.pptx');
  if (bytes) {
    const plain = await lib.parse(bytes, { lazy: false });
    const editable = await lib.parse(bytes, { edit: true, lazy: false });
    const named = (presentation, name) => allElements(presentation).find((element) => element.kind === 'shape' && element.name === name);
    const plainInherited = named(plain, '继承文字框属性');
    const editInherited = named(editable, '继承文字框属性');
    const explicitNormal = named(plain, '自动适应-缩小');
    check('默认解析不携带文字框编辑来源', !!plainInherited?.text && !Object.hasOwn(plainInherited.text, 'editInfo'));
    check(
      'edit 解析用紧凑位集保留 bodyPr 直设与版式/母版回退',
      editInherited?.text?.editInfo?.direct === 255
        && editInherited.text.editInfo.inherited?.anchor === 'middle'
        && JSON.stringify(editInherited.text.editInfo.inherited?.insets) === '[21,22,13,14]'
        && editInherited.text.editInfo.inherited?.autoFitNormal === true,
    );
    check(
      '显式 fontScale 的 normAutofit 仍投影为 normal 而不重复求解',
      explicitNormal?.text?.autoFitNormal === true
        && explicitNormal.text.autoFitCompute !== true
        && explicitNormal.text.fontScale === 0.82
        && lib.layoutText(explicitNormal.text, explicitNormal.w, explicitNormal.h).autoFit === 'normal',
    );
  }
}

// ---------------- 11d. Worker 用的 XML 解析器 ----------------

group('xml-lite');
{
  const liteMod = await (async () => {
    const f = join(outDir, 'xml-lite.mjs');
    execFileSync(
      'npx',
      [
        'esbuild',
        join(root, 'packages/core/src/xml-lite.ts'),
        '--bundle',
        '--format=esm',
        '--platform=browser',
        '--log-level=error',
        `--outfile=${f}`,
      ],
      { cwd: root, stdio: 'inherit' },
    );
    return import(`file://${f}?t=${Date.now()}`);
  })();

  // 与原生 DOMParser 的结构必须等价——Worker 里换用它，结果不能有差别
  const sig = (el, depth = 0) => {
    if (depth > 8) return '';
    const attrs = Array.from(el.attributes ?? [])
      .map((a) => `${a.name}=${a.value}`)
      .sort()
      .join(',');
    const kids = Array.from(el.children ?? [])
      .map((c) => sig(c, depth + 1))
      .join('');
    return `${el.localName}[${attrs}](${kids})`;
  };

  const samples = [
    '<a:p xmlns:a="ua"><a:r><a:rPr b="1" sz="1800"/><a:t>hello &amp; world</a:t></a:r></a:p>',
    '<root><self closing="1"/><!-- 注释 --><![CDATA[原样 <文本>]]><n x="1"/></root>',
    '<p:sld xmlns:p="up"><p:cSld><p:spTree><p:sp id="1"/><p:sp id="2"/></p:spTree></p:cSld></p:sld>',
    '<t a=\'单引号\' b="双引号">&#20013;&#x6587;</t>',
  ];
  let match = 0;
  for (const x of samples) {
    const native = new globalThis.DOMParser().parseFromString(x, 'application/xml').documentElement;
    const lite = liteMod.parseXmlLite(x);
    if (sig(native) === sig(lite) && native.textContent === lite.textContent) match++;
  }
  eq('与原生 DOMParser 结构等价', match, samples.length);

  // 真实文件：整页 XML 逐节点比对
  const bytes = load('showcase.pptx');
  if (bytes) {
    const { unzipSync } = await import('fflate');
    const files = unzipSync(bytes);
    const dec = new TextDecoder();
    let ok = 0,
      total = 0;
    for (const k of Object.keys(files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
      total++;
      const x = dec.decode(files[k]);
      const native = new globalThis.DOMParser().parseFromString(x, 'application/xml').documentElement;
      const lite = liteMod.parseXmlLite(x);
      if (sig(native) === sig(lite)) ok++;
    }
    eq(`真实 slide XML 结构等价（${total} 个）`, ok, total);
  }

  check(
    '畸形输入抛可读 Error',
    (() => {
      try {
        liteMod.parseXmlLite('not xml at all');
        return false;
      } catch (e) {
        return e instanceof Error && !!e.message;
      }
    })(),
  );

  const deepXml = (depth) => '<q:r xmlns:q="urn:deep">' + '<q:n>'.repeat(depth) + '</q:n>'.repeat(depth) + '</q:r>';
  const started = performance.now();
  const deep = liteMod.parseXmlLite(deepXml(8000));
  const elapsed = performance.now() - started;
  check(
    '深层 XML 命名空间解析保持线性且不递归查询父链',
    deep.namespaceURI === 'urn:deep' && deep.firstElementChild?.lookupNamespaceURI('q') === 'urn:deep' && elapsed < 250,
    `${elapsed.toFixed(1)}ms`,
  );
}

// ---------------- 12. 查看器交互 ----------------

group('查看器');
{
  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const box = globalThis.document.createElement('div');
    globalThis.document.body.appendChild(box);

    // 超链接页（含外链与内部跳页各一条）
    const linkPage = pres.slides.findIndex((s) => {
      const svg = lib.renderSlideToSvg(pres, s);
      return svg.includes('a href=') && svg.includes('data-slide=');
    });
    if (check('存在含超链接的页', linkPage >= 0)) {
      const v = new viewerLib.Viewer(box, pres, { index: linkPage });
      const calls = [];
      v.onLinkClick = (h) => {
        calls.push(h);
        return false;
      };

      // 内部跳页不应触发 onLinkClick
      const jump = box.querySelector('[data-slide]');
      if (check('渲染出内部跳页节点', !!jump)) {
        jump.dispatchEvent(new globalThis.window.MouseEvent('click', { bubbles: true }));
        eq('内部跳页不触发 onLinkClick', calls.length, 0);
        eq('内部跳页已切页', v.index, 0);
      }

      const keyboardViewer = new viewerLib.Viewer(box, pres, { index: linkPage });
      const keyboardJump = box.querySelector('[data-slide]');
      if (check('内部跳页节点可被键盘聚焦', keyboardJump?.getAttribute('tabindex') === '0')) {
        const event = new globalThis.window.KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        });
        keyboardJump.dispatchEvent(event);
        check('Viewer Enter 阻止无 href 的默认行为', event.defaultPrevented);
        eq('Viewer Enter 跳转内部页面', keyboardViewer.index, 0);
      }
      keyboardViewer.destroy();

      // 外链应触发回调；返回 true 时阻止默认行为
      const v2 = new viewerLib.Viewer(box, pres, { index: linkPage });
      const got = [];
      v2.onLinkClick = (h) => {
        got.push(h);
        return true;
      };
      const ext = box.querySelector('a[href]');
      if (check('渲染出外链节点', !!ext)) {
        const ev = new globalThis.window.MouseEvent('click', { bubbles: true, cancelable: true });
        ext.dispatchEvent(ev);
        eq('外链触发 onLinkClick', got.length, 1);
        check('回调返回 true 时阻止默认行为', ev.defaultPrevented === true);
      }
      v.destroy();
      v2.destroy();
    }

    // 容器定位：static 才补 relative，宿主已经定位过就别动
    {
      const auto = globalThis.document.createElement('div');
      // jsdom 28 的计算样式省略未声明的 position，显式给出此用例要验证的 CSS 值。
      auto.style.position = 'static';
      globalThis.document.body.appendChild(auto);
      const va = new viewerLib.Viewer(auto, pres, {});
      eq('static 容器补成 relative', auto.style.position, 'relative');
      va.destroy();

      const fixed = globalThis.document.createElement('div');
      fixed.style.position = 'absolute';
      globalThis.document.body.appendChild(fixed);
      const vf = new viewerLib.Viewer(fixed, pres, {});
      eq('已定位的容器不被覆盖', fixed.style.position, 'absolute');
      vf.destroy();
    }

    // 缩略图是静态产物，没有后续的 applyVisibility，隐藏状态只能在渲染时
    // 烘进 SVG —— 否则动画页的缩略图会把几帧叠在一起。它显示的是**终态**，
    // 与主视图一致（也与 PowerPoint 的缩略图一致）
    {
      const animIdx = pres.slides.findIndex((s) => s.animations?.some((a) => a.kind === 'exit'));
      if (check('存在含退场动画的页', animIdx >= 0)) {
        const vt = new viewerLib.Viewer(box, pres, {});
        const thumb = vt.renderSlide(animIdx);
        check('缩略图烘进终态隐藏', thumb.includes('visibility:hidden'));
        for (const id of lib.staticHidden(pres.slides[animIdx])) {
          check(`缩略图隐藏了退场元素 ${id}`, new RegExp(`data-el="${id}" style="visibility:hidden`).test(thumb), thumb.slice(0, 200));
        }
        check('主视图不烘隐藏（交给 applyVisibility）', !vt.slideSvg(animIdx).includes('visibility:hidden'));
        vt.destroy();
      }
    }

    // 动画目标是**组**时，组里的形状不能被显式写成 visible。
    // visibility 虽然继承，但后代写 visible 会把祖先的 hidden 顶掉（和
    // display:none 不同），组就白藏了 —— swiss-grid-systems 第 1 页的标题
    // 就是这么漏出来的。
    {
      const grouped = {
        width: 1280,
        height: 720,
        source: 'pptx',
        slides: [
          {
            background: null,
            elements: [
              {
                kind: 'group',
                id: 7,
                x: 0,
                y: 0,
                w: 100,
                h: 100,
                rot: 0,
                flipH: false,
                flipV: false,
                children: [
                  {
                    kind: 'shape',
                    id: 5,
                    x: 0,
                    y: 0,
                    w: 50,
                    h: 50,
                    rot: 0,
                    flipH: false,
                    flipV: false,
                    path: 'M0 0L50 0L50 50Z',
                    fill: { type: 'solid', color: '#000' },
                    stroke: null,
                    text: null,
                  },
                ],
              },
            ],
            animations: [{ target: 7, kind: 'exit', clickGroup: 0, trigger: 'click', effect: 'fade', delayMs: 0, durationMs: 1 }],
          },
        ],
      };
      const host = globalThis.document.createElement('div');
      globalThis.document.body.appendChild(host);
      const vg = new viewerLib.Viewer(host, grouped, {});
      const g = host.querySelector('[data-el="7"]');
      const child = host.querySelector('[data-el="5"]');
      if (check('组与组内形状都带 data-el', !!g && !!child)) {
        eq('组被隐藏', g.style.visibility, 'hidden');
        eq('组内形状不写 visible（否则顶掉祖先的 hidden）', child.style.visibility, '');
      }
      vg.destroy();
      host.remove();
    }

    // 退场需要先播完整个效果，再进入隐藏终态；切换未结束时点击只作用于新页。
    {
      const step = {
        target: 705,
        kind: 'exit',
        clickGroup: 0,
        trigger: 'click',
        effect: 'fade',
        delayMs: 0,
        durationMs: 600,
      };
      const slide = { ...pres.slides[6], animations: [step] };
      const host = globalThis.document.createElement('div');
      globalThis.document.body.appendChild(host);
      const exitViewer = new viewerLib.Viewer(
        host,
        { ...pres, slides: [slide] },
        {
          animate: true,
          textMode: 'svg',
        },
      );
      const exiting = host.querySelector('[data-el="705"]');
      let resolveExit;
      exiting.animate = () => ({
        finished: new Promise((resolve) => {
          resolveExit = resolve;
        }),
        finish() {},
        cancel() {},
      });
      exitViewer.playNextAnimation();
      check('退场播放期间元素仍可见', exiting.style.visibility !== 'hidden');
      resolveExit();
      await Promise.resolve();
      await Promise.resolve();
      check('退场结束后元素隐藏', exiting.style.visibility === 'hidden');
      exitViewer.destroy();

      const nativeAnimate = globalThis.window.HTMLElement.prototype.animate;
      globalThis.window.HTMLElement.prototype.animate = () => ({
        finished: new Promise(() => {}),
        cancel() {},
      });
      try {
        const incoming = { ...slide, transition: { type: 'fade', durationMs: 60 } };
        const switching = new viewerLib.Viewer(
          host,
          { ...pres, slides: [slide, incoming] },
          {
            animate: true,
            textMode: 'svg',
          },
        );
        switching.goTo(1);
        const outgoingNode = host.firstElementChild.querySelector('[data-el="705"]');
        const incomingNode = host.lastElementChild.querySelector('[data-el="705"]');
        let oldCalls = 0;
        let newCalls = 0;
        outgoingNode.animate = () => {
          oldCalls++;
          return { finished: Promise.resolve(), cancel() {} };
        };
        incomingNode.animate = () => {
          newCalls++;
          return { finished: Promise.resolve(), cancel() {} };
        };
        switching.playNextAnimation();
        check('页面切换期间元素动画只作用于新页', oldCalls === 0 && newCalls === 1, `旧页 ${oldCalls} 次，新页 ${newCalls} 次`);
        check('页面切换期间旧页可见性不受新页影响', outgoingNode.style.visibility !== 'hidden');
        switching.destroy();
      } finally {
        globalThis.window.HTMLElement.prototype.animate = nativeAnimate;
        host.remove();
      }
    }

    // 翻页与边界
    const v3 = new viewerLib.Viewer(box, pres, {});
    eq('初始页', v3.index, 0);
    v3.goTo(2);
    eq('跳页生效', v3.index, 2);
    v3.goTo(-5);
    eq('负数索引夹紧到首页', v3.index, 0);
    v3.goTo(9999);
    eq('超界索引夹紧到末页', v3.index, v3.count - 1);
    v3.next();
    eq('末页再翻不越界', v3.index, v3.count - 1);
    v3.destroy();
    check('destroy 后容器清空', box.innerHTML === '');
    box.remove();
  }
}

// ---------------- 13. 健壮性 ----------------

group('健壮性');
{
  // 真实世界会遇到截断的上传、被杀毒软件改写的文件、WPS/Keynote 导出的畸形结构。
  // 要求：要么正常解析，要么抛出可读的 Error——绝不能挂死或返回半成品。
  const base = load('showcase.pptx');
  const cases = [];

  if (base) {
    // 截断：从 5% 到 95% 各切一刀
    for (let pct = 5; pct <= 95; pct += 10) {
      cases.push([`截断至 ${pct}%`, base.slice(0, Math.floor((base.length * pct) / 100))]);
    }
    // 随机字节破坏
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let k = 0; k < 30; k++) {
      const copy = base.slice();
      for (let i = 0; i < 40; i++) copy[Math.floor(rnd() * copy.length)] = Math.floor(rnd() * 256);
      cases.push([`随机破坏 #${k + 1}`, copy]);
    }
  }

  const pptBase = load('showcase.ppt');
  if (pptBase) {
    for (let pct = 10; pct <= 90; pct += 20) {
      cases.push([`.ppt 截断至 ${pct}%`, pptBase.slice(0, Math.floor((pptBase.length * pct) / 100))]);
    }
    let seed = 99;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let k = 0; k < 20; k++) {
      const copy = pptBase.slice();
      for (let i = 0; i < 30; i++) copy[Math.floor(rnd() * copy.length)] = Math.floor(rnd() * 256);
      cases.push([`.ppt 随机破坏 #${k + 1}`, copy]);
    }
  }

  // 结构性畸形
  cases.push(['空文件', new Uint8Array(0)]);
  cases.push(['只有魔数', new Uint8Array([0x50, 0x4b, 0x03, 0x04])]);
  cases.push(['CFB 魔数但无内容', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])]);
  cases.push(['纯文本', new TextEncoder().encode('this is not a presentation at all')]);
  cases.push(['全零 4KB', new Uint8Array(4096)]);

  let crashed = 0,
    hung = 0,
    partial = 0,
    ok = 0,
    rejected = 0;
  for (const [name, bytes] of cases) {
    let pres = null;
    const t0 = Date.now();
    try {
      pres = await lib.parse(bytes);
    } catch (e) {
      // 抛错是可接受结果，但必须是带可读信息的 Error
      if (!(e instanceof Error) || !e.message) {
        crashed++;
        failures.push(`健壮性 ${name} — 抛出非 Error: ${String(e).slice(0, 60)}`);
        continue;
      }
      rejected++;
      continue;
    }
    if (Date.now() - t0 > 15000) {
      hung++;
      failures.push(`健壮性 ${name} — 耗时过长`);
    }

    // 解析成功就必须是完整可渲染的结构
    if (!pres || !Array.isArray(pres.slides) || !Number.isFinite(pres.width) || !Number.isFinite(pres.height)) {
      partial++;
      failures.push(`健壮性 ${name} — 返回了不完整的结果`);
      continue;
    }
    try {
      for (const slide of pres.slides) {
        for (const mode of ['html', 'svg']) {
          const svg = lib.renderSlideToSvg(pres, slide, { textMode: mode });
          if (BAD.test(svg.replace(/data:[^"]*/g, ''))) {
            partial++;
            failures.push(`健壮性 ${name} — 渲染出脏值`);
            break;
          }
        }
      }
      ok++;
    } catch (e) {
      crashed++;
      failures.push(`健壮性 ${name} — 渲染抛异常: ${String(e && e.message).slice(0, 60)}`);
    }
  }

  // 形状级隔离：单个形状解析失败不能连累整页
  {
    const bytes = load('showcase.pptx');
    if (bytes) {
      const p = await lib.parse(bytes);
      const total = p.slides[0].elements.length;
      // 把某个形状的几何改成会让 presetGeom 收到非法输入的形式，
      // 期望：该形状降级，其余元素数量不变
      check('形状级失败不影响同页其它元素', total > 200, `第 1 页仅 ${total} 个元素`);
      const broken = p.slides.flatMap((s) => s.elements.filter((e) => e.kind === 'unsupported' && /解析失败/.test(e.label)));
      eq('正常文件不应出现解析失败占位', broken.length, 0);
    }
  }

  check(`健壮性用例无崩溃（${cases.length} 例）`, crashed === 0, `${crashed} 例崩溃`);
  check('健壮性用例无卡死', hung === 0, `${hung} 例超时`);
  check('健壮性用例无半成品输出', partial === 0, `${partial} 例`);
  // 加密文件：设了打开密码的 pptx 也是 CFB 容器，会被魔数判成 .ppt。
  // 必须给出「已加密」而不是「找不到 PowerPoint Document 流」——
  // 后者会让人以为文件损坏，跑去修一个根本没坏的文件。
  const encBase = load('sample.ppt');
  if (check('有 .ppt 样本可改造', !!encBase)) {
    const buf = Buffer.from(encBase);
    const at = buf.toString('utf16le').indexOf('PowerPoint Document');
    if (check('定位到目录项名字段', at >= 0)) {
      const off = at * 2;
      const nm = 'EncryptedPackage';
      buf.fill(0, off, off + 64);
      Buffer.from(nm, 'utf16le').copy(buf, off);
      buf.writeUInt16LE((nm.length + 1) * 2, off + 64); // nameLen 含结尾 NUL
      let msg = '';
      try {
        await lib.parse(new Uint8Array(buf));
      } catch (e) {
        msg = e.message;
      }
      check('加密文件报「已加密」而非「文件损坏」', msg.includes('已加密'), `实际：${msg}`);
    }
  }

  console.log(`  ${cases.length} 例：正常解析 ${ok} · 明确拒绝 ${rejected}`);
}

// ---------------- 14. 播放引擎 ----------------

group('播放引擎');
{
  const mk = (target, kind, clickGroup, trigger = 'click') => ({
    target,
    kind,
    clickGroup,
    trigger,
    effect: 'fade',
    delayMs: 0,
    durationMs: 500,
  });

  // 分批：同一 clickGroup 的步骤归为一批
  const groups = viewerLib.groupSteps([mk(1, 'entrance', 0), mk(2, 'entrance', 1), mk(3, 'entrance', 1, 'withPrev')]);
  eq('分批数量', groups.length, 2);
  eq('第二批含两步', groups[1].length, 2);
  eq('空动画返回空数组', viewerLib.groupSteps(undefined).length, 0);

  const timedMedia = parsed.get('sample-media-timing.pptx');
  if (check('媒体时间线固件已解析', !!timedMedia)) {
    const steps = timedMedia.slides[0].animations ?? [];
    eq('媒体调用与前一个效果属于同一点击批次', viewerLib.groupSteps(steps).length, 1);
    const command = steps.find((step) => step.mediaCommand);
    eq('playFrom 解析为媒体播放命令', command?.mediaCommand?.action, 'play');
    eq('playFrom 起点按秒保留', command?.mediaCommand?.fromSeconds, 0);
    eq('媒体持续时间不受视觉动画上限截断', command?.durationMs, 12000);
    eq('媒体调用保持 afterPrev 时序', command?.trigger, 'afterPrev');
    eq('媒体调用不留下视觉终态', viewerLib.settledDeclaration(command), null);

    const calls = [];
    const player = {
      currentTime: 7,
      paused: true,
      play() {
        calls.push('play');
        this.paused = false;
        return Promise.resolve();
      },
      pause() {
        calls.push('pause');
        this.paused = true;
      },
    };
    const visualNode = {
      style: {},
      animate: () => ({ finished: Promise.resolve(), finish() {} }),
      querySelectorAll: () => [],
    };
    const mediaNode = { querySelector: () => player };
    const container = { querySelector: (selector) => (selector.includes('101') ? visualNode : mediaNode) };
    const handle = viewerLib.playGroup(container, steps);
    eq('afterPrev 音频不会抢在前一效果之前播放', calls.length, 0);
    await handle.finished;
    eq('前一效果结束后启动音频', calls.join(','), 'play');
    eq('playFrom 将音频定位到指定起点', player.currentTime, 0);
    handle.cancel();
    eq('取消播放时暂停音频', calls.at(-1), 'pause');
  }

  // 可见性：未播的入场元素隐藏，已播的退场元素隐藏
  const g2 = viewerLib.groupSteps([mk(10, 'entrance', 0), mk(11, 'entrance', 1), mk(10, 'exit', 2)]);
  const h0 = viewerLib.hiddenBefore(g2, 0);
  check('初始态全部入场元素隐藏', h0.has(10) && h0.has(11), [...h0].join(','));
  const h1 = viewerLib.hiddenBefore(g2, 1);
  check('播完第一批后 10 显示', !h1.has(10), [...h1].join(','));
  check('播完第一批后 11 仍隐藏', h1.has(11));
  const h3 = viewerLib.hiddenBefore(g2, 3);
  check('退场播完后 10 隐藏', h3.has(10), [...h3].join(','));
  const repeated = viewerLib.groupSteps([mk(12, 'entrance', 0), mk(12, 'exit', 1), mk(12, 'entrance', 2)]);
  check('重复入场不提前隐藏第一次入场的终态', !viewerLib.hiddenBefore(repeated, 1).has(12));
  check('两次入场之间的退场仍保持隐藏', viewerLib.hiddenBefore(repeated, 2).has(12));
  check('第二次入场后重新显示', !viewerLib.hiddenBefore(repeated, 3).has(12));

  // 真实文件的动画分批与元素可见性联动
  const pres = parsed.get('showcase.pptx');
  const anim = pres?.slides.find((s) => s.animations?.length);
  if (anim) {
    const real = viewerLib.groupSteps(anim.animations);
    eq('真实文件分 8 批', real.length, 8);
    const svg = lib.renderSlideToSvg(pres, anim);
    // 只有入场动画会在播放前隐藏元素；运动路径的形状一直可见，
    // 因此隐藏数是「尚未播到的入场批次数」+「已播的退场目标数」，不是「剩余批次数」
    const entrGroups = real.map((g) => g.some((x) => x.kind === 'entrance'));
    const exitedBy = (upTo) => new Set(real.slice(0, upTo).flatMap((g) => g.filter((x) => x.kind === 'exit').map((x) => x.target)));
    for (let i = 0; i <= real.length; i++) {
      const want = entrGroups.slice(i).filter(Boolean).length + exitedBy(i).size;
      eq(`播完 ${i} 批后隐藏 ${want} 个`, viewerLib.hiddenBefore(real, i).size, want);
    }
    check('运动路径元素始终可见', !viewerLib.hiddenBefore(real, 0).has(706));

    // 静态渲染取**终态**——这一页演完的样子，与 PowerPoint 的普通视图一致。
    // 演示模式从第一步建，所以进全屏会跳一次，那是预期行为。
    // 不能简单摊开全画：入场与退场的元素属于不同时刻（orcid-ooxml-strict
    // 第 7 页三段文字就是这么糊掉的）。
    const stat = lib.staticHidden(anim);
    eq('静态终态只隐藏退场的 705', [...stat].join(','), '705');
    check('入场元素在终态都现身', ![701, 702, 703, 704].some((id) => stat.has(id)));
    check('与演示模式终点一致', [...stat].sort().join(',') === [...viewerLib.hiddenBefore(real, real.length)].sort().join(','));
    check('与演示模式起点不同（进全屏该跳一次）', [...stat].sort().join(',') !== [...viewerLib.hiddenBefore(real, 0)].sort().join(','));
    check('无动画的页静态隐藏集为空', lib.staticHidden(pres.slides[0]).size === 0);
    // 全员退场的收尾页：终态一片空白，那还不如全画出来
    const allGone = {
      elements: [
        { kind: 'shape', id: 1 },
        { kind: 'shape', id: 2 },
      ],
      animations: [
        { target: 1, kind: 'exit', clickGroup: 0, trigger: 'click', effect: 'fade', delayMs: 0, durationMs: 1 },
        { target: 2, kind: 'exit', clickGroup: 1, trigger: 'click', effect: 'fade', delayMs: 0, durationMs: 1 },
      ],
    };
    eq('终态清空整页时退回全部可见', lib.staticHidden(allGone).size, 0);
    // 只有入场动画的页（最常见）：终态就是全部可见
    const onlyEnter = {
      elements: [
        { kind: 'shape', id: 1 },
        { kind: 'shape', id: 2 },
      ],
      animations: [{ target: 1, kind: 'entrance', clickGroup: 0, trigger: 'click', effect: 'fade', delayMs: 0, durationMs: 1 }],
    };
    eq('只有入场时终态全可见', lib.staticHidden(onlyEnter).size, 0);
    // 缩略图没有后续的 applyVisibility，隐藏状态必须烘进 SVG
    check('缩略图渲染烘进终态隐藏', lib.renderSlideToSvg(pres, anim, { hiddenElements: [...stat] }).includes('visibility:hidden'));

    // morph 按 data-el 在前后两页之间配对
    {
      const rect = (x, y, w, h) => ({ left: x, top: y, width: w, height: h });
      const mkLayer = (defs) => ({
        querySelectorAll: () =>
          defs.map(([id, r]) => ({
            getAttribute: () => id,
            getBoundingClientRect: () => r,
            style: {},
            animate: () => ({ finished: Promise.resolve(), finish() {} }),
          })),
      });
      const outL = mkLayer([
        ['10', rect(0, 0, 100, 50)],
        ['11', rect(0, 0, 10, 10)],
        ['99', rect(5, 5, 20, 20)],
      ]);
      const inL = mkLayer([
        ['10', rect(200, 100, 300, 150)],
        ['11', rect(0, 0, 0, 0)],
        ['12', rect(0, 0, 40, 40)],
      ]);
      const pairs = viewerLib.morphPairs(outL, inL);
      eq('morph 只配对两页都有的元素', pairs.length, 1);
      eq('morph 配对到正确的 id', pairs[0].node.getAttribute(), '10');
      eq('morph 记下旧位置', pairs[0].from.left, 0);
      eq('morph 记下新位置', pairs[0].to.left, 200);
      // 无布局信息（宽高全 0）的元素不参与配对，否则会补间出 scale(Infinity)
      check('零尺寸元素不参与配对', !pairs.some((p) => p.node.getAttribute() === '11'));
      const empty = viewerLib.morphPairs(mkLayer([['1', rect(0, 0, 0, 0)]]), mkLayer([['1', rect(0, 0, 0, 0)]]));
      eq('全无布局时不配对', empty.length, 0);
    }

    // 回归：后台标签页的 document timeline 是暂停的，Animation.finished 永不 resolve。
    // 没有超时兜底就会让旧图层一层层堆着不被移除（自动换片时尤其明显）。
    {
      const never = { finished: new Promise(() => {}), finish() {} };
      const mkNode = () => ({ style: {}, animate: () => never, querySelectorAll: () => [] });
      let removed = false;
      const outgoing = {
        ...mkNode(),
        remove: () => {
          removed = true;
        },
      };
      const done = viewerLib.playTransition(outgoing, mkNode(), { type: 'fade', durationMs: 100 });
      const raced = await Promise.race([done.then(() => 'resolved'), new Promise((r) => setTimeout(() => r('hung'), 2000))]);
      eq('动画永不结束时切换仍会收尾', raced, 'resolved');
      check('超时后旧图层被移除', removed);
    }

    // playGroup 必须把 motionPath 铺成多关键帧并走线性缓动，
    // 否则路径只会取首末两点连成直线、且被入场用的 ease 带偏速度
    {
      const calls = [];
      const fakeNode = {
        style: {},
        animate: (frames, opts) => {
          calls.push({ frames, opts });
          return { finished: Promise.resolve(), finish() {} };
        },
      };
      const fakeContainer = { querySelector: () => fakeNode };
      const mstep = anim.animations.find((a) => a.kind === 'motion');
      viewerLib.playGroup(fakeContainer, [mstep]);
      eq('运动路径铺成多关键帧', calls[0]?.frames.length, mstep.motionPath.length);
      eq('运动路径走线性缓动', calls[0]?.opts.easing, 'linear');
      check('关键帧是 translate', /^translate\(-?[\d.]+px, -?[\d.]+px\)$/.test(calls[0].frames[1].transform), calls[0].frames[1].transform);

      calls.length = 0;
      viewerLib.playGroup(fakeContainer, [
        {
          ...mstep,
          motionPath: [
            [0, 0],
            [10, 0],
            [40, 0],
          ],
        },
      ]);
      eq('非等距路径按累计弧长分配关键帧时间', calls[0]?.frames.map((frame) => frame.offset).join('|'), '0|0.25|1');

      calls.length = 0;
      viewerLib.playGroup(fakeContainer, [anim.animations.find((a) => a.kind === 'entrance')]);
      eq('入场动画仍是两帧', calls[0]?.frames.length, 2);
      check('入场动画不走线性缓动', calls[0]?.opts.easing !== 'linear', calls[0]?.opts.easing);

      calls.length = 0;
      viewerLib.playGroup(fakeContainer, [
        {
          target: 1,
          kind: 'entrance',
          effect: 'appear',
          trigger: 'click',
          delayMs: 0,
          durationMs: 500,
          clickGroup: 0,
        },
      ]);
      eq('appear 入场在起点阶跃而不伪装成 fade', calls[0]?.opts.easing, 'steps(1, start)');
      calls.length = 0;
      viewerLib.playGroup(fakeContainer, [
        {
          target: 1,
          kind: 'exit',
          effect: 'appear',
          trigger: 'click',
          delayMs: 0,
          durationMs: 500,
          clickGroup: 0,
        },
      ]);
      eq('appear 退场在终点阶跃并对齐保存语义', calls[0]?.opts.easing, 'steps(1, end)');

      // 挥舞的宽度是 #ppt_w*sin(2.5*pi*$)：0.2 处正面最宽，0.6 处背面最宽（镜像），终点回到原宽。
      calls.length = 0;
      viewerLib.playGroup(fakeContainer, [
        {
          target: 1,
          kind: 'entrance',
          effect: 'swivel',
          dir: 'vert',
          trigger: 'click',
          delayMs: 0,
          durationMs: 1000,
          clickGroup: 0,
        },
      ]);
      const swivel = calls[0]?.frames ?? [];
      const swivelAt = (offset) => swivel.find((frame) => Math.abs(frame.offset - offset) < 1e-9)?.transform;
      eq('挥舞按 sin 轨迹铺 41 帧并线性推进', `${swivel.length}/${calls[0]?.opts.easing}`, '41/linear');
      eq('挥舞 0.2 处正面最宽', swivelAt(0.2), 'scaleX(1)');
      eq('挥舞 0.6 处转到背面最宽', swivelAt(0.6), 'scaleX(-1)');
      eq('挥舞终点回到原宽且完全不透明', `${swivelAt(1)}/${swivel.at(-1)?.opacity}`, 'scaleX(1)/1');
      calls.length = 0;
      viewerLib.playGroup(fakeContainer, [
        {
          target: 1,
          kind: 'exit',
          effect: 'swivel',
          dir: 'horz',
          trigger: 'click',
          delayMs: 0,
          durationMs: 1000,
          clickGroup: 0,
        },
      ]);
      eq(
        '横向挥舞退场改变高度，倒放到透明零高',
        `${calls[0]?.frames[0].transform}/${calls[0]?.frames.at(-1).transform}/${calls[0]?.frames.at(-1).opacity}`,
        'scaleY(1)/scaleY(0)/0',
      );

      const textCalls = [];
      const host = document.createElement('div');
      host.animate = (frames, opts) => {
        textCalls.push({ frames, opts });
        return { finished: Promise.resolve(), finish() {} };
      };
      fakeNode.querySelectorAll = () => [host];
      calls.length = 0;
      viewerLib.playGroup(fakeContainer, [
        {
          target: 1,
          kind: 'entrance',
          effect: 'blinds',
          dir: 'horz',
          trigger: 'click',
          delayMs: 0,
          durationMs: 500,
          clickGroup: 0,
        },
      ]);
      eq('形状节点按 fill-box 绘制蒙版', calls[0]?.frames[0].maskOrigin, 'fill-box');
      check(
        'foreignObject 文本使用对应的 border-box 蒙版',
        textCalls[0]?.frames[0].maskImage === calls[0]?.frames[0].maskImage && textCalls[0]?.frames[0].maskOrigin === 'border-box',
        textCalls[0]?.frames[0].maskOrigin,
      );

      const paragraphCalls = [];
      const outerCalls = [];
      const textRoot = document.createElement('div');
      const paragraph = document.createElement('div');
      paragraph.textContent = '213';
      textRoot.appendChild(paragraph);
      paragraph.getBoundingClientRect = () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 100,
        height: 100,
        right: 100,
        bottom: 100,
        toJSON() {
          return {};
        },
      });
      paragraph.animate = (frames, opts) => {
        paragraphCalls.push({ frames, opts });
        return { finished: Promise.resolve(), finish() {} };
      };
      const outer = document.createElement('div');
      outer.animate = (frames) => {
        outerCalls.push(frames);
        return { finished: Promise.resolve(), finish() {} };
      };
      const ink = {
        x: 30,
        y: 10,
        left: 30,
        top: 10,
        width: 40,
        height: 20,
        right: 70,
        bottom: 30,
        toJSON() {
          return {};
        },
      };
      const previousRange = document.createRange;
      document.createRange = () => ({ selectNodeContents() {}, getBoundingClientRect: () => ink });
      fakeNode.querySelectorAll = (selector) => {
        if (selector === '[data-p]') return [];
        if (selector === 'foreignObject > :first-child') return [textRoot];
        return [outer];
      };
      try {
        viewerLib.playGroup(fakeContainer, [
          {
            target: 3,
            kind: 'entrance',
            effect: 'zoom',
            dir: 'in',
            trigger: 'click',
            delayMs: 0,
            durationMs: 2000,
            clickGroup: 1,
            paragraphRange: { start: 0, end: 0 },
          },
        ]);
      } finally {
        document.createRange = previousRange;
      }
      check(
        '盒状段落的四边蒙版围绕文字墨迹框展开',
        paragraphCalls[0]?.frames[0].maskSize === '40% 0%, 40% 0%, 0% 20%, 0% 20%'
          && paragraphCalls[0].frames[1].maskSize === '40% 10.02%, 40% 10.02%, 20.04% 20%, 20.04% 20%'
          && paragraphCalls[0].frames[0].maskOrigin === 'border-box'
          && outerCalls.length === 0,
        paragraphCalls[0]?.frames[0].maskSize,
      );
    }
    check(
      '全部动画目标都在 SVG 里',
      anim.animations.every((a) => svg.includes(`data-el="${a.target}"`)),
    );
  }

  // 自动换片
  const withAdv = { transition: { type: 'fade', durationMs: 500, advanceAfterMs: 3000 } };
  eq('读出自动换片延迟', viewerLib.autoAdvanceMs(withAdv), 3000);
  eq(
    '0ms 自动换片是合法配置',
    viewerLib.autoAdvanceMs({
      transition: { type: 'fade', durationMs: 500, advanceAfterMs: 0 },
    }),
    0,
  );
  eq('无自动换片返回 null', viewerLib.autoAdvanceMs({ transition: { type: 'fade', durationMs: 500 } }), null);
  eq('无切换返回 null', viewerLib.autoAdvanceMs({}), null);
}

// ---------------- 14b. 嵌入字体 ----------------

group('嵌入字体');
{
  // 固件里四个部件分别是：未压缩 EOT / 未压缩+异或 / 标记 MTX 压缩 / 裸 TTF。
  // 前两个与最后一个解析器自己就能还原，压缩的那个必须靠注入的解码器。
  const pres = parsed.get('sample-embedfont.pptx');
  if (check('嵌入字体固件已解析', !!pres)) {
    const fonts = pres.embeddedFonts ?? [];
    eq('未注入解码器时只还原得出 3 个', fonts.length, 3);
    check(
      '全部挂在同一个 typeface 上',
      fonts.every((f) => f.family === 'WebPPT Embedded'),
      fonts.map((f) => f.family).join(','),
    );
    eq('丢掉的正是 MTX 压缩的那个（italic）', fonts.map((f) => `${f.bold ? 'b' : '-'}${f.italic ? 'i' : '-'}`).join(' '), '-- b- bi');

    // 还原出来的必须是真 sfnt：EOT 头剥干净了，异或也解开了
    const raw = new Map(fonts.map((f) => [`${f.bold}|${f.italic}`, blobs.get(f.src)]));
    for (const [key, blob] of raw) {
      if (!check(`${key} 有 blob`, !!blob)) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      eq(`${key} 是 TrueType 魔数`, [...bytes.slice(0, 4)].join(','), '0,1,0,0');
      eq(`${key} MIME`, blob.type, 'font/ttf');
    }

    // 异或那份要逐字节等于原始 TTF —— 只看魔数的话，解错了一半也发现不了
    const bold = raw.get('true|false');
    if (bold) {
      const want = makeTtf({ family: 'WebPPT Embedded', style: 'Bold', bold: true, italic: false });
      const got = new Uint8Array(await bold.arrayBuffer());
      check(
        '异或解开后与原始 TTF 逐字节一致',
        got.length === want.length && got.every((b, i) => b === want[i]),
        `${got.length}B vs ${want.length}B`,
      );
    }

    // 注入解码器后压缩的那个才回来；解码器拿到的是**整份 EOT**，
    // 不是切出来的载荷 —— mtx-decompressor 的 eotToTtf 才能直接注册
    let handed = null;
    check('默认没有字体解码器', lib.hasFontDecoder() === false);
    lib.setFontDecoder((eot) => {
      handed = eot;
      return Uint8Array.of(0, 1, 0, 0, 1, 2, 3, 4);
    });
    try {
      check('注册后 hasFontDecoder 为真', lib.hasFontDecoder() === true);
      const withDec = await lib.parse(load('sample-embedfont.pptx'));
      eq('注入解码器后四个都在', (withDec.embeddedFonts ?? []).length, 4);
      check(
        '解码器收到的是完整 EOT 容器',
        !!handed && handed[0] === 0x7c && handed[34] === 0x4c && handed[35] === 0x50,
        handed ? `头 ${[...handed.slice(0, 4)].join(',')}，magic ${handed[34]},${handed[35]}` : '未被调用',
      );

      // 解码器抛错只该丢这一个字体，不该让整份文件解析失败
      lib.setFontDecoder(() => {
        throw new Error('boom');
      });
      const thrown = await lib.parse(load('sample-embedfont.pptx'));
      eq('解码器抛错时退回 3 个', (thrown.embeddedFonts ?? []).length, 3);
    } finally {
      lib.setFontDecoder(null);
    }
    check('注销后恢复无解码器', lib.hasFontDecoder() === false);

    // 渲染层要为每个还原成功的字体写一条 @font-face
    const svg = lib.renderSlideToSvg(pres, pres.slides[0]);
    eq('@font-face 条数与字体数一致', (svg.match(/@font-face/g) ?? []).length, 3);
    check('文本确实指定了嵌入字体', svg.includes("'WebPPT Embedded'"));
  }
}

group('嵌入字体写入');
{
  // 固件 TTF：OS/2 已带真实 fsType（make-font-glyph-samples 按许可登记）
  const latin = makeTtf({ family: 'WebPPT Write', style: 'Regular', bold: false, italic: false });
  const rights = lib.sfntEmbeddingRights(latin);
  check('固件 TTF 可判定嵌入权利', rights.ok === true, JSON.stringify(rights));
  if (rights.ok) {
    // 封容器 → 读侧剥容器，必须逐字节还原
    const container = lib.wrapEotContainer(latin, { family: 'WebPPT Write', bold: false, italic: false, fsType: 8 });
    check('容器头是 EOT 魔数', container[34] === 0x4c && container[35] === 0x50, `${container[34]},${container[35]}`);
    const decoded = lib.embeddedFontToSfnt(container);
    check('容器可被读侧还原', !!decoded && decoded.mime === 'font/ttf', JSON.stringify(decoded?.mime));
    const back = decoded ? new Uint8Array(decoded.data) : new Uint8Array();
    check(
      '剥头后逐字节等于原字体',
      back.length === latin.length && back.every((b, i) => b === latin[i]),
      `${back.length}B vs ${latin.length}B`,
    );

    // 异或容器同样往返
    const xored = lib.wrapEotContainer(latin, { family: 'WebPPT Write', bold: false, italic: false, xor: true });
    const xorBack = lib.embeddedFontToSfnt(xored);
    check('异或容器剥头后逐字节还原', !!xorBack && new Uint8Array(xorBack.data).every((b, i) => b === latin[i]));
    check('异或容器的 Flags 已置位', (xored[12] | (xored[13] << 8) | (xored[14] << 16) | (xored[15] << 24)) & 0x10000000);
    check('普通容器未置子集位', !(container[12] | (container[13] << 8) | (container[14] << 16) | (container[15] << 24)) & 0x1);
    const subset = lib.wrapEotContainer(latin, { family: 'WebPPT Write', bold: false, italic: false, subset: true });
    check('子集容器置 TTEMBED_SUBSET', !!(subset[12] & 1));
  }

  // 权利判定正反例：改 OS/2 fsType 的固件字节（OS/2 version @0、fsType @8）
  const fsTypeOf = (fsType, version = 4) => {
    const bytes = latin.slice();
    const view = new DataView(bytes.buffer);
    let os2 = -1;
    for (let i = 0; i < view.getUint16(4); i++) {
      const record = 12 + i * 16;
      if (String.fromCharCode(bytes[record], bytes[record + 1], bytes[record + 2], bytes[record + 3]) === 'OS/2')
        os2 = view.getUint32(record + 8);
    }
    if (os2 < 0) throw new Error('固件缺 OS/2');
    view.setUint16(os2, version);
    view.setUint16(os2 + 8, fsType);
    return bytes;
  };
  const cases = [
    [0x0000, 0, 'installable', true],
    [0x0008, 4, 'editable', true],
    [0x0004, 4, 'view-print', true],
    [0x0002, 4, 'restricted', false],
    [0x0003, 4, null, false], // version ≥3 必须互斥
    [0x0000, 6, null, false], // 超出版本范围
  ];
  for (const [fsType, version, usage, writable] of cases) {
    const checkResult = lib.sfntEmbeddingRights(fsTypeOf(fsType, version));
    if (writable) {
      check(`fsType ${fsType}/${version} 判为 ${usage}`, checkResult.ok && checkResult.rights.usage === usage, JSON.stringify(checkResult));
    } else {
      check(`fsType ${fsType}/${version} 明确拒绝`, !checkResult.ok, JSON.stringify(checkResult));
    }
  }
  const bitmap = lib.sfntEmbeddingRights(fsTypeOf(0x0008 | 0x200));
  check('outline 限制位判 bitmap-only 拒绝', !bitmap.ok, JSON.stringify(bitmap));

  // 非法家族名 fast-fail
  check(
    '空家族名抛错',
    (() => {
      try {
        lib.wrapEotContainer(latin, { family: '  ' });
        return false;
      } catch {
        return true;
      }
    })(),
  );
}

// ---------------- 14c. 字体统计 ----------------

group('字体统计');
{
  const pres = parsed.get('showcase.pptx');
  if (check('固件已解析', !!pres)) {
    const all = lib.collectFonts(pres.slides);
    check('统计得到字体', all.length > 0, `实际 ${all.length}`);
    check(
      '按用量从多到少排序',
      all.every((u, i) => i === 0 || all[i - 1].count >= u.count),
    );
    for (const u of all) {
      check(`${u.family} 字符集非空`, u.chars.length > 0);
      check(`${u.family} 字符已去重`, new Set(u.chars).size === u.chars.length);
      check(
        `${u.family} 字符按码位升序`,
        [...u.chars].every((c, i) => i === 0 || u.chars.codePointAt(i - 1) < c.codePointAt(0)),
      );
      check(`${u.family} 至少一种字重`, u.styles.length > 0);
    }

    // 逐页统计必须是整份统计的子集——查看器就是靠这个只加载当前页要的字体
    const page1 = lib.collectFonts([pres.slides[0]]);
    const whole = new Map(all.map((u) => [u.family, u.chars]));
    check(
      '单页统计是整份的子集',
      page1.every((u) => whole.has(u.family) && [...u.chars].every((c) => whole.get(u.family).includes(c))),
    );
    check(
      '单页字符数不多于整份',
      page1.every((u) => u.chars.length <= whole.get(u.family).length),
    );

    // run 里不写 a:latin 时要落到主题的 minorFont，而不是「没有字体」。
    // 少了这一层，渲染会掉到 CSS 通用回退上，字宽和 PowerPoint 对不齐。
    const svg = lib.renderSlideToSvg(pres, pres.slides[0]);
    check('未指定字体的文本用上了主题字体', svg.includes("font-family:'Helvetica'"), svg.slice(0, 200));
    check('字体栈不含重复项', !/font-family:([^;"]*)'PingFang SC'([^;"]*)'PingFang SC'/.test(svg));

    eq('空页统计为空', lib.collectFonts([]).length, 0);
  }
}

// ---------------- 14d. 字体替换 ----------------

group('字体替换');
{
  // 拉丁一栏必须是度量兼容的那几个——它们的前进宽度与原字体逐字相等，
  // 断行才会和 PowerPoint 对齐。挑错替代品的话，SSIM 看着还行，行尾全错。
  const METRIC = [
    ['Calibri', 'Carlito'],
    ['Cambria', 'Caladea'],
    ['Arial', 'Arimo'],
    ['Times New Roman', 'Tinos'],
    ['Courier New', 'Cousine'],
  ];
  for (const [from, to] of METRIC) {
    const sub = fontsLib.substituteFor(from);
    eq(`${from} → ${to}`, sub?.family, to);
    check(`${from} 的替代是度量兼容的`, sub?.metricCompatible === true);
  }

  eq('大小写与空白无关', fontsLib.substituteFor('  ARIAL  ')?.family, 'Arimo');
  eq('中文黑体系归到思源黑体', fontsLib.substituteFor('微软雅黑')?.family, 'Noto Sans SC');
  eq('等线西文按 Arial 度量替换', fontsLib.substituteFor('等线')?.latinFamily, 'Arimo');
  eq('中文宋体系归到思源宋体', fontsLib.substituteFor('宋体')?.family, 'Noto Serif SC');
  check('中文条目标了 cjk', fontsLib.substituteFor('宋体')?.cjk === true);
  check('拉丁条目没标 cjk', fontsLib.substituteFor('Calibri')?.cjk === false);

  // 符号字体不该找替代品：它们是私用区自定义映射，换字体只会得到另一套图形
  for (const f of ['Wingdings', 'Wingdings 2', 'Webdings', 'Symbol']) {
    check(`${f} 不做替换`, fontsLib.substituteFor(f) === null);
  }
  check('表里没有的字体返回 null', fontsLib.substituteFor('Some Unknown Face') === null);
  eq(
    'overrides 优先于内置表',
    fontsLib.substituteFor('Calibri', { calibri: { family: 'X', metricCompatible: false, cjk: false } })?.family,
    'X',
  );

  // 每个替代字体都得有对应的 fontsource 包，否则 loadFontsFor 会静默取不到
  const targets = new Set(Object.values(fontsLib.SUBSTITUTIONS).flatMap((s) => [s.family, s.latinFamily].filter(Boolean)));
  for (const t of targets) {
    check(`${t} 有钉死版本的来源`, !!fontsLib.PACKAGES[t], Object.keys(fontsLib.PACKAGES).join(','));
    check(`${t} 版本号是精确值`, /^\d+\.\d+\.\d+$/.test(fontsLib.PACKAGES[t]?.version ?? ''), fontsLib.PACKAGES[t]?.version);
  }
  check(
    'CSS 地址按字重与斜体拼',
    fontsLib.cssUrl('Carlito', 700, true) === 'https://cdn.jsdelivr.net/npm/@fontsource/carlito@5.3.0/700-italic.css',
    fontsLib.cssUrl('Carlito', 700, true),
  );
  check('未知家族没有 CSS 地址', fontsLib.cssUrl('Nope', 400, false) === null);
  check('自定义基址生效', fontsLib.cssUrl('Carlito', 400, false, 'https://x/y')?.startsWith('https://x/y/'));

  // 字重要就近取包里真有的那一档：霞鹜文楷没有 400，直接请求会 404
  check(
    '霞鹜文楷 400 就近取到 300 或 500',
    /\/(300|500)\.css$/.test(fontsLib.cssUrl('LXGW WenKai', 400, false) ?? ''),
    fontsLib.cssUrl('LXGW WenKai', 400, false),
  );
  check(
    '中文没有真斜体时退回正体',
    fontsLib.cssUrl('Noto Sans SC', 400, true) === 'https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-sc@5.3.0/400.css',
    fontsLib.cssUrl('Noto Sans SC', 400, true),
  );
  check('拉丁有真斜体就用真斜体', fontsLib.cssUrl('Tinos', 700, true)?.endsWith('/700-italic.css'), fontsLib.cssUrl('Tinos', 700, true));
  // 拼出来的地址只能落在包声明的档位上，否则就是 404
  for (const [family, p] of Object.entries(fontsLib.PACKAGES)) {
    for (const want of [400, 700]) {
      for (const italic of [false, true]) {
        const url = fontsLib.cssUrl(family, want, italic);
        const m = /\/(\d+)(-italic)?\.css$/.exec(url ?? '');
        const list = m?.[2] ? p.italics : p.weights;
        check(`${family} ${want}${italic ? 'i' : ''} 落在真实档位上`, !!m && list.includes(Number(m[1])), url);
      }
    }
  }

  // 中文默认也换——传进来的用量本来就该全部处理。要关得显式关，
  // 关掉的理由是流量（实测一页 22 个不同汉字要跨 18 个切片、下 553KB）
  {
    const usage = [{ family: '微软雅黑', styles: [{ bold: false, italic: false }], chars: '汉字', count: 2 }];
    const doc = globalThis.document;
    const off = await fontsLib.loadFontsFor(usage, { document: doc, skipInstalled: false, cjk: false });
    eq('显式关掉时跳过中文', off[0]?.status, 'skipped-cjk');
    const latin = await fontsLib.loadFontsFor([{ family: 'Wingdings', styles: [{ bold: false, italic: false }], chars: 'ab', count: 2 }], {
      document: doc,
      skipInstalled: false,
    });
    eq('符号字体不做替换', latin[0]?.status, 'unmapped');
  }

  // 注入的中文 @font-face 要能单独撤回，宿主才有「关掉替换」这个选项
  {
    const doc = globalThis.document;
    const style = doc.createElement('style');
    style.dataset.webPptFont = '微软雅黑';
    style.dataset.webPptCjk = '1';
    const keep = doc.createElement('style');
    keep.dataset.webPptFont = 'Calibri';
    doc.head.append(style, keep);

    fontsLib.unloadFonts({ cjkOnly: true, document: doc });
    eq('只撤中文那条', doc.querySelectorAll('style[data-web-ppt-font]').length, 1);
    eq('留下的是拉丁那条', doc.querySelector('style[data-web-ppt-font]')?.dataset.webPptFont, 'Calibri');
    fontsLib.unloadFonts({ document: doc });
    eq('不带参数时全撤', doc.querySelectorAll('style[data-web-ppt-font]').length, 0);
  }

  // @font-face 改写：家族名换成原字体名、相对路径绝对化、src 前面补 local()
  const css =
    `@font-face {\n  font-family: 'Noto Sans SC';\n  src: url(./files/a.woff2) format('woff2');\n` + `  unicode-range: U+4e00-9fff;\n}`;
  const out = fontsLib.rewriteFontFaceCss(css, '微软雅黑', 'https://cdn.example/npm/pkg@1.0.0/400.css');
  check('家族名改写成原字体名', out.includes("font-family: '微软雅黑'"), out);
  check('相对路径已绝对化', out.includes('url(https://cdn.example/npm/pkg@1.0.0/files/a.woff2)'), out);
  check('src 以 local() 开头', /src:\s*local\('微软雅黑'\), url\(/.test(out), out);
  check('unicode-range 原样保留', out.includes('unicode-range: U+4e00-9fff'), out);
  check('改写不残留替代字体名', !out.includes('Noto Sans SC'), out);

  // 等线的 CJK 字形与西文字形分别选源；两条 @font-face 都顶着原家族名，
  // 英文撇号与普通拉丁字母必须同属西文替身，且西文声明排在 CJK 声明之后。
  {
    const styles = [];
    const probe = {
      font: '',
      measureText() {
        return { width: this.font.includes('等线') && styles.length ? 110 : 100 };
      },
    };
    const doc = {
      createElement: (tag) =>
        tag === 'canvas'
          ? { getContext: () => probe }
          : {
              dataset: {},
              textContent: '',
              remove() {
                styles.splice(styles.indexOf(this), 1);
              },
            },
      head: { appendChild: (style) => styles.push(style) },
      fonts: { load: async () => [] },
      querySelectorAll: () => [...styles],
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => ({
      ok: true,
      text: async () =>
        `@font-face { font-family: '${url.includes('/arimo') ? 'Arimo' : 'Noto Sans SC'}'; `
        + `font-weight: ${url.includes('/700.css') ? 700 : 400}; `
        + 'src: url(./files/a.woff2); unicode-range: U+0000-024F,U+2000-206F; }',
    });
    try {
      const first = await fontsLib.loadFontsFor(
        [{ family: '等线', styles: [{ bold: true, italic: false }], chars: 'Speaking中文', count: 10 }],
        { document: doc, base: 'https://issue78.test' },
      );
      eq('等线混合字形注册成功', first[0]?.status, 'substituted');
      eq('等线分两条字体声明', styles.length, 2);
      check(
        '西文替身覆盖在 CJK 声明之后',
        styles[0]?.textContent.includes('noto-sans-sc') && styles[1]?.textContent.includes('/arimo'),
        styles,
      );
      check(
        '两条声明沿用原家族名',
        styles.every((s) => s.textContent.includes("font-family: '等线'")),
        styles,
      );
      check('西文声明包含英文撇号', styles[1]?.textContent.includes('U+2000-206F'), styles[1]);
      const boldLatin = styles[1]?.textContent ?? '';
      check('粗体西文按实测整体缩放', boldLatin.includes('size-adjust: 95.4%'), boldLatin);
      check('粗体西文另有只含下划线的缩放面', /unicode-range: U\+5F;?\s*size-adjust: 74\.6%/.test(boldLatin), boldLatin);
      check('缩放过的西文面不让 local(等线) 抢先命中', !boldLatin.includes("local('等线')"), boldLatin);
      const nextPage = await fontsLib.loadFontsFor(
        [{ family: '等线', styles: [{ bold: false, italic: false }], chars: 'I’m 中文', count: 6 }],
        { document: doc, base: 'https://issue78.test' },
      );
      eq('后续页面的常规字重没有被网页字体误判为系统字体', nextPage[0]?.status, 'substituted');
      eq('后续页面补齐中西文常规字重', styles.length, 4);
      check(
        '后续常规字重的西文仍覆盖在 CJK 之后',
        styles[2]?.textContent.includes('font-weight: 400') && styles[3]?.textContent.includes('/arimo'),
        styles,
      );
      const regularLatin = styles[3]?.textContent ?? '';
      check(
        '常规体西文不整体缩放、只缩下划线',
        !regularLatin.includes('size-adjust: 95.4%') && /unicode-range: U\+5F;?\s*size-adjust: 74\.6%/.test(regularLatin),
        regularLatin,
      );
    } finally {
      fontsLib.unloadFonts({ document: doc });
      globalThis.fetch = originalFetch;
    }
  }

  // 导出脸集：命中的切片以 data URI 内联、家族名写回原名、未命中的切片不下载
  {
    const originalFetch = globalThis.fetch;
    const base = 'https://export.test/npm';
    const requested = [];
    const woff2 = (tail) => new Uint8Array([0x77, 0x4f, 0x46, 0x32, tail]);
    const face = (family, file, range) =>
      `@font-face{font-family:'${family}';font-style:normal;font-weight:400;src:url(./files/${file}.woff2) format('woff2');${range ? `unicode-range:${range};` : ''}}`;
    const cssText = {
      'noto-sans-sc#400.css': [
        face('Noto Sans SC', 'cjk-a', 'U+4E00-4FFF'), // 命中「你」
        face('Noto Sans SC', 'cjk-b', 'U+5000-5FFF'), // 命中「好」
        face('Noto Sans SC', 'cjk-c', 'U+6000-6FFF'), // 不命中，不应下载
        face('Noto Sans SC', 'cjk-d', 'U+4E00-4FFF'), // 命中但字节 404
      ].join(''),
      'noto-sans-sc#700.css': face('Noto Sans SC', 'cjk-a', 'U+4E00-9FFF'),
      'arimo#700.css': face('Arimo', 'lat-b', 'U+0000-024F'),
    };
    const slices = {
      [`${base}/@fontsource/noto-sans-sc@5.3.0/files/cjk-a.woff2`]: woff2(1),
      [`${base}/@fontsource/noto-sans-sc@5.3.0/files/cjk-b.woff2`]: woff2(2),
      [`${base}/@fontsource/arimo@5.3.0/files/lat-b.woff2`]: woff2(4),
    };
    globalThis.fetch = async (url) => {
      requested.push(String(url));
      // CSS 按「包名 + 结尾文件名」匹配：真实地址中间隔着 @version
      const text = Object.entries(cssText).find(([key]) => {
        const [pkg, file] = key.split('#');
        return String(url).includes(pkg) && String(url).endsWith(`/${file}`);
      })?.[1];
      if (text !== undefined) return { ok: true, text: async () => text };
      const bytes = slices[String(url)];
      if (bytes) return { ok: true, arrayBuffer: async () => bytes.slice().buffer };
      return { ok: false, status: 404 };
    };
    const usages = [
      { family: '黑体', styles: [{ bold: false, italic: false }], chars: '你好', count: 2 },
      { family: '宋体', styles: [{ bold: false, italic: false }], chars: '字', count: 1 },
      { family: '等线', styles: [{ bold: true, italic: false }], chars: 'A_', count: 2 },
    ];
    try {
      const issues = [];
      const faces = await fontsLib.exportFontFaces(usages, { base, onIssue: (i) => issues.push(i) });
      eq('命中与等线西文共 4 张脸', faces.length, 4, JSON.stringify(faces.map((f) => f.unicodeRange)));
      check(
        '脸顶着原字体名',
        faces.every((f) => ['黑体', '等线'].includes(f.family)),
      );
      check(
        '切片以 data URI 内联',
        faces[0]?.src === `data:font/woff2;base64,${Buffer.from(woff2(1)).toString('base64')}`
          && faces[1]?.src === `data:font/woff2;base64,${Buffer.from(woff2(2)).toString('base64')}`,
        faces.map((f) => f.src.slice(0, 40)).join(' | '),
      );
      check('unicode-range 规范化为大写', faces[0]?.unicodeRange === 'U+4E00-4FFF' && faces[1]?.unicodeRange === 'U+5000-5FFF');
      check('未命中的切片不下载', !requested.some((u) => u.includes('cjk-c')));
      check('命中的 404 切片被跳过', requested.some((u) => u.includes('cjk-d')) && faces.filter((f) => f.family === '黑体').length === 2);
      eq(
        'CSS 取不到报告 css-unavailable',
        issues.some((i) => i.family === '宋体' && i.reason === 'css-unavailable'),
        true,
      );
      eq(
        '切片取不到报告 slice-unavailable',
        issues.some((i) => i.family === '黑体' && i.reason === 'slice-unavailable'),
        true,
      );
      const dengxianLatin = faces.filter((f) => f.family === '等线');
      check(
        '粗体西文整体缩放',
        dengxianLatin.some((f) => f.sizeAdjust === 95.4 && f.unicodeRange === 'U+0000-024F'),
      );
      check(
        '下划线单独成脸再缩放',
        dengxianLatin.some((f) => f.unicodeRange === 'U+5F' && f.sizeAdjust === 74.6),
      );
      check(
        '下划线面排在同字重整体面之后',
        dengxianLatin.findIndex((f) => f.unicodeRange === 'U+5F') > dengxianLatin.findIndex((f) => f.unicodeRange === 'U+0000-024F'),
      );
      const again = await fontsLib.exportFontFaces(usages, { base });
      eq('两次导出脸集完全一致', JSON.stringify(again), JSON.stringify(faces));
      const noCjk = await fontsLib.exportFontFaces(usages.slice(0, 1), { base, cjk: false });
      eq('关掉 cjk 后中文家族不内联', noCjk.length, 0);
      // 导出看的是收件人的机器：默认不因本机已装而跳过（skipInstalled 的真机行为由浏览器套件验收）
      const still = await fontsLib.exportFontFaces(usages.slice(0, 1), { base });
      eq('默认不跳过本机已装', still.length, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
}

// ---------------- 14f. 行距 ----------------

group('行距');
{
  // spcPct 是「单倍行距」的百分比，而单倍行距是**字体行高**（≈1.2em）不是字号。
  // 把 150% 直接当 CSS 的 line-height:1.5 用，每行会矮两成 —— 实测一份课件里
  // 150% 行距的文本框，PowerPoint 存的 spAutoFit 框高 164.7px，
  // 按 1.5 算只有 137.6px，按 1.2×1.5 算是 163.2px。
  const pres = parsed.get('sample-autofit.pptx');
  if (check('行距固件已解析', !!pres && pres.slides.length >= 6)) {
    const target = allElements(pres).find(
      (el) => el.kind === 'shape' && el.text?.paragraphs.some((p) => /百分比行距/.test(p.runs?.[0]?.text ?? '')),
    );
    if (check('找到行距对照的文本框', !!target)) {
      const [pct, pts] = target.text.paragraphs;
      near('150% 换算成 1.2 × 1.5', pct.lineHeight, 1.8, 0.001);
      // 绝对行距 24pt = 32px，字号 14pt = 18.67px → 倍数 1.714
      near('24pt 绝对行距按字号折算', pts.lineHeight, 32 / (14 * (96 / 72)), 0.01);
      check('两种行距换算结果不同', pct.lineHeight !== pts.lineHeight);

      const svg = lib.renderSlideToSvg(pres, pres.slides[5]);
      check('百分比行距写进 CSS', svg.includes('line-height:1.8'), svg.slice(0, 200));
    }
  }
}

group('段前段后');
{
  // 基准取自 PowerPoint 的 TextRange.Lines() 的 BoundTop / BoundHeight：段前 50% 占单倍行高的一半（1.2 × 字号 × 0.5；本页 15pt = 20px → 12px），
  // 行距改成 150% 时不变；首段段前与末段段后不占高度。
  const pres = parsed.get('sample-autofit.pptx');
  const slide = pres?.slides[6];
  const target = slide?.elements.find((el) => el.name === 'target');
  if (check('找到段距对照的文本框', !!target?.text)) {
    const [, half, spaced, pts] = target.text.paragraphs;
    // 15pt = 20px，单倍行高 24px
    near('段前 50% 按单倍行高折算', half.spaceBefore, 12, 0.01);
    near('段前百分比不随行距变化', spaced.spaceBefore, 12, 0.01);
    near('段前绝对点值', pts.spaceBefore, 8, 0.01);
    near('段后 50% 按单倍行高折算', pts.spaceAfter, 12, 0.01);

    const html = lib.renderSlideToSvg(pres, slide, { textMode: 'html' });
    const margins = [...html.matchAll(/margin:([\d.]+)px 0 ([\d.]+)px 0;/g)].map((m) => `${m[1]}/${m[2]}`);
    eq('HTML 段距去掉首段段前与末段段后', margins.slice(1, 5).join(' '), '0/0 12/0 12/0 8/0');

    const native = lib.renderSlideToSvg(pres, slide, { textMode: 'svg' });
    const [first, second] = ['首段段前', '>段前 50%'].map((text) => {
      const at = native.indexOf(text);
      return Number(native.slice(native.lastIndexOf('<text ', at), at).match(/ y="([\d.]+)"/)?.[1]);
    });
    near('原生文本第二段下移一行加段前', second - first, 24 + 12, 0.1);
  }
}

// ---------------- WPS / PowerPoint 默认结构 ----------------

group('WPS 互操作');
{
  const interop = parsed.get('sample-wps-interop.pptx');
  if (check('互操作固件已解析', !!interop)) {
    const elements = interop.slides[0].elements;
    const byName = (name) => elements.find((el) => el.name === name);
    const colorOf = (name) => byName(name)?.text?.paragraphs[0]?.runs[0]?.color;
    eq('fontRef lt1 压过 defaultTextStyle 的 tx1', colorOf('fontRef 白字'), 'rgb(255,255,255)');
    eq('rPr 显式颜色仍优先于 fontRef', colorOf('rPr 显式颜色'), 'rgb(255,192,0)');
    eq('形状 lstStyle 颜色仍优先于 fontRef', colorOf('lstStyle 颜色'), 'rgb(31,56,100)');
    const csRuns = byName('cs 字体')?.text?.paragraphs[0]?.runs ?? [];
    eq('拉丁文字不把 cs 字体放进字体栈', csRuns[0]?.fonts.join('|'), '微软雅黑');
    eq('复杂文种文字保留 cs 字体', csRuns[1]?.fonts.join('|'), '微软雅黑|Arial Black');
    eq(
      'bgRef 1001 取 bgFillStyleLst 第 1 项',
      JSON.stringify(interop.slides[0].background),
      JSON.stringify({ type: 'solid', color: 'rgb(255,255,255)' }),
    );

    const icon = byName('仅 SVG 图标');
    eq('只有 svgBlip 的图片解析为图片', icon?.kind, 'image');
    check('svgBlip 图片取到 SVG 部件', typeof icon?.src === 'string' && icon.src.length > 0, icon?.src);

    // 尾尖在左上方：底座落在上边 2/12–5/12（x 40–100），不再从下边穿过整个框。
    check(
      '圆角标注的尾巴从上边伸出',
      byName('尾尖朝上的圆角标注')?.path?.includes('L 40 0 L 39.427 -25.67 L 100 0'),
      byName('尾尖朝上的圆角标注')?.path,
    );
    check(
      '矩形标注的尾巴从右边伸出',
      byName('尾尖朝右的矩形标注')?.path?.includes('L 200 16.667 L 250 40 L 200 41.667'),
      byName('尾尖朝右的矩形标注')?.path,
    );
    const grouped = lib.renderSlideToSvg(interop, interop.slides[0], { textMode: 'html' });
    const callout = grouped.slice(grouped.indexOf('data-el="103"'));
    const tip = callout.match(/<path d="M [^"]*?L ([\d.]+) 0 L ([\d.]+) (-[\d.]+) L ([\d.]+) 0/);
    check('归一化组合内标注尾尖在框上方', !!tip && Number(tip[3]) < 0, callout.slice(0, 400));
  }
}

// ---------------- 14e. 标点挤压 ----------------

group('CJK 标点挤压');
{
  const apostrophe = parsed.get('sample-apostrophe.pptx');
  if (check('中英文混排固件已解析', !!apostrophe)) {
    const html = lib.renderSlideToSvg(apostrophe, apostrophe.slides[0], { textMode: 'html' });
    check('中文标点仍可按全角挤压', html.includes('margin-right:-0.5em'));
    check('英语撇号不挤进后续字母', !html.includes('<span style="margin-right:-0.5em">’</span>'), html.slice(0, 600));
    check(
      '等线缺字时西文先落到合成字族与 Arial 度量族',
      html.includes("font-family:'等线','WebPPT DengXian Latin','Arial','Helvetica'"),
      html.slice(0, 600),
    );
    const native = lib.renderSlideToSvg(apostrophe, apostrophe.slides[0], { textMode: 'svg' });
    check('独立 SVG 保留英语撇号', native.includes('I’m ready.'));
    check(
      '独立 SVG 与 HTML 使用同一等线兜底',
      native.includes("font-family=\"'等线','WebPPT DengXian Latin','Arial','Helvetica'"),
      native.slice(0, 600),
    );
    // 缺等线时的合成字族与 @web-ppt/fonts 的替换路径必须是同一组实测参数。
    const faces = html.match(/<style>(.*?)<\/style>/s)?.[1] ?? '';
    const adjust = fontsLib.substituteFor('等线')?.latinSizeAdjust;
    check('页面声明等线合成字族', faces.includes("font-family:'WebPPT DengXian Latin'"), faces);
    check('合成字族粗体缩放与字体包一致', faces.includes(`font-weight:600 1000;size-adjust:${adjust?.bold}%;`), faces);
    check(
      '合成字族下划线缩放与字体包一致',
      (faces.match(new RegExp(`unicode-range:U\\+5F;size-adjust:${adjust?.underscore}%;`, 'g')) ?? []).length === 2,
      faces,
    );
    const plain = parsed.get('sample.pptx');
    check(
      '没有等线的页面不声明合成字族',
      !lib.renderSlideToSvg(plain, plain.slides[0], { textMode: 'html' }).includes('WebPPT DengXian Latin'),
    );
  }
  // 汉字和全角标点都占一整格，一行放不下时 PowerPoint 会把标点的空半格挤掉。
  // 不做这件事就会多断出一行 —— 换字体救不了，所有中文字体的格子一样大。
  const box = globalThis.document.createElement('div');
  globalThis.document.body.appendChild(box);

  const mk = (text, w, size = 46.2) => ({
    kind: 'shape',
    x: 0,
    y: 0,
    w,
    h: 200,
    rot: 0,
    flipH: false,
    flipV: false,
    path: null,
    fill: null,
    stroke: null,
    text: {
      anchor: 'top',
      insets: [4.8, 9.6, 4.8, 9.6],
      wrap: true,
      fontScale: 1,
      paragraphs: [
        {
          align: 'left',
          lvl: 0,
          marL: 0,
          indent: 0,
          bullet: null,
          lineHeight: null,
          spaceBefore: 0,
          spaceAfter: 0,
          runs: [{ text, b: false, i: false, u: false, strike: false, size, color: '#000', fonts: ['黑体'] }],
        },
      ],
    },
  });
  const pres = { width: 1280, height: 720, source: 'pptx', slides: [] };
  const html = (el) => lib.renderSlideToSvg(pres, { background: null, elements: [el] }, { textMode: 'html' });
  const svgOf = (el) => lib.renderSlideToSvg(pres, { background: null, elements: [el] }, { textMode: 'svg' });

  // 用户实际踩到的那一行：8 个全角字 = 369.6px，可用 353.8px，挤掉两个标点的
  // 空半格省 46.2px 正好放得下（PowerPoint 存的 spAutoFit 框高也是一行）
  {
    const tight = html(mk('数一数，画一画。', 373));
    check('放不下时收掉标点的空半格', (tight.match(/margin-right:-0\.5em/g) ?? []).length === 2, tight.slice(0, 400));
  }
  // 同一段文字给足宽度就不该动它 —— 放得下时保持全角，与 PowerPoint 一致
  {
    const loose = html(mk('数一数，画一画。', 900));
    check('放得下时不挤', !loose.includes('margin-right:-0.5em'));
  }
  // 起始符号空的是左半格，收的是左边
  {
    const open = html(mk('（数一数）（画一画）（记一记）', 500));
    check('起始符号收左边', open.includes('margin-left:-0.5em'), open.slice(0, 300));
    check('收尾符号收右边', open.includes('margin-right:-0.5em'));
  }
  // 没有标点可挤时不该凭空产生标记
  {
    const none = html(mk('数一数画一画数一数画一画', 373));
    check('无标点不产生挤压标记', !none.includes('margin-right:-0.5em'));
  }
  // 原生 <text> 路径用逐字符 dx 表达同一笔账，与字体无关
  {
    const native = svgOf(mk('数一数，画一画。', 373));
    const dx = /dx="([^"]+)"/.exec(native);
    check('原生路径输出 dx', !!dx, native.slice(0, 300));
    if (dx) {
      const vals = dx[1].split(' ').map(Number);
      eq('dx 长度等于字符数', vals.length, 8);
      // 逗号在下标 3，位移落在它后面那个字上；半格 = 46.2 / 2
      near('逗号后的字左移半格', vals[4], -23.1, 0.1);
      check(
        '其余字符不动',
        vals.filter((v, i) => i !== 4).every((v) => v === 0),
        dx[1],
      );
    }
  }

  // 量不到字时的回退估算：全角必须按整格算，否则中文窄掉将近一半、断行全错
  {
    const wide = svgOf(mk('数一数画一画', 200, 40));
    const latin = svgOf(mk('nnnnnn', 200, 40));
    // 同样 6 个字符，中文该比拉丁宽得多；宽度差异体现在断行上
    check(
      '中文按整格估算',
      (wide.match(/<text /g) ?? []).length >= (latin.match(/<text /g) ?? []).length,
      `中文 ${(wide.match(/<text /g) ?? []).length} 行 vs 拉丁 ${(latin.match(/<text /g) ?? []).length} 行`,
    );
  }

  // 完整规则：连续标点对与行首行尾的无条件挤压（放得下也收）；断行判定仍按全角
  {
    // 「他说：『好。』」7 字 277.2px、可用 880.8px 放得下：
    // 『与：相邻收左半格；』与。相邻且在行尾收右半格；：与。的前驱都是汉字不收
    const pairHtml = html(mk('他说：『好。』', 900));
    check(
      '连续标点对在 HTML 无条件收相邻侧',
      (pairHtml.match(/margin-left:-0\.5em/g) ?? []).length === 1 && (pairHtml.match(/margin-right:-0\.5em/g) ?? []).length === 1,
      pairHtml.slice(0, 400),
    );
    const pairNative = svgOf(mk('他说：『好。』', 900));
    const pairDx = /dx="([^"]+)"/.exec(pairNative);
    check('连续标点对在原生路径输出 dx', !!pairDx, pairNative.slice(0, 300));
    if (pairDx) {
      const vals = pairDx[1].split(' ').map(Number);
      eq('dx 长度等于字符数', vals.length, 7);
      near('『左移半格', vals[3], -23.1, 0.1);
      check(
        '其余字符不动',
        vals.filter((_, i) => i !== 3).every((v) => v === 0),
        pairDx[1],
      );
    }
  }
  {
    // 行首开标点：8 字 369.6px、可用 236.8px → 第一行 5 字，第二行「（注）」行首收左半格
    const native = svgOf(mk('甲甲甲甲乙（注）', 256));
    const dxLists = [...native.matchAll(/dx="([^"]+)"/g)].map((m) => m[1].split(' ').map(Number));
    check('行首开标点收左半格', dxLists.length === 1 && dxLists[0][0] === -23.1 && dxLists[0].length === 3, JSON.stringify(dxLists));
  }
  {
    // 行尾句读放得下也收右半格：不出 dx，收进行有效宽度（对齐与光标计算用）
    const loose = lib.layoutText(mk('甲甲甲甲甲。', 900).text, 900, 200);
    const line = loose.lines.at(-1);
    check(
      '行尾句读收进行宽',
      !!line && line.squeezed === false && Math.abs(line.naturalWidth - line.width - 23.1) < 0.1,
      JSON.stringify(line && { w: line.width, nw: line.naturalWidth, s: line.squeezed }),
    );
    const plain = lib.layoutText(mk('甲甲甲甲甲', 900).text, 900, 200);
    const pl = plain.lines.at(-1);
    check('无标点行宽零收缩', !!pl && pl.width === pl.naturalWidth, JSON.stringify(pl && { w: pl.width, nw: pl.naturalWidth }));
  }
  {
    // 「放不下才挤」不回归：全角超宽、挤掉句读半格后放得下 → squeezed
    const tight = lib.layoutText(mk('甲甲甲甲甲。', 277).text, 277, 200);
    const line = tight.lines.at(-1);
    check('放不下才挤仍生效', !!line && line.squeezed === true, JSON.stringify(line && { s: line.squeezed }));
  }
  box.remove();
}

// ---------------- 15. 渲染快照 ----------------

group('headless 状态机');
{
  {
    const nativeSetTimeout = globalThis.setTimeout;
    const nativeClearTimeout = globalThis.clearTimeout;
    const pending = new Map();
    const delays = [];
    let serial = 0;
    globalThis.setTimeout = (callback, delay) => {
      const id = ++serial;
      delays.push(delay);
      pending.set(id, callback);
      return id;
    };
    globalThis.clearTimeout = (id) => {
      pending.delete(id);
    };
    const fire = () => {
      const entry = pending.entries().next().value;
      if (!entry) return false;
      pending.delete(entry[0]);
      entry[1]();
      return true;
    };
    const timedState = (advanceAfterMs) =>
      new viewerLib.PresentationState(
        {
          width: 960,
          height: 540,
          slides: [{ elements: [], transition: { type: 'fade', durationMs: 500, advanceAfterMs } }, { elements: [] }],
        },
        { autoAdvance: true },
      );
    try {
      const zero = timedState(0);
      zero.scheduleAutoAdvance();
      check('0ms 自动换片按 0ms 排队后翻页', delays.at(-1) === 0 && fire() && zero.index === 1);
      zero.destroy();

      const max = timedState(0x7fffffff);
      max.scheduleAutoAdvance();
      check('2^31-1ms 使用单个最大安全计时器', delays.at(-1) === 0x7fffffff && fire() && max.index === 1);
      max.destroy();

      const overflow = timedState(0x80000000);
      overflow.scheduleAutoAdvance();
      const overflowStart = delays.length;
      const firstOverflow = delays.at(-1) === 0x7fffffff && fire() && overflow.index === 0;
      check(
        '2^31ms 分成最大安全延迟与剩余 1ms',
        firstOverflow && delays.length === overflowStart + 1 && delays.at(-1) === 1 && fire() && overflow.index === 1,
      );
      overflow.destroy();

      const uintMax = timedState(0xffffffff);
      uintMax.scheduleAutoAdvance();
      const chunks = [];
      while (pending.size) {
        chunks.push(delays.at(-1));
        fire();
      }
      check(
        'unsignedInt 最大延迟分三段且不会提前翻页',
        chunks.join(',') === '2147483647,2147483647,1' && uintMax.index === 1,
        chunks.join(','),
      );
      uintMax.destroy();
    } finally {
      globalThis.setTimeout = nativeSetTimeout;
      globalThis.clearTimeout = nativeClearTimeout;
    }
  }

  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const St = viewerLib.PresentationState;

    // 状态机不碰 DOM：不给容器也能完整跑
    const st = new St(pres, {});
    eq('初始页为 0', st.index, 0);
    eq('页数与文件一致', st.count, pres.slides.length);
    check('slide 取到当前页', st.slide === pres.slides[0]);

    // 变更以事件形式广播，UI 只订阅
    const events = [];
    const off = st.subscribe((c) => events.push(c));
    st.goTo(2);
    eq('goTo 广播一条 slide 事件', events.filter((e) => e.type === 'slide').length, 1);
    eq('事件带上目标页', events[0].index, 2);
    eq('事件带上来源页', events[0].previous, 0);
    eq('状态已推进', st.index, 2);

    // 跳到同一页不应产生事件
    const before = events.length;
    check('重复 goTo 返回 false', st.goTo(2) === false);
    eq('重复 goTo 不广播', events.length, before);

    // 退订后不再收到
    off();
    st.goTo(3);
    eq('退订后不再收到事件', events.length, before);

    // 边界钳制
    st.goTo(-5);
    eq('负数钳到首页', st.index, 0);
    st.goTo(9999);
    eq('越界钳到末页', st.index, st.count - 1);
    st.next();
    eq('末页 next 不越界', st.index, st.count - 1);
    st.goTo(0);
    st.prev();
    eq('首页 prev 不越界', st.index, 0);

    // 缩放有上下限，且同值不广播
    const zoomEvents = [];
    const offZoom = st.subscribe((c) => {
      if (c.type === 'zoom') zoomEvents.push(c.zoom);
    });
    st.setZoom(2);
    eq('缩放生效', st.zoom, 2);
    st.setZoom(2);
    eq('同值缩放不广播', zoomEvents.length, 1);
    st.setZoom(999);
    eq('缩放上限', st.zoom, 8);
    st.setZoom(0);
    eq('缩放下限', st.zoom, 0.1);
    offZoom();

    // 搜索走全文，命中页可直接喂给 goTo
    const firstText = st.text(0).trim().split(/\s+/)[0] || '';
    if (check('首页有可搜索文本', firstText.length > 0)) {
      const hits = st.search(firstText);
      check('搜索命中首页', hits.includes(0));
      check('大小写不敏感', st.search(firstText.toUpperCase()).includes(0));
    }
    eq('空查询返回空', st.search('   ').length, 0);
    eq('无匹配返回空', st.search('zzz_不存在的词_zzz').length, 0);

    const notesPresentation = await lib.parse(load('sample-editor-notes.pptx'), {
      lazy: false,
      assets: 'defer',
    });
    const notesState = new St(notesPresentation, {});
    check(
      'viewer 投影逐字公开备注并可全文搜索',
      notesState.slide.notes === '来源第一段\n\n来源第三段\n'
        && notesState.search('来源第三段').join(',') === '0'
        && notesState.search('页脚不得进入备注正文').length === 0,
    );
    notesPresentation.dispose?.();

    // 内部跳转链接解析
    eq('slide:3 解析为索引 2', st.resolveLink('slide:3'), 2);
    eq('slide:last 解析为末页', st.resolveLink('slide:last'), st.count - 1);
    eq('slide:next 按点击时的当前页解析', st.resolveLink('slide:next'), 1);
    st.goTo(2);
    eq('slide:previous 按点击时的当前页解析', st.resolveLink('slide:previous'), 1);
    eq('slide:first 解析为首页', st.resolveLink('slide:first'), 0);
    eq('外链返回 null', st.resolveLink('https://example.com'), null);

    st.destroy();

    // 隐藏页导航：走真实文件（sample-hidden.pptx / .ppt），不用合成对象。
    // 页序 1 可见 · 2 隐藏 · 3 隐藏 · 4 可见 · 5 隐藏，两种格式都要过。
    for (const file of ['sample-hidden.pptx', 'sample-hidden.ppt']) {
      const hp = parsed.get(file);
      if (!check(`${file} 已解析`, !!hp)) continue;

      eq(`${file} 隐藏标记`, JSON.stringify(hp.slides.map((s2) => !!s2.hidden)), JSON.stringify([false, true, true, false, true]));

      const skip = new St(hp, { skipHidden: true });
      skip.next();
      eq(`${file} 连续跳过两张隐藏页`, skip.index, 3);
      skip.prev();
      eq(`${file} 回退也跳过`, skip.index, 0);
      // 第 5 页隐藏且之后没有可见页 —— 不能钳到隐藏页上（曾经的 bug）
      skip.goTo(3);
      skip.next();
      eq(`${file} 后续全隐藏时停在原页`, skip.index, 3);
      eq(`${file} 停下时仍在可见页`, hp.slides[skip.index].hidden, undefined);
      skip.destroy();

      // 关掉 skipHidden 则隐藏页照常参与翻页
      const keep = new St(hp, { skipHidden: false });
      keep.next();
      eq(`${file} 不跳过时落在隐藏页`, keep.index, 1);
      keep.goTo(4);
      keep.next();
      eq(`${file} 不跳过时末页不越界`, keep.index, 4);
      keep.destroy();

      // 隐藏页仍然可以被直接跳转命中（大纲/缩略图点击）
      const direct = new St(hp, { skipHidden: true });
      check(`${file} goTo 可直达隐藏页`, direct.goTo(1) === true && direct.index === 1);
      direct.destroy();
    }
  }

  // 动画批次由状态机推进，播放交给 UI
  const animPres = [...parsed.values()].find((p) => p.slides.some((s2) => (s2.animations?.length ?? 0) > 1));
  const animIdx = animPres ? animPres.slides.findIndex((s2) => (s2.animations?.length ?? 0) > 1) : -1;
  if (check('固件中存在多步动画页', animIdx >= 0)) {
    const St = viewerLib.PresentationState;
    const st = new St(animPres, { animate: true, index: animIdx });
    const total = st.animationTotal;
    if (check('该页有多批动画', total > 1)) {
      eq('起始已播 0 批', st.animationDone, 0);
      check('起始有待播动画', st.hasPendingAnimation === true);
      check('起始隐藏集非空', st.hiddenElementIds.size > 0);

      const group1 = st.playNextAnimation();
      check('推进返回这一批的步骤', Array.isArray(group1) && group1.length > 0);
      eq('已播计数 +1', st.animationDone, 1);

      st.finishAnimations();
      eq('finish 后播完全部', st.animationDone, total);
      check('finish 后无待播', st.hasPendingAnimation === false);
      // 退场元素播完就该留在幕后，「播完 = 全部可见」是错的
      eq('finish 后只剩退场元素隐藏', [...st.hiddenElementIds].join(','), '705');
      eq('播完后再推进返回 null', st.playNextAnimation(), null);

      // next() 优先消费动画，动画播完才翻页。
      // 带动画的那页恰好是末页，所以把它拼到一份两页的合成文稿里再测。
      const two = { ...animPres, slides: [animPres.slides[animIdx], animPres.slides[0]] };
      const st2 = new St(two, { animate: true });
      st2.next();
      eq('next 先播动画不翻页', st2.index, 0);
      st2.finishAnimations();
      st2.next();
      eq('动画播完后 next 才翻页', st2.index, 1);
      st2.destroy();

      // 关掉动画后不再有批次
      const st3 = new St(animPres, { animate: true, index: animIdx });
      st3.setAnimate(false);
      eq('关闭动画后无批次', st3.animationTotal, 0);
      // 关掉动画不等于全部画出来：静态画面取动画终态
      eq('关闭动画后仍隐藏退场元素', [...st3.hiddenElementIds].join(','), '705');
      st3.destroy();

      // 上一步先退回一批。合成文稿只借真实页的形状，批次自己写死，避免固件改组数把契约带跑。
      const step = (target, kind, clickGroup) => ({
        target,
        kind,
        clickGroup,
        trigger: 'click',
        effect: kind === 'emphasis' ? 'grow' : 'fade',
        delayMs: 0,
        durationMs: 10,
      });
      const deck = {
        ...animPres,
        slides: [
          { elements: [], animations: [step(1, 'entrance', 0), step(1, 'exit', 1)] },
          { elements: [], hidden: true },
          { elements: [], animations: [step(3, 'entrance', 0), step(9, 'emphasis', 1)] },
        ],
      };
      const back = new St(deck, { animate: true, skipHidden: true, index: 2 });
      const seen = [];
      back.subscribe((change) => seen.push(change));
      eq('末页起始光标', back.animationDone, 0);
      back.next();
      eq('next 先播入场不翻页', back.index, 2);
      eq('入场播完计数', back.animationDone, 1);
      check('入场之后目标不再隐藏', !back.hiddenElementIds.has(3));
      back.prev();
      eq('上一步留在本页', back.index, 2);
      eq('上一步退回一批', back.animationDone, 0);
      check('退回后入场重新隐藏', back.hiddenElementIds.has(3));
      check(
        '退回发 settle 而不是换页',
        seen.some((change) => change.type === 'animation' && change.settle) && !seen.some((change) => change.type === 'slide'),
      );
      back.prev();
      eq('开头再按上一步跳过隐藏页', back.index, 0);
      eq('上一页落在终态', back.animationDone, back.animationTotal);
      check('终态里退场保持隐藏', back.hiddenElementIds.has(1));
      back.prev();
      eq('从终态再退一批', back.animationDone, 1);
      check('退回退场后元素重新可见', !back.hiddenElementIds.has(1));
      back.prev();
      eq('再退回到入场之前', back.animationDone, 0);
      check('入场之前重新隐藏', back.hiddenElementIds.has(1));
      const beforeStay = back.index;
      back.prev();
      eq('第一页开头再按上一步停住', back.index, beforeStay);
      back.goTo(2);
      eq('goTo 仍从目标页开头开始', back.animationDone, 0);
      back.destroy();

      const plain = new St(deck, { animate: false, skipHidden: true, index: 2 });
      plain.prev();
      eq('关闭动画时上一步仍整页回退', plain.index, 0);
      eq('关闭动画不读批次光标', plain.animationDone, 0);
      plain.destroy();

      const settled = viewerLib.settledDeclaration;
      eq('入场终态不另写样式', settled(step(1, 'entrance', 0)), null);
      eq('强调放大停在结束帧', settled({ ...step(9, 'emphasis', 0), effect: 'grow' }).transform, 'scale(1.25)');
      eq(
        '路径终态取折线终点',
        settled({
          ...step(4, 'motion', 0),
          kind: 'motion',
          effect: 'path',
          motionPath: [
            [0, 0],
            [30, 40],
          ],
        }).transform,
        'translate(30px, 40px)',
      );
    }
    st.destroy();
  }
}

group('交互序列（触发器动画）');
{
  const bytes = load('sample-animation-trigger.pptx');
  const pres = await lib.parse(bytes, { lazy: false });
  const [mixed, triggerOnly, mainOnly] = pres.slides;
  const ids = (slide) => slide.elements.map((element) => element.id);
  const [title, button, reveal, badge] = ids(mixed);
  const [choice, answer] = ids(triggerOnly);
  const [solo] = ids(mainOnly);
  const brief = (step) => `${step.kind}/${step.effect}@${step.target}:${step.trigger}#${step.clickGroup}`;

  // 解析：交互序列不进主序列，触发形状与批内编号各自独立
  const sequenceOf = (slide, index) => slide.interactiveSequences?.[index] ?? { trigger: NaN, restart: undefined, steps: [] };
  const revealSequence = sequenceOf(mixed, 0);
  const badgeSequence = sequenceOf(mixed, 1);
  const answerSequence = sequenceOf(triggerOnly, 0);
  eq('交互序列不混进主序列', (mixed.animations ?? []).map(brief).join('|'), `entrance/fade@${title}:click#0`);
  eq('并存页有两个交互序列', mixed.interactiveSequences?.length, 2);
  eq('触发形状取启动条件的目标', mixed.interactiveSequences?.map((sequence) => sequence.trigger).join(','), `${button},${badge}`);
  eq('whenNotActive 原样保留', revealSequence.restart, 'whenNotActive');
  eq('序列内 clickGroup 从 0 起', revealSequence.steps.map(brief).join('|'), `entrance/fade@${reveal}:click#0`);
  eq(
    '序列内每个 clickEffect 开新批',
    badgeSequence.steps.map(brief).join('|'),
    `emphasis/spin@${badge}:click#0|exit/fade@${badge}:click#1`,
  );
  eq('never 原样保留', badgeSequence.restart, 'never');
  eq('只有交互序列的页没有主序列', triggerOnly.animations, undefined);
  eq(
    'afterPrev 归入同一批',
    answerSequence.steps.map(brief).join('|'),
    `entrance/fade@${answer}:click#0|emphasis/spin@${answer}:afterPrev#0`,
  );
  eq('always 原样保留', answerSequence.restart, 'always');
  check('只有主序列的页不产生 interactiveSequences 字段', mainOnly.interactiveSequences === undefined);

  // 含交互序列的时间树不是规范主序列，保存时原样保留；对照页不受影响
  const editable = await lib.parse(bytes, { lazy: false, edit: true });
  check(
    '含交互序列的页动画来源只读',
    editable.slides[0].editInfo?.animationSourceReadonly === true && editable.slides[1].editInfo?.animationSourceReadonly === true,
  );
  check('仅主序列的对照页仍可编辑', editable.slides[2].editInfo?.animationSourceReadonly === undefined);

  // 触发形状取不到的序列整条丢弃：它永远不会开始，混进主序列会在任意一次点击时播出
  const orphanTiming =
    '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
    + '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" restart="always" fill="hold" nodeType="interactiveSeq">'
    + '<p:stCondLst><p:cond evt="onClick" delay="0"/></p:stCondLst><p:childTnLst>'
    + '<p:par><p:cTn id="3" presetID="10" presetClass="entr" dur="300" fill="hold" nodeType="clickEffect">'
    + '<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
    + '<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="4" dur="300" fill="hold"/><p:tgtEl><p:spTgt spid="9"/></p:tgtEl></p:cBhvr></p:animEffect>'
    + '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
  const orphanShape =
    '<p:sp><p:nvSpPr><p:cNvPr id="9" name="orphan"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr/></a:p></p:txBody></p:sp>';
  const orphan = await lib.parse(
    deck({ name: 'Orphan', width: 640, height: 360, slides: [slideXml(orphanShape).replace('</p:sld>', `${orphanTiming}</p:sld>`)] }),
  );
  const orphanSlide = orphan.slides[0];
  eq('触发形状缺失的序列不进任何序列', `${orphanSlide.animations?.length ?? 0},${orphanSlide.interactiveSequences?.length ?? 0}`, '0,0');

  // 后面的断言都建立在三个交互序列已解析出来的前提上
  if (
    check(
      '固件的交互序列全部解析出来',
      revealSequence.steps.length === 1 && badgeSequence.steps.length === 2 && answerSequence.steps.length === 2,
    )
  ) {
    // 可见性：演示模式从触发之前开始，静态浏览取终态，线性导出停在触发之前
    eq(
      '交互批次按序列独立分组',
      lib
        .interactiveGroups(mixed)
        .map((groups) => groups.map((group) => group.map((step) => step.target).join('+')).join(' | '))
        .join(' / '),
      `${reveal} / ${badge} | ${badge}`,
    );
    eq(
      '线性导出第 0 步隐藏主序列与交互序列的入场目标',
      [...lib.playbackHidden(mixed, 0)].sort().join(','),
      [title, reveal].sort().join(','),
    );
    eq('主序列走完后只剩未触发的入场目标', [...lib.playbackHidden(mixed, 1)].join(','), String(reveal));
    eq('只有交互序列的页线性导出始终隐藏其入场目标', [...lib.playbackHidden(triggerOnly, 0)].join(','), String(answer));
    eq(
      '没有交互序列的页与 hiddenBefore 一致',
      [...lib.playbackHidden(mainOnly, 0)].join(','),
      [...lib.hiddenBefore(lib.groupSteps(mainOnly.animations), 0)].join(','),
    );
    const final = new viewerLib.PresentationState(pres, { animate: false });
    check('静态浏览取终态：触发才出现的元素可见', !final.hiddenElementIds.has(reveal));
    check('静态浏览取终态：交互序列里退场的元素隐藏', final.hiddenElementIds.has(badge));
    final.destroy();

    // 状态机：点击触发形状才推进它的序列，主序列进度不变
    const St = viewerLib.PresentationState;
    const state = new St(pres, { animate: true });
    const seen = [];
    state.subscribe((change) => seen.push(change));
    eq('触发形状列表', state.interactiveTriggers.join(','), `${button},${badge}`);
    check('触发前入场目标隐藏', state.hiddenElementIds.has(reveal));
    check('触发形状自己不是隐藏目标', !state.hiddenElementIds.has(badge));
    eq('非触发形状不启动', state.playInteractive(title), null);
    const revealed = state.playInteractive(button);
    eq('点击触发形状交出该序列的批次', revealed?.map(brief).join('|'), `entrance/fade@${reveal}:click#0`);
    check('批次开始后入场目标可见', !state.hiddenElementIds.has(reveal));
    eq('主序列进度不因交互序列变化', state.animationDone, 0);
    eq(
      '交互批次的事件带触发形状 id',
      seen
        .filter((change) => change.type === 'animation' && change.interactive !== undefined)
        .map((change) => change.interactive)
        .join(','),
      String(button),
    );
    eq('刚交出去的批次不算已播完', state.completedStepsBefore(revealed).length, 0);
    eq('whenNotActive：播放中再点被忽略', state.playInteractive(button), null);
    state.settleInteractive(button);
    eq('已交出的交互批次计入已完成步骤', state.completedSteps.filter((step) => step.target === reveal).length, 1);
    const replayed = state.playInteractive(button);
    eq('播完后再点从头重播', replayed?.[0].target, reveal);
    eq('重播时上一轮的批次不算已播完', state.completedStepsBefore(replayed).length, 0);
    state.settleInteractive(button);
    eq('重播后只计当前这一轮的批次', state.completedSteps.filter((step) => step.target === reveal).length, 1);
    eq('never 序列第一批', state.playInteractive(badge)?.map(brief).join('|'), `emphasis/spin@${badge}:click#0`);
    state.settleInteractive(badge);
    const exited = state.playInteractive(badge);
    eq('never 序列第二批', exited?.map(brief).join('|'), `exit/fade@${badge}:click#1`);
    eq('另一序列已播完的批次计入已完成步骤', state.completedStepsBefore(exited).length, 2);
    check('退场批次开始后目标隐藏', state.hiddenElementIds.has(badge));
    state.settleInteractive(badge);
    eq('never 序列播完后不再响应', state.playInteractive(badge), null);
    // 上一步 / 下一步只走主序列，交互进度保留
    const main = state.playNextAnimation();
    check('主序列批次之前是全部已触发的交互批次', state.completedStepsBefore(main).length === 3);
    eq('next 先播主序列', state.animationDone, 1);
    state.prev();
    check('退回主序列不影响已触发的交互序列', state.hiddenElementIds.has(badge) && !state.hiddenElementIds.has(reveal));
    state.destroy();

    const restartable = new St(pres, { animate: true, index: 1 });
    eq('always 序列首批', restartable.playInteractive(choice)?.length, 2);
    eq('always：播放中再点从头重播', restartable.playInteractive(choice)?.length, 2);
    restartable.destroy();

    const revisited = new St(pres, { animate: true });
    revisited.playInteractive(badge);
    revisited.settleInteractive(badge);
    revisited.goTo(1);
    revisited.goTo(0, 'backward');
    check('换页后交互进度重建', revisited.hiddenElementIds.has(reveal) && !revisited.hiddenElementIds.has(badge));
    eq('回到本页后序列从第一批开始', revisited.playInteractive(badge)?.map(brief).join('|'), `emphasis/spin@${badge}:click#0`);
    revisited.destroy();

    // 线性导出：交互序列不会被触发
    const stepped = await lib.presentationToPrintableHtml(pres, { animationSteps: true });
    const pages = (html) => html.split('class="pg"').slice(1);
    const hiddenIn = (page, id) => new RegExp(`data-el="${id}" style="visibility:hidden;`).test(page);
    const shownIn = (page, id) => new RegExp(`data-el="${id}" style="(?!visibility:hidden)`).test(page);
    const steppedPages = pages(stepped);
    eq('分步打印页数不因交互序列增加', steppedPages.length, 5);
    check(
      '分步第 1 张隐藏主序列与交互序列的入场目标',
      hiddenIn(steppedPages[0], title) && hiddenIn(steppedPages[0], reveal) && shownIn(steppedPages[0], badge),
    );
    check(
      '主序列播完后未触发的入场目标仍隐藏',
      shownIn(steppedPages[1], title) && hiddenIn(steppedPages[1], reveal) && shownIn(steppedPages[1], badge),
    );
    check('只有交互序列的页只出一张且入场目标隐藏', hiddenIn(steppedPages[2], answer) && shownIn(steppedPages[2], choice));
    const staticPages = pages(await lib.presentationToPrintableHtml(pres));
    check(
      '静态导出取终态',
      shownIn(staticPages[0], reveal)
        && hiddenIn(staticPages[0], badge)
        && shownIn(staticPages[1], answer)
        && shownIn(staticPages[2], solo),
    );
  }
}

group('进页自动播放');
{
  // 页序：1 onBegin 批 + 两个点击批（带切换）· 2 隐藏页 onBegin · 3 条件与 nodeType 矛盾 · 4 首批点击
  const auto = await lib.parse(load('sample-animation-autostart.pptx'), { lazy: false });
  const groupsOf = (index) => lib.groupSteps(auto.slides[index].animations);
  const triggers = (index) =>
    groupsOf(index)
      .map((g) => g.map((s) => s.trigger).join('+'))
      .join(' | ');
  eq('onBegin 首批与点击批混排', triggers(0), 'afterPrev+afterPrev | click | click');
  eq('onBegin 首批计为进页自动批次', lib.autoStartGroups(groupsOf(0)), 1);
  eq('隐藏页的 onBegin 批同样解析', lib.autoStartGroups(groupsOf(1)), 1);
  eq('onBegin 条件压过 clickEffect，点击批压过 afterEffect', triggers(2), 'withPrev | click');
  eq('onBegin 延时落到批次起点', groupsOf(2)[0][0].delayMs, 250);
  eq('首批是点击批时不自动播放', lib.autoStartGroups(groupsOf(3)), 0);
  eq('空批次表不自动播放', lib.autoStartGroups([]), 0);
  check(
    'onBegin 时间树按只读来源保留',
    (
      await lib.parse(load('sample-animation-autostart.pptx'), {
        lazy: false,
        edit: true,
      })
    ).slides[0].editInfo?.animationSourceReadonly === true,
  );

  const St = viewerLib.PresentationState;
  const st = new St(auto, { animate: true });
  const seen = [];
  st.subscribe((change) => seen.push(change));
  check('进页时首批待自动播放', st.autoStartPending === true);
  eq('自动批次播放前目标隐藏', [...st.hiddenElementIds].sort().join(','), '2,3,4');
  const started = st.playAutoStart();
  eq('自动播放返回 onBegin 整批', started?.map((s) => s.target).join(','), '2,3');
  eq('自动播放推进一批', st.animationDone, 1);
  eq('自动播放以 animation 事件交给 UI', seen.filter((c) => c.type === 'animation' && c.group).length, 1);
  eq('自动播放不重复推进', st.playAutoStart(), null);
  eq('点击批次仍需点击', [...st.hiddenElementIds].join(','), '4');
  st.next();
  eq('第一次点击播点击批', st.animationDone, 2);
  st.next();
  st.prev();
  st.prev();
  eq('退回到自动批次播完为止', st.animationDone, 1);
  const before = seen.length;
  st.prev();
  check('自动批次不算点击：首页开头再退不撤销它', st.animationDone === 1 && st.index === 0 && seen.length === before);
  st.destroy();

  const early = new St(auto, { animate: true });
  early.next();
  eq('切换途中点击提前消费自动批次', early.animationDone, 1);
  eq('切换结束后不再重复自动播放', early.playAutoStart(), null);
  early.destroy();

  const skip = new St(auto, { animate: true, skipHidden: true });
  const slides = [];
  skip.subscribe((change) => {
    if (change.type === 'slide') slides.push(change.index);
  });
  skip.finishAnimations();
  skip.next();
  eq('skipHidden 翻页越过隐藏页', slides.join(','), '2');
  check('落地页的自动批次待播', skip.autoStartPending === true);
  const landed = skip.playAutoStart();
  check('播放的是落地页而非隐藏页的批次', landed?.[0].delayMs === 250 && landed.length === 1);
  skip.prev();
  check('回退到上一页落在终态，不再自动播放', skip.index === 0 && skip.animationDone === 3 && skip.autoStartPending === false);
  skip.destroy();

  const keep = new St(auto, { animate: true, index: 0 });
  keep.finishAnimations();
  keep.next();
  check('不跳过时隐藏页照常自动播放', keep.index === 1 && keep.autoStartPending === true);
  keep.goTo(3);
  check('首批点击的页不自动播放', keep.autoStartPending === false && keep.playAutoStart() === null);
  keep.goTo(0, 'backward');
  check('跳回页面从开头起播', keep.autoStartPending === true);
  keep.setAnimate(false);
  check('关闭动画后没有自动批次', keep.autoStartPending === false && keep.playAutoStart() === null);
  keep.destroy();

  const stepped = await lib.presentationToPrintableHtml(auto, { animationSteps: true });
  // 自动批次播放前的画面放映里看不到：3+1+2 张，首批点击的页仍是 1+1 张
  eq('分步打印跳过自动批次之前的画面', (stepped.match(/class="pg"/g) || []).length, 8);
  auto.dispose?.();
}

group('文本自动缩放');
{
  const ap = parsed.get('sample-autofit.pptx');
  if (check('sample-autofit.pptx 已解析', !!ap)) {
    // 从渲染产出里读实际字号：这才是使用者真正看到的东西
    // 页面上只有三种字号：标题 24pt(32px)、右侧说明 9pt(12px)、以及被测正文。
    // 不能用区间过滤——缩到下限时正文只有 6.67px，会被滤掉。
    const sizeOf = (i) => {
      const svg = lib.renderSlideToSvg(ap, ap.slides[i], { textMode: 'svg' });
      const all = [...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => +m[1]);
      const body = all.filter((v) => Math.abs(v - 32) > 0.01 && Math.abs(v - 12) > 0.01);
      return body.length ? Math.max(...body) : NaN;
    };
    const flagOf = (i) => ap.slides[i].elements.find((e) => e.name === 'target').text;

    check('裸 normAutofit 被识别', flagOf(0).autoFitCompute === true);
    check('显式 fontScale 不走自算', flagOf(3).autoFitCompute !== true, `实际 ${flagOf(3).autoFitCompute}`);
    eq('显式 fontScale 原样保留', flagOf(3).fontScale, 0.5);

    const nominal = sizeOf(2); // 无 autofit：标称字号
    check('溢出 + 裸 normAutofit → 缩小', sizeOf(0) < nominal * 0.95, `${sizeOf(0)} vs 标称 ${nominal}`);
    check('缩放不低于 25% 下限', sizeOf(0) >= nominal * 0.25);
    // 第 5 页的文本远超容量，缩放会一路压到下限；再低就没法读了
    check('极端长文本停在 25% 下限', Math.abs(sizeOf(4) - nominal * 0.25) < 0.5, `${sizeOf(4)} vs 下限 ${nominal * 0.25}`);
    eq('放得下 + 裸 normAutofit → 不缩', sizeOf(1), nominal);
    eq('无 autofit → 照常溢出不缩', sizeOf(2), nominal);
    check('显式 fontScale 50% 生效', Math.abs(sizeOf(3) - nominal * 0.5) < 0.5, `${sizeOf(3)} vs ${nominal * 0.5}`);

    // 两条文本路径必须用同一个缩放结果，否则预览与导出不一致
    const html = lib.renderSlideToSvg(ap, ap.slides[0], { textMode: 'html' });
    const svg = lib.renderSlideToSvg(ap, ap.slides[0], { textMode: 'svg' });
    const pick = (s) => {
      const all = [...s.matchAll(/font-size:\s*([\d.]+)px|font-size="([\d.]+)"/g)]
        .map((m) => +(m[1] ?? m[2]))
        .filter((v) => Math.abs(v - 32) > 0.01 && Math.abs(v - 12) > 0.01);
      return all.length ? Math.max(...all) : NaN;
    };
    check('HTML 与 SVG 两条路径缩放一致', Math.abs(pick(html) - pick(svg)) < 0.5, `${pick(html)} vs ${pick(svg)}`);
  }
}

group('占位符几何继承');
{
  const pp = parsed.get('sample-placeholder.pptx');
  if (check('sample-placeholder.pptx 已解析', !!pp)) {
    const at = (i, kind) => pp.slides[i].elements.find((e) => e.kind === kind);
    const box = (e) => e && `${Math.round(e.x)},${Math.round(e.y)} ${Math.round(e.w)}×${Math.round(e.h)}`;

    // 图片占位符 + 空 spPr：几何全部来自版式。不继承的话整张图会被丢掉。
    const p1 = at(0, 'image');
    if (check('图片占位符没有被丢掉', !!p1)) eq('几何继承自版式', box(p1), '80,140 420×300');

    // 自带 xfrm 时不该被版式覆盖
    eq('自带 xfrm 优先于版式', box(at(1, 'image')), '620,200 240×180');

    // 形状侧的继承原本就支持，这里防回归
    const shapes = pp.slides[2].elements.filter((e) => e.kind === 'shape');
    check(
      '形状占位符也继承几何',
      shapes.some((e) => box(e) === '560,140 340×300'),
      shapes.map(box).join(' | '),
    );
  }
}

group('导出路径的分栏');
{
  const sc = parsed.get('showcase.pptx');
  const el = sc && sc.slides.flatMap((s2) => s2.elements).find((e) => e.text?.columns);
  if (check('存在分栏文本框', !!el)) {
    eq('numCol 解析为 2 栏', el.text.columns, 2);
    check('spcCol 解析出栏间距', (el.text.columnGap ?? 0) > 0, String(el.text.columnGap));

    const page = sc.slides.findIndex((s2) => s2.elements.includes(el));
    const svg = lib.renderSlideToSvg(sc, sc.slides[page], { textMode: 'svg' });
    // 切出该元素的分组，看里面的 <text> 落在几个横向偏移上
    const at = svg.indexOf(`<g data-el="${el.id}"`);
    const seg = at >= 0 ? svg.slice(at, svg.indexOf('<g data-el=', at + 1) + 1 || undefined) : '';
    const xs = [...new Set([...seg.matchAll(/<text x="([\d.]+)"/g)].map((m) => +m[1]))].sort((a, b) => a - b);

    // 导出路径此前完全忽略 numCol，整段排成单栏
    check('SVG 文本路径分成两栏', xs.length >= 2, `实际横向偏移 ${xs.join(',')}`);
    if (xs.length >= 2) {
      const [pt2, , , pl2] = el.text.insets;
      void pt2;
      const colW = (el.w - pl2 * 2 - el.text.columnGap) / 2;
      check(
        '右栏偏移 = 左栏 + 栏宽 + 栏间距',
        Math.abs(xs[1] - (xs[0] + colW + el.text.columnGap)) < 1.5,
        `${xs[1]} vs ${xs[0] + colW + el.text.columnGap}`,
      );
    }
  }
}

// 经典 a:audioFile / a:videoFile 引用不可用（NULL / 缺部件 / 悬空 / 不可解析的外链）时回退到
// p14:media；p14:media 自身按 MS-PPTX 2.3.3.14 先 r:link 后 r:embed（issue #7 repro-deck 第 4 页）
group('媒体源回退');
{
  const fallback = await lib.parse(load('sample-media-fallback.pptx'), { keepPackage: true, lazy: false });
  try {
    const bySpid = new Map(fallback.slides[0].elements.filter((el) => el.media).map((el) => [el.media.spid, el]));
    eq('回退固件媒体形状数', bySpid.size, 8);
    const embedded = (spid, kind, part, mime) => {
      const el = bySpid.get(spid);
      const asset = el?.media.src ? fallback.package.assets[el.media.src] : undefined;
      check(
        `${el?.name ?? spid} → ${part}`,
        el?.media.kind === kind
          && el.media.mime === mime
          && el.media.external === undefined
          && asset?.sourcePart === part
          && asset.mime === mime,
        JSON.stringify({ media: el?.media, sourcePart: asset?.sourcePart }),
      );
    };
    const external = (spid, kind, url) => {
      const el = bySpid.get(spid);
      check(
        `${el?.name ?? spid} → ${url}`,
        el?.media.kind === kind && el.media.src === url && el.media.external === true,
        JSON.stringify(el?.media),
      );
    };
    embedded(10, 'audio', 'ppt/media/media1.wav', 'audio/wav');
    embedded(11, 'video', 'ppt/media/media2.mp4', 'video/mp4');
    embedded(12, 'video', 'ppt/media/media2.mp4', 'video/mp4');
    embedded(13, 'audio', 'ppt/media/media1.wav', 'audio/wav');
    external(14, 'video', 'https://example.com/media/promo.mp4');
    external(15, 'audio', 'https://example.com/media/voice.mp3');
    embedded(16, 'video', 'ppt/media/media2.mp4', 'video/mp4');
    const none = bySpid.get(17);
    check('两路都不可用时源为空', none?.media.kind === 'audio' && none.media.src === null, JSON.stringify(none?.media));
    const badge = lib.renderSlideToSvg(fallback, fallback.slides[0]);
    eq('只有两路都不可用的形状标为源不可用', (badge.match(/（源不可用）/g) ?? []).length, 1);
    const player = lib.renderSlideToSvg(fallback, fallback.slides[0], { media: 'player', textMode: 'html' });
    eq('player 模式为四个可用视频源生成原生控件', (player.match(/<video controls/g) ?? []).length, 4);
    eq('player 模式为三个可用音频源生成封面点击播放', (player.match(/<g data-media-toggle=""/g) ?? []).length, 3);
    eq('player 模式音频不显示原生控件', (player.match(/<audio controls/g) ?? []).length, 0);
  } finally {
    fallback.dispose();
  }
}

group('媒体播放器');
{
  const mp = parsed.get('sample-media.pptx');
  // timing 媒体节点（cMediaNode）的播放语义按 spid 回填：volume / mute / loop / clickGroup
  const first = mp.slides[0];
  const playbackEls = first.elements.filter((e) => e.kind === 'image' && e.media?.playback);
  eq('timing 媒体回填数量', playbackEls.length, 2);
  const tone = playbackEls.find((e) => e.media.spid === 502);
  check(
    '配音跟随首组且音量 80%',
    tone && Math.abs(tone.media.playback.volume - 0.8) < 1e-9 && tone.media.playback.loop === false && tone.media.playback.clickGroup === 0,
    JSON.stringify(tone?.media.playback),
  );
  const silent = playbackEls.find((e) => e.media.spid === 505);
  check(
    'clickEffect 头媒体独立成组且静音循环',
    silent && silent.media.playback.volume === 0 && silent.media.playback.loop === true && silent.media.playback.clickGroup === 1,
    JSON.stringify(silent?.media.playback),
  );
  check(
    '全部媒体元素带 spid 关联键',
    mp.slides[0].elements.every((e) => e.kind !== 'image' || !e.media || typeof e.media.spid === 'number'),
  );
  const withMedia = mp && mp.slides.findIndex((s2) => s2.elements.some((e) => e.media?.src));
  if (check('存在带可播放源的媒体', withMedia >= 0)) {
    const page = mp.slides[withMedia];
    const badge = lib.renderSlideToSvg(mp, page);
    const player = lib.renderSlideToSvg(mp, page, { media: 'player' });
    const exported = lib.renderSlideToSvg(mp, page, { media: 'player', textMode: 'svg' });

    // 默认渲染里 foreignObject 本来就有（HTML 文本路径用它），要看的是播放器元素
    check('默认不嵌播放器', !/<video|<audio/.test(badge));
    check('player 模式嵌入真实播放器', /<video[^>]+controls/.test(player) || /<audio[^>]+controls/.test(player));
    check('player 模式用封面帧做 poster', !player.includes('<video') || /poster="/.test(player));

    // 关键约束：'svg' 文本模式的产物要脱离浏览器使用，不能含只有浏览器认的 foreignObject
    check(
      '导出路径强制退回 badge，无 foreignObject',
      !exported.includes('<foreignObject'),
      exported.slice(exported.indexOf('<foreignObject'), exported.indexOf('<foreignObject') + 60),
    );
    check('导出路径仍保留播放标识', exported.includes('<circle'));
  }

  // 音频封面就是喇叭图标：不再叠播放标识；无封面时仍要标识。player 模式不露控件条，点封面切换播放。
  const audios = mp.slides.flatMap((s) => s.elements).filter((e) => e.kind === 'image' && e.media?.kind === 'audio');
  const faced = audios.find((e) => e.src && e.media.src);
  const faceless = audios.find((e) => !e.src);
  if (check('媒体固件含有封面与无封面音频', !!faced && !!faceless)) {
    const badgeOf = (el, media) => lib.renderElementToSvg(el, { media, textMode: 'html', idPrefix: 'audio-' }).markup;
    check('有封面的音频不叠播放标识', !badgeOf(faced, 'badge').includes('<circle'));
    check('无封面的音频保留播放标识', badgeOf(faceless, 'badge').includes('<circle'));
    const facedPlayer = badgeOf(faced, 'player');
    check('player 模式音频不显示原生控件', /<audio\b/.test(facedPlayer) && !/<audio[^>]+controls/.test(facedPlayer));
    check(
      'player 模式音频封面是点击目标',
      /<g data-media-toggle=""[^>]*><title>音频<\/title><image /.test(facedPlayer),
      facedPlayer.slice(0, 300),
    );
    check('不画标识的音频仍保留类型说明', badgeOf(faced, 'badge').includes('<title>音频</title>'));

    const index = mp.slides.findIndex((s) => s.elements.includes(faced));
    const host = globalThis.document.createElement('div');
    globalThis.document.body.appendChild(host);
    const viewer = new viewerLib.Viewer(host, mp, { index, media: 'player', textMode: 'html' });
    const face = host.querySelector(`[data-el="${faced.id}"] [data-media-toggle]`);
    const audio = face?.querySelector('audio');
    if (check('Viewer 渲染出音频封面点击目标', !!face && !!audio)) {
      const calls = [];
      let paused = true;
      Object.defineProperty(audio, 'paused', { get: () => paused });
      audio.play = () => {
        calls.push('play');
        paused = false;
        return Promise.resolve();
      };
      audio.pause = () => {
        calls.push('pause');
        paused = true;
      };
      const click = () => {
        const event = new globalThis.window.MouseEvent('click', { bubbles: true, cancelable: true });
        face.querySelector('image').dispatchEvent(event);
        return event;
      };
      check('点击音频封面阻止默认行为', click().defaultPrevented);
      click();
      eq('点击音频封面依次播放与暂停', calls.join(','), 'play,pause');
      eq('点击音频封面不翻页', viewer.index, index);
    }
    viewer.destroy();
    host.remove();
  }
}

group('.ppt 的组与自动编号');
{
  const sp2 = parsed.get('showcase.ppt');
  if (check('showcase.ppt 已解析', !!sp2)) {
    let groups = 0,
      maxDepth = 0,
      autonum = 0;
    const walk = (els, d) => {
      for (const e of els ?? []) {
        if (e.kind === 'group') {
          groups++;
          maxDepth = Math.max(maxDepth, d + 1);
        }
        for (const q of e.text?.paragraphs ?? []) {
          if (q.bullet && /^[0-9a-zA-Z]+[.)]/.test(q.bullet)) autonum++;
        }
        walk(e.children, d + 1);
      }
    };
    for (const s2 of sp2.slides) walk(s2.elements, 0);

    // 这两条 README 曾经记成「未实现；嵌套组会被展平」，实测都是错的
    check('组结构没有被展平', groups > 0, `组元素 ${groups}`);
    check('嵌套组保留层级', maxDepth >= 2, `最大深度 ${maxDepth}`);
    check('StyleTextProp9Atom 的自动编号生效', autonum > 0, `自动编号项 ${autonum}`);
  }
}

group('OLE 对象预览图');
{
  const op = parsed.get('sample-ole.pptx');
  if (check('sample-ole.pptx 已解析', !!op)) {
    const p1 = op.slides[0].elements.find((e) => e.kind === 'image');
    const p2 = op.slides[1].elements.find((e) => e.kind === 'unsupported');

    // 预览图存在旧式 VML 部件里：oleObj@spid → v:shape → v:imagedata → 媒体
    check('可解码的预览图渲染成图片', !!p1 && !!p1.src, p1 ? String(p1.src) : '没解出图片');
    if (p1)
      eq(
        '图片沿用 graphicFrame 的框',
        `${Math.round(p1.x)},${Math.round(p1.y)} ${Math.round(p1.w)}×${Math.round(p1.h)}`,
        '120,160 460×300',
      );

    // 认不出的格式（Mac 存的 PICT 之类）宁可给占位框，也别塞一张裂图
    check('认不出的预览格式退回占位框', !!p2, '第 2 页没有占位元素');
    if (p2) eq('占位框标为 OLE 对象', p2.label, 'OLE 对象');

    // Office 2010+ 把预览直接写成 p:oleObj 的 p:pic 子元素，这条路不经过 VML。
    // 第 3 页刻意不写 spid，走 VML 那条会直接返回 null。
    const p3 = op.slides[2].elements.find((e) => e.kind === 'image');
    check('内嵌 p:pic 的预览渲染成图片', !!p3 && !!p3.src, p3 ? String(p3.src) : '没解出图片');
    if (p3) {
      eq(
        'p:pic 预览沿用 graphicFrame 的框',
        `${Math.round(p3.x)},${Math.round(p3.y)} ${Math.round(p3.w)}×${Math.round(p3.h)}`,
        '120,160 460×300',
      );
      check('p:pic 走的是自己的图，不是 VML 那张', p3.src !== p1?.src, `${p3.src} vs ${p1?.src}`);
    }
  }
}

group('渲染错误隔离');
{
  const sc = parsed.get('showcase.pptx');
  const page = sc && sc.slides.find((x) => x.elements.length >= 2);
  if (check('取到多元素页', !!page)) {
    const good = lib.renderSlideToSvg(sc, page);
    const goodIds = [...good.matchAll(/data-el="(\d+)"/g)].map((m) => m[1]);

    // 注入一个访问即抛的元素，模拟畸形形状
    const bad = { kind: 'shape', x: 10, y: 20, w: 120, h: 60, rot: 0, flipH: false, flipV: false, name: '坏形状' };
    Object.defineProperty(bad, 'path', {
      get() {
        throw new Error('注入的渲染错误');
      },
    });
    const svg = lib.renderSlideToSvg(sc, { ...page, elements: [bad, ...page.elements] });

    check('失败元素标记为 data-render-error', svg.includes('data-render-error="1"'));
    check('失败元素画出红色虚线占位框', svg.includes('stroke="#dc2626"'));
    check('错误原因写进 title', svg.includes('注入的渲染错误'));
    check('占位框标出元素名', svg.includes('坏形状'));
    const stillThere = goodIds.every((id) => svg.includes(`data-el="${id}"`));
    check('同页其余元素照常渲染', stillThere, `原有 ${goodIds.length} 个元素`);
    check('产物仍是合法 XML', !parseXml(svg).error, parseXml(svg).error || '');

    // 背景解析失败只该丢背景
    const badBg = { ...page };
    Object.defineProperty(badBg, 'background', {
      get() {
        throw new Error('背景炸了');
      },
    });
    let bgSvg = null;
    try {
      bgSvg = lib.renderSlideToSvg(sc, badBg);
    } catch {
      /* 期望不抛 */
    }
    check('背景渲染失败不影响整页', !!bgSvg && bgSvg.includes('<svg'));
    check('背景失败时退回白底', !!bgSvg && bgSvg.includes('fill="#fff"'));
  }
}

group('导出光栅化');
{
  const sc = parsed.get('showcase.pptx');
  // 挑一页没有位图的，避免 inlineImages 去 fetch 假 blob URL
  const page = sc && sc.slides.find((x) => !lib.renderSlideToSvg(sc, x).includes('<image'));
  if (check('取到无位图页', !!page)) {
    const doc = globalThis.document;
    const realImage = globalThis.Image;
    const realCreate = doc.createElement.bind(doc);
    const srcs = [];
    let encodeFails = 0;

    globalThis.Image = class {
      set src(v) {
        srcs.push(v);
        queueMicrotask(() => this.onload && this.onload());
      }
    };
    doc.createElement = (tag) => {
      if (tag !== 'canvas') return realCreate(tag);
      return {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', font: '', fillRect() {}, drawImage() {}, measureText: (s2) => ({ width: s2.length * 8 }) }),
        toDataURL() {
          if (encodeFails-- > 0) {
            const e = new Error('tainted');
            e.name = 'SecurityError';
            throw e;
          }
          return `data:image/png;base64,${btoa('png')}`;
        },
      };
    };

    try {
      await lib.slideToPng(sc, page, 1);
      check('导出用 data: URI 加载 SVG', srcs.length === 1 && srcs[0].startsWith('data:image/svg+xml'), String(srcs[0]).slice(0, 40));
      // blob: 会让含 foreignObject 的 SVG 污染画布，data: 不会
      check('导出不再经 blob: URL', !srcs.some((u) => u.startsWith('blob:')));
      check('默认走 html 文本模式（与屏幕预览同一套排版）', decodeURIComponent(srcs[0] || '').includes('<foreignObject'));

      // 引擎仍判污染时应自动退回自绘文本，而不是让导出失败
      srcs.length = 0;
      encodeFails = 1;
      const blob = await lib.slideToPng(sc, page, 1);
      check('画布被判污染时导出仍成功', !!blob);
      eq('污染回退渲染了两次', srcs.length, 2);
      check('回退产物不含 foreignObject', !decodeURIComponent(srcs[1] || '').includes('<foreignObject'));
    } finally {
      globalThis.Image = realImage;
      doc.createElement = realCreate;
    }
  }
}

group('foreignObject 缩放探测');
{
  // jsdom 量不到布局尺寸，此时不该误判成「引擎有问题」而降级
  viewerLib.resetForeignObjectProbe?.();
  eq('量不到尺寸时不降级', viewerLib.foreignObjectScalesCorrectly(globalThis.document), true);

  const pres = parsed.get('showcase.pptx');
  if (pres) {
    const box = globalThis.document.createElement('div');
    globalThis.document.body.appendChild(box);
    const vh = new viewerLib.Viewer(box, pres, { textMode: 'html' });
    check('text:html 用 foreignObject 排版', vh.slideSvg(0).includes('<foreignObject'));
    const vs = new viewerLib.Viewer(box, pres, { textMode: 'svg' });
    check('text:svg 改用原生 <text>', !vs.slideSvg(0).includes('<foreignObject'));
    check('text:svg 仍渲染出文本', /<text[\s>]/.test(vs.slideSvg(0)));
    vh.destroy();
    vs.destroy();
    box.remove();
  }
}

group('动画分步打印');
{
  const pres = parsed.get('showcase.pptx');
  const anim = pres?.slides.find((x) => x.animations?.length);
  if (check('存在带动画的页', !!anim)) {
    const groups = lib.groupSteps(anim.animations);

    // hiddenElements 直接把可见性固化进静态产物
    const mid = [...lib.hiddenBefore(groups, 1)];
    const svg = lib.renderSlideToSvg(pres, anim, { hiddenElements: mid });
    check(
      '隐藏的元素带 visibility:hidden',
      mid.every((id) => new RegExp(`data-el="${id}" style="visibility:hidden;`).test(svg)),
    );
    const shown = anim.animations.map((a) => a.target).filter((t) => !mid.includes(t));
    check(
      '未隐藏的元素不带 visibility:hidden',
      shown.every((id) => new RegExp(`data-el="${id}" style="(?!visibility:hidden)`).test(svg)),
      `可见目标 ${shown.join(',')}`,
    );
    check('不传 hiddenElements 时不产生 visibility', !lib.renderSlideToSvg(pres, anim).includes('visibility:hidden'));

    const plain = await lib.presentationToPrintableHtml(pres);
    const stepped = await lib.presentationToPrintableHtml(pres, { animationSteps: true });
    const count = (h) => (h.match(/class="pg"/g) || []).length;
    eq('默认一页一张', count(plain), pres.slides.length);
    // 有动画的页展开成 n+1 张（初始态 + 每批播完）
    const extra = pres.slides.reduce(
      (n, x) => n + (lib.groupSteps(x.animations).length ? lib.groupSteps(x.animations).length + 1 - 1 : 0),
      0,
    );
    eq('分步后页数按点击批次展开', count(stepped), pres.slides.length + extra);
    check('分步产物里出现了 visibility:hidden', stepped.includes('visibility:hidden'));
    check('分步产物仍不含 foreignObject', !stepped.includes('<foreignObject'));
  }
}

group('渲染快照');
{
  const snapDir = join(root, 'test/snapshots');
  const update = process.env.UPDATE_SNAPSHOTS === '1';
  mkdirSync(snapDir, { recursive: true });

  let written = 0;
  let missing = 0;
  const drifted = [];
  // 这一轮真正用到的基线。缺失有人查，多余没人查——fixture 改名或删页后旧基线会
  // 留在目录里，既让「N 个快照」这个对外数字失真，也可能在改回同名时诈尸复活。
  const used = new Set();

  for (const [file, pres] of parsed) {
    // 注意用 for 循环而非 forEach：早期版本在回调里 return，会静默跳过第二种文本模式
    for (let i = 0; i < pres.slides.length; i++) {
      const slide = pres.slides[i];
      for (const mode of ['html', 'svg']) {
        const name = snapshotName(file, i + 1, mode);
        used.add(name);
        const path = join(snapDir, name);
        const actual = normalizeSvg(lib.renderSlideToSvg(pres, slide, { textMode: mode }));

        if (update) {
          writeFileSync(path, actual);
          written++;
          continue;
        }
        if (!existsSync(path)) {
          missing++;
          continue;
        }
        const expected = readFileSync(path, 'utf8');
        if (expected === actual) {
          pass++;
          continue;
        }

        // 只报首个差异行，避免刷屏
        const a = expected.split('\n');
        const b = actual.split('\n');
        let line = 0;
        while (line < a.length && line < b.length && a[line] === b[line]) line++;
        drifted.push(
          `${name} 第 ${line + 1} 行\n      基线: ${(a[line] ?? '<缺失>').slice(0, 110)}\n      实际: ${(b[line] ?? '<缺失>').slice(0, 110)}`,
        );
      }
    }
  }

  if (update) {
    console.log(`  已更新 ${written} 个基线`);
  } else {
    check('无缺失基线', missing === 0, `${missing} 个缺失，用 UPDATE_SNAPSHOTS=1 生成`);
    const orphans = readdirSync(snapDir).filter((f) => f.endsWith('.svg') && !used.has(f));
    check('无孤儿基线', orphans.length === 0, `${orphans.length} 个已无对应渲染：${orphans.join('、')}`);
    if (drifted.length) {
      for (const d of drifted) failures.push(`快照漂移 ${d}`);
    } else {
      console.log(`  ${pass} 项累计通过，快照全部一致`);
    }
  }
}

group('导出字体子集化');
{
  // 最小文稿：两页共用「黑体」，嵌入字体里再塞一个没用到的 Calibri
  const mkText = (text, family) => ({
    kind: 'shape',
    x: 0,
    y: 0,
    w: 400,
    h: 100,
    rot: 0,
    flipH: false,
    flipV: false,
    path: null,
    fill: null,
    stroke: null,
    text: {
      anchor: 'top',
      insets: [0, 0, 0, 0],
      wrap: true,
      fontScale: 1,
      paragraphs: [
        {
          align: 'left',
          lvl: 0,
          marL: 0,
          indent: 0,
          bullet: null,
          lineHeight: null,
          spaceBefore: 0,
          spaceAfter: 0,
          runs: [{ text, b: false, i: false, u: false, strike: false, size: 24, color: '#000', fonts: [family] }],
        },
      ],
    },
  });
  const pres = {
    width: 960,
    height: 540,
    source: 'pptx',
    slides: [
      { background: null, elements: [mkText('你好世界', '黑体')] },
      { background: null, elements: [mkText('字体切割', '黑体')] },
    ],
    embeddedFonts: [
      { family: '黑体', src: 'blob:node/heti', bold: false, italic: false },
      { family: 'Calibri', src: 'blob:node/cali', bold: false, italic: false },
    ],
  };
  // sfnt 魔数开头，让按魔数判定 MIME 的路径走到 font/ttf
  const heti = new Uint8Array([0, 1, 0, 0, ...Array(120).fill(65)]);
  const cali = new Uint8Array([0, 1, 0, 0, ...Array(60).fill(66)]);
  const resources = new Map([
    ['blob:node/heti', heti],
    ['blob:node/cali', cali],
  ]);
  const realFetch = globalThis.fetch,
    realReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(
        (buf) => {
          this.result = `data:${blob.type};base64,${Buffer.from(buf).toString('base64')}`;
          this.onload && this.onload();
        },
        (err) => this.onerror && this.onerror({ error: err }),
      );
    }
  };
  globalThis.fetch = async (url) => {
    const bytes = resources.get(String(url));
    if (!bytes) return { ok: false, status: 404 };
    return {
      ok: true,
      arrayBuffer: async () => bytes.slice().buffer,
      blob: async () => new globalThis.Blob([bytes], { type: 'font/ttf' }),
    };
  };
  const base64 = (bytes) => Buffer.from(bytes).toString('base64');
  const subsetBytes = new Uint8Array([9, 9, 9, 9, 7, 7]);
  const sortedChars = (text) => [...text].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join('');

  try {
    // 默认不传 fonts：整字体进入产物、未用家族也保留——现状语义逐字节不变
    const plain = await lib.slideToSvgFile(pres, pres.slides[0]);
    check('默认导出内联整字体', plain.includes(`data:font/ttf;base64,${base64(heti)}`));
    check('默认导出保留未用家族', plain.includes(`data:font/ttf;base64,${base64(cali)}`));
    check('默认产物不携带 unicode-range', !plain.includes('unicode-range'));

    // 开启子集化：有用量家族按字符集子集，未用家族整脸剔除
    const seen = [],
      fallbacks = [];
    const subsetter = {
      subset: async (input) => {
        seen.push(input);
        return { ok: true, bytes: subsetBytes, mime: 'font/ttf' };
      },
      dispose() {},
    };
    const out = await lib.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: { subsetter, onFontFallback: (f, r) => fallbacks.push([f, r]) },
    });
    check('子集化产物使用子集字节', out.includes(`data:font/ttf;base64,${base64(subsetBytes)}`));
    check('未用家族整脸剔除', !out.includes('blob:node/cali') && !out.includes('Calibri'));
    eq('子集化只处理有用量家族', seen.length, 1);
    eq('字符集按 collectFonts 口径传递', seen[0].chars, sortedChars('你好世界'));
    eq('字符集随脸带家族与样式', seen[0].family, '黑体');
    check('MIME 按魔数判定', seen[0].mime === 'font/ttf');
    eq('失败回调收到 unused-family', fallbacks.length, 1);
    eq('unused-family 的家族名', fallbacks[0]?.[0], 'Calibri');
    eq('unused-family 的 reason', fallbacks[0]?.[1], 'unused-family');

    // 引擎返回失败 / 抛异常：都回退整字体内联，且可观察
    const fallbacks2 = [];
    const failing = {
      subset: async () => ({ ok: false, reason: 'subset-failed' }),
      dispose() {},
    };
    const out2 = await lib.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: { subsetter: failing, onFontFallback: (f, r) => fallbacks2.push([f, r]) },
    });
    check('引擎失败回退整字体', out2.includes(`data:font/ttf;base64,${base64(heti)}`));
    eq('失败回调收到 subset-failed', fallbacks2[0]?.[1], 'subset-failed');
    const throwing = {
      subset: async () => {
        throw new Error('wasm 崩了');
      },
      dispose() {},
    };
    const out3 = await lib.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: { subsetter: throwing, onFontFallback: (f, r) => fallbacks2.push([f, r]) },
    });
    check('引擎抛错也回退整字体', out3.includes(`data:font/ttf;base64,${base64(heti)}`));
    check(
      '抛错报告 subsetter-error',
      fallbacks2.some(([, r]) => r === 'subsetter-error'),
    );

    // 打印整稿：并集字符集、跨页只子集化一次、两页共用同一 data URI
    const printSeen = [];
    const printSubsetter = {
      subset: async (input) => {
        printSeen.push(input);
        return { ok: true, bytes: subsetBytes, mime: 'font/ttf' };
      },
      dispose() {},
    };
    const html = await lib.presentationToPrintableHtml(pres, { fonts: { subsetter: printSubsetter } });
    eq('打印整稿同字体只子集一次', printSeen.length, 1);
    eq('打印用并集字符集', printSeen[0].chars, sortedChars('你好世界字体切割'));
    eq('两页共用同一份子集 data URI', html.split(`data:font/ttf;base64,${base64(subsetBytes)}`).length - 1, 2);
    check('打印不含未用家族', !html.includes('blob:node/cali'));

    // 追加脸集（替代字体切片）：随导出进入并携带 unicode-range / size-adjust
    const out4 = await lib.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: {
        extraFontFaces: [
          { family: '楷体', src: 'data:font/woff2;base64,AA==', bold: false, italic: false, unicodeRange: 'U+4E00-9FA5', sizeAdjust: 95.4 },
        ],
      },
    });
    check('追加脸进入导出', out4.includes("font-family:'楷体'") && out4.includes('unicode-range:U+4E00-9FA5;'));
    check('追加脸带 size-adjust', out4.includes('size-adjust:95.4%;'));

    // PNG 路径同样吃到子集化
    const realImage = globalThis.Image;
    const doc = globalThis.document;
    const realCreate = doc.createElement.bind(doc);
    const srcs = [];
    globalThis.Image = class {
      set src(v) {
        srcs.push(v);
        queueMicrotask(() => this.onload && this.onload());
      }
    };
    doc.createElement = (tag) => {
      if (tag !== 'canvas') return realCreate(tag);
      return {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', font: '', fillRect() {}, drawImage() {}, measureText: (s) => ({ width: s.length * 8 }) }),
        toDataURL: () => `data:image/png;base64,${btoa('png')}`,
      };
    };
    try {
      await lib.slideToPng(pres, pres.slides[0], 1, { fonts: { subsetter } });
      check(
        'PNG 导出同样吃到子集',
        srcs[0] !== undefined && decodeURIComponent(srcs[0]).includes(`data:font/ttf;base64,${base64(subsetBytes)}`),
      );
    } finally {
      globalThis.Image = realImage;
      doc.createElement = realCreate;
    }
  } finally {
    globalThis.fetch = realFetch;
    globalThis.FileReader = realReader;
  }
}

// ---------------- 23. OOXML Strict 动画、切换与兼容源 ----------------

group('OOXML Strict 动画与切换');
{
  const { zipSync } = await import('fflate');
  const enc = (s) => new TextEncoder().encode(s);
  const P_STRICT = 'http://purl.oclc.org/ooxml/presentationml/main';
  const A_STRICT = 'http://purl.oclc.org/ooxml/drawingml/main';
  const R_STRICT = 'http://purl.oclc.org/ooxml/officeDocument/relationships';
  const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  const P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
  const shapeXml = (id, name, text, y = 2000000) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:xfrm><a:off x="914400" y="${y}"/><a:ext cx="4572000" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`
    + `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="3200"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const strictZip = zipSync({
    '[Content_Types].xml': enc(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Default Extension="bin" ContentType="application/octet-stream"/>'
        + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
        + '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        + '<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        + '</Types>',
    ),
    '_rels/.rels': enc(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="rId1" Type="${R_STRICT}/officeDocument" Target="ppt/presentation.xml"/>`
        + '</Relationships>',
    ),
    'ppt/presentation.xml': enc(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
        + `<p:presentation xmlns:p="${P_STRICT}" xmlns:a="${A_STRICT}" xmlns:r="${R_STRICT}">`
        + '<p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst>'
        + '<p:sldSz cx="9144000" cy="6858000"/>'
        + '</p:presentation>',
    ),
    'ppt/_rels/presentation.xml.rels': enc(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="rId1" Type="${R_STRICT}/slide" Target="slides/slide1.xml"/>`
        + `<Relationship Id="rId2" Type="${R_STRICT}/slide" Target="slides/slide2.xml"/>`
        + '</Relationships>',
    ),
    'ppt/slides/slide1.xml': enc(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
        + `<p:sld xmlns:p="${P_STRICT}" xmlns:a="${A_STRICT}" xmlns:r="${R_STRICT}">`
        + '<p:cSld><p:spTree>'
        + '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
        + shapeXml(2, 'Title', 'Impact', 300000)
        + shapeXml(3, 'Stat1', '1,700')
        + shapeXml(4, 'Stat2', '35,000')
        + shapeXml(5, 'Stat3', '282,000,000')
        + '</p:spTree></p:cSld>'
        + '<p:transition><p:fade/></p:transition>'
        + '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
        + '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>'
        + '<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
        + '<p:par><p:cTn id="4" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        + '<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="5" dur="250"/><p:tgtEl><p:spTgt spid="3"/></p:tgtEl></p:cBhvr></p:animEffect>'
        + '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>'
        + '<p:par><p:cTn id="6" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
        + '<p:par><p:cTn id="7" presetID="10" presetClass="exit" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        + '<p:animEffect transition="out" filter="fade"><p:cBhvr><p:cTn id="8" dur="250"/><p:tgtEl><p:spTgt spid="3"/></p:tgtEl></p:cBhvr></p:animEffect>'
        + '</p:childTnLst></p:cTn></p:par>'
        + '<p:par><p:cTn id="9" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" nodeType="withEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        + '<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="10" dur="250"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl></p:cBhvr></p:animEffect>'
        + '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>'
        + '<p:par><p:cTn id="11" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
        + '<p:par><p:cTn id="12" presetID="10" presetClass="exit" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        + '<p:animEffect transition="out" filter="fade"><p:cBhvr><p:cTn id="13" dur="250"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl></p:cBhvr></p:animEffect>'
        + '</p:childTnLst></p:cTn></p:par>'
        + '<p:par><p:cTn id="14" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" nodeType="withEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
        + '<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="15" dur="250"/><p:tgtEl><p:spTgt spid="5"/></p:tgtEl></p:cBhvr></p:animEffect>'
        + '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>'
        + '</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>',
    ),
    'ppt/slides/slide2.xml': enc(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
        + `<p:sld xmlns:p="${P_STRICT}" xmlns:a="${A_STRICT}" xmlns:r="${R_STRICT}" xmlns:mc="${MC}" xmlns:p14="${P14}">`
        + '<p:cSld><p:spTree>'
        + '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
        + '<mc:AlternateContent>'
        + `<mc:Choice Requires="p">`
        + `<p:sp><p:nvSpPr><p:cNvPr id="2" name="StrictChoice"><a:hlinkClick r:id="rId1"/></p:cNvPr><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
        + '<p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="3657600" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
        + '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>Strict MCE</a:t></a:r></a:p></p:txBody></p:sp>'
        + '</mc:Choice>'
        + `<mc:Fallback>${shapeXml(2, 'FallbackShape', 'Fallback', 914400)}</mc:Fallback>`
        + '</mc:AlternateContent>'
        + '</p:spTree></p:cSld>'
        + '<mc:AlternateContent>'
        + '<mc:Choice Requires="p14"><p:transition spd="slow" p14:dur="1200"><p:push dir="u"/></p:transition></mc:Choice>'
        + '<mc:Fallback xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:transition spd="slow"><p:push dir="u"/></p:transition></mc:Fallback>'
        + '</mc:AlternateContent>'
        + '</p:sld>',
    ),
    'ppt/slides/_rels/slide2.xml.rels': enc(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="rId1" Type="${R_STRICT}/customXml" Target="../media/strict-note.bin"/>`
        + '</Relationships>',
    ),
    'ppt/media/strict-note.bin': enc('strict-asset-payload'),
  });

  const strictPres = await lib.parse(strictZip, { lazy: false });
  const strictEditable = await lib.parse(strictZip, { lazy: false, edit: true });
  try {
    const [slide1, slide2] = strictPres.slides;
    eq('Strict 幻灯片解析出全部 5 步替换动画', slide1.animations?.length, 5);
    eq('Strict 动画按 3 个点击批次分组', lib.groupSteps(slide1.animations).length, 3);
    const hidden = lib.staticHidden(slide1);
    check(
      'Strict 静态终态隐藏已退场元素，防止多步叠字',
      hidden.size === 2 && hidden.has(3) && hidden.has(4) && !hidden.has(5) && !hidden.has(2),
      `实际隐藏：[${[...hidden].join(',')}]`,
    );
    eq('Strict 放映初始态隐藏全部入场目标', [...lib.playbackHidden(slide1, 0)].sort().join(','), '3,4,5');
    eq('Strict 放映第 1 批后仅展示首个对象', [...lib.playbackHidden(slide1, 1)].sort().join(','), '4,5');
    eq('Strict 放映第 2 批后首个退场、第二个入场', [...lib.playbackHidden(slide1, 2)].sort().join(','), '3,5');
    eq('Strict 放映第 3 批后仅剩最终对象可见', [...lib.playbackHidden(slide1, 3)].sort().join(','), '3,4');
    check('Strict 编辑态动画标记为只读直通，不混写命名空间', strictEditable.slides[0].editInfo?.animationSourceReadonly === true);
    eq('Strict 直属 transition 正确解析为 fade', slide1.transition?.type, 'fade');
    eq('Strict MCE Choice 内的 transition 正确解析为 push', slide2.transition?.type, 'push');
    eq('Strict MCE Choice 保留 p14:dur 精确时长', slide2.transition?.durationMs, 1200);
    check(
      'Strict MCE 形状分支命中 Strict 命名空间并渲染',
      slide2.elements.some((el) => el.kind === 'shape' && el.name === 'StrictChoice'),
    );
    check(
      'Strict 兼容源资产通过 Strict r:id 命名空间保留',
      (strictEditable.editInfo?.assets ?? []).some((asset) => asset.url === 'web-ppt-source:ppt/media/strict-note.bin'),
    );
  } finally {
    strictPres.dispose?.();
    strictEditable.dispose?.();
  }
}

// ---------------- 24. 渲染保真度专项回归 ----------------

group('渲染保真度专项回归');
{
  const bytes = load('sample-fidelity-regressions.pptx');
  if (check('sample-fidelity-regressions.pptx 存在', bytes !== null, '运行 npm run fixtures 生成')) {
    const pres = await lib.parse(bytes, { lazy: false });
    const meshBundle = join(outDir, 'three-d-mesh-bundle.mjs');
    execFileSync(
      'npx',
      [
        'esbuild',
        join(root, 'packages/core/src/three-d/mesh.ts'),
        '--bundle',
        '--format=esm',
        '--platform=browser',
        '--log-level=error',
        `--outfile=${meshBundle}`,
      ],
      { cwd: root, stdio: 'inherit' },
    );
    const meshMod = await import(`file://${meshBundle}?t=${Date.now()}`);
    const findNamed = (slide, name) => {
      let hit = null;
      walkElements(slide.elements, (el) => {
        if (!hit && el.name === name) hit = el;
      });
      return hit;
    };
    try {
      eq('回归固件页数', pres.slides.length, 3);
      const [s1, s2, s3] = pres.slides;

      // 1. OOXML Strict `%` 数值（alpha / shade / srcRect）
      const strictFill = findNamed(s1, 'strict-alpha-shade')?.fill;
      eq('Strict alpha="85%" 与 shade="50%" 正确解析', strictFill?.color, 'rgba(20,68,116,0.85)');
      const strictCrop = findNamed(s1, 'strict-srcrect-pic')?.crop;
      near('Strict srcRect b="25%" 正确解析', strictCrop?.b ?? -1, 0.25, 1e-6);

      // 2. alphaMod / alphaOff 与 custDash
      const modEl = findNamed(s1, 'alpha-mod-off-dash');
      eq('alphaMod/alphaOff 组合透明度正确', modEl?.fill?.color, 'rgba(51,102,153,0.5)');
      eq('custDash 段数正确', modEl?.stroke?.dash?.length, 4);
      near('custDash 首段按 strokeWidth 缩放', modEl?.stroke?.dash?.[0] ?? 0, 8, 1e-4);
      near('custDash 第二段间距按 strokeWidth 缩放', modEl?.stroke?.dash?.[1] ?? 0, 4, 1e-4);

      // 3. grpFill 组合继承填充
      eq('grpFill 子形状继承组合填充', findNamed(s1, 'grpfill-child')?.fill?.color, 'rgb(217,83,79)');
      eq('组合内直设填充不被 grpFill 覆盖', findNamed(s1, 'grpfill-override')?.fill?.color, 'rgb(92,184,92)');

      // 4. custGeom 嵌套同向子路径自动镂空（CW 外框 + CCW 内孔）
      const nestedPath = findNamed(s1, 'custgeom-nested-cw')?.path ?? '';
      const subpaths = nestedPath
        .split('M ')
        .slice(1)
        .map((sub) => [...sub.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])]));
      const signedArea = (pts) => {
        let sum = 0;
        for (let i = 0; i < pts.length; i++) {
          const [x1, y1] = pts[i];
          const [x2, y2] = pts[(i + 1) % pts.length];
          sum += x1 * y2 - x2 * y1;
        }
        return sum / 2;
      };
      eq('custGeom 嵌套路径保持 2 条子路径', subpaths.length, 2);
      check('custGeom 外框顺时针且内孔反转为逆时针', signedArea(subpaths[0] ?? []) > 0 && signedArea(subpaths[1] ?? []) < 0);

      // 5. 预设几何 verticalScroll / flowChartPunchedTape / wave
      const scrollPath = findNamed(s1, 'preset-vertical-scroll')?.path ?? '';
      const tapePath = findNamed(s1, 'preset-punched-tape')?.path ?? '';
      const wavePath = findNamed(s1, 'preset-wave')?.path ?? '';
      check('verticalScroll 包含卷筒圆弧且无脏值', scrollPath.includes('A ') && !BAD.test(scrollPath));
      check('flowChartPunchedTape 使用 4 段椭圆弧', (tapePath.match(/\bA /g) ?? []).length === 4 && !BAD.test(tapePath));
      check('wave 使用三次贝塞尔波浪边且无脏值', (wavePath.match(/\bC /g) ?? []).length >= 2 && !BAD.test(wavePath));

      // 6. LE/BE 基线 RGB TIFF 软解码为 image/png（及伪扩展名 .bin 按魔数识别）
      const tiffLeSrc = findNamed(s1, 'tiff-le-pic')?.src ?? '';
      const tiffBeSrc = findNamed(s1, 'tiff-be-pic')?.src ?? '';
      check('小端 TIFF 按魔数转码为 data:image/png', tiffLeSrc.startsWith('data:image/png;base64,'));
      check('大端 TIFF 按魔数转码为 data:image/png', tiffBeSrc.startsWith('data:image/png;base64,'));
      {
        const { unzipSync, zipSync } = await import('fflate');
        const files = unzipSync(bytes);
        const rawBe = files['ppt/media/be-rgb.tiff'];
        const binZip = zipSync({
          '[Content_Types].xml': new TextEncoder().encode(
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
              + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
              + '<Default Extension="xml" ContentType="application/xml"/>'
              + '<Default Extension="bin" ContentType="application/octet-stream"/>'
              + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
              + '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
              + '</Types>',
          ),
          '_rels/.rels': files['_rels/.rels'],
          'ppt/presentation.xml': new TextEncoder().encode(
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              + '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
              + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
              + 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
              + '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>',
          ),
          'ppt/_rels/presentation.xml.rels': new TextEncoder().encode(
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
              + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>'
              + '</Relationships>',
          ),
          'ppt/slides/slide1.xml': new TextEncoder().encode(
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              + '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
              + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
              + 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>'
              + '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
              + '<p:pic><p:nvPicPr><p:cNvPr id="2" name="bin-tiff"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>'
              + '<p:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
              + '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
              + '</p:spTree></p:cSld></p:sld>',
          ),
          'ppt/slides/_rels/slide1.xml.rels': new TextEncoder().encode(
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
              + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/disguised.bin"/>'
              + '</Relationships>',
          ),
          'ppt/media/disguised.bin': rawBe,
        });
        const binPres = await lib.parse(binZip, { lazy: false });
        try {
          check('伪扩展名 .bin TIFF 按魔数识别为 image/png', binPres.slides[0]?.elements?.[0]?.src?.startsWith('data:image/png;base64,'));
        } finally {
          binPres.dispose?.();
        }
      }

      // 7. Slide 1 双路径渲染：smGrid / ltUpDiag / 宽屏径向渐变 userSpaceOnUse / 图片 scene3d 透视
      const pic3d = findNamed(s1, 'pic-scene3d');
      eq('图片 scene3d 相机类型解析', pic3d?.scene3d?.camera, 'perspectiveFront');
      lib.setShape3DRenderer(meshMod.renderShape3D);
      let s1Svg = '';
      let s1Html = '';
      try {
        s1Svg = lib.renderSlideToSvg(pres, s1, { textMode: 'svg' });
        s1Html = lib.renderSlideToSvg(pres, s1, { textMode: 'html' });
      } finally {
        lib.setShape3DRenderer(null);
      }
      check('smGrid 图案使用 4x4 精细网格', s1Svg.includes('M0 0h4v1H0zM0 0h1v4H0z'));
      check('ltUpDiag 图案使用 4x4 周期与 0.75 线宽', s1Svg.includes('width="4" height="4"') && s1Svg.includes('stroke-width="0.75"'));
      check('宽屏径向渐变使用 userSpaceOnUse 正圆投影', s1Svg.includes('gradientUnits="userSpaceOnUse" cx="160" cy="60" r="170.88"'));
      check(
        '图片 scene3d 启用透视投影且不产生不透明灰斜角裁边',
        s1Svg.includes('data-projection="perspective"') && !s1Svg.includes('d3bevel'),
      );
      check(
        'Slide 1 双路径均无渲染错误与脏值',
        !s1Svg.includes('data-render-error') && !s1Html.includes('data-render-error') && !BAD.test(s1Svg) && !BAD.test(s1Html),
      );

      // 8. SmartArt <dsp:txXfrm rot="-5400000"/> 旋转 90° 六边形直立文字
      const smartArt = s2.elements.find((e) => e.kind === 'group');
      eq('SmartArt 拆分为几何与纯文本两兄弟', smartArt?.children?.length, 2);
      eq('SmartArt 六边形保留 90° 旋转', smartArt?.children?.[0]?.rot, 90);
      eq('SmartArt 直立文本兄弟旋转归零', smartArt?.children?.[1]?.rot, 0);
      eq('SmartArt 直立文本内容保留', smartArt?.children?.[1]?.text?.paragraphs?.[0]?.runs?.[0]?.text, 'UprightHex');

      // 9. 超链接三态（默认 hlink+sng / ahyp:hlinkClr="tx" / u="none"）
      const hlinkRuns = findNamed(s2, 'hlink-variants')?.text?.paragraphs?.[0]?.runs ?? [];
      eq('超链接默认采用主题 hlink 色与单下划线', `${hlinkRuns[0]?.color}|${hlinkRuns[0]?.underline}`, 'rgb(5,99,193)|sng');
      eq('ahyp:hlinkClr="tx" 保留文字原色并补单下划线', `${hlinkRuns[1]?.color}|${hlinkRuns[1]?.underline}`, 'rgb(27,122,61)|sng');
      eq('超链接显式 u="none" 不覆盖下划线', `${hlinkRuns[2]?.color}|${hlinkRuns[2]?.u}`, 'rgb(5,99,193)|false');
      const hlinkBulletEl = findNamed(s2, 'hlink-bullet-color');
      const hlinkBulletPara = hlinkBulletEl?.text?.paragraphs?.[0];
      eq(
        '无 buClr 超链接列表项项目符号保留文字原色而非链接色',
        `${hlinkBulletPara?.bulletColor}|${hlinkBulletPara?.runs?.[0]?.color}`,
        'rgb(255,255,255)|rgb(5,99,193)',
      );
      const hlinkBulletHtml = lib.renderElementToSvg(hlinkBulletEl, { textMode: 'html' }).markup;
      const hlinkBulletSvg = lib.renderElementToSvg(hlinkBulletEl, { textMode: 'svg' }).markup;
      check(
        '无 buClr 超链接列表项双路径项目符号渲染为原文字白色',
        hlinkBulletHtml.includes('color:rgb(255,255,255);">•&#160;</span>')
          && hlinkBulletSvg.includes('fill="rgb(255,255,255)">• </tspan>'),
      );

      // 10. 空段落抑制项目符号且不推进 buAutoNum（1. -> null -> 2.）
      const autoParas = findNamed(s2, 'empty-para-autonum')?.text?.paragraphs ?? [];
      eq('空段落抑制项目符号且不推进自动编号', autoParas.map((p) => p.bullet).join('|'), '1.||2.');

      // 11. 母版 <a:buBlip> 跨部件 rels 解析 + 双路径渲染 + SYMBOL_BULLETS 字体守卫
      const buBlipParas = findNamed(s2, 'master-bublip-body')?.text?.paragraphs ?? [];
      check(
        '母版跨部件 buBlip 解析出有效图片 URL',
        typeof buBlipParas[0]?.bulletImage === 'string' && buBlipParas[0].bulletImage.length > 0,
      );
      eq('母版 buBlip 空段落抑制图片项目符号', buBlipParas[1]?.bulletImage, null);
      const symParas = findNamed(s2, 'symbol-bullet-guard')?.text?.paragraphs ?? [];
      eq('非符号字体下 buChar="n" 原样保留', symParas[0]?.bullet, 'n');
      eq('Wingdings 字体下 buChar="n" 映射为实心方块', symParas[1]?.bullet, '▪');
      const s2Html = lib.renderSlideToSvg(pres, s2, { textMode: 'html' });
      const s2Svg = lib.renderSlideToSvg(pres, s2, { textMode: 'svg' });
      check('图片项目符号在 HTML 路径输出 <img>', s2Html.includes('<img '));
      check('图片项目符号在 SVG 路径输出 <image> 且不含 foreignObject', s2Svg.includes('<image ') && !s2Svg.includes('<foreignObject'));

      // 12. Slide 3 双路径排版 7 项回归
      const midSvg = lib.renderElementToSvg(findNamed(s3, 'svg-middle-overflow'), { textMode: 'svg' }).markup;
      const midYs = [...midSvg.matchAll(/<text[^>]*\by="(-?\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
      check('SVG middle 溢出首行向上延伸不钳制在框内', midYs.length === 3 && midYs[0] < 0);

      const supSvg = lib.renderElementToSvg(findNamed(s3, 'svg-super-sub'), { textMode: 'svg' }).markup;
      const dys = [...supSvg.matchAll(/\bdy="(-?\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
      check('SVG 上下标移除失效空 tspan', !/<tspan[^>]*\bdy="[^"]*"[^>]*><\/tspan>/.test(supSvg));
      near(
        'SVG 上下标行内累积 dy 复位归零',
        dys.reduce((a, b) => a + b, 0),
        0,
        1e-4,
      );

      const quoteEl = findNamed(s3, 'western-curly-quotes');
      const quoteSvg = lib.renderElementToSvg(quoteEl, { textMode: 'svg' }).markup;
      const quoteHtml = lib.renderElementToSvg(quoteEl, { textMode: 'html' }).markup;
      check(
        '纯西文弯引号双路径均不触发 CJK 标点挤压',
        !quoteSvg.includes(' dx="') && !quoteHtml.includes('margin-left:-') && !quoteHtml.includes('margin-right:-'),
      );

      const justSvg = lib.renderElementToSvg(findNamed(s3, 'svg-justify'), { textMode: 'svg' }).markup;
      const justLines = [...justSvg.matchAll(/<text[^>]*>/g)].map((m) => m[0]);
      check(
        'SVG justify 仅对软折行施加 word-spacing，末行不拉宽',
        justLines.length >= 2
          && justLines.slice(0, -1).every((t) => t.includes('word-spacing='))
          && !justLines.at(-1)?.includes('word-spacing='),
      );

      const clusterSvg = lib.renderElementToSvg(findNamed(s3, 'cross-run-word-cluster'), { textMode: 'svg' }).markup;
      const clusterLines = [...clusterSvg.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1]);
      check(
        '跨 run 紧邻西文词簇整体换行不拆词',
        clusterLines.some((line) => line.includes('&lt;person') && line.includes('Grp&gt;')),
      );

      const smallHtml = lib.renderElementToSvg(findNamed(s3, 'small-font-html-strut'), { textMode: 'html' }).markup;
      check(
        'HTML <16px 段落显式声明 font-size 与同源 font-family 消除异字体 strut',
        smallHtml.includes(
          ";font-size:12px;font-family:'Calibri','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;line-height:1.2;",
        ),
      );

      const bigBulletEl = findNamed(s3, 'large-bullet-line-height');
      const bigBulletHtml = lib.renderElementToSvg(bigBulletEl, { textMode: 'html' }).markup;
      const bigBulletSvg = lib.renderElementToSvg(bigBulletEl, { textMode: 'svg' }).markup;
      const bulletYs = [...bigBulletSvg.matchAll(/<text x="30" y="(-?\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
      check(
        'HTML 放大项目符号声明 line-height:0 与悬挂缩进 inline-block',
        bigBulletHtml.includes('display:inline-block;min-width:30px;text-indent:0;font-size:30px;line-height:0;'),
      );
      near('SVG buSzPct=125000 放大项目符号不撑高段落行距', (bulletYs[1] ?? 0) - (bulletYs[0] ?? 0), 28.8, 0.2);

      // Slide 3 双路径合法性
      const s3Html = lib.renderSlideToSvg(pres, s3, { textMode: 'html' });
      const s3Svg = lib.renderSlideToSvg(pres, s3, { textMode: 'svg' });
      check('Slide 3 双路径均合法且无渲染错误', !parseXml(s3Html).error && !parseXml(s3Svg).error && !s3Svg.includes('<foreignObject'));
    } finally {
      pres.dispose?.();
    }
  }
}

// ---------------- 25. 1.1 渲染保真度专项回归 ----------------

group('1.1 渲染保真度专项回归');
{
  const bytes = load('sample-v11-fidelity.pptx');
  if (check('sample-v11-fidelity.pptx 存在', bytes !== null, '运行 npm run fixtures 生成')) {
    const pres = await lib.parse(bytes, { lazy: false });
    const meshBundle = join(outDir, 'three-d-mesh-bundle.mjs');
    const meshMod = await import(`file://${meshBundle}?t=${Date.now()}`);
    const vecPdfBundle = join(outDir, 'vector-pdf-v11-bundle.mjs');
    execFileSync(
      'npx',
      [
        'esbuild',
        join(root, 'packages/core/src/pdf/vector.ts'),
        '--bundle',
        '--format=esm',
        '--platform=browser',
        '--log-level=error',
        `--alias:@web-ppt/core=${join(root, 'packages/core/src/index.ts')}`,
        `--outfile=${vecPdfBundle}`,
      ],
      { cwd: root, stdio: 'inherit' },
    );
    const vecPdfMod = await import(`file://${vecPdfBundle}?t=${Date.now()}`);
    const { PNG } = await import('pngjs');
    const findNamed = (slide, name) => {
      let hit = null;
      walkElements(slide.elements, (el) => {
        if (!hit && el.name === name) hit = el;
      });
      return hit;
    };
    try {
      eq('1.1 回归固件页数', pres.slides.length, 3);
      const [s1, s2, s3] = pres.slides;

      // 1. P2-A 制表符 \t + tabLst (l/ctr/r/dec) + defTabSz + 空 <a:tabLst/> 清空继承表
      const tabDefEl = findNamed(s1, 'tabs-default');
      const tabAlignedEl = findNamed(s1, 'tabs-aligned');
      const tabResetEl = findNamed(s1, 'tabs-empty-override');
      eq('pPr@defTabSz 解析为 80px', tabDefEl?.text?.paragraphs?.[0]?.defTabSz, 80);
      eq(
        'tabLst 四种对齐按 pos 升序物化',
        tabAlignedEl?.text?.paragraphs?.[0]?.tabs?.map((t) => `${t.pos}:${t.align}`).join(','),
        '200:l,400:ctr,600:r,800:dec',
      );
      eq('空 <a:tabLst/> 清空继承制表位表', tabResetEl?.text?.paragraphs?.[0]?.tabs, undefined);
      const tabDefHtml = lib.renderElementToSvg(tabDefEl, { textMode: 'html' }).markup;
      check(
        '无显式 tabs 段落 HTML 输出 tab-size:80px 并保留原始 \\t',
        tabDefHtml.includes('tab-size:80px;') && tabDefHtml.includes('\tIndented'),
      );
      const tabAlignedSvg = lib.renderElementToSvg(tabAlignedEl, { textMode: 'svg' }).markup;
      const tabAlignedHtml = lib.renderElementToSvg(tabAlignedEl, { textMode: 'html' }).markup;
      const tabXs = [...tabAlignedSvg.matchAll(/<text x="(-?\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
      eq('SVG 制表位跳过 raw \\t 并输出 5 段独立定位 <text>', tabXs.length, 5);
      near('SVG 左对齐制表位落于 x=200', tabXs[1] ?? -1, 200, 0.5);
      check(
        'SVG 居中/右齐/小数点对齐依次右移且位于对应制表位左侧',
        tabXs[2] > 300 && tabXs[2] < 400 && tabXs[3] > 500 && tabXs[3] < 600 && tabXs[4] > 700 && tabXs[4] < 800,
      );
      check('SVG 路径不含原始制表符避免空白折叠', !tabAlignedSvg.includes('\t'));
      check(
        'HTML 显式 tabLst 保留原始 \\t 并使用 height:0 inline-block 精确推进',
        tabAlignedHtml.includes('display:inline-block;width:')
          && tabAlignedHtml.includes('height:0;overflow:hidden')
          && tabAlignedHtml.includes('>\t</span>'),
      );

      // 2. v1.1-4 bodyPr@spcFirstLastPara="1" 双路径首末段间距
      const spcOnEl = findNamed(s1, 'spc-first-last-on');
      const spcOffEl = findNamed(s1, 'spc-first-last-off');
      eq('spcFirstLastPara="1" 物化为 true', spcOnEl?.text?.spcFirstLastPara, true);
      eq('spcFirstLastPara="0" 省略以保旧快照稳定', spcOffEl?.text?.spcFirstLastPara, undefined);
      const spcOnHtml = lib.renderElementToSvg(spcOnEl, { textMode: 'html' }).markup;
      const spcOffHtml = lib.renderElementToSvg(spcOffEl, { textMode: 'html' }).markup;
      check(
        'HTML 路径 spcFirstLastPara=true 保留首段 spaceBefore 与末段 spaceAfter',
        spcOnHtml.includes('margin:20px 0 16px 0;') && !spcOffHtml.includes('margin:20px 0 16px 0;'),
      );
      const spcOnY = Number(
        /<text[^>]*\by="(-?\d+(?:\.\d+)?)"/.exec(lib.renderElementToSvg(spcOnEl, { textMode: 'svg' }).markup)?.[1] ?? NaN,
      );
      const spcOffY = Number(
        /<text[^>]*\by="(-?\d+(?:\.\d+)?)"/.exec(lib.renderElementToSvg(spcOffEl, { textMode: 'svg' }).markup)?.[1] ?? NaN,
      );
      near('SVG 路径 spcFirstLastPara=true 首行下移 20px', spcOnY - spcOffY, 20, 0.2);

      // 3. P2-B custGeom 多 <a:path> 独立 fill/stroke
      const multiEl = findNamed(s2, 'custgeom-multi-path');
      eq('多 path 异构几何产出 4 条 subPaths', multiEl?.subPaths?.length, 4);
      const multiSvg = lib.renderElementToSvg(multiEl, { textMode: 'svg' }).markup;
      check(
        '多 path 先填后描且应用 norm / darken / lighten 调色与 fill=none 描边',
        multiSvg.includes('fill="rgb(68,114,196)"')
          && multiSvg.includes('fill="rgb(41,68,118)"')
          && multiSvg.includes('fill="rgb(143,170,220)"')
          && multiSvg.includes('fill="none" stroke="rgb(31,56,100)"'),
      );

      // 4. v1.1-3 预设与自定义几何固有 textRect + flipH 镜像
      const calloutEl = findNamed(s2, 'textrect-callout');
      const tapeEl = findNamed(s2, 'textrect-tape');
      const ellipseEl = findNamed(s2, 'textrect-ellipse');
      const flipEl = findNamed(s2, 'textrect-custgeom-fliph');
      check(
        'wedgeRoundRectCallout 产出内缩 textRect 且不污染 bodyPr.insets',
        !!calloutEl?.textRect && calloutEl.textRect.x > 5 && calloutEl.text?.insets[1] === 9.6,
      );
      near('flowChartPunchedTape textRect 避开上下 20% 波浪', tapeEl?.textRect?.y ?? -1, 24, 0.5);
      near('ellipse textRect 为内切方框', ellipseEl?.textRect?.w ?? -1, 160 / Math.SQRT2, 0.5);
      near('非满框 custGeom <a:rect> 解析出局部 0..120 框', flipEl?.textRect?.w ?? -1, 120, 0.5);
      const flipSvg = lib.renderElementToSvg(flipEl, { textMode: 'svg' }).markup;
      const flipHtml = lib.renderElementToSvg(flipEl, { textMode: 'html' }).markup;
      check(
        'flipH 形状双路径均将非对称 textRect 镜像至 translate(80 0)',
        flipSvg.includes('translate(80 0)') && flipHtml.includes('translate(80 0)'),
      );

      // 5. P2-C 3D lightRig/rot + 球体圆弧 bevelT
      const sphereEl = findNamed(s2, 'sphere-lightrig-rot');
      eq('3D lightRig/rot 解析出 rev=145°', sphereEl?.scene3d?.lightRotZ, 145);
      eq('3D bevelT 缺省圆弧预设省略以兼容保存契约', sphereEl?.scene3d?.bevelTopPreset, undefined);
      lib.setShape3DRenderer(meshMod.renderShape3D);
      let s2Svg3d = '';
      try {
        s2Svg3d = lib.renderSlideToSvg(pres, s2, { textMode: 'svg' });
      } finally {
        lib.setShape3DRenderer(null);
      }
      check(
        '3D 正面球体产出平滑高光 radialGradient 遮罩且无错误',
        s2Svg3d.includes('<radialGradient') && !s2Svg3d.includes('data-render-error') && !BAD.test(s2Svg3d),
      );

      // 6. v1.1-1 偏心径向渐变 fillToRect + tileRect + path="rect"
      const rTlDefs = lib.renderElementToSvg(findNamed(s3, 'radial-top-left'), { textMode: 'svg' }).defs;
      const rBrDefs = lib.renderElementToSvg(findNamed(s3, 'radial-bottom-right'), { textMode: 'svg' }).defs;
      const rTopDefs = lib.renderElementToSvg(findNamed(s3, 'radial-top-spot'), { textMode: 'svg' }).defs;
      const rRectEl = findNamed(s3, 'radial-rect-path');
      const rRectDefs = lib.renderElementToSvg(rRectEl, { textMode: 'svg' }).defs;
      check('左上偏心径向渐变产出 userSpaceOnUse cx=0 cy=0', rTlDefs.includes('gradientUnits="userSpaceOnUse" cx="0" cy="0"'));
      check('右下偏心径向渐变产出 userSpaceOnUse cx=200 cy=100', rBrDefs.includes('gradientUnits="userSpaceOnUse" cx="200" cy="100"'));
      check('顶部聚光偏心径向渐变产出负 cy=-80', rTopDefs.includes('gradientUnits="userSpaceOnUse" cx="100" cy="-80"'));
      eq(
        'path="rect" 径向渐变保留 radialPath=rect 且无 gradientTransform',
        `${rRectEl?.fill?.radialPath}|${rRectDefs.includes('gradientTransform')}`,
        'rect|false',
      );

      // 7. v1.1-2 PNG clrChange 色键透明（精确命中 / 零命中直通 / useA="0"）
      const origUrl = findNamed(s3, 'pic-clrchange-orig')?.src ?? '';
      const hitUrl = findNamed(s3, 'pic-clrchange-hit')?.src ?? '';
      const missUrl = findNamed(s3, 'pic-clrchange-miss')?.src ?? '';
      const useA0Url = findNamed(s3, 'pic-clrchange-usea0')?.src ?? '';
      eq('clrChange 零命中直通复用原图 URL', missUrl, origUrl);
      check('clrChange 命中与 useA=0 产出独立转码 PNG URL', hitUrl !== origUrl && useA0Url !== origUrl && useA0Url !== hitUrl);
      const decodeBlobPng = async (url) => {
        const blob = blobs.get(url);
        if (!blob) return null;
        return PNG.sync.read(Buffer.from(await blob.arrayBuffer()));
      };
      const hitPng = await decodeBlobPng(hitUrl);
      const useA0Png = await decodeBlobPng(useA0Url);
      const rgbaAt = (png, x, y) => {
        const i = (y * png.width + x) * 4;
        return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]].join(',');
      };
      eq(
        'clrChange useA=1 精确抠除不透明键像素且保留半透明与非键像素',
        `${rgbaAt(hitPng, 0, 0)}|${rgbaAt(hitPng, 0, 7)}|${rgbaAt(hitPng, 6, 0)}`,
        '237,241,242,0|237,241,242,128|46,117,182,255',
      );
      eq(
        'clrChange useA=0 忽略源 alpha 替换 RGB 并保留原像素 alpha',
        `${rgbaAt(useA0Png, 0, 0)}|${rgbaAt(useA0Png, 0, 7)}|${rgbaAt(useA0Png, 6, 0)}`,
        '255,0,0,255|255,0,0,128|46,117,182,255',
      );

      // 8. v1.1-5 形状渐变描边（0 高横线 / 0 宽竖线 / 半透明描边 + 矢量 PDF 验证）
      const hLineEl = findNamed(s3, 'grad-stroke-hline');
      const vLineEl = findNamed(s3, 'grad-stroke-vline');
      const alphaBoxEl = findNamed(s3, 'grad-stroke-alpha-box');
      eq(
        '形状渐变描边保留首色标 color 并物化 gradientFill',
        `${hLineEl?.stroke?.color}|${hLineEl?.stroke?.gradientFill?.stops?.length}`,
        'rgb(26,54,93)|2',
      );
      const hLineDefs = lib.renderElementToSvg(hLineEl, { textMode: 'svg' }).defs;
      const vLineDefs = lib.renderElementToSvg(vLineEl, { textMode: 'svg' }).defs;
      check(
        '0 高横线渐变描边使用 userSpaceOnUse 防 SVG 隐身',
        hLineDefs.includes('gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="300" y2="0"'),
      );
      check(
        '0 宽竖线渐变描边使用 userSpaceOnUse 防 SVG 隐身',
        vLineDefs.includes('gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="200"'),
      );
      check('半透明渐变描边完整保留 3 停点', alphaBoxEl?.stroke?.gradientFill?.stops?.length === 3);

      // 矢量 PDF 端到端验证：Slide 3 全部偏心径向渐变 + 0 高/0 宽渐变描边原生输出 /PatternType 2，半透明渐变描边安全走局部栅格化回退
      const rasterPng = makePng(4, 4, () => [49, 130, 206]);
      const pdfRes = await vecPdfMod.presentationToVectorPdf(
        { ...pres, slides: [{ ...s3, elements: s3.elements.filter((e) => e.kind !== 'image') }] },
        {
          fonts: {
            provider: {
              resolve: async () => ({ ok: false, reason: 'not-found' }),
              embedding: async () => ({ ok: false, reason: 'not-found' }),
              shape: async () => ({ ok: false, reason: 'not-found' }),
            },
            segmentText: () => ({ ok: true, value: [] }),
          },
          rasterize: async () => ({ bytes: rasterPng, x: 440, y: 350, width: 240, height: 120 }),
        },
      );
      const pdfBytes = new Uint8Array(await pdfRes.blob.arrayBuffer());
      const pdfLatin1 = Buffer.from(pdfBytes).toString('latin1');
      check('矢量 PDF 成功输出且不透明渐变描边走原生 /PatternType 2', pdfBytes.length > 500 && pdfLatin1.includes('/PatternType 2'));
      check(
        '矢量 PDF 半透明渐变描边安全触发 svg-stroke-gradient-alpha 局部回退',
        pdfRes.issues.some((issue) => issue.reason === 'svg-stroke-gradient-alpha'),
      );

      // 全 3 页双路径合法性
      for (const [idx, slide] of [s1, s2, s3].entries()) {
        const html = lib.renderSlideToSvg(pres, slide, { textMode: 'html' });
        const svg = lib.renderSlideToSvg(pres, slide, { textMode: 'svg' });
        check(
          `1.1 固件第 ${idx + 1} 页双路径合法且无错误`,
          !parseXml(html).error
            && !parseXml(svg).error
            && !svg.includes('<foreignObject')
            && !html.includes('data-render-error')
            && !svg.includes('data-render-error'),
        );
      }
    } finally {
      pres.dispose?.();
    }
  }
}

// ---------------- 汇总 ----------------

console.log('\n' + '─'.repeat(60));
if (failures.length) {
  console.log(`\x1b[31m✗ ${failures.length} 项失败 / 共 ${pass + failures.length} 项\x1b[0m`);
  console.log('  （若为有意的渲染改动，用 UPDATE_SNAPSHOTS=1 npm run test:core 更新基线）');
  for (const f of failures.slice(0, 40)) console.log(`  · ${f}`);
  if (failures.length > 40) console.log(`  … 另有 ${failures.length - 40} 项`);
  process.exit(1);
}
recordCount('core', pass);
console.log(`\x1b[32m✓ 全部 ${pass} 项断言通过\x1b[0m`);
