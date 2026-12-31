/**
 * 微软在线 PPT 渲染对照工具（`office-compare-core.mjs` + `compare-office.mjs`）离线确定性测试。
 *
 * 全程零外网请求：覆盖公网 HTTPS 安全校验、`--public-base` 映射、像素级工具栏与留白自动裁切、
 * 深色/纯色/带页脚页防误裁守卫、动画 `--step` 可见性与 `after: 'dim'` 结算、以及真实固件的
 * `--reference` 端到端 `metrics.json` + 单文件自包含 `compare.html` 产出。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';
import { captureOfficeOnlineScreenshot } from './compare-office.mjs';
import {
  OFFICE_EMBED_ENDPOINT,
  OFFICE_ENGINE_NAME,
  OFFICE_VIEW_ENDPOINT,
  analyzeFrameReadiness,
  applySettledStylesToSvg,
  buildOfficeEmbedUrl,
  buildOfficeViewUrl,
  detectSlideViewportCrop,
  formatMissingPublicUrlHelp,
  frameDiffRatio,
  isPublicHttpsUrl,
  parseCompareOfficeArgs,
  resolveCompareSource,
  resolvePublicUrlFromBase,
  resolveSlideStepState,
} from './lib/office-compare-core.mjs';

const root = resolve(import.meta.dirname, '..');
const outRoot = join(root, 'out/test-compare-office');
rmSync(outRoot, { recursive: true, force: true });
mkdirSync(outRoot, { recursive: true });

/* ── 像素合成测试工具 ───────────────────────────────── */

function createCanvas(width, height, rgb) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return data;
}

function fillRect(data, width, height, x0, y0, w, h, rgb) {
  const xs = Math.max(0, Math.round(x0));
  const ys = Math.max(0, Math.round(y0));
  const xe = Math.min(width, Math.round(x0 + w));
  const ye = Math.min(height, Math.round(y0 + h));
  for (let y = ys; y < ye; y++) {
    for (let x = xs; x < xe; x++) {
      const o = (y * width + x) * 4;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
      data[o + 3] = 255;
    }
  }
}

function strokeRect(data, width, height, x0, y0, w, h, rgb) {
  fillRect(data, width, height, x0, y0, w, 1, rgb);
  fillRect(data, width, height, x0, y0 + h - 1, w, 1, rgb);
  fillRect(data, width, height, x0, y0, 1, h, rgb);
  fillRect(data, width, height, x0 + w - 1, y0, 1, h, rgb);
}

function writeTestPng(filePath, data, width, height) {
  const png = new PNG({ width, height });
  png.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  writeFileSync(filePath, PNG.sync.write(png));
}

function assertCropNear(got, want, tolerance, label) {
  assert.ok(Math.abs(got.x - want.x) <= tolerance, `${label} x 偏差过大：got=${got.x}, want=${want.x}`);
  assert.ok(Math.abs(got.y - want.y) <= tolerance, `${label} y 偏差过大：got=${got.y}, want=${want.y}`);
  assert.ok(Math.abs(got.width - want.width) <= tolerance * 2, `${label} width 偏差过大：got=${got.width}, want=${want.width}`);
  assert.ok(Math.abs(got.height - want.height) <= tolerance * 2, `${label} height 偏差过大：got=${got.height}, want=${want.height}`);
}

/* ── 1. 公网 HTTPS 安全校验与 Office URL 构造 ──────── */

{
  const okUrls = [
    'https://unstone.github.io/web-ppt-samples/samples/showcase.pptx',
    'https://cdn.jsdelivr.net/gh/unStone/web-ppt-samples/samples/my deck.pptx',
    'https://example.com:8443/decks/demo.ppt?v=1',
    'https://93.184.216.34/public/deck.pptx',
    'https://[2606:2800:220:1:248:1893:25c8:1946]/public/deck.pptx',
  ];
  for (const url of okUrls) {
    assert.equal(isPublicHttpsUrl(url), true, `应放行合法公网 HTTPS 地址：${url}`);
  }

  const badUrls = [
    '',
    'not-a-url',
    'http://example.com/a.pptx',
    'file:///Users/test/a.pptx',
    'blob:https://example.com/1234',
    'data:application/octet-stream;base64,AAAA',
    'javascript:alert(1)',
    'ftp://example.com/a.pptx',
    'https://user:pass@example.com/a.pptx',
    'https://user@example.com/a.pptx',
    'https://:pass@example.com/a.pptx',
    'https://@example.com/a.pptx',
    'https://localhost/a.pptx',
    'https://localhost./a.pptx',
    'https://sub.localhost/a.pptx',
    'https://printer.local/a.pptx',
    'https://api.internal/a.pptx',
    'https://router.home.arpa/a.pptx',
    'https://intranet/a.pptx',
    'https://0.0.0.0/a.pptx',
    'https://10.0.0.8/a.pptx',
    'https://100.64.0.1/a.pptx',
    'https://127.0.0.1/a.pptx',
    'https://127.1/a.pptx',
    'https://2130706433/a.pptx',
    'https://0x7f000001/a.pptx',
    'https://169.254.169.254/latest/meta-data',
    'https://172.16.4.2/a.pptx',
    'https://172.31.255.254/a.pptx',
    'https://192.0.2.1/a.pptx',
    'https://192.168.1.20/a.pptx',
    'https://198.18.0.1/a.pptx',
    'https://224.0.0.1/a.pptx',
    'https://255.255.255.255/a.pptx',
    'https://[::]/a.pptx',
    'https://[::1]/a.pptx',
    'https://[0:0:0:0:0:0:0:1]/a.pptx',
    'https://[fc00::1]/a.pptx',
    'https://[fd12:3456::1]/a.pptx',
    'https://[fe80::1]/a.pptx',
    'https://[fe90::1]/a.pptx',
    'https://[ff02::1]/a.pptx',
    'https://[2001:db8::1]/a.pptx',
    'https://[::ffff:127.0.0.1]/a.pptx',
    'https://[::ffff:10.0.0.5]/a.pptx',
    'https://[::ffff:192.168.1.1]/a.pptx',
    'https://[::ffff:169.254.169.254]/a.pptx',
    'https://[::ffff:0:127.0.0.1]/a.pptx',
    'https://[2002:7f00:1::]/a.pptx',
    'https://[2002:a00:1::]/a.pptx',
    'https://[100::1]/a.pptx',
    'https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/a.pptx',
    'https://[2001:2::1]/a.pptx',
    'https://[2001:20::1]/a.pptx',
    'https://[64:ff9b::10.0.0.1]/a.pptx',
  ];
  for (const bad of badUrls) {
    assert.equal(isPublicHttpsUrl(bad), false, `应拒绝非公网或非 HTTPS 地址：${bad}`);
    assert.throws(() => buildOfficeEmbedUrl(bad), RangeError);
    assert.throws(() => buildOfficeViewUrl(bad), RangeError);
  }

  const sampleUrl = 'https://unstone.github.io/web-ppt-samples/samples/showcase.pptx';
  assert.equal(buildOfficeEmbedUrl(sampleUrl), `${OFFICE_EMBED_ENDPOINT}?src=${encodeURIComponent(sampleUrl)}`);
  assert.equal(
    buildOfficeEmbedUrl(sampleUrl, { slide: 3 }),
    `${OFFICE_EMBED_ENDPOINT}?src=${encodeURIComponent(sampleUrl)}&wdSlideIndex=3`,
  );
  assert.equal(buildOfficeViewUrl(sampleUrl), `${OFFICE_VIEW_ENDPOINT}?src=${encodeURIComponent(sampleUrl)}`);
  assert.throws(() => buildOfficeEmbedUrl(sampleUrl, { slide: 0 }), RangeError);
  assert.throws(() => buildOfficeEmbedUrl(sampleUrl, { slide: 1.5 }), RangeError);
}

