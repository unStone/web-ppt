import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { bundleBrowser } from './lib/bundle-browser.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/site-office-compare');
mkdirSync(out, { recursive: true });

const entry = join(out, 'entry.mjs');
writeFileSync(
  entry,
  `export * as core from '@web-ppt/core';
export * as viewerCore from '@web-ppt/viewer-core';
export * as office from ${JSON.stringify(join(root, 'packages/site/src/office-compare.ts'))};
export * as openPage from ${JSON.stringify(join(root, 'packages/site/src/open-page.ts'))};
export * as presentMode from ${JSON.stringify(join(root, 'packages/site/src/present-mode.ts'))};
export * as sampleI18n from ${JSON.stringify(join(root, 'packages/site/src/i18n/en-samples.ts'))};
`,
);

const { core, viewerCore, office, openPage, presentMode, sampleI18n } = await bundleBrowser({
  root,
  entry,
  output: join(out, 'bundle.mjs'),
});

const SAMPLE_URL = 'https://unstone.github.io/web-ppt-samples/samples/wikipedia-education.pptx';
const SAMPLE_URL_SPACE = 'https://cdn.jsdelivr.net/gh/unStone/web-ppt-samples/samples/my deck.pptx';

// 1. URL 校验与地址构造
assert.equal(office.isPublicHttpsUrl(SAMPLE_URL), true);
assert.equal(office.isPublicHttpsUrl(SAMPLE_URL_SPACE), true);
for (const bad of [
  '',
  'http://unstone.github.io/web-ppt-samples/a.pptx',
  'file:///Users/test/a.pptx',
  'blob:https://unstone.github.io/1234',
  'data:application/octet-stream;base64,AAAA',
  'javascript:alert(1)',
  'https://user:pass@unstone.github.io/a.pptx',
  'https://localhost/a.pptx',
  'https://sub.localhost/a.pptx',
  'https://host.local/a.pptx',
  'https://127.0.0.1/a.pptx',
  'https://10.0.0.8/a.pptx',
  'https://192.168.1.20/a.pptx',
  'https://172.16.4.2/a.pptx',
  'https://169.254.10.2/a.pptx',
  'https://[::1]/a.pptx',
  'https://intranet/a.pptx',
]) {
  assert.equal(office.isPublicHttpsUrl(bad), false, `应拒绝非公网或非 HTTPS 地址：${bad}`);
  assert.throws(() => office.buildOfficeEmbedUrl(bad), RangeError);
  assert.throws(() => office.buildOfficeViewUrl(bad), RangeError);
}

assert.equal(
  office.buildOfficeEmbedUrl(SAMPLE_URL),
  `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(SAMPLE_URL)}`,
);
assert.equal(office.buildOfficeViewUrl(SAMPLE_URL), `https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(SAMPLE_URL)}`);

// 2. 查询串 compare=office 严格解析（默认关闭）
assert.equal(office.parseCompareParam(''), false);
assert.equal(office.parseCompareParam('?sample=wikipedia-education.pptx&p=37'), false);
assert.equal(office.parseCompareParam('?sample=wikipedia-education.pptx&compare=1'), false);
assert.equal(office.parseCompareParam('?sample=wikipedia-education.pptx&compare=other'), false);
assert.equal(office.parseCompareParam('?sample=wikipedia-education.pptx&p=37&compare=office'), true);

// 3. 隐私边界与 COI 降级判定
{
  const ok = office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL, isLocal: false, encrypted: false, isolated: false });
  assert.equal(ok.allowed, true);
  assert.equal(ok.mode, 'iframe');
  assert.equal(ok.reason, 'ok');
  assert.equal(ok.embedUrl, office.buildOfficeEmbedUrl(SAMPLE_URL));
  assert.equal(ok.externalUrl, office.buildOfficeViewUrl(SAMPLE_URL));
  assert.equal(ok.messageKey, null);

  // 本地拖入文件：哪怕传入 URL 也优先按本地文件阻断
  const local = office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL, isLocal: true, encrypted: false, isolated: false });
  assert.equal(local.allowed, false);
  assert.equal(local.mode, 'blocked');
  assert.equal(local.reason, 'local-file');
  assert.equal(local.embedUrl, null);
  assert.equal(local.externalUrl, null);
  assert.ok(local.messageKey && Object.hasOwn(sampleI18n.sampleMessages, local.messageKey));

  // 加密样本：阻断外发
  const encrypted = office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL, isLocal: false, encrypted: true, isolated: false });
  assert.equal(encrypted.allowed, false);
  assert.equal(encrypted.mode, 'blocked');
  assert.equal(encrypted.reason, 'encrypted');
  assert.equal(encrypted.embedUrl, null);
  assert.equal(encrypted.externalUrl, null);
  assert.ok(encrypted.messageKey && Object.hasOwn(sampleI18n.sampleMessages, encrypted.messageKey));

  // 非公网 URL：阻断
  const httpOnly = office.evaluateOfficeCompareEligibility({
    url: 'http://example.com/demo.pptx',
    isLocal: false,
    encrypted: false,
    isolated: false,
  });
  assert.equal(httpOnly.allowed, false);
  assert.equal(httpOnly.mode, 'blocked');
  assert.equal(httpOnly.reason, 'non-public-url');
  assert.equal(httpOnly.embedUrl, null);
  assert.ok(httpOnly.messageKey && Object.hasOwn(sampleI18n.sampleMessages, httpOnly.messageKey));

  // COI 开启：绝不提供 embedUrl，降级为 external-only
  const coi = office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL, isLocal: false, encrypted: false, isolated: true });
  assert.equal(coi.allowed, true);
  assert.equal(coi.mode, 'external-only');
  assert.equal(coi.reason, 'coi-blocked');
  assert.equal(coi.embedUrl, null);
  assert.equal(coi.externalUrl, office.buildOfficeViewUrl(SAMPLE_URL));
  assert.ok(coi.messageKey && Object.hasOwn(sampleI18n.sampleMessages, coi.messageKey));
}

