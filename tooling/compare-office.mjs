/**
 * 优先使用微软在线 PPT（PowerPoint for the Web / Microsoft Office Online）作为参考真值，
 * 与 Web-PPT 渲染结果做量化对照（SSIM / MAE / Δmax / 差异像素占比 + 差异热力图）。
 *
 * 用法：
 *   npm run compare -- <file-or-https-url> [--public-url <url>] [--public-base <base>] \
 *     [--reference <png>] [--slide <1-based>] [--step <0-based>] [--width <1280>] [--wait-ms <6000>] [--out <dir>]
 *
 * 产出 out/compare-office/<name>/：
 *   - reference.png（自动裁去工具栏与舞台留白后的参考图）
 *   - actual.png（Web-PPT 渲染帧）
 *   - metrics.json（量化指标、裁切矩形与动画步元数据）
 *   - compare.html（单文件自包含，直接 open 即可，无需 dev server）
 *
 * 离线备选：npm run compare:libreoffice -- <file>
 * 真机验收：Windows PowerPoint 门禁（npm run test:edit:powerpoint）保持原样不变。
 */
import { resolveObjectURL } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';
import WebSocket from 'ws';
import { waitForDevToolsPort } from './lib/chrome-devtools-launch.mjs';
import {
  OFFICE_ENGINE_NAME,
  OFFICE_SLIDE_MISMATCH_REASON,
  OFFICE_STEP_ADVANCED_REASON,
  OFFICE_STEP_UNSUPPORTED_REASON,
  analyzeFrameReadiness,
  applySettledStylesToSvg,
  buildCompareHtml,
  buildCompareMetricsJson,
  computeCompareMetrics,
  cropRgba,
  detectOfficeEndOfSlideShow,
  detectOfficeOnlineError,
  detectSlideViewportCrop,
  formatMissingPublicUrlHelp,
  formatOfficeStepUnsupportedMessage,
  frameDiffRatio,
  isPublicHttpsUrl,
  looksLikeUrl,
  parseCompareOfficeArgs,
  parseOfficeSlideIndicator,
  resizeRgbaBilinear,
  resolveCompareSource,
  resolveDomSlideCropRect,
  resolveSlideStepState,
} from './lib/office-compare-core.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_REMOTE_DECK_BYTES = 100 * 1024 * 1024;
const delay = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

function printUsage() {
  console.log(
    [
      `用法：npm run compare -- <文件或公网HTTPS地址> [选项]`,
      '',
      '选项：',
      '  --public-url <https://...>   指定本地文件对应的公网 HTTPS 地址，交由 Office Online 渲染真值',
      '  --public-base <https://...>  指定公网静态前缀，按仓库相对路径自动拼接文件地址',
      '  --reference <path.png>       直接使用本地参考截图（如 OneDrive PowerPoint Web 截图）离线对比',
      '  --slide <1-based>            指定对比页码（默认 1）',
      '  --step <0-based>             指定动画点击步号（省略时按静态终态渲染）',
      '  --width <px>                 输出对比宽度，范围 320..3840（默认 1280）',
      '  --wait-ms <ms>               Office Online 渲染稳定等待毫秒数（默认 6000）',
      '  --out <dir>                  自定义输出目录（默认 out/compare-office/<name>）',
      '  -h, --help                   显示本帮助信息',
      '',
      '补充：',
      '  离线近似对照：npm run compare:libreoffice -- <文件>',
      '  Windows 真机门禁：npm run test:edit:powerpoint（保持独立不变）',
    ].join('\n'),
  );
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error('找不到 Chrome / Chromium 可执行文件，请通过环境变量 CHROME_BIN 指定路径');
  }
  return found;
}

function encodePng(rgba, width, height) {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  return PNG.sync.write(png);
}

function isValidPptMagic(bytes) {
  return bytes.length >= 4 && ((bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf));
}