/* ── 2. 参数解析与 --public-base 映射 ────────────────── */

{
  assert.equal(
    resolvePublicUrlFromBase('https://unstone.github.io/web-ppt/', 'fixtures/showcase.pptx'),
    'https://unstone.github.io/web-ppt/fixtures/showcase.pptx',
  );
  assert.equal(
    resolvePublicUrlFromBase('https://unstone.github.io/web-ppt', './fixtures/sub dir/my deck.pptx'),
    'https://unstone.github.io/web-ppt/fixtures/sub%20dir/my%20deck.pptx',
  );
  assert.throws(() => resolvePublicUrlFromBase('https://127.0.0.1/web-ppt', 'fixtures/showcase.pptx'), RangeError);
  assert.throws(() => resolvePublicUrlFromBase('https://example.com/base', '../secret.pptx'), RangeError);
  assert.throws(() => resolvePublicUrlFromBase('https://example.com/base', '/etc/passwd'), RangeError);
  assert.throws(() => resolvePublicUrlFromBase('https://example.com/base?token=1', 'fixtures/showcase.pptx'), RangeError);

  const parsed = parseCompareOfficeArgs([
    'fixtures/showcase.pptx',
    '--public-base=https://example.com/repo',
    '--slide',
    '2',
    '--step',
    '1',
    '--width',
    '960',
    '--wait-ms',
    '3000',
    '--out',
    'out/custom',
  ]);
  assert.equal(parsed.slide, 2);
  assert.equal(parsed.step, 1);
  assert.equal(parsed.width, 960);
  assert.equal(parsed.waitMs, 3000);
  assert.equal(parsed.outDir, 'out/custom');

  const mapped = resolveCompareSource(parsed, { repoRelativePath: 'fixtures/showcase.pptx' });
  assert.equal(mapped.mode, 'office-online');
  assert.equal(mapped.publicUrl, 'https://example.com/repo/fixtures/showcase.pptx');
  assert.equal(
    mapped.embedUrl,
    `${OFFICE_EMBED_ENDPOINT}?src=${encodeURIComponent('https://example.com/repo/fixtures/showcase.pptx')}&wdSlideIndex=2`,
  );

  // 直接传公网 HTTPS URL
  const direct = resolveCompareSource(parseCompareOfficeArgs(['https://example.com/decks/demo.pptx', '--slide', '4']));
  assert.equal(direct.mode, 'office-online');
  assert.equal(direct.inputIsUrl, true);
  assert.equal(direct.deckName, 'demo');
  assert.match(direct.embedUrl, /wdSlideIndex=4$/);

  // 传 http:// 必须立即作为非公网 URL 拒绝，不能静默当成本地文件名
  assert.throws(() => resolveCompareSource(parseCompareOfficeArgs(['http://example.com/demo.pptx'])), RangeError);

  // 无公网地址且无 --reference
  const missing = resolveCompareSource(parseCompareOfficeArgs(['fixtures/showcase.pptx']));
  assert.equal(missing.mode, 'missing-public-url');
  const helpText = formatMissingPublicUrlHelp('fixtures/showcase.pptx');
  assert.match(helpText, /--public-url/);
  assert.match(helpText, /--public-base/);
  assert.match(helpText, /--reference/);
  assert.match(helpText, /OneDrive/);
  assert.match(helpText, /compare:libreoffice/);
  assert.match(helpText, /test:edit:powerpoint/);

  // 互斥与非法参数
  assert.throws(
    () => parseCompareOfficeArgs(['a.pptx', '--public-url', 'https://example.com/a.pptx', '--public-base', 'https://example.com']),
    RangeError,
  );
  assert.throws(() => parseCompareOfficeArgs(['a.pptx', '--slide', '0']), RangeError);
  assert.throws(() => parseCompareOfficeArgs(['a.pptx', '--step', '-1']), RangeError);
  assert.throws(() => parseCompareOfficeArgs(['a.pptx', '--width', '100']), RangeError);
  assert.throws(() => parseCompareOfficeArgs(['a.pptx', '--unknown']), RangeError);
}

/* ── 3. detectSlideViewportCrop 多种场景与防误裁守卫 ── */