// 4. JSDOM 面板行为：默认零 iframe / 打开挂载 / load 隐藏占位 / 超时兜底 / COI 降级零 iframe / 切样本与关闭销毁
{
  const dom = new JSDOM('<!doctype html><html><body><div id="officePane" hidden></div></body></html>');
  const container = dom.window.document.querySelector('#officePane');
  const pane = office.createOfficeComparePane(container, { slowTimeoutMs: 25 });

  // 默认关闭：零 iframe，容器保持 hidden
  assert.equal(pane.isOpen(), false);
  assert.equal(pane.mode(), null);
  assert.equal(container.hidden, true);
  assert.equal(container.querySelectorAll('iframe').length, 0);

  // 开启公开样本对比：按需创建 iframe
  const ok = office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL, isolated: false });
  pane.open(ok);
  assert.equal(pane.isOpen(), true);
  assert.equal(pane.mode(), 'iframe');
  assert.equal(container.hidden, false);

  const iframes = container.querySelectorAll('iframe');
  assert.equal(iframes.length, 1);
  const frame = iframes[0];
  assert.equal(frame.src, ok.embedUrl);
  assert.equal(frame.referrerPolicy, 'no-referrer');
  assert.match(frame.getAttribute('sandbox') ?? '', /allow-scripts/);
  assert.match(frame.getAttribute('sandbox') ?? '', /allow-same-origin/);
  assert.equal(frame.getAttribute('title'), 'Office 在线预览');

  const loading = container.querySelector('.office-pane-loading');
  const slow = container.querySelector('.office-pane-slow');
  assert.equal(loading.hidden, false);
  assert.equal(slow.hidden, true);

  // 超时后显露降级条
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(slow.hidden, false, '超时后应展示新标签页兜底提示条');

  // 触发 load 事件后隐藏 loading 与 slow
  frame.dispatchEvent(new dom.window.Event('load'));
  assert.equal(loading.hidden, true);
  assert.equal(slow.hidden, true);

  // 切换到 COI 模式：彻底销毁旧 iframe，渲染 external-only 降级视图且零 iframe
  const coi = office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL, isolated: true });
  pane.open(coi);
  assert.equal(pane.isOpen(), true);
  assert.equal(pane.mode(), 'external-only');
  assert.equal(container.querySelectorAll('iframe').length, 0, 'COI 模式下严禁创建跨源 iframe');
  const fallback = container.querySelector('.office-pane-fallback');
  assert.ok(fallback);
  assert.equal(fallback.dataset.compareReason, 'coi-blocked');
  const extLink = fallback.querySelector('a');
  assert.ok(extLink);
  assert.equal(extLink.href, coi.externalUrl);
  assert.equal(extLink.target, '_blank');
  assert.equal(extLink.rel, 'noopener noreferrer');

  // 切换到隐私阻断对象（本地/加密）：自动关闭并销毁内容
  pane.open(office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL, isLocal: true, isolated: false }));
  assert.equal(pane.isOpen(), false);
  assert.equal(pane.mode(), null);
  assert.equal(container.hidden, true);
  assert.equal(container.querySelectorAll('iframe').length, 0);

  // 再次打开后关闭：验证彻底销毁 iframe
  pane.open(office.evaluateOfficeCompareEligibility({ url: SAMPLE_URL_SPACE, isolated: false }));
  assert.equal(container.querySelectorAll('iframe').length, 1);
  assert.equal(container.querySelector('iframe').src, office.buildOfficeEmbedUrl(SAMPLE_URL_SPACE));
  pane.close();
  assert.equal(pane.isOpen(), false);
  assert.equal(container.hidden, true);
  assert.equal(container.querySelectorAll('iframe').length, 0);

  dom.window.close();
}