async function fetchPublicDeckBytes(url) {
  console.log(`下载公网样本：${url}`);
  let currentUrl = url;
  let response = null;
  // 手动跟随重定向并逐跳校验公网 HTTPS，防止公网地址重定向到本机或私网目标
  for (let hop = 0; hop <= 5; hop++) {
    if (!isPublicHttpsUrl(currentUrl)) {
      throw new Error(`重定向目标不是公网 HTTPS 地址，已拒绝：${currentUrl}`);
    }
    response = await fetch(currentUrl, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`公网样本重定向缺少 Location（HTTP ${response.status}）：${currentUrl}`);
      currentUrl = new URL(location, currentUrl).href;
      if (hop === 5) throw new Error(`公网样本重定向次数过多：${url}`);
      continue;
    }
    break;
  }
  if (!response?.ok) {
    throw new Error(`下载公网样本失败（HTTP ${response?.status ?? '未知'}）：${currentUrl}`);
  }
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > MAX_REMOTE_DECK_BYTES) {
    throw new Error(`公网样本超过体积上限（100MB）：${currentUrl}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_REMOTE_DECK_BYTES) {
    throw new Error(`公网样本超过体积上限（100MB）：${currentUrl}`);
  }
  if (!isValidPptMagic(bytes)) {
    throw new Error(`下载内容不是合法的 .pptx（PK）或 .ppt（CFB）文件：${currentUrl}`);
  }
  return bytes;
}

/** 打包源码引擎供 Node 侧解析渲染与浏览器端单文件 compare.html 内联使用。 */
async function buildCompareBundles(tempDir) {
  const coreEntry = join(root, 'packages/core/src/index.ts');
  const settledEntry = join(root, 'packages/viewer-core/src/settled.ts');
  const entryPath = join(tempDir, 'compare-entry.ts');
  writeFileSync(
    entryPath,
    `export {
  autoStartGroups,
  groupSteps,
  parse,
  playbackHidden,
  renderSlideToSvg,
  slideToPng,
  slideToSvgFile,
  staticHidden,
} from ${JSON.stringify(coreEntry)};
export { settledDeclaration } from ${JSON.stringify(settledEntry)};
`,
  );

  const nodeBundlePath = join(tempDir, 'compare-node.mjs');
  const browserBundlePath = join(tempDir, 'compare-browser.iife.js');
  const aliasArg = `--alias:@web-ppt/core=${coreEntry}`;

  execFileSync(
    'npx',
    ['esbuild', entryPath, '--bundle', '--format=esm', '--platform=node', '--log-level=error', aliasArg, `--outfile=${nodeBundlePath}`],
    { cwd: root, stdio: 'inherit' },
  );
  execFileSync(
    'npx',
    [
      'esbuild',
      entryPath,
      '--bundle',
      '--format=iife',
      '--global-name=WebPPTCompare',
      '--platform=browser',
      '--log-level=error',
      aliasArg,
      `--outfile=${browserBundlePath}`,
    ],
    { cwd: root, stdio: 'inherit' },
  );

  const nodeLib = await import(pathToFileURL(nodeBundlePath).href);
  const browserEngineScript = readFileSync(browserBundlePath, 'utf8');
  return { nodeLib, browserEngineScript };
}

/** 在主文档与跨域 PowerPointFrame iframe 中采集只读 DOM 状态（报错弹窗、页码指示、真实画布矩形）。 */
const OFFICE_DOM_INSPECT_EXPRESSION = `(() => {
  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || '1') > 0;
  };
  const rectOf = (el, inset = 0) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.x + inset,
      y: r.y + inset,
      width: Math.max(0, r.width - inset * 2),
      height: Math.max(0, r.height - inset * 2),
    };
  };
  const collectTexts = (selector) =>
    [...document.querySelectorAll(selector)]
      .filter(isVisible)
      .map((el) => (el.innerText || el.textContent || '').trim())
      .filter(Boolean)
      .slice(0, 8);

  let slideRect = null;
  const layerEl = document.getElementById('browserLayerViewId');
  const inkEl = document.getElementById('InkCanvas');
  const borderEl = document.getElementById('SlideBorder');
  if (isVisible(layerEl)) {
    slideRect = rectOf(layerEl);
  } else if (isVisible(inkEl)) {
    slideRect = rectOf(inkEl);
  } else if (isVisible(borderEl)) {
    const inset = String(borderEl.className || '').includes('FancySlideBorder') ? 1 : 0;
    slideRect = rectOf(borderEl, inset);
  } else {
    let bestArea = 0;
    for (const svg of document.querySelectorAll('svg')) {
      if (String(svg.id || '').endsWith('_svg') || !isVisible(svg)) continue;
      const r = rectOf(svg);
      const area = r.width * r.height;
      if (r.width >= 200 && r.height >= 120 && area > bestArea) {
        bestArea = area;
        slideRect = r;
      }
    }
  }

  const frameOffsetOf = (frame) => {
    const r = frame.getBoundingClientRect();
    const cs = getComputedStyle(frame);
    return {
      x: r.x + (frame.clientLeft || 0) + (Number.parseFloat(cs.paddingLeft) || 0),
      y: r.y + (frame.clientTop || 0) + (Number.parseFloat(cs.paddingTop) || 0),
    };
  };
  let iframeOffset = null;
  const wacFrame = document.getElementById('wacframe');
  if (wacFrame && isVisible(wacFrame)) {
    iframeOffset = frameOffsetOf(wacFrame);
  } else {
    let bestFrameArea = 0;
    for (const frame of document.querySelectorAll('iframe')) {
      if (!isVisible(frame)) continue;
      const r = frame.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width >= 200 && r.height >= 120 && area > bestFrameArea) {
        bestFrameArea = area;
        iframeOffset = frameOffsetOf(frame);
      }
    }
  }

  const statusEl =
    document.getElementById('WACStatusBarContainer')
    || document.getElementById('ChromelessStatusBar')
    || document.getElementById('PptReadingStatusBar');
  const loadingEl = document.getElementById('loadingLabel');
  const ssNavEl = document.getElementById('SlideshowNavigationPanel');
  const shapeSvgs = [...document.querySelectorAll('svg[id$="_svg"]')];
  let visibleShapes = 0;
  let hiddenShapes = 0;
  for (const el of shapeSvgs) {
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity || '1') === 0) hiddenShapes++;
    else visibleShapes++;
  }

  return {
    url: String(location.href || ''),
    title: String(document.title || ''),
    dialogTexts: collectTexts('#WACDialogPanel, #WACDialogText, [role="dialog"], [role="alertdialog"]'),
    alertTexts: collectTexts('[role="alert"], [id*="error" i], [class*="errordialog" i]'),
    bodyText: String(document.body?.innerText || '').trim().slice(0, 800),
    statusText: statusEl ? String(statusEl.innerText || statusEl.textContent || '').trim() : '',
    loadingVisible: isVisible(loadingEl),
    inSlideShow: Boolean(document.fullscreenElement) || isVisible(ssNavEl) || /PowerPointView=SlideShowView/i.test(location.href),
    slideRect,
    iframeOffset,
    hasEmbeddedIframe: Boolean(iframeOffset),
    shapeVisibility: { visible: visibleShapes, hidden: hiddenShapes },
  };
})()`;

/**
 * 在隔离的无头 Chrome 进程中打开 Office Online `embed.aspx` 并截取参考帧。
 *
 * 进程生命周期由 finally + SIGINT/SIGTERM 守卫双保险托管：异常退出会立刻拒绝所有在途 CDP 请求，
 * 并在退出前先 SIGTERM 再 SIGKILL，彻底清理临时 profile，避免僵尸 Chrome 进程残留。
 */
export async function captureOfficeOnlineScreenshot({
  embedUrl,
  viewportWidth,
  viewportHeight,
  slideStageHeight,
  step,
  waitMs,
  expectedSlide = 1,
  aspectRatio = 16 / 9,
  stepState = null,
  chromeExecutable = null,
  profileBaseDir = tmpdir(),
  spawnProcess = spawn,
  connectCdp = null,
  shutdownTimeoutMs = 2000,
}) {
  const executable = chromeExecutable ?? (spawnProcess === spawn ? findChromeExecutable() : 'mock-chrome');
  const profile = mkdtempSync(join(profileBaseDir, 'web-ppt-office-compare-'));
  let child;
  let socket;
  let serial = 0;
  let loadWaiter = null;
  const pending = new Map();
  const childSessions = new Map();
  const enabledRuntimeSessions = new Set();

  const settleLoadWaiter = (error = null) => {
    if (!loadWaiter) return;
    const waiter = loadWaiter;
    loadWaiter = null;
    clearTimeout(waiter.timer);
    if (error) waiter.reject(error);
    else waiter.resolve();
  };

  const rejectAll = (error) => {
    settleLoadWaiter(error);
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    pending.clear();
  };

  const createLoadWaiter = () => {
    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolvePromise, rejectPromise) => {
      resolveFn = resolvePromise;
      rejectFn = rejectPromise;
    });
    // 预先挂空 catch，避免 Page.navigate 先因 Chrome 崩溃 reject 进入 finally 时触发 UnhandledPromiseRejection
    promise.catch(() => undefined);
    const timer = setTimeout(() => {
      if (loadWaiter?.resolve === resolveFn) {
        loadWaiter = null;
        resolveFn();
      }
    }, 15_000);
    timer.unref?.();
    loadWaiter = { resolve: resolveFn, reject: rejectFn, timer };
    return promise;
  };

  const forceKillChild = () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        /* 进程已退出 */
      }
    }
  };
  const onSignal = (signal) => {
    forceKillChild();
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* 尽力清理 */
    }
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    child = spawnProcess(
      executable,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--hide-scrollbars',
        `--window-size=${viewportWidth},${viewportHeight}`,
        `--user-data-dir=${profile}`,
        '--remote-debugging-port=0',
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );

    let stderr = '';
    let spawnError;
    child.once('error', (error) => {
      spawnError = error;
      rejectAll(new Error(`Chrome 启动失败：${error.message}`));
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.once('exit', (code, signal) => {
      rejectAll(new Error(`Chrome 进程异常退出（code=${code}, signal=${signal}）：${stderr.trim() || '无诊断输出'}`));
    });

    if (connectCdp) {
      socket = await connectCdp({ child, profile });
    } else {
      const port = await waitForDevToolsPort({
        profile,
        isRunning: () => !spawnError && child.exitCode === null && child.signalCode === null,
        diagnostics: () => (spawnError ? `${spawnError.message}\n${stderr}` : stderr),
      });

      let target;
      for (let attempt = 0; attempt < 80 && !target; attempt++) {
        if (spawnError || child.exitCode !== null || child.signalCode !== null) {
          throw new Error(`Chrome 在目标列表就绪前退出：${stderr.trim() || spawnError?.message || '无诊断输出'}`);
        }
        try {
          const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
          if (res.ok) {
            const list = await res.json();
            target = list.find((item) => item.type === 'page');
          }
        } catch {
          /* 端口刚写入文件时连接偶发拒绝，短间隔重试 */
        }
        if (!target) await delay(50);
      }
      if (!target?.webSocketDebuggerUrl) {
        throw new Error('无法定位 Chrome DevTools 页面目标');
      }

      socket = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolvePromise, rejectPromise) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          rejectPromise(new Error(`Chrome 在 DevTools WebSocket 握手前退出：${stderr.trim() || '无诊断输出'}`));
          return;
        }
        const cleanup = () => {
          clearTimeout(timer);
          socket.off('open', onOpen);
          socket.off('error', onError);
          socket.off('close', onClose);
          child.off('exit', onExit);
        };
        const onOpen = () => {
          cleanup();
          resolvePromise();
        };
        const onError = (error) => {
          cleanup();
          rejectPromise(error);
        };
        const onClose = (code) => {
          cleanup();
          rejectPromise(new Error(`DevTools WebSocket 握手期间关闭（code=${code}）`));
        };
        const onExit = (code, signal) => {
          cleanup();
          rejectPromise(new Error(`Chrome 在 DevTools 握手期间退出（code=${code}, signal=${signal}）`));
        };
        const timer = setTimeout(() => {
          cleanup();
          rejectPromise(new Error('DevTools WebSocket 握手超时（10000ms）'));
        }, 10_000);
        timer.unref?.();
        socket.once('open', onOpen);
        socket.once('error', onError);
        socket.once('close', onClose);
        child.once('exit', onExit);
      });
    }

    socket.on('error', rejectAll);
    socket.on('close', () => rejectAll(new Error('Chrome DevTools 连接已关闭')));
    socket.on('message', (bytes) => {
      const msg = JSON.parse(bytes.toString());
      if (msg.method === 'Page.loadEventFired' && !msg.sessionId) {
        settleLoadWaiter();
      }
      if (msg.method === 'Target.attachedToTarget' && msg.params?.sessionId) {
        const targetType = msg.params.targetInfo?.type;
        if (targetType === 'iframe' || targetType === 'page') {
          childSessions.set(msg.params.sessionId, msg.params.targetInfo);
        }
      }
      if (msg.method === 'Target.detachedFromTarget' && msg.params?.sessionId) {
        childSessions.delete(msg.params.sessionId);
        enabledRuntimeSessions.delete(msg.params.sessionId);
      }
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id);
      clearTimeout(item.timer);
      if (msg.error) item.reject(new Error(msg.error.message));
      else item.resolve(msg.result);
    });

    const request = (method, params = {}, timeoutMs = 30_000, sessionId = undefined) =>
      new Promise((resolvePromise, rejectPromise) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          rejectPromise(new Error(`Chrome 已退出，无法执行 ${method}`));
          return;
        }
        const id = ++serial;
        const timer = setTimeout(() => {
          pending.delete(id);
          rejectPromise(new Error(`CDP 调用超时（${method}，${timeoutMs}ms）`));
        }, timeoutMs);
        pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer });
        const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
        socket.send(JSON.stringify(payload));
      });

    await request('Page.enable');
    await request('Runtime.enable');
    // 自动挂载跨域 PowerPointFrame iframe，便于读取报错弹窗、页码状态与精确画布矩形
    let autoAttachOk = true;
    try {
      await request('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
      });
    } catch {
      autoAttachOk = false;
    }
    await request('Emulation.setDeviceMetricsOverride', {
      width: viewportWidth,
      height: viewportHeight,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const snap = async () => {
      const shot = await request('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(shot.data, 'base64');
      return { buf, png: PNG.sync.read(buf) };
    };

    const inspectOfficeDom = async () => {
      const evalContext = async (sessionId = undefined) => {
        try {
          if (sessionId && !enabledRuntimeSessions.has(sessionId)) {
            await request('Runtime.enable', {}, 4000, sessionId).catch(() => undefined);
            enabledRuntimeSessions.add(sessionId);
          }
          const res = await request(
            'Runtime.evaluate',
            { expression: OFFICE_DOM_INSPECT_EXPRESSION, returnByValue: true },
            4000,
            sessionId,
          );
          const value = res?.result?.value;
          return value && typeof value === 'object' ? value : null;
        } catch {
          return null;
        }
      };

      const mainCtx = await evalContext(undefined);
      const iframeOffset = mainCtx?.iframeOffset ?? { x: 0, y: 0 };
      const rawEntries = [];
      let hasSubframeDom = false;
      if (mainCtx) rawEntries.push({ ctx: mainCtx, offset: { x: 0, y: 0 } });
      for (const sid of [...childSessions.keys()]) {
        const subCtx = await evalContext(sid);
        if (subCtx) {
          hasSubframeDom = true;
          rawEntries.push({ ctx: subCtx, offset: iframeOffset });
        }
      }

      let domCrop = null;
      let slideIndicator = null;
      let loading = false;
      let inSlideShow = false;
      let visibleShapes = 0;
      let hiddenShapes = 0;
      const contexts = [];

      for (const { ctx, offset } of rawEntries) {
        const candidateCrop = ctx.slideRect
          ? resolveDomSlideCropRect(
              {
                x: ctx.slideRect.x + offset.x,
                y: ctx.slideRect.y + offset.y,
                width: ctx.slideRect.width,
                height: ctx.slideRect.height,
              },
              viewportWidth,
              viewportHeight,
              aspectRatio,
            )
          : null;
        if (!domCrop && candidateCrop) domCrop = candidateCrop;

        const parsedIndicator = parseOfficeSlideIndicator(ctx.statusText);
        if (parsedIndicator) {
          if (!slideIndicator || (slideIndicator.loading && !parsedIndicator.loading)) {
            slideIndicator = parsedIndicator;
          }
        }
        if (ctx.loadingVisible) loading = true;
        if (ctx.inSlideShow) inSlideShow = true;
        if (ctx.shapeVisibility) {
          visibleShapes += Number(ctx.shapeVisibility.visible || 0);
          hiddenShapes += Number(ctx.shapeVisibility.hidden || 0);
        }
        contexts.push({ ...ctx, hasSlideNode: Boolean(candidateCrop) });
      }

      if (slideIndicator?.loading) loading = true;
      const error = detectOfficeOnlineError(contexts);
      const endOfSlideShow = detectOfficeEndOfSlideShow(contexts);

      return {
        hasDomSignal: contexts.length > 0,
        hasSubframeDom,
        hasEmbeddedIframe: Boolean(mainCtx?.hasEmbeddedIframe || mainCtx?.iframeOffset),
        error,
        endOfSlideShow,
        slideIndicator,
        domCrop,
        loading,
        inSlideShow,
        shapeVisibility: { visible: visibleShapes, hidden: hiddenShapes },
      };
    };

    const isFrameReady = (dom, readiness) => {
      if (!dom?.hasDomSignal) return Boolean(readiness?.ready);
      if (dom.loading) return false;
      if (dom.domCrop) return true;
      const canFallbackPixel =
        !autoAttachOk || Boolean(dom.slideIndicator && !dom.slideIndicator.loading) || (!dom.hasEmbeddedIframe && !dom.hasSubframeDom);
      return canFallbackPixel && Boolean(readiness?.ready);
    };

    const stageDiffRatio = (pngA, pngB, cropRect) => {
      if (!pngA || !pngB) return 1;
      if (!cropRect) return frameDiffRatio(pngA.data, pngB.data, pngA.width, pngA.height);
      const a = cropRgba(pngA.data, pngA.width, pngA.height, cropRect);
      const b = cropRgba(pngB.data, pngB.width, pngB.height, cropRect);
      return frameDiffRatio(a.data, b.data, a.width, a.height);
    };

    const throwIfOfficeError = (dom) => {
      if (dom?.error?.isError) {
        throw new Error(`[${dom.error.reason}] ${OFFICE_ENGINE_NAME} 无法打开该演示文稿：${dom.error.message}`);
      }
    };

    let lastShot = null;
    let initialDom = null;
    let activeDomCrop = null;
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      lastShot = null;
      initialDom = null;
      activeDomCrop = null;
      console.log(`打开 ${OFFICE_ENGINE_NAME}（第 ${attempt}/${maxAttempts} 次尝试）：${embedUrl}`);
      const loadDone = createLoadWaiter();
      try {
        await request('Page.navigate', { url: embedUrl });
        await loadDone;
      } finally {
        settleLoadWaiter();
      }

      // 等待幻灯片节点挂载且画面收敛；命中报错弹窗立即失败，避开启动 Logo 屏与淡入中间帧
      const pollDeadline = Date.now() + Math.max(waitMs, 4000) + 18_000;
      const minSettle = Math.min(waitMs, 2000);
      let readyAt = 0;
      let prevPng = null;
      let stableStreak = 0;

      while (Date.now() < pollDeadline) {
        await delay(600);
        const [current, dom] = await Promise.all([snap(), inspectOfficeDom()]);
        lastShot = current;
        initialDom = dom;
        throwIfOfficeError(dom);

        const readiness = analyzeFrameReadiness(current.png.data, current.png.width, current.png.height);
        if (!isFrameReady(dom, readiness)) {
          readyAt = 0;
          stableStreak = 0;
          prevPng = current.png;
          continue;
        }
        if (dom.domCrop) activeDomCrop = dom.domCrop;
        if (!readyAt) readyAt = Date.now();
        const diff = prevPng ? frameDiffRatio(prevPng.data, current.png.data, current.png.width, current.png.height) : 1;
        prevPng = current.png;
        if (diff < 0.002) stableStreak++;
        else stableStreak = 0;

        const elapsedSinceReady = Date.now() - readyAt;
        if ((stableStreak >= 2 && elapsedSinceReady >= minSettle) || elapsedSinceReady >= waitMs) {
          break;
        }
      }

      throwIfOfficeError(initialDom);
      const settledReadiness = lastShot ? analyzeFrameReadiness(lastShot.png.data, lastShot.png.width, lastShot.png.height) : null;
      if (isFrameReady(initialDom, settledReadiness)) {
        break;
      }
      if (attempt === maxAttempts) {
        throw new Error(`${OFFICE_ENGINE_NAME} 页面在超时时间内仍停留在空白/加载态，请确认公网 URL 可被微软服务器直接访问`);
      }
    }

    // 静态与动画模式统一校验目标页码，防止 Office Online 停在错页
    if (initialDom?.slideIndicator?.current != null && initialDom.slideIndicator.current !== expectedSlide) {
      throw new Error(
        `[${OFFICE_SLIDE_MISMATCH_REASON}] ${OFFICE_ENGINE_NAME} 实际停留在第 ${initialDom.slideIndicator.current} 页，与请求的 --slide ${expectedSlide} 不符`,
      );
    }

    // 动画步进与防误翻页校验
    if (step !== null) {
      if (
        step === 0
        && stepState?.hiddenElementIds?.length > 0
        && initialDom?.hasSubframeDom
        && !initialDom.inSlideShow
        && initialDom.shapeVisibility.hidden === 0
      ) {
        throw new Error(
          formatOfficeStepUnsupportedMessage(OFFICE_STEP_UNSUPPORTED_REASON, {
            expectedSlide,
            step: 0,
            detail: '匿名查看器按静态终态渲染了页面，未隐藏待入场动画对象',
          }),
        );
      }
      if (step > 0) {
        const clickX = activeDomCrop ? Math.round(activeDomCrop.x + activeDomCrop.width * 0.5) : Math.round(viewportWidth * 0.5);
        const clickY = activeDomCrop ? Math.round(activeDomCrop.y + activeDomCrop.height * 0.45) : Math.round(slideStageHeight * 0.45);
        const beforeClicksPng = lastShot?.png ?? null;
        console.log(`在幻灯片画布发送 ${step} 次点击以推进动画步…`);
        for (let clickIdx = 0; clickIdx < step; clickIdx++) {
          await request('Input.dispatchMouseEvent', { type: 'mousePressed', x: clickX, y: clickY, button: 'left', clickCount: 1 });
          await request('Input.dispatchMouseEvent', { type: 'mouseReleased', x: clickX, y: clickY, button: 'left', clickCount: 1 });
          await delay(800);
          const stepDom = await inspectOfficeDom();
          throwIfOfficeError(stepDom);
          if (stepDom.endOfSlideShow) {
            throw new Error(
              formatOfficeStepUnsupportedMessage(OFFICE_STEP_ADVANCED_REASON, {
                expectedSlide,
                step,
                detail: `第 ${clickIdx + 1} 次点击后已进入放映结束屏`,
              }),
            );
          }
          if (stepDom.slideIndicator?.current != null && stepDom.slideIndicator.current !== expectedSlide) {
            throw new Error(
              formatOfficeStepUnsupportedMessage(OFFICE_STEP_ADVANCED_REASON, {
                expectedSlide,
                observedSlide: stepDom.slideIndicator.current,
                step,
              }),
            );
          }
          if (stepDom.domCrop) activeDomCrop = stepDom.domCrop;
        }
        const settleDeadline = Date.now() + Math.max(2000, Math.min(waitMs, 6000));
        let prevPng = lastShot?.png ?? null;
        let stableStreak = 0;
        let finalDom = null;
        while (Date.now() < settleDeadline) {
          await delay(500);
          const [current, dom] = await Promise.all([snap(), inspectOfficeDom()]);
          lastShot = current;
          finalDom = dom;
          throwIfOfficeError(dom);
          if (dom.endOfSlideShow) {
            throw new Error(
              formatOfficeStepUnsupportedMessage(OFFICE_STEP_ADVANCED_REASON, {
                expectedSlide,
                step,
                detail: '画面收敛后落入放映结束屏',
              }),
            );
          }
          if (dom.slideIndicator?.current != null && dom.slideIndicator.current !== expectedSlide) {
            throw new Error(
              formatOfficeStepUnsupportedMessage(OFFICE_STEP_ADVANCED_REASON, {
                expectedSlide,
                observedSlide: dom.slideIndicator.current,
                step,
              }),
            );
          }
          if (dom.domCrop) activeDomCrop = dom.domCrop;
          const diff = prevPng ? frameDiffRatio(prevPng.data, current.png.data, current.png.width, current.png.height) : 1;
          prevPng = current.png;
          if (diff < 0.002) stableStreak++;
          else stableStreak = 0;
          if (stableStreak >= 2) break;
        }
        if (
          stepState?.hiddenElementIds?.length > 0
          && finalDom?.hasSubframeDom
          && !finalDom.inSlideShow
          && finalDom.shapeVisibility.hidden === 0
        ) {
          throw new Error(
            formatOfficeStepUnsupportedMessage(OFFICE_STEP_UNSUPPORTED_REASON, {
              expectedSlide,
              step,
              detail: '点击后仍处于匿名静态浏览态且所有待入场元素均未隐藏',
            }),
          );
        }
        const clickableGroups = Math.max(0, (stepState?.totalGroups ?? 0) - (stepState?.autoStartGroups ?? 0));
        if (
          clickableGroups > 0
          && step <= clickableGroups
          && beforeClicksPng
          && lastShot?.png
          && finalDom?.hasSubframeDom
          && !finalDom.inSlideShow
          && stageDiffRatio(beforeClicksPng, lastShot.png, activeDomCrop) < 0.0005
        ) {
          throw new Error(
            formatOfficeStepUnsupportedMessage(OFFICE_STEP_UNSUPPORTED_REASON, {
              expectedSlide,
              step,
              detail: '点击后幻灯片画布像素无任何动画变化且未进入放映态',
            }),
          );
        }
      }
    }

    if (!lastShot) throw new Error('未能从无头 Chrome 获取参考截图');
    return Object.assign(lastShot.png, { domCrop: activeDomCrop });
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ id: ++serial, method: 'Browser.close', params: {} }));
      } catch {
        /* 尽力关闭 */
      }
    }
    try {
      socket?.close();
    } catch {
      /* 忽略关闭异常 */
    }
    for (const item of pending.values()) clearTimeout(item.timer);
    pending.clear();

    const running = () => Boolean(child && child.exitCode === null && child.signalCode === null);
    const waitExit = (ms) =>
      new Promise((resolvePromise) => {
        if (!running()) {
          resolvePromise();
          return;
        }
        const onClose = () => {
          clearTimeout(timer);
          resolvePromise();
        };
        const timer = setTimeout(() => {
          child.off('close', onClose);
          resolvePromise();
        }, ms);
        child.once('close', onClose);
      });
    if (running()) {
      try {
        child.kill('SIGTERM');
      } catch {
        /* 进程已退出 */
      }
      await waitExit(shutdownTimeoutMs);
    }
    if (running()) {
      forceKillChild();
      await waitExit(shutdownTimeoutMs);
    }
    child?.stderr?.destroy();
    child?.unref();
    if (!running()) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        /* 临时目录清不掉不掩盖主流程错误 */
      }
    }
  }
}

/** 把 SVG 中所有 `blob:` 会话地址（含 `.ppt` 解析期由 `URL.createObjectURL` 生成的 `blob:nodedata:`）替换为 data URI。 */
async function inlineNodeBlobAssets(svg) {
  const urls = new Set();
  for (const m of svg.matchAll(/href="(blob:[^"]+)"/g)) urls.add(m[1]);
  for (const m of svg.matchAll(/src:url\((?:'(blob:[^']+)'|"(blob:[^"]+)"|(blob:[^)\s]+))\)/g)) {
    urls.add(m[1] || m[2] || m[3]);
  }
  if (!urls.size) return svg;
  let out = svg;
  for (const url of urls) {
    const blob = resolveObjectURL(url);
    if (!blob) continue;
    const bytes = Buffer.from(await blob.arrayBuffer());
    const mime = blob.type || 'application/octet-stream';
    out = out.split(url).join(`data:${mime};base64,${bytes.toString('base64')}`);
  }
  return out;
}

/** 用 Node 侧确定性测字 + Resvg 光栅化生成 `actual.png` 与 CLI 侧量化指标。 */
async function renderWebPptSlideInNode(nodeLib, pres, slide, { targetW, targetH, stepState }) {
  const measureText = (text, run, scale) => {
    let width = 0;
    const size = run.size * scale * (run.baseline ? 0.65 : 1);
    for (const char of text) {
      width += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(char)
        ? size
        : size * 0.55;
    }
    return width + (run.spacing ?? 0) * text.length;
  };

  let svg = nodeLib.renderSlideToSvg(pres, slide, {
    textMode: 'svg',
    media: 'badge',
    hiddenElements: stepState.hiddenElementIds,
    measureText,
  });

  // 先替换 .pptx 的 package.assets，再通过 resolveObjectURL 兜底内联 .ppt 产出的 blob:nodedata: 资源
  const assets = pres.package?.assets ?? {};
  for (const [url, asset] of Object.entries(assets)) {
    svg = svg.replaceAll(url, `data:${asset.mime};base64,${Buffer.from(asset.bytes).toString('base64')}`);
  }
  svg = await inlineNodeBlobAssets(svg);
  svg = applySettledStylesToSvg(svg, stepState.settledStyles, stepState.elementCenters);

  const rendered = new Resvg(svg, {
    background: 'white',
    fitTo: { mode: 'width', value: targetW },
  }).render();
  const pngBytes = Buffer.from(rendered.asPng());
  const parsed = PNG.sync.read(pngBytes);
  const rgba =
    parsed.width === targetW && parsed.height === targetH
      ? new Uint8Array(parsed.data)
      : resizeRgbaBilinear(parsed.data, parsed.width, parsed.height, targetW, targetH);
  return {
    rgba,
    pngBytes: parsed.width === targetW && parsed.height === targetH ? pngBytes : encodePng(rgba, targetW, targetH),
  };
}

async function main() {
  let args;
  try {
    args = parseCompareOfficeArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`参数错误：${error.message}`);
    console.error('运行 `npm run compare -- --help` 查看完整用法。');
    process.exit(1);
  }

  if (args.help) {
    printUsage();
    process.exit(0);
  }

  // 解析本地文件路径（若非公网 URL）以便 --public-base 使用正确的仓库相对路径
  let localDeckPath = null;
  let repoRelativePath = null;
  if (!looksLikeUrl(args.input)) {
    const cwdCandidate = resolve(process.cwd(), args.input);
    const rootCandidate = resolve(root, args.input);
    localDeckPath = existsSync(cwdCandidate) ? cwdCandidate : rootCandidate;
    if (!existsSync(localDeckPath)) {
      console.error(`找不到本地文件：${args.input}`);
      process.exit(1);
    }
    repoRelativePath = relative(root, localDeckPath).replaceAll('\\', '/');
  }

  let source;
  try {
    source = resolveCompareSource(args, { repoRelativePath });
  } catch (error) {
    console.error(`来源配置错误：${error.message}`);
    process.exit(1);
  }

  if (source.mode === 'missing-public-url') {
    console.error(formatMissingPublicUrlHelp(args.input));
    process.exit(2);
  }

  const outDir = args.outDir ? resolve(process.cwd(), args.outDir) : join(root, 'out/compare-office', source.deckName);
  mkdirSync(outDir, { recursive: true });
  // 先清空上一轮产物：本轮若在抓取或渲染中途失败，绝不能留下陈旧结果误导结论
  for (const stale of ['reference.png', 'actual.png', 'metrics.json', 'compare.html']) {
    const p = join(outDir, stale);
    if (existsSync(p)) unlinkSync(p);
  }

  const bundleTmp = mkdtempSync(join(tmpdir(), 'web-ppt-compare-bundle-'));
  let pres = null;
  try {
    const deckBytes = source.inputIsUrl ? await fetchPublicDeckBytes(source.publicUrl) : new Uint8Array(readFileSync(localDeckPath));
    if (!isValidPptMagic(deckBytes)) {
      throw new Error(`文件魔数不合法（既不是 .pptx 也不是 .ppt）：${args.input}`);
    }

    const { nodeLib, browserEngineScript } = await buildCompareBundles(bundleTmp);
    pres = await nodeLib.parse(deckBytes, { lazy: false, keepPackage: true });
    if (args.slide > pres.slides.length) {
      throw new Error(`页码越界：请求第 ${args.slide} 页，文稿共 ${pres.slides.length} 页`);
    }

    const slide = pres.slides[args.slide - 1];
    const aspectRatio = pres.width / pres.height;
    const targetW = args.width;
    const targetH = Math.max(1, Math.round(targetW / aspectRatio));
    const stepState = resolveSlideStepState(slide, args.step, {
      settledDeclaration: nodeLib.settledDeclaration,
    });

    // 获取参考图（本地 --reference 截图或微软在线 PPT 实时无头抓取）
    let rawRefPng;
    if (source.mode === 'local-reference') {
      const refPath = existsSync(resolve(process.cwd(), source.referencePath))
        ? resolve(process.cwd(), source.referencePath)
        : resolve(root, source.referencePath);
      if (!existsSync(refPath)) {
        throw new Error(`找不到参考截图文件：${source.referencePath}`);
      }
      rawRefPng = PNG.sync.read(readFileSync(refPath));
    } else {
      rawRefPng = await captureOfficeOnlineScreenshot({
        embedUrl: source.embedUrl,
        viewportWidth: targetW + 2,
        viewportHeight: targetH + 56,
        slideStageHeight: targetH,
        step: args.step,
        waitMs: args.waitMs,
        expectedSlide: args.slide,
        aspectRatio,
        stepState,
      });
    }

    const crop = rawRefPng.domCrop ?? detectSlideViewportCrop(rawRefPng.data, rawRefPng.width, rawRefPng.height, aspectRatio);
    const croppedRef = crop.cropped
      ? cropRgba(rawRefPng.data, rawRefPng.width, rawRefPng.height, crop)
      : { data: new Uint8Array(rawRefPng.data), width: rawRefPng.width, height: rawRefPng.height };
    const refPngBytes = encodePng(croppedRef.data, croppedRef.width, croppedRef.height);
    const refOutPath = join(outDir, 'reference.png');
    writeFileSync(refOutPath, refPngBytes);

    const refAlignedRgba = resizeRgbaBilinear(croppedRef.data, croppedRef.width, croppedRef.height, targetW, targetH);
    const actual = await renderWebPptSlideInNode(nodeLib, pres, slide, { targetW, targetH, stepState });
    const actualOutPath = join(outDir, 'actual.png');
    writeFileSync(actualOutPath, actual.pngBytes);

    const metrics = computeCompareMetrics(refAlignedRgba, actual.rgba, targetW, targetH);
    const metricsDoc = buildCompareMetricsJson({
      sourceMode: source.mode,
      input: args.input,
      publicUrl: source.publicUrl,
      embedUrl: source.embedUrl,
      externalUrl: source.externalUrl,
      slide: args.slide,
      slideCount: pres.slides.length,
      step: args.step,
      stepState,
      size: { width: targetW, height: targetH },
      crop,
      metrics,
      renderer: 'node-svg-resvg',
      files: {
        reference: 'reference.png',
        actual: 'actual.png',
        report: 'compare.html',
      },
    });
    const metricsOutPath = join(outDir, 'metrics.json');
    writeFileSync(metricsOutPath, `${JSON.stringify(metricsDoc, null, 2)}\n`);

    const ssimScript = readFileSync(join(root, 'tooling/lib/ssim-metrics.mjs'), 'utf8').replace(/^export /gm, '');
    const html = buildCompareHtml({
      name: source.deckName,
      slide: args.slide,
      slideCount: pres.slides.length,
      step: args.step,
      sourceMode: source.mode,
      externalUrl: source.externalUrl,
      width: targetW,
      height: targetH,
      engineScript: browserEngineScript,
      ssimScript,
      refBase64: refPngBytes.toString('base64'),
      srcBase64: Buffer.from(deckBytes).toString('base64'),
      initialMetrics: metrics,
    });
    const htmlOutPath = join(outDir, 'compare.html');
    writeFileSync(htmlOutPath, html);

    const stepDesc = args.step === null ? '静态终态' : `动画第 ${args.step} 步`;
    console.log(
      `${OFFICE_ENGINE_NAME} 对照完成（第 ${args.slide}/${pres.slides.length} 页 · ${stepDesc}）：`
        + `SSIM ${metrics.ssim.toFixed(4)} · MAE ${metrics.mae.toFixed(2)} · Δmax ${metrics.deltaMax} · 差异像素 ${metrics.diffRatioPct.toFixed(2)}%`,
    );
    console.log(`指标：${metricsOutPath}`);
    console.log(`报告（单文件自包含，直接打开无需 dev server）：open ${htmlOutPath}`);
  } finally {
    pres?.dispose?.();
    try {
      rmSync(bundleTmp, { recursive: true, force: true });
    } catch {
      /* 忽略临时目录清理错误 */
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`对比失败：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