{
  // 场景 A：16:9 白底页（1280×720）+ 底部 40px 深灰工具栏（含白字图标）
  {
    const W = 1280;
    const H = 760;
    const rgba = createCanvas(W, H, [255, 255, 255]);
    fillRect(rgba, W, H, 120, 100, 400, 140, [46, 117, 182]);
    fillRect(rgba, W, H, 640, 260, 480, 240, [237, 125, 49]);
    // 底部 40px 深灰工具栏 + 左右图标
    fillRect(rgba, W, H, 0, 720, W, 40, [43, 43, 43]);
    fillRect(rgba, W, H, 24, 732, 80, 16, [220, 220, 220]);
    fillRect(rgba, W, H, 1160, 732, 96, 16, [220, 220, 220]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, true);
    assertCropNear(crop, { x: 0, y: 0, width: 1280, height: 720 }, 2, '16:9 白底 + 底部深灰工具栏');
  }

  // 场景 B：1280×720 视口中同色深灰舞台（#262626）+ 同色底部 36px 工具栏图标（带留白缝隙）+ 1152×648 居中 16:9 页
  {
    const W = 1280;
    const H = 720;
    const rgba = createCanvas(W, H, [38, 38, 38]);
    // 幻灯片画布 (64, 18, 1152, 648)，下方留 26px 纯背景缝隙后再出现底栏图标
    fillRect(rgba, W, H, 64, 18, 1152, 648, [250, 250, 250]);
    fillRect(rgba, W, H, 160, 120, 420, 180, [46, 117, 182]);
    fillRect(rgba, W, H, 20, 694, 70, 16, [210, 210, 210]);
    fillRect(rgba, W, H, 1180, 694, 76, 16, [210, 210, 210]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, true);
    assertCropNear(crop, { x: 64, y: 18, width: 1152, height: 648 }, 2, '同色舞台与工具栏 + 居中 16:9');
  }

  // 场景 C：1440×900 浅色 Office Web（88px 顶部功能区 + 32px 底栏 + #e6e6e6 舞台 + 1280×720 白底页）
  {
    const W = 1440;
    const H = 900;
    const rgba = createCanvas(W, H, [230, 230, 230]);
    fillRect(rgba, W, H, 0, 0, W, 88, [243, 242, 241]);
    fillRect(rgba, W, H, 20, 24, 220, 24, [80, 80, 80]);
    fillRect(rgba, W, H, 0, 868, W, 32, [243, 242, 241]);
    fillRect(rgba, W, H, 1300, 876, 110, 16, [90, 90, 90]);
    fillRect(rgba, W, H, 80, 118, 1280, 720, [255, 255, 255]);
    fillRect(rgba, W, H, 200, 220, 500, 220, [112, 173, 71]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, true);
    assertCropNear(crop, { x: 80, y: 118, width: 1280, height: 720 }, 2, '浅色顶栏 + 底栏 + 灰舞台 16:9');
  }

  // 场景 D：4:3 幻灯片（960×720）置于 1280×760 视口，左右纯黑边 + 底部 40px 工具栏
  {
    const W = 1280;
    const H = 760;
    const rgba = createCanvas(W, H, [0, 0, 0]);
    fillRect(rgba, W, H, 160, 0, 960, 720, [255, 255, 255]);
    fillRect(rgba, W, H, 240, 120, 360, 160, [192, 80, 77]);
    fillRect(rgba, W, H, 0, 720, W, 40, [40, 40, 40]);
    fillRect(rgba, W, H, 30, 732, 80, 16, [200, 200, 200]);
    const crop = detectSlideViewportCrop(rgba, W, H, 4 / 3);
    assert.equal(crop.cropped, true);
    assertCropNear(crop, { x: 160, y: 0, width: 960, height: 720 }, 2, '4:3 黑边 + 底部工具栏');
  }

  // 场景 E：纯白舞台 + 1px 细灰框 + 32px 浅灰底栏（1280×720 视口缩进为 1224×688）
  {
    const W = 1280;
    const H = 720;
    const rgba = createCanvas(W, H, [255, 255, 255]);
    strokeRect(rgba, W, H, 28, 0, 1224, 688, [210, 210, 210]);
    fillRect(rgba, W, H, 200, 160, 500, 200, [46, 117, 182]);
    fillRect(rgba, W, H, 0, 688, W, 32, [242, 242, 242]);
    fillRect(rgba, W, H, 20, 698, 90, 12, [100, 100, 100]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, true);
    assertCropNear(crop, { x: 28, y: 0, width: 1224, height: 688 }, 3, '白舞台细框 + 浅灰底栏');
  }

  // 场景 F：深色主题幻灯片（#1e2430）置于 1280×800 黑舞台 + 40px 深灰底栏，不得吃掉深色底边
  {
    const W = 1280;
    const H = 800;
    const rgba = createCanvas(W, H, [0, 0, 0]);
    fillRect(rgba, W, H, 16, 29, 1248, 702, [30, 36, 48]);
    fillRect(rgba, W, H, 320, 240, 640, 200, [245, 245, 245]);
    fillRect(rgba, W, H, 0, 760, W, 40, [43, 43, 43]);
    fillRect(rgba, W, H, 1180, 772, 80, 16, [220, 220, 220]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, true);
    assertCropNear(crop, { x: 16, y: 29, width: 1248, height: 702 }, 2, '深色幻灯片 + 黑舞台底栏');
  }

  // 对抗守卫 6：已对齐 16:9 浅灰图表页（图表 + 8px 缝隙 + 底部图例），不得把图例误判为底栏
  {
    const W = 1280;
    const H = 720;
    const rgba = createCanvas(W, H, [245, 247, 251]);
    fillRect(rgba, W, H, 140, 179, 1000, 436, [46, 117, 182]);
    fillRect(rgba, W, H, 340, 623, 600, 28, [80, 90, 105]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, false, '图表与图例间的 8px 缝隙不得误触发底栏裁切');
    assert.deepEqual({ x: crop.x, y: crop.y, width: crop.width, height: crop.height }, { x: 0, y: 0, width: 1280, height: 720 });
  }

  // 对抗守卫 7：已对齐 1280×840 页内 86% 居中地图卡片，及剥完 40px 底栏后的 1280×720 白底/深灰底 88% 居中卡片，严禁四边内缩误裁
  {
    const mapRgba = createCanvas(1280, 840, [248, 249, 252]);
    fillRect(mapRgba, 1280, 840, 91, 60, 1097, 720, [220, 232, 245]);
    const mapCrop = detectSlideViewportCrop(mapRgba, 1280, 840, 1280 / 840);
    assert.equal(mapCrop.cropped, false, '已对齐 1280×840 页内 86% 卡片不得误裁');

    for (const [label, bgRgb, cardRgb] of [
      ['白底 88% 卡片', [255, 255, 255], [235, 242, 250]],
      ['深灰底 88% 卡片', [30, 30, 30], [245, 245, 245]],
    ]) {
      const W = 1280;
      const H = 760;
      const rgba = createCanvas(W, H, bgRgb);
      fillRect(rgba, W, H, 76, 43, 1128, 634, cardRgb);
      fillRect(rgba, W, H, 0, 720, W, 40, [43, 43, 43]);
      fillRect(rgba, W, H, 24, 732, 80, 16, [220, 220, 220]);
      const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
      assert.equal(crop.cropped, true);
      assertCropNear(crop, { x: 0, y: 0, width: 1280, height: 720 }, 1, `去底栏后 ${label} 不得继续内缩裁切`);
    }
  }

  // 对抗守卫 1：已对齐 16:9 白底页，中央只有小块文字，严禁裁进内容区
  {
    const W = 1280;
    const H = 720;
    const rgba = createCanvas(W, H, [255, 255, 255]);
    fillRect(rgba, W, H, 420, 260, 440, 120, [30, 30, 30]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, false, '已对齐白底小内容页不得误裁');
    assert.deepEqual({ x: crop.x, y: crop.y, width: crop.width, height: crop.height }, { x: 0, y: 0, width: 1280, height: 720 });
  }

  // 对抗守卫 2：已对齐 16:9 深蓝底页 + 居中 16:9 白色卡片（75% 尺寸），严禁把卡片误认成整页
  {
    const W = 1280;
    const H = 720;
    const rgba = createCanvas(W, H, [20, 32, 54]);
    fillRect(rgba, W, H, 160, 90, 960, 540, [255, 255, 255]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, false, '有色深底页内嵌卡片不得误裁');
    assert.deepEqual({ x: crop.x, y: crop.y, width: crop.width, height: crop.height }, { x: 0, y: 0, width: 1280, height: 720 });
  }

  // 对抗守卫 3：已对齐 16:9 中性深灰页 + 居中 75% 白色卡片，紧轴填充率守卫防止误裁
  {
    const W = 1280;
    const H = 720;
    const rgba = createCanvas(W, H, [28, 28, 28]);
    fillRect(rgba, W, H, 160, 90, 960, 540, [255, 255, 255]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, false, '中性深灰页内嵌 75% 卡片不得误裁');
    assert.deepEqual({ x: crop.x, y: crop.y, width: crop.width, height: crop.height }, { x: 0, y: 0, width: 1280, height: 720 });
  }

  // 对抗守卫 4：已对齐 16:9 深灰页自带 50px 页内页脚条，不得误判为 Office 工具栏
  {
    const W = 1280;
    const H = 720;
    const rgba = createCanvas(W, H, [31, 31, 31]);
    fillRect(rgba, W, H, 80, 80, 500, 120, [235, 235, 235]);
    fillRect(rgba, W, H, 0, 670, W, 50, [46, 46, 46]);
    const crop = detectSlideViewportCrop(rgba, W, H, 16 / 9);
    assert.equal(crop.cropped, false, '已对齐页内自带页脚条不得误删');
    assert.deepEqual({ x: crop.x, y: crop.y, width: crop.width, height: crop.height }, { x: 0, y: 0, width: 1280, height: 720 });
  }

  // 对抗守卫 5：纯色整页（全白 / 全黑 / 全蓝）保持原尺寸不裁切
  for (const [label, rgb] of [
    ['纯白', [255, 255, 255]],
    ['纯黑', [0, 0, 0]],
    ['纯蓝', [46, 117, 182]],
  ]) {
    const rgba = createCanvas(1280, 720, rgb);
    const crop = detectSlideViewportCrop(rgba, 1280, 720, 16 / 9);
    assert.equal(crop.cropped, false, `${label}纯色页不得误裁`);
    assert.equal(crop.width, 1280);
    assert.equal(crop.height, 720);
  }

  // 场景 G：4:3 白底页直接铺在 16:9 纯白画布里（无外框色差），按中心 4:3 安全回退
  {
    const rgba = createCanvas(1280, 720, [255, 255, 255]);
    fillRect(rgba, 1280, 720, 420, 220, 440, 240, [46, 117, 182]);
    const crop = detectSlideViewportCrop(rgba, 1280, 720, 4 / 3);
    assert.equal(crop.cropped, true);
    assert.deepEqual({ x: crop.x, y: crop.y, width: crop.width, height: crop.height }, { x: 160, y: 0, width: 960, height: 720 });
  }
}