// 5. 静态接线与响应式样式 / 双语词条完整核对
{
  const samplesSrc = readFileSync(join(root, 'packages/site/src/samples.ts'), 'utf8');
  assert.match(samplesSrc, /createOfficeComparePane/);
  assert.match(samplesSrc, /evaluateOfficeCompareEligibility/);
  assert.match(samplesSrc, /parseCompareParam/);
  assert.match(samplesSrc, /preview-compare/);
  assert.match(samplesSrc, /setCompareActive\(false/);
  // 对比模式交互对齐：默认切换左侧为动画演示模式，翻页条归属左侧分栏而非跨双栏底部
  assert.match(samplesSrc, /viewer\.setAnimate\(true\)/);
  assert.match(samplesSrc, /if \(!present\.presenting\(\)\) viewer\?\.setAnimate\(false\)/);
  assert.match(samplesSrc, /viewer\.onAnimStep/);
  assert.match(samplesSrc, /preview-anim-toggle/);
  // 样本浮层与对比分屏放行原生外链打开，不再静默拦截点击
  assert.doesNotMatch(samplesSrc, /viewer\.onLinkClick\s*=\s*\(\)\s*=>\s*!present\.presenting\(\)/);
  assert.ok(
    samplesSrc.indexOf('<div class="demo-foot">') < samplesSrc.indexOf('<div class="preview-pane preview-pane-office"'),
    '.demo-foot 必须位于左侧 .preview-pane-local 内，避免对比模式下横跨左右两栏底部',
  );

  const cssSrc = readFileSync(join(root, 'packages/site/src/style.css'), 'utf8');
  assert.match(cssSrc, /\.preview-box\.is-comparing\s*\{/);
  assert.match(cssSrc, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(0,\s*1fr\)/);
  assert.match(cssSrc, /@media\s*\(max-width:\s*900px\)/);
  assert.match(cssSrc, /\.preview-box\.is-compare-animate\s+\.preview-stage/);
  assert.match(cssSrc, /\.stage\s+a\[href\]/);
  assert.match(cssSrc, /\.stage\s+a\[data-slide\]/);
  assert.match(cssSrc, /\.stage\s+a\[data-unsafe-href\]/);

  const requiredKeys = [
    '对比 Office',
    '与 Office 在线渲染分屏对比',
    '退出对比',
    'Web-PPT（本地）',
    '动画演示',
    '静态终态',
    '切换动画演示或静态终态，默认与 Office 演示模式一致',
    '动画 {done} / {total}',
    '无动画',
    'Office 在线（独立翻页）',
    'Office 在线预览',
    '正在载入 Office 预览…',
    '新标签页打开 ↗',
    'Office 预览较慢或受限，请在新标签页打开。',
    '跨源隔离（COI）已拦截跨源框架，请在新标签页对比。',
    '本地文件不上传，不支持 Office 对比',
    '加密文稿不外发，不支持 Office 对比',
    '仅公开 HTTPS 样本支持 Office 对比',
  ];
  for (const key of requiredKeys) {
    assert.ok(Object.hasOwn(sampleI18n.sampleMessages, key), `en-samples.ts 缺少词条：${key}`);
    assert.ok(sampleI18n.sampleMessages[key].trim().length > 0, `en-samples.ts 英文译文为空：${key}`);
  }
}

// 6. 样本预览与对比动画模式下的外链放行、危险协议拦截与内部跳页（含 URL ?p= 同步）
{
  const dom = new JSDOM('<!doctype html><html><body><div class="preview-stage"></div></body></html>', {
    url: 'https://web-ppt.test/samples.html?lang=zh-CN&sample=hyperlinks.pptx&compare=office',
  });
  const savedGlobals = {};
  for (const key of ['window', 'document', 'location', 'history', 'Element', 'HTMLElement', 'SVGElement', 'MouseEvent', 'KeyboardEvent']) {
    savedGlobals[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    if (dom.window[key]) Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });
  }
  const bytes = readFileSync(join(root, 'fixtures/sample-editor-hyperlinks.pptx'));
  const pres = await core.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { lazy: false });
  const stage = dom.window.document.querySelector('.preview-stage');
  let comparing = false;
  let viewer = null;
  // 镜像 packages/site/src/samples.ts 的对比动画点击推进逻辑
  stage.addEventListener('click', (e) => {
    if (!viewer || !comparing || !viewer.state.animate) return;
    if (!presentMode.isPresentAdvanceTarget(e.target)) return;
    viewer.next();
  });
  try {
    viewer = new viewerCore.Viewer(stage, pres, { skipHidden: true, index: 0, textMode: 'html' });
    viewer.onChange = () => {
      openPage.writeOpenPageParam(viewer.index + 1);
    };

    // 非对比预览态：点击安全外链不被默认拦截且携带新标签页安全属性
    const extLink = stage.querySelector('a[href="https://example.com/shared"]');
    assert.ok(extLink, '应渲染出安全外链');
    assert.equal(extLink.getAttribute('target'), '_blank');
    assert.equal(extLink.getAttribute('rel'), 'noopener noreferrer');
    const extTarget = extLink.querySelector('span') ?? extLink;
    const extClick = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    extTarget.dispatchEvent(extClick);
    assert.equal(extClick.defaultPrevented, false, '样本预览浮层不应静默阻止外链默认导航');
    assert.equal(viewer.index, 0, '点击外链不得误翻页');

    // 危险协议（javascript:alert(1)）：解析层直接阻断，既不生成 href 也不把「危险来源」包进可点击链接
    assert.equal(stage.querySelectorAll('a[href^="javascript:"], a[href^="data:"]').length, 0, '页面中严禁出现危险协议的 href');
    const unsafeTextSpan = [...stage.querySelectorAll('span')].find((node) => node.textContent === '危险来源');
    assert.ok(unsafeTextSpan, '应正常保留危险链接的文本内容');
    assert.equal(unsafeTextSpan.closest('a[href]'), null, '危险协议文本 run 绝不能产生可点击 a[href]');

    // 对比动画演示态：点击外链不拦截且不触发画布推进翻页
    comparing = true;
    viewer.setAnimate(true);
    const compareExt = stage.querySelector('a[href="https://example.com/shared"]');
    const compareExtClick = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    (compareExt.querySelector('span') ?? compareExt).dispatchEvent(compareExtClick);
    assert.equal(compareExtClick.defaultPrevented, false, '对比 Office 分屏下不应阻止外链默认导航');
    assert.equal(viewer.index, 0, '对比动画模式下点击外链不得误触发 next()');

    // 对比动画演示态：内部绝对跳页链接跳至第 3 页并同步 ?p=3，同时保留 sample 与 compare=office
    const internalJump = stage.querySelector('[data-slide="3"]');
    assert.ok(internalJump, '应渲染内部绝对跳页链接');
    const jumpClick = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    (internalJump.querySelector('span') ?? internalJump).dispatchEvent(jumpClick);
    assert.equal(jumpClick.defaultPrevented, true, '内部跳页应消费点击默认行为');
    assert.equal(viewer.index, 2, '点击 data-slide="3" 应跳转到第 3 页');
    assert.equal(dom.window.location.search, '?lang=zh-CN&sample=hyperlinks.pptx&compare=office&p=3');

    // 回到第 1 页，测试相对动作 nextslide（只读解析为 data-slide="2"）及键盘 Enter 跳转
    viewer.goTo(0);
    assert.equal(dom.window.location.search, '?lang=zh-CN&sample=hyperlinks.pptx&compare=office');
    const relativeNext = stage.querySelector('[data-slide="2"]');
    assert.ok(relativeNext, '应渲染 nextslide 对应的内部跳页链接');
    relativeNext.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(viewer.index, 1, '点击 nextslide 内部链接应跳至第 2 页');
    assert.equal(dom.window.location.search, '?lang=zh-CN&sample=hyperlinks.pptx&compare=office&p=2');

    viewer.goTo(0);
    const keyboardJump = stage.querySelector('[data-slide="3"]');
    const enterKey = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    keyboardJump.dispatchEvent(enterKey);
    assert.equal(enterKey.defaultPrevented, true, '键盘 Enter 激活内部跳页应阻止默认行为');
    assert.equal(viewer.index, 2, '键盘 Enter 应跳转到第 3 页');
    assert.equal(dom.window.location.search, '?lang=zh-CN&sample=hyperlinks.pptx&compare=office&p=3');

    // 对比动画演示态：点画布非链接空白处仍照常推进
    viewer.goTo(0);
    const blankTarget = stage.querySelector('svg > rect') ?? stage;
    blankTarget.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(viewer.index, 1, '对比动画模式下点非链接画布区域仍应推进翻页');
    assert.equal(dom.window.location.search, '?lang=zh-CN&sample=hyperlinks.pptx&compare=office&p=2');
  } finally {
    viewer?.destroy();
    pres.dispose?.();
    for (const [key, desc] of Object.entries(savedGlobals)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    dom.window.close();
  }
}

console.log('test-site-office-compare 通过：默认零 iframe / compare=office / 隐私阻断 / COI 降级 / 销毁清理、双语与超链接交互契约全部通过');
