/**
 * 浏览器 Cross-Origin Isolation（COI）全链路测试：
 * 1) packages/site/src/coi.ts 单元测试（默认零行为、脏文稿守卫、防死循环、?coi=1/0、reason code）；
 * 2) packages/site/public/coi-serviceworker.js 语法、fetch 响应头注入与消息控制单元测试；
 * 3) packages/site & packages/viewer Vite 配置 VITE_COI 响应头开关检查；
 * 4) 本机 Chrome/CDP 真实浏览器实测：默认关闭、HTTP 头原生 COI、coi-serviceworker 静态托管 COI。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import WebSocket from 'ws';
import { waitForDevToolsPort } from './lib/chrome-devtools-launch.mjs';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/browser-coi');
mkdirSync(out, { recursive: true });

let assertions = 0;
const check = (condition, message) => {
  assert.ok(condition, message);
  assertions++;
};
const equal = (actual, expected, message) => {
  assert.equal(actual, expected, message);
  assertions++;
};

// ── 1. 编译 packages/site/src/coi.ts 供 Node 单测与浏览器 E2E 共用 ───────────────
const coiBundle = join(out, 'coi.mjs');
execFileSync(
  'npx',
  [
    'esbuild',
    join(root, 'packages/site/src/coi.ts'),
    '--bundle',
    '--format=esm',
    '--platform=browser',
    '--log-level=error',
    `--outfile=${coiBundle}`,
  ],
  { cwd: root, stdio: 'inherit' },
);
const coi = await import(`${pathToFileURL(coiBundle).href}?v=${Date.now()}`);

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    _map: map,
  };
}

async function withMockEnv(env, run) {
  const keys = ['window', 'location', 'navigator', 'localStorage', 'sessionStorage', 'crossOriginIsolated', 'isSecureContext'];
  const originals = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of keys) {
    if (key in env) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: env[key] });
    } else {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: undefined });
    }
  }
  try {
    return await run();
  } finally {
    for (const [key, desc] of originals) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  }
}

function makeBrowserMock(overrides = {}) {
  const localStorage = overrides.localStorage ?? createMemoryStorage();
  const sessionStorage = overrides.sessionStorage ?? createMemoryStorage();
  const registered = [];
  const unregistered = [];
  const posted = [];
  let reloads = 0;

  const mockWindow = overrides.crossOriginIframe
    ? {
        get self() {
          return this;
        },
        get top() {
          return {
            get location() {
              throw new DOMException('Blocked cross-origin frame', 'SecurityError');
            },
          };
        },
      }
    : {
        get self() {
          return this;
        },
        get top() {
          return this;
        },
      };

  const controller = overrides.controller
    ? {
        scriptURL: overrides.controller,
        state: 'activated',
        postMessage(message, ports) {
          posted.push(message);
          ports?.[0]?.postMessage({ ok: true });
        },
      }
    : null;

  const registrations = (overrides.registrations ?? []).map((scriptURL) => ({
    active: { scriptURL, state: 'activated' },
    async unregister() {
      unregistered.push(scriptURL);
      return true;
    },
  }));

  const serviceWorker = overrides.noServiceWorker
    ? undefined
    : {
        controller,
        async register(url) {
          registered.push(url);
          const worker = {
            scriptURL: new URL(url, 'https://example.test/web-ppt/').href,
            state: 'activated',
            addEventListener() {},
            removeEventListener() {},
          };
          return { active: worker, installing: null, waiting: null };
        },
        async getRegistrations() {
          return registrations;
        },
      };

  const env = {
    window: mockWindow,
    location: {
      href: `https://example.test/web-ppt/editor.html${overrides.search ?? ''}`,
      search: overrides.search ?? '',
      reload() {
        reloads++;
      },
    },
    navigator: serviceWorker ? { serviceWorker } : {},
    localStorage,
    sessionStorage,
    crossOriginIsolated: overrides.isolated ?? false,
    isSecureContext: overrides.secureContext ?? true,
  };
  return {
    env,
    localStorage,
    sessionStorage,
    registered,
    unregistered,
    posted,
    get reloads() {
      return reloads;
    },
  };
}

// 1a. Node 默认无 window 环境零崩溃探测
{
  const status = coi.getCoiStatus();
  equal(status.isolated, false, 'Node 下 crossOriginIsolated 应为 false');
  equal(status.mode, 'disabled', 'Node 下默认 mode 应为 disabled');
  equal(status.policy, 'credentialless', '默认策略应为 credentialless');
  equal(status.reason, 'disabled', '默认 reason 应为 disabled');
}

// 1b. 浏览器默认无参数、无偏好时零 SW 注册、零重载
{
  const mock = makeBrowserMock();
  await withMockEnv(mock.env, async () => {
    const status = await coi.initCoiFromLocation();
    equal(status.isolated, false);
    equal(status.mode, 'disabled');
    equal(status.reason, 'disabled');
    equal(mock.registered.length, 0, '默认不得注册 Service Worker');
    equal(mock.reloads, 0, '默认不得触发重载');
    equal(mock.localStorage.length, 0, '默认不得写 localStorage');
    equal(mock.sessionStorage.length, 0, '默认不得写 sessionStorage');
  });
}

// 1c. 非安全上下文拒绝启用
{
  const mock = makeBrowserMock({ secureContext: false });
  await withMockEnv(mock.env, async () => {
    const status = await coi.enableCoi();
    equal(status.reason, 'insecure-context');
    equal(mock.registered.length, 0);
    equal(mock.reloads, 0);
  });
}

// 1d. 跨源 iframe 拒绝启用
{
  const mock = makeBrowserMock({ crossOriginIframe: true });
  await withMockEnv(mock.env, async () => {
    const status = await coi.enableCoi();
    equal(status.reason, 'cross-origin-iframe');
    equal(mock.registered.length, 0);
    equal(mock.reloads, 0);
  });
}

// 1e. 无 Service Worker 支持
{
  const mock = makeBrowserMock({ noServiceWorker: true });
  await withMockEnv(mock.env, async () => {
    const status = await coi.enableCoi();
    equal(status.reason, 'service-worker-unavailable');
    equal(mock.reloads, 0);
  });
}

// 1f. 脏文稿拒绝重载（enableCoi 与 disableCoi 均保护未保存编辑）
{
  const mock = makeBrowserMock({ registrations: ['https://example.test/web-ppt/coi-serviceworker.js'] });
  await withMockEnv(mock.env, async () => {
    const en = await coi.enableCoi({ isDirty: () => true });
    equal(en.reason, 'dirty-document', '脏文稿时 enableCoi 必须返回 dirty-document');
    equal(mock.registered.length, 0);
    equal(mock.reloads, 0);
    const dis = await coi.disableCoi({ isDirty: () => true });
    equal(dis.reason, 'dirty-document', '脏文稿时 disableCoi 必须返回 dirty-document');
    equal(mock.unregistered.length, 0);
    equal(mock.reloads, 0);
  });
}

// 1g. ?coi=1 / ?coi=require-corp 正常注册 SW、记录偏好、设置防循环标记并重载一次
{
  const mock = makeBrowserMock({ search: '?coi=1' });
  await withMockEnv(mock.env, async () => {
    await coi.initCoiFromLocation();
    equal(mock.registered.length, 1);
    equal(mock.registered[0], './coi-serviceworker.js?coep=credentialless');
    equal(mock.localStorage.getItem('web-ppt:coi:policy'), 'credentialless');
    equal(mock.sessionStorage.getItem('web-ppt:coi:reloaded'), '1');
    equal(mock.reloads, 1);
  });

  const mockStrict = makeBrowserMock({ search: '?coi=require-corp' });
  await withMockEnv(mockStrict.env, async () => {
    await coi.initCoiFromLocation({ scriptUrl: '/web-ppt/coi-serviceworker.js' });
    equal(mockStrict.registered[0], '/web-ppt/coi-serviceworker.js?coep=require-corp');
    equal(mockStrict.localStorage.getItem('web-ppt:coi:policy'), 'require-corp');
    equal(mockStrict.reloads, 1);
  });
}

// 1h. 防重载死循环守卫：已重载过一次但 crossOriginIsolated 仍为 false 时立即停止
{
  const sessionStorage = createMemoryStorage();
  sessionStorage.setItem('web-ppt:coi:reloaded', '1');
  const mock = makeBrowserMock({ search: '?coi=1', sessionStorage });
  await withMockEnv(mock.env, async () => {
    const status = await coi.initCoiFromLocation();
    equal(status.reason, 'reload-loop-guarded');
    equal(mock.registered.length, 0, '触发防循环守卫后不得重复注册');
    equal(mock.reloads, 0, '触发防循环守卫后不得重复重载');
  });
}

// 1i. 同策略 SW 已接管却仍未隔离：返回 header-not-applied 且不刷新
{
  const mock = makeBrowserMock({
    controller: 'https://example.test/web-ppt/coi-serviceworker.js?coep=credentialless',
  });
  await withMockEnv(mock.env, async () => {
    const status = await coi.enableCoi({ policy: 'credentialless' });
    equal(status.reason, 'header-not-applied');
    equal(mock.reloads, 0);
    equal(mock.posted.length, 1);
  });
}

// 1j. 原生 HTTP 头 COI（mode: native）：不注册 SW、不重载
{
  const mock = makeBrowserMock({ isolated: true, search: '?coi=1' });
  await withMockEnv(mock.env, async () => {
    const status = await coi.initCoiFromLocation();
    equal(status.isolated, true);
    equal(status.mode, 'native');
    equal(status.reason, 'ok');
    equal(mock.registered.length, 0);
    equal(mock.reloads, 0);
  });
}

// 1k. ?coi=0 主动注销 SW 并清理偏好
{
  const localStorage = createMemoryStorage();
  localStorage.setItem('web-ppt:coi:policy', 'credentialless');
  const mock = makeBrowserMock({
    search: '?coi=0',
    localStorage,
    controller: 'https://example.test/web-ppt/coi-serviceworker.js?coep=credentialless',
    registrations: ['https://example.test/web-ppt/coi-serviceworker.js?coep=credentialless'],
  });
  await withMockEnv(mock.env, async () => {
    await coi.initCoiFromLocation();
    equal(localStorage.getItem('web-ppt:coi:policy'), null);
    equal(mock.unregistered.length, 1);
    equal(mock.reloads, 1);
    check(
      mock.posted.some((msg) => msg.type === 'coi-unregister'),
      '注销时应通知控制中的 SW',
    );
  });
}

// ── 2. packages/site/public/coi-serviceworker.js 单元测试 ──────────────────────
const swSource = readFileSync(join(root, 'packages/site/public/coi-serviceworker.js'), 'utf8');

function loadSwSandbox(search = '') {
  const listeners = new Map();
  let skipWaitingCalled = false;
  let claimCalled = false;
  let unregisteredCalled = false;
  const fetchResponses = new Map();

  const self = {
    location: new URL(`https://example.test/web-ppt/coi-serviceworker.js${search}`),
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    skipWaiting() {
      skipWaitingCalled = true;
    },
    clients: {
      async claim() {
        claimCalled = true;
      },
    },
    registration: {
      async unregister() {
        unregisteredCalled = true;
        return true;
      },
    },
  };

  const sandbox = {
    self,
    URL,
    URLSearchParams,
    Headers,
    Response,
    async fetch(request) {
      const entry = fetchResponses.get(request.url);
      if (!entry) throw new Error(`未配置的 mock fetch：${request.url}`);
      return entry;
    },
  };
  vm.runInNewContext(swSource, sandbox, { filename: 'coi-serviceworker.js' });
  return {
    listeners,
    fetchResponses,
    get skipWaitingCalled() {
      return skipWaitingCalled;
    },
    get claimCalled() {
      return claimCalled;
    },
    get unregisteredCalled() {
      return unregisteredCalled;
    },
  };
}

{
  const sw = loadSwSandbox('');
  sw.listeners.get('install')({});
  check(sw.skipWaitingCalled, 'install 必须调用 skipWaiting');
  let activateWait;
  sw.listeners.get('activate')({ waitUntil: (p) => (activateWait = p) });
  await activateWait;
  check(sw.claimCalled, 'activate 必须调用 clients.claim');

  // 2a. 严格跳过 only-if-cached + 非 same-origin
  let responded = false;
  sw.listeners.get('fetch')({
    request: { url: 'https://example.test/web-ppt/editor.html', cache: 'only-if-cached', mode: 'no-cors', destination: 'document' },
    respondWith: () => (responded = true),
  });
  equal(responded, false, 'only-if-cached 非 same-origin 必须跳过');

  // 2b. 跨源请求不拦截
  sw.listeners.get('fetch')({
    request: { url: 'https://cdn.jsdelivr.net/npm/@fontsource/arimo/400.css', cache: 'default', mode: 'cors', destination: '' },
    respondWith: () => (responded = true),
  });
  equal(responded, false, '跨源请求不得拦截');

  // 2c. 同源导航 HTML 注入 COOP/COEP(credentialless)/CORP
  const docUrl = 'https://example.test/web-ppt/editor.html';
  sw.fetchResponses.set(docUrl, new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }));
  let docPromise;
  sw.listeners.get('fetch')({
    request: { url: docUrl, cache: 'default', mode: 'navigate', destination: 'document' },
    respondWith: (p) => (docPromise = p),
  });
  const docRes = await docPromise;
  equal(docRes.headers.get('cross-origin-opener-policy'), 'same-origin');
  equal(docRes.headers.get('cross-origin-embedder-policy'), 'credentialless');
  equal(docRes.headers.get('cross-origin-resource-policy'), 'same-origin');

  // 2d. 同源 WASM 注入隔离头
  const wasmUrl = 'https://example.test/web-ppt/vendor/harfbuzz-subset.wasm';
  sw.fetchResponses.set(
    wasmUrl,
    new Response(new Uint8Array([0, 97, 115, 109]), { status: 200, headers: { 'content-type': 'application/wasm' } }),
  );
  let wasmPromise;
  sw.listeners.get('fetch')({
    request: { url: wasmUrl, cache: 'default', mode: 'same-origin', destination: '' },
    respondWith: (p) => (wasmPromise = p),
  });
  const wasmRes = await wasmPromise;
  equal(wasmRes.headers.get('cross-origin-embedder-policy'), 'credentialless');
  equal(wasmRes.headers.get('cross-origin-resource-policy'), 'same-origin');

  // 2e. 不透明响应（status === 0）直接原样透传不抛错
  const opaqueUrl = 'https://example.test/web-ppt/redirect';
  const opaqueRes = { status: 0, type: 'opaqueredirect', headers: new Headers(), body: null };
  sw.fetchResponses.set(opaqueUrl, opaqueRes);
  let opaquePromise;
  sw.listeners.get('fetch')({
    request: { url: opaqueUrl, cache: 'default', mode: 'navigate', destination: 'document' },
    respondWith: (p) => (opaquePromise = p),
  });
  equal(await opaquePromise, opaqueRes, 'status === 0 响应必须原样透传');

  // 2f. 304 空体响应安全重建不抛 RangeError
  const cachedUrl = 'https://example.test/web-ppt/assets/chunk.js';
  sw.fetchResponses.set(cachedUrl, { status: 304, statusText: 'Not Modified', type: 'basic', headers: new Headers(), body: null });
  let cachedPromise;
  sw.listeners.get('fetch')({
    request: { url: cachedUrl, cache: 'default', mode: 'same-origin', destination: 'script' },
    respondWith: (p) => (cachedPromise = p),
  });
  const cachedRes = await cachedPromise;
  equal(cachedRes.status, 304);
  equal(cachedRes.headers.get('cross-origin-resource-policy'), 'same-origin');

  // 2g. postMessage 切换策略为 require-corp 与注销
  let reply;
  sw.listeners.get('message')({
    data: { type: 'coi-set-policy', policy: 'require-corp' },
    ports: [{ postMessage: (msg) => (reply = msg) }],
  });
  equal(reply.policy, 'require-corp');
  let strictPromise;
  sw.listeners.get('fetch')({
    request: { url: docUrl, cache: 'default', mode: 'navigate', destination: 'document' },
    respondWith: (p) => (strictPromise = p),
  });
  equal((await strictPromise).headers.get('cross-origin-embedder-policy'), 'require-corp');

  let unregisterWait;
  let unregisterReply;
  sw.listeners.get('message')({
    data: { type: 'coi-unregister' },
    ports: [{ postMessage: (msg) => (unregisterReply = msg) }],
    waitUntil: (p) => (unregisterWait = p),
  });
  await unregisterWait;
  check(sw.unregisteredCalled && unregisterReply.unregistered === true, 'coi-unregister 必须注销 SW');
}

// 2h. query 参数 ?coep=require-corp 初始化
{
  const swStrict = loadSwSandbox('?coep=require-corp');
  let statusReply;
  swStrict.listeners.get('message')({
    data: { type: 'coi-status' },
    ports: [{ postMessage: (msg) => (statusReply = msg) }],
  });
  equal(statusReply.policy, 'require-corp', 'query 参数应初始化 coepPolicy');
}

// ── 3. 检查 site / viewer Vite 配置 VITE_COI 响应头逻辑 ────────────────────────
for (const cfgPath of ['packages/site/vite.config.ts', 'packages/viewer/vite.config.ts']) {
  const source = readFileSync(join(root, cfgPath), 'utf8');
  check(source.includes('process.env.VITE_COI'), `${cfgPath} 必须读取 VITE_COI`);
  check(source.includes("'Cross-Origin-Opener-Policy': 'same-origin'"), `${cfgPath} 必须支持 COOP`);
  check(source.includes("'Cross-Origin-Embedder-Policy': coep"), `${cfgPath} 必须支持 COEP`);
  check(source.includes("'Cross-Origin-Resource-Policy': 'same-origin'"), `${cfgPath} 必须支持 CORP`);
  check(source.includes('preview:'), `${cfgPath} 必须同时支持 preview.headers`);
}

// ── 4. 本机 Chrome/CDP 真实浏览器 E2E 校验（默认关闭 / 原生头 / Service Worker） ──
const chromeExecutable = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]
  .filter(Boolean)
  .find(existsSync);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runChromeScenario({ headers = {}, path = '/', run }) {
  const profile = mkdtempSync(join(tmpdir(), 'web-ppt-coi-e2e-'));
  const coiJs = readFileSync(coiBundle);
  const swJs = readFileSync(join(root, 'packages/site/public/coi-serviceworker.js'));
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
      res.end('<!doctype html><meta charset="utf-8"><title>Web-PPT COI E2E</title><div id="app">ready</div>');
      return;
    }
    if (pathname === '/coi.mjs') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', ...headers });
      res.end(coiJs);
      return;
    }
    if (pathname === '/coi-serviceworker.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(swJs);
      return;
    }
    res.writeHead(404).end();
  });

  let child;
  let socket;
  let serial = 0;
  const pending = new Map();
  try {
    const address = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address())));
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const url = `${baseUrl}${path}`;
    child = spawn(
      chromeExecutable,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--user-data-dir=${profile}`,
        '--remote-debugging-port=0',
        url,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    let spawnError;
    child.once('error', (err) => (spawnError = err));
    child.stderr.on('data', (chunk) => (stderr += chunk.toString()));

    const port = await waitForDevToolsPort({
      profile,
      isRunning: () => !spawnError && child.exitCode === null && child.signalCode === null,
      diagnostics: () => (spawnError ? `${spawnError.message}\n${stderr}` : stderr),
    });

    const connectTarget = async () => {
      if (socket) {
        try {
          socket.close();
        } catch {
          // 忽略旧连接关闭异常
        }
        for (const item of pending.values()) clearTimeout(item.timer);
        pending.clear();
      }
      let target;
      for (let i = 0; i < 100 && !target; i++) {
        const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
        target = list.find((item) => item.type === 'page' && item.url.startsWith(baseUrl));
        if (!target) await delay(50);
      }
      if (!target) throw new Error('未找到 Chrome 测试页面');

      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
      });
      ws.on('message', (bytes) => {
        const message = JSON.parse(bytes.toString());
        const item = pending.get(message.id);
        if (!item) return;
        pending.delete(message.id);
        clearTimeout(item.timer);
        if (message.error) item.reject(new Error(message.error.message));
        else item.resolve(message.result);
      });
      ws.on('close', () => {
        for (const item of pending.values()) {
          clearTimeout(item.timer);
          item.reject(new Error('DevTools 连接已关闭'));
        }
        pending.clear();
      });
      socket = ws;
      await request('Runtime.enable');
      await request('Page.enable');
    };
    const request = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++serial;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} 超时`));
        }, 30000);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async (expression) => {
      const response = await request('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? '页面脚本执行失败');
      }
      return response.result?.value;
    };
    await connectTarget();
    for (let i = 0; i < 100; i++) {
      if (await evaluate(`location.href.startsWith(${JSON.stringify(baseUrl)}) && document.readyState === "complete"`)) break;
      await delay(50);
    }
    return await run({ evaluate, request, reconnect: connectTarget, baseUrl });
  } finally {
    socket?.close();
    for (const item of pending.values()) clearTimeout(item.timer);
    const running = () => child && child.exitCode === null && child.signalCode === null;
    if (running()) {
      child.kill('SIGTERM');
      await Promise.race([new Promise((r) => child.once('close', r)), delay(2000)]);
    }
    if (running()) {
      child.kill('SIGKILL');
      await Promise.race([new Promise((r) => child.once('close', r)), delay(2000)]);
    }
    child?.stderr?.destroy();
    child?.unref();
    if (!running()) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

let chromeVerified = false;
if (chromeExecutable) {
  // 4a. 默认关闭模式：crossOriginIsolated === false，零 SW 注册
  await runChromeScenario({
    run: async ({ evaluate }) => {
      const result = await evaluate(`(async () => {
        const coi = await import('/coi.mjs');
        const status = await coi.initCoiFromLocation();
        const regs = await navigator.serviceWorker.getRegistrations();
        return {
          crossOriginIsolated: self.crossOriginIsolated,
          status,
          swCount: regs.length,
        };
      })()`);
      equal(result.crossOriginIsolated, false, '默认无 COI 头时 crossOriginIsolated 必须为 false');
      equal(result.status.mode, 'disabled');
      equal(result.status.reason, 'disabled');
      equal(result.swCount, 0, '默认模式下不得注册任何 Service Worker');
    },
  });

  // 4b. 原生 HTTP 响应头模式（等同 VITE_COI=1）：crossOriginIsolated === true + SharedArrayBuffer + 演讲者 about:blank & iframe 打印兼容
  await runChromeScenario({
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    run: async ({ evaluate }) => {
      const result = await evaluate(`(async () => {
        const coi = await import('/coi.mjs');
        const status = await coi.initCoiFromLocation();
        const sab = typeof SharedArrayBuffer === 'function' ? new SharedArrayBuffer(16) : null;
        const view = sab ? new Int32Array(sab) : null;
        const prev = view ? Atomics.add(view, 0, 7) : -1;
        const next = view ? Atomics.load(view, 0) : -1;
        // 核验隐藏 iframe srcdoc 打印回退路径在 COI 下无异常加载
        const frame = document.createElement('iframe');
        frame.sandbox.add('allow-modals', 'allow-same-origin');
        await new Promise((resolve, reject) => {
          frame.onload = () => resolve();
          frame.onerror = () => reject(new Error('iframe load failed'));
          frame.srcdoc = '<!doctype html><p>print ok</p>';
          document.body.append(frame);
        });
        const frameText = frame.contentDocument?.body?.textContent ?? '';
        frame.remove();
        // 核验同源 about:blank 弹窗引用在 COOP: same-origin 下可安全访问或安全降级不抛未捕获异常
        let popupSafe = true;
        let popupDocAccessible = false;
        try {
          const child = window.open('', '_blank', 'popup,width=400,height=300');
          if (child && !child.closed) {
            child.document.title = 'COI Audience';
            popupDocAccessible = child.document.title === 'COI Audience';
            child.close();
          }
        } catch {
          popupSafe = false;
        }
        return {
          crossOriginIsolated: self.crossOriginIsolated,
          sabLength: sab?.byteLength ?? 0,
          prev,
          next,
          status,
          frameText,
          popupSafe,
          popupDocAccessible,
        };
      })()`);
      equal(result.crossOriginIsolated, true, 'HTTP COI 头下 crossOriginIsolated 必须为 true');
      equal(result.sabLength, 16, 'HTTP COI 头下 SharedArrayBuffer 必须可用');
      equal(result.prev, 0);
      equal(result.next, 7);
      equal(result.status.mode, 'native');
      equal(result.status.reason, 'ok');
      equal(result.frameText, 'print ok', '隐藏 iframe srcdoc 打印路径必须在 COI 下正常工作');
      equal(result.popupSafe, true, 'COOP 下打开同源 about:blank 弹窗不得抛异常');
    },
  });

  // 4c. 静态托管 Service Worker 模式（无服务端头，通过 ?coi=1 注册 SW 并自动重载一次后达到 crossOriginIsolated === true）
  await runChromeScenario({
    path: '/?coi=1',
    run: async ({ evaluate, reconnect, baseUrl }) => {
      // 直接触发生产路径 initCoiFromLocation()：注册 SW -> 激活 -> 写防循环标记 -> location.reload()（普通重载走 SW）
      const initialIsolated = await evaluate('self.crossOriginIsolated');
      equal(initialIsolated, false, '静态托管首次访问未加载 SW 前应为非隔离态');
      await evaluate(`(async () => {
        const coi = await import('/coi.mjs');
        await coi.initCoiFromLocation();
      })()`).catch(() => {
        // location.reload() 触发 COOP 进程切换时可能中断当次 evaluate 连接，属于预期行为
      });

      let isolatedReady = false;
      for (let i = 0; i < 80; i++) {
        await delay(100);
        try {
          await reconnect();
          const ready = await evaluate(
            `location.href.startsWith(${JSON.stringify(baseUrl)}) && document.readyState === "complete" && self.crossOriginIsolated === true`,
          );
          if (ready) {
            isolatedReady = true;
            break;
          }
        } catch {
          // COOP 进程切换期间目标短暂重建，重试重连
        }
      }
      check(isolatedReady, 'SW 注入 COOP/COEP 并重载后，页面必须进入 crossOriginIsolated === true');

      const after = await evaluate(`(async () => {
        const coi = await import('/coi.mjs');
        const status = await coi.initCoiFromLocation();
        const guardCleared = sessionStorage.getItem('web-ppt:coi:reloaded') === null;
        const sabBytes = typeof SharedArrayBuffer === 'function' ? new SharedArrayBuffer(8).byteLength : 0;
        const disabled = await coi.disableCoi({ reload: false });
        const regs = await navigator.serviceWorker.getRegistrations();
        return {
          crossOriginIsolated: self.crossOriginIsolated,
          guardCleared,
          sabBytes,
          status,
          disabled,
          remainingSw: regs.length,
        };
      })()`);
      equal(after.crossOriginIsolated, true, 'SW 重载后 crossOriginIsolated 必须变为 true');
      equal(after.guardCleared, true, '隔离成功后必须清除 sessionStorage 重载守卫标记');
      equal(after.sabBytes, 8, 'SW 隔离后 SharedArrayBuffer 必须可用');
      equal(after.status.mode, 'service-worker');
      equal(after.status.policy, 'credentialless');
      equal(after.status.reason, 'ok');
      equal(after.remainingSw, 0, 'disableCoi 后必须注销 coi-serviceworker');
    },
  });

  chromeVerified = true;
}

console.log(
  `浏览器 COI 测试全部通过（${assertions} 项断言；真实 Chrome/CDP：${chromeVerified ? '已实测 native + service-worker + 默认关闭' : '未检测到 Chrome，已跳过浏览器段'}）`,
);