/* ── 4. 帧就绪与稳定性判定 ───────────────────────────── */

{
  const blank = createCanvas(320, 180, [255, 255, 255]);
  assert.equal(analyzeFrameReadiness(blank, 320, 180).ready, false, '纯白空屏应判为未就绪');
  const painted = createCanvas(320, 180, [255, 255, 255]);
  fillRect(painted, 320, 180, 80, 50, 120, 60, [46, 117, 182]);
  assert.equal(analyzeFrameReadiness(painted, 320, 180).ready, true, '含实质图形的画布应判为就绪');
  assert.equal(frameDiffRatio(painted, painted, 320, 180), 0);
  assert.ok(frameDiffRatio(blank, painted, 320, 180) > 0.05);
}

/* ── 5. 动画步可见性、after: 'dim' 与 visibility 守卫 ── */

{
  const syntheticSlide = {
    elements: [
      { kind: 'group', id: 10, children: [{ kind: 'shape', id: 11 }] },
      { kind: 'shape', id: 20 },
      { kind: 'shape', id: 30 },
    ],
    animations: [
      // 第 0 批：进页自动触发（withPrev）——组合 10 入场
      { target: 10, kind: 'entrance', effect: 'fade', trigger: 'withPrev', clickGroup: 0 },
      // 第 1 批：点击 1 —— 形状 20 入场并设定 after: 'dim'
      { target: 20, kind: 'entrance', effect: 'fade', trigger: 'click', clickGroup: 1, after: 'dim' },
      // 第 2 批：点击 2 —— 形状 30 沿路径移动 + 组合 10 退场
      {
        target: 30,
        kind: 'motion',
        effect: 'path',
        trigger: 'click',
        clickGroup: 2,
        motionPath: [
          [0, 0],
          [120, -40],
        ],
      },
      { target: 10, kind: 'exit', effect: 'fade', trigger: 'withPrev', clickGroup: 2 },
      // 第 3 批：点击 3 —— 形状 20 退场（验证 dim 后退场被隐藏，不残留半透明可见）
      { target: 20, kind: 'exit', effect: 'fade', trigger: 'click', clickGroup: 3 },
    ],
  };

  // step=0：进页自动批次（第 0 批）已播完，组合 10 可见，形状 20 尚未入场（隐藏）
  const s0 = resolveSlideStepState(syntheticSlide, 0);
  assert.equal(s0.autoStartGroups, 1);
  assert.equal(s0.completedGroups, 1);
  assert.deepEqual(s0.hiddenElementIds, [20]);
  assert.deepEqual(s0.settledStyles, {});

  // step=1：形状 20 入场并按 after: 'dim' 结算为 opacity: 0.4
  const s1 = resolveSlideStepState(syntheticSlide, 1);
  assert.deepEqual(s1.hiddenElementIds, []);
  assert.deepEqual(s1.settledStyles, { 20: { opacity: '0.4' } });

  // step=2：组合 10 退场隐藏，形状 30 路径终点位移，形状 20 保持 dim
  const s2 = resolveSlideStepState(syntheticSlide, 2);
  assert.deepEqual(s2.hiddenElementIds, [10]);
  assert.deepEqual(s2.settledStyles, {
    20: { opacity: '0.4' },
    30: { transform: 'translate(120px, -40px)' },
  });

  // step=3：形状 20 退场后归入隐藏集，不再写入 settledStyles
  const s3 = resolveSlideStepState(syntheticSlide, 3);
  assert.deepEqual(s3.hiddenElementIds, [10, 20]);
  assert.deepEqual(s3.settledStyles, {
    30: { transform: 'translate(120px, -40px)' },
  });

  // SVG 注入：已隐藏组合保持 hidden、绝不出现 visibility:visible，路径用 SVG transform 属性
  const rawSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200">'
    + '<g data-el="10" style="visibility:hidden;transform-box:fill-box;transform-origin:center">'
    + '<g data-el="11" style="transform-box:fill-box;transform-origin:center"><rect x="10" y="10" width="30" height="30" fill="#2e75b6"/></g></g>'
    + '<g data-el="20" style="transform-box:fill-box;transform-origin:center"><rect x="50" y="50" width="60" height="40" fill="#70ad47"/></g>'
    + '<g data-el="30" style="transform-box:fill-box;transform-origin:center"><rect x="160" y="60" width="80" height="40" fill="#c55a11"/></g>'
    + '</svg>';
  const styled = applySettledStylesToSvg(
    rawSvg,
    {
      10: { opacity: '0.4', visibility: 'visible' },
      11: { visibility: 'visible', opacity: '0.4' },
      20: { opacity: '0.4', visibility: 'visible' },
      30: { transform: 'translate(120px, -40px)' },
    },
    { 30: { cx: 200, cy: 80 } },
  );
  assert.doesNotMatch(styled, /visibility\s*:\s*visible/i, '严禁向任何元素写入 visibility:visible');
  assert.match(styled, /<g data-el="10" style="visibility:hidden;transform-box:fill-box;transform-origin:center">/);
  assert.match(styled, /<g data-el="20" style="transform-box:fill-box;transform-origin:center;opacity:0\.4;">/);
  assert.match(styled, /<g data-el="30" transform="translate\(120 -40\)" style="transform-box:fill-box;transform-origin:center">/);

  // 对象型 scale / rotation / emphasis（含 fallbackReason）与 Resvg 真实像素渲染校验
  const objectSlide = {
    elements: [
      { kind: 'shape', id: 40, x: 40, y: 40, w: 80, h: 40 },
      { kind: 'shape', id: 41, x: 160, y: 40, w: 80, h: 40 },
      { kind: 'shape', id: 42, x: 280, y: 40, w: 80, h: 40 },
      { kind: 'shape', id: 43, x: 40, y: 120, w: 80, h: 40 },
      { kind: 'shape', id: 44, x: 160, y: 120, w: 80, h: 40 },
    ],
    animations: [
      {
        target: 40,
        kind: 'entrance',
        effect: 'grow',
        trigger: 'click',
        clickGroup: 0,
        scale: { fromX: 0, fromY: 0, toX: 1, toY: 1 },
        rotation: { from: 0, to: 90 },
      },
      {
        target: 41,
        kind: 'emphasis',
        effect: 'grow',
        trigger: 'withPrev',
        clickGroup: 0,
        scale: { fromX: 1, fromY: 1, toX: 1.5, toY: 1.2 },
      },
      { target: 42, kind: 'emphasis', effect: 'fade', trigger: 'withPrev', clickGroup: 0 },
      {
        target: 43,
        kind: 'emphasis',
        effect: 'fade',
        trigger: 'withPrev',
        clickGroup: 0,
        fallbackReason: 'unsupported-animation-preset',
      },
      { target: 44, kind: 'emphasis', effect: 'spin', trigger: 'withPrev', clickGroup: 0 },
    ],
  };
  const objState = resolveSlideStepState(objectSlide, 1);
  assert.deepEqual(objState.settledStyles[40], { transform: 'scale(1) rotate(90deg)' });
  assert.deepEqual(objState.settledStyles[41], { transform: 'scale(1.5, 1.2)' });
  assert.deepEqual(objState.settledStyles[42], { opacity: '0.5' });
  assert.deepEqual(objState.settledStyles[43], { opacity: '1' });
  assert.deepEqual(objState.settledStyles[44], { transform: 'rotate(360deg)' });
  assert.doesNotMatch(JSON.stringify(objState.settledStyles), /\[object Object\]/, '不得把对象型 scale/rotation 拼成 [object Object]');

  // 验证 rotate(45deg) 与 scale(1.5) 转为 SVG transform 属性后，Resvg 确实产出像素变化
  const rotateBaseSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120">'
    + '<g data-el="41" style="transform-box:fill-box;transform-origin:center"><g transform="translate(40 40)"><rect width="80" height="40" fill="#2e75b6"/></g></g>'
    + '</svg>';
  const rotateStyledSvg = applySettledStylesToSvg(rotateBaseSvg, { 41: { transform: 'rotate(45deg)' } }, { 41: { cx: 80, cy: 60 } });
  assert.match(rotateStyledSvg, /transform="rotate\(45 80 60\)"/);
  const basePng = PNG.sync.read(Buffer.from(new Resvg(rotateBaseSvg, { background: 'white' }).render().asPng()));
  const rotPng = PNG.sync.read(Buffer.from(new Resvg(rotateStyledSvg, { background: 'white' }).render().asPng()));
  assert.ok(frameDiffRatio(basePng.data, rotPng.data, basePng.width, basePng.height) > 0.02, 'Resvg 必须正确渲染 rotate 终态变换');
}

/* ── 5.5 Chrome CDP Page.navigate 期间崩溃清理守卫 ─── */

{
  const crashProfileRoot = join(outRoot, 'chrome-crash-profiles');
  mkdirSync(crashProfileRoot, { recursive: true });
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const signals = [];
  let createdProfile = null;
  try {
    await assert.rejects(
      captureOfficeOnlineScreenshot({
        embedUrl: 'https://view.officeapps.live.com/op/embed.aspx?src=https%3A%2F%2Fexample.com%2Fa.pptx',
        viewportWidth: 1280,
        viewportHeight: 776,
        slideStageHeight: 720,
        step: null,
        waitMs: 1000,
        profileBaseDir: crashProfileRoot,
        shutdownTimeoutMs: 60,
        spawnProcess: () => {
          const fakeChild = new EventEmitter();
          fakeChild.exitCode = null;
          fakeChild.signalCode = null;
          fakeChild.stderr = Object.assign(new EventEmitter(), { destroy() {} });
          fakeChild.unref = () => {};
          fakeChild.kill = (sig) => {
            signals.push(sig);
            // 故意忽略首次 SIGTERM，验证 finally 升级到 SIGKILL 并在退出后彻底删掉临时 profile
            if (sig === 'SIGKILL') {
              fakeChild.signalCode = 'SIGKILL';
              setTimeout(() => fakeChild.emit('close', null, 'SIGKILL'), 10);
            }
          };
          return fakeChild;
        },
        connectCdp: async ({ child, profile }) => {
          createdProfile = profile;
          const fakeSocket = new EventEmitter();
          fakeSocket.readyState = 1;
          fakeSocket.close = () => {
            fakeSocket.readyState = 3;
          };
          fakeSocket.send = (raw) => {
            const msg = JSON.parse(raw);
            if (msg.method === 'Page.navigate') {
              // 模拟 Chrome 在 Page.navigate 返回前异常触发 exit（但进程句柄尚未关闭，等待清理）
              setImmediate(() => {
                child.emit('exit', 139, null);
              });
              return;
            }
            setImmediate(() => {
              fakeSocket.emit('message', Buffer.from(JSON.stringify({ id: msg.id, result: {} })));
            });
          };
          return fakeSocket;
        },
      }),
      /Chrome 进程异常退出（code=139/,
    );
    await new Promise((r) => setTimeout(r, 40));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.equal(unhandled.length, 0, `Page.navigate 期间崩溃不得产生 UnhandledPromiseRejection：${unhandled[0]}`);
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL'], 'finally 必须先 SIGTERM 再升级 SIGKILL 清理未退出子进程');
  assert.ok(createdProfile && !existsSync(createdProfile), 'finally 必须彻底删除临时 Chrome profile 目录');
  assert.equal(readdirSync(crashProfileRoot).length, 0, '不得残留任何临时 profile 目录');
}

/* ── 6. CLI 端到端离线验证（真实固件 + --reference） ── */

const cliEntry = join(root, 'tooling/compare-office.mjs');

// 6.1 缺公网地址与 --reference 时给出清晰中文指引并以退出码 2 退出
{
  const missing = spawnSync(process.execPath, [cliEntry, 'fixtures/showcase.pptx'], { cwd: root, encoding: 'utf8' });
  assert.equal(missing.status, 2, `缺少公网地址时应以退出码 2 退出，实际 ${missing.status}`);
  assert.match(missing.stderr, /--public-url/);
  assert.match(missing.stderr, /--public-base/);
  assert.match(missing.stderr, /--reference/);
  assert.match(missing.stderr, /OneDrive/);
  assert.match(missing.stderr, /compare:libreoffice/);
  assert.match(missing.stderr, /test:edit:powerpoint/);
}

// 6.2 拒绝私网 --public-url
{
  const bad = spawnSync(process.execPath, [cliEntry, 'fixtures/showcase.pptx', '--public-url', 'https://127.0.0.1/showcase.pptx'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /公网 HTTPS/);
}

// 6.3 真实固件 showcase.pptx + 带工具栏/灰边的参考图，校验裁剪、metrics.json 与自包含 compare.html
{
  const showcaseOut = join(outRoot, 'showcase');
  const rawRefPath = join(outRoot, 'office-web-showcase-capture.png');
  const capW = 1280;
  const capH = 760;
  const capRgba = createCanvas(capW, capH, [255, 255, 255]);
  fillRect(capRgba, capW, capH, 100, 90, 520, 180, [46, 117, 182]);
  fillRect(capRgba, capW, capH, 0, 720, capW, 40, [43, 43, 43]);
  fillRect(capRgba, capW, capH, 24, 732, 90, 16, [220, 220, 220]);
  writeTestPng(rawRefPath, capRgba, capW, capH);

  const publicUrl = 'https://unstone.github.io/web-ppt-samples/samples/showcase.pptx';
  const res = spawnSync(
    process.execPath,
    [cliEntry, 'fixtures/showcase.pptx', '--reference', rawRefPath, '--public-url', publicUrl, '--slide', '1', '--out', showcaseOut],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(res.status, 0, `showcase 对照应成功：\n${res.stderr}`);

  const metricsPath = join(showcaseOut, 'metrics.json');
  const htmlPath = join(showcaseOut, 'compare.html');
  const refOutPath = join(showcaseOut, 'reference.png');
  const actualOutPath = join(showcaseOut, 'actual.png');
  for (const file of [metricsPath, htmlPath, refOutPath, actualOutPath]) {
    assert.ok(existsSync(file), `缺少输出产物：${file}`);
  }

  const metricsDoc = JSON.parse(readFileSync(metricsPath, 'utf8'));
  assert.equal(metricsDoc.engine, OFFICE_ENGINE_NAME);
  assert.equal(metricsDoc.sourceMode, 'local-reference');
  assert.equal(metricsDoc.slide, 1);
  assert.equal(metricsDoc.slideCount, 7);
  assert.equal(metricsDoc.step, null);
  assert.equal(metricsDoc.crop.cropped, true);
  assert.equal(metricsDoc.crop.height, 720);
  assert.equal(metricsDoc.externalUrl, buildOfficeViewUrl(publicUrl));
  assert.ok(metricsDoc.metrics.ssim >= -1 && metricsDoc.metrics.ssim <= 1, `SSIM 越界：${metricsDoc.metrics.ssim}`);
  assert.ok(metricsDoc.metrics.mae >= 0 && metricsDoc.metrics.mae <= 255, `MAE 越界：${metricsDoc.metrics.mae}`);
  assert.ok(metricsDoc.metrics.deltaMax >= 0 && metricsDoc.metrics.deltaMax <= 255, `Δmax 越界：${metricsDoc.metrics.deltaMax}`);
  assert.ok(
    metricsDoc.metrics.diffRatioPct >= 0 && metricsDoc.metrics.diffRatioPct <= 100,
    `差异像素占比越界：${metricsDoc.metrics.diffRatioPct}`,
  );

  // 校验输出 reference.png 已裁掉底部 40px 工具栏
  const croppedRefPng = PNG.sync.read(readFileSync(refOutPath));
  assert.equal(croppedRefPng.width, 1280);
  assert.equal(croppedRefPng.height, 720);

  // 自包含 compare.html 校验：零外链脚本/样式，语法合法，含控件与外链按钮
  const html = readFileSync(htmlPath, 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src=/i, 'compare.html 严禁引用外部脚本');
  assert.doesNotMatch(html, /<link[^>]+href=/i, 'compare.html 严禁引用外部样式表');
  assert.match(html, /Microsoft Office Online/);
  assert.match(html, /WebPPTCompare/);
  assert.match(html, /grayMetrics/);
  assert.match(html, /id="viewMode"/);
  assert.match(html, /id="op"/);
  assert.match(html, /id="splitPos"/);
  assert.match(html, /id="heat"/);
  assert.ok(html.includes(buildOfficeViewUrl(publicUrl)), 'compare.html 应提供 Office Online 外链打开按钮');

  // 抽取出最后一段交互脚本做语法校验，防止模板拼装引入 SyntaxError
  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 3, 'compare.html 应包含引擎、ssim 与交互三段内联经典脚本');
  new Function(scriptMatches[2][1]);

  // 拿刚产出的 actual.png 当参考图做自比对：SSIM 应接近 1，MAE 接近 0，且不误裁
  const selfOut = join(outRoot, 'showcase-self');
  const selfRes = spawnSync(
    process.execPath,
    [cliEntry, 'fixtures/showcase.pptx', '--reference', actualOutPath, '--slide', '1', '--out', selfOut],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(selfRes.status, 0, `自比对应成功：\n${selfRes.stderr}`);
  const selfDoc = JSON.parse(readFileSync(join(selfOut, 'metrics.json'), 'utf8'));
  assert.equal(selfDoc.crop.cropped, false, '与目标尺寸一致的幻灯片截图不应再被误裁');
  assert.ok(selfDoc.metrics.ssim >= 0.999, `自比对 SSIM 应 >= 0.999，实际 ${selfDoc.metrics.ssim}`);
  assert.ok(selfDoc.metrics.mae <= 0.1, `自比对 MAE 应 <= 0.1，实际 ${selfDoc.metrics.mae}`);
  assert.equal(selfDoc.metrics.diffRatioPct, 0);
}

// 6.4 含动画真实固件：验证 --step 0 与 --step 1 产出不同的隐藏状态与真实像素差异
{
  const dummyRef = join(outRoot, 'anim-ref.png');
  writeTestPng(dummyRef, createCanvas(1280, 720, [255, 255, 255]), 1280, 720);

  const step0Out = join(outRoot, 'anim-step0');
  const step1Out = join(outRoot, 'anim-step1');
  const runAnim = (step, outDir) =>
    spawnSync(
      process.execPath,
      [
        cliEntry,
        'fixtures/sample-editor-animations.pptx',
        '--reference',
        dummyRef,
        '--slide',
        '1',
        '--step',
        String(step),
        '--out',
        outDir,
      ],
      { cwd: root, encoding: 'utf8' },
    );

  const r0 = runAnim(0, step0Out);
  const r1 = runAnim(1, step1Out);
  assert.equal(r0.status, 0, `动画步 0 应成功：\n${r0.stderr}`);
  assert.equal(r1.status, 0, `动画步 1 应成功：\n${r1.stderr}`);

  const m0 = JSON.parse(readFileSync(join(step0Out, 'metrics.json'), 'utf8'));
  const m1 = JSON.parse(readFileSync(join(step1Out, 'metrics.json'), 'utf8'));
  assert.equal(m0.step, 0);
  assert.equal(m1.step, 1);
  assert.ok(m0.animation.hiddenElementIds.length > m1.animation.hiddenElementIds.length, '第 1 步入场后隐藏元素数应减少');

  const p0 = PNG.sync.read(readFileSync(join(step0Out, 'actual.png')));
  const p1 = PNG.sync.read(readFileSync(join(step1Out, 'actual.png')));
  assert.ok(frameDiffRatio(p0.data, p1.data, p0.width, p0.height) > 0.02, '动画第 0 步与第 1 步的渲染像素必须明显不同');

  const h1 = readFileSync(join(step1Out, 'compare.html'), 'utf8');
  assert.match(h1, /动画第 1 步/);

  // 进页自动播放固件：第 0 步已包含 onBegin 自动批次，第 1 步再多入场 C，第 2 步退场 B
  const auto0 = join(outRoot, 'autostart-0');
  const auto1 = join(outRoot, 'autostart-1');
  const auto2 = join(outRoot, 'autostart-2');
  for (const [step, dir] of [
    [0, auto0],
    [1, auto1],
    [2, auto2],
  ]) {
    const r = spawnSync(
      process.execPath,
      [cliEntry, 'fixtures/sample-animation-autostart.pptx', '--reference', dummyRef, '--slide', '1', '--step', String(step), '--out', dir],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, `autostart step ${step} 应成功：\n${r.stderr}`);
  }
  const am0 = JSON.parse(readFileSync(join(auto0, 'metrics.json'), 'utf8'));
  const am1 = JSON.parse(readFileSync(join(auto1, 'metrics.json'), 'utf8'));
  const am2 = JSON.parse(readFileSync(join(auto2, 'metrics.json'), 'utf8'));
  assert.equal(am0.animation.autoStartGroups, 1);
  assert.equal(am0.animation.completedGroups, 1);
  assert.deepEqual(am0.animation.hiddenElementIds, [4]);
  assert.deepEqual(am1.animation.hiddenElementIds, []);
  assert.deepEqual(am2.animation.hiddenElementIds, [3]);
}

// 6.5 真实固件自比对防误裁回归（sample-chart 第 4 页、sample-region-map 第 1 页）与 .ppt 位图内联回归（showcase.ppt 第 5 页）
{
  const dummyWhite = join(outRoot, 'dummy-1280x720.png');
  writeTestPng(dummyWhite, createCanvas(1280, 720, [255, 255, 255]), 1280, 720);

  for (const [label, fixture, slide] of [
    ['sample-chart-p4', 'fixtures/sample-chart.pptx', 4],
    ['sample-region-map-p1', 'fixtures/sample-region-map.pptx', 1],
  ]) {
    const seedOut = join(outRoot, `${label}-seed`);
    const selfOut = join(outRoot, `${label}-self`);
    const rSeed = spawnSync(process.execPath, [cliEntry, fixture, '--reference', dummyWhite, '--slide', String(slide), '--out', seedOut], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(rSeed.status, 0, `${label} 初始渲染失败：\n${rSeed.stderr}`);
    const rSelf = spawnSync(
      process.execPath,
      [cliEntry, fixture, '--reference', join(seedOut, 'actual.png'), '--slide', String(slide), '--out', selfOut],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(rSelf.status, 0, `${label} 自比对失败：\n${rSelf.stderr}`);
    const selfDoc = JSON.parse(readFileSync(join(selfOut, 'metrics.json'), 'utf8'));
    assert.equal(selfDoc.crop.cropped, false, `${label} 已对齐页面自比对不得误裁（got ${JSON.stringify(selfDoc.crop)}）`);
    assert.ok(selfDoc.metrics.ssim >= 0.999, `${label} 自比对 SSIM 应 >= 0.999，实际 ${selfDoc.metrics.ssim}`);
    assert.ok(selfDoc.metrics.mae <= 0.1, `${label} 自比对 MAE 应 <= 0.1，实际 ${selfDoc.metrics.mae}`);
  }

  // .ppt 二进制文件第 5 页含 6 张内嵌图片（parsePpt 走 URL.createObjectURL → blob:nodedata:），Node Resvg 渲染不得丢图
  const pptOut = join(outRoot, 'showcase-ppt-p5');
  const rPpt = spawnSync(
    process.execPath,
    [cliEntry, 'fixtures/showcase.ppt', '--reference', dummyWhite, '--slide', '5', '--out', pptOut],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(rPpt.status, 0, `showcase.ppt 第 5 页渲染失败：\n${rPpt.stderr}`);
  const pptActual = PNG.sync.read(readFileSync(join(pptOut, 'actual.png')));
  let nonWhitePixels = 0;
  for (let i = 0; i < pptActual.data.length; i += 4) {
    if (pptActual.data[i] < 245 || pptActual.data[i + 1] < 245 || pptActual.data[i + 2] < 245) nonWhitePixels++;
  }
  const nonWhiteRatio = nonWhitePixels / (pptActual.width * pptActual.height);
  assert.ok(
    nonWhiteRatio > 0.12,
    `showcase.ppt 第 5 页内嵌图片应完整渲染（非白像素占比 ${(nonWhiteRatio * 100).toFixed(2)}% 过低，疑似 blob:nodedata: 丢图）`,
  );
}

/* ── 7. 保留红线核对 ─────────────────────────────────── */

assert.ok(existsSync(join(root, 'tooling/compare-libreoffice.mjs')), '必须保留离线备选 compare-libreoffice.mjs');
assert.ok(existsSync(join(root, 'tooling/test-edit-powerpoint.ps1')), '必须保留 Windows PowerPoint 真机验收脚本');
assert.ok(existsSync(join(root, 'docs/engineering/powerpoint-runner.md')), '必须保留 Windows PowerPoint 真机文档');

console.log('test-compare-office 通过：公网 URL 安全校验 / 裁剪精度与防误裁 / 动画步渲染 / 真实固件对照与保留红线全部通过');
