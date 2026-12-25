/**
 * 浏览器 Cross-Origin Isolation（COI：COOP + COEP）探测、可选激活与诊断层。
 *
 * 默认关闭以守住首屏零成本（不注册 Service Worker、不触发重载、不中断未保存编辑）；
 * 需要 SharedArrayBuffer / 多线程 WASM / 高精度计时时，可通过服务端响应头或静态托管 opt-in 启用。
 */

export type CoiPolicy = 'credentialless' | 'require-corp';
export type CoiMode = 'native' | 'service-worker' | 'disabled';
export type CoiReason =
  | 'ok'
  | 'disabled'
  | 'insecure-context'
  | 'service-worker-unavailable'
  | 'cross-origin-iframe'
  | 'header-not-applied'
  | 'dirty-document'
  | 'reload-loop-guarded';

export interface CoiStatus {
  readonly isolated: boolean;
  readonly sharedArrayBuffer: boolean;
  readonly atomics: boolean;
  readonly secureContext: boolean;
  readonly serviceWorkerSupported: boolean;
  readonly mode: CoiMode;
  readonly policy: CoiPolicy;
  readonly reason: CoiReason;
}

export interface EnableCoiOptions {
  readonly policy?: CoiPolicy;
  readonly isDirty?: () => boolean;
  readonly reload?: boolean;
  readonly scriptUrl?: string;
}

export interface DisableCoiOptions {
  readonly isDirty?: () => boolean;
  readonly reload?: boolean;
}

export interface InitCoiOptions {
  readonly isDirty?: () => boolean;
  readonly reload?: boolean;
  readonly scriptUrl?: string;
}

const STORAGE_KEY = 'web-ppt:coi:policy';
const RELOAD_GUARD_KEY = 'web-ppt:coi:reloaded';
const SW_FILENAME = 'coi-serviceworker.js';
const SW_PATTERN = /(?:^|\/)coi-serviceworker\.js(?:[?#]|$)/;

function normalizePolicy(value: string | null | undefined): CoiPolicy | null {
  if (value === 'credentialless' || value === 'require-corp') return value;
  return null;
}

function getStorage(kind: 'local' | 'session'): Storage | undefined {
  try {
    return kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

function readStorage(kind: 'local' | 'session', key: string): string | null {
  try {
    return getStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(kind: 'local' | 'session', key: string, value: string | null): void {
  try {
    const storage = getStorage(kind);
    if (!storage) return;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // 隐私模式或受限沙箱禁用存储时静默降级，避免阻塞主流程。
  }
}

function isCoiScriptUrl(url: string | undefined): boolean {
  return typeof url === 'string' && SW_PATTERN.test(url);
}

function policyFromScriptUrl(url: string | undefined): CoiPolicy | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, typeof globalThis.location?.href === 'string' ? globalThis.location.href : 'https://localhost/');
    return normalizePolicy(parsed.searchParams.get('coep'));
  } catch {
    return null;
  }
}

function isCrossOriginIframe(): boolean {
  if (typeof globalThis.window === 'undefined') return false;
  try {
    if (globalThis.window.self === globalThis.window.top) return false;
    void globalThis.window.top?.location.href;
    return false;
  } catch {
    return true;
  }
}

function resolveScriptUrl(policy: CoiPolicy, customUrl?: string): string {
  const baseUrl = customUrl ?? defaultScriptPath();
  const separator = baseUrl.includes('?') ? '&' : '?';
  if (/(?:^|[?&])coep=/.test(baseUrl)) return baseUrl;
  return `${baseUrl}${separator}coep=${encodeURIComponent(policy)}`;
}

function defaultScriptPath(): string {
  const envBase = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL;
  if (typeof envBase === 'string' && envBase) {
    const normalized = envBase.endsWith('/') ? envBase : `${envBase}/`;
    return `${normalized}${SW_FILENAME}`;
  }
  return `./${SW_FILENAME}`;
}

function serviceWorkerContainer(): ServiceWorkerContainer | undefined {
  if (typeof globalThis.navigator === 'undefined') return undefined;
  try {
    return globalThis.navigator.serviceWorker;
  } catch {
    return undefined;
  }
}

function waitForWorkerActive(worker: ServiceWorker | null | undefined): Promise<void> {
  if (!worker || worker.state === 'activated' || worker.state === 'redundant') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onState);
      resolve();
    };
    const onState = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') done();
    };
    const timer = setTimeout(done, 5000);
    worker.addEventListener('statechange', onState);
  });
}

function postWorkerMessage(worker: ServiceWorker, message: Record<string, unknown>): Promise<boolean> {
  if (typeof MessageChannel !== 'function') {
    try {
      worker.postMessage(message);
      return Promise.resolve(true);
    } catch {
      return Promise.resolve(false);
    }
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      resolve(false);
    }, 1500);
    channel.port1.onmessage = () => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(true);
    };
    try {
      worker.postMessage(message, [channel.port2]);
    } catch {
      clearTimeout(timer);
      channel.port1.close();
      resolve(false);
    }
  });
}

function reloadCurrentPage(): void {
  try {
    globalThis.location?.reload();
  } catch {
    // 非浏览器环境或受限沙箱允许无重载静默返回。
  }
}

/** 同步、零副作用探测当前运行环境的 COI 状态；Node / jsdom / Worker 下均可安全调用。 */
export function getCoiStatus(): CoiStatus {
  const isolated = globalThis.crossOriginIsolated === true;
  const sharedArrayBuffer = typeof SharedArrayBuffer === 'function';
  const atomics = typeof Atomics === 'object' && Atomics !== null;
  const secureContext = globalThis.isSecureContext === true;
  const sw = serviceWorkerContainer();
  const serviceWorkerSupported = Boolean(sw && typeof sw.register === 'function');
  const controllerUrl = sw?.controller?.scriptURL;
  const controlledBySw = isCoiScriptUrl(controllerUrl);
  const storedPolicy = normalizePolicy(readStorage('local', STORAGE_KEY));
  const reloaded = readStorage('session', RELOAD_GUARD_KEY) === '1';
  const policy: CoiPolicy = policyFromScriptUrl(controllerUrl) ?? storedPolicy ?? 'credentialless';
  const mode: CoiMode = isolated ? (controlledBySw ? 'service-worker' : 'native') : controlledBySw ? 'service-worker' : 'disabled';

  let reason: CoiReason;
  if (isolated) {
    reason = 'ok';
  } else if (storedPolicy || controlledBySw || reloaded) {
    if (!secureContext) reason = 'insecure-context';
    else if (isCrossOriginIframe()) reason = 'cross-origin-iframe';
    else if (reloaded) reason = 'reload-loop-guarded';
    else if (controlledBySw) reason = 'header-not-applied';
    else if (!serviceWorkerSupported) reason = 'service-worker-unavailable';
    else reason = 'disabled';
  } else {
    reason = 'disabled';
  }

  return {
    isolated,
    sharedArrayBuffer,
    atomics,
    secureContext,
    serviceWorkerSupported,
    mode,
    policy,
    reason,
  };
}

/**
 * 通过 coi-serviceworker 显式启用跨源隔离。
 * 有未保存改动时拒绝重载并返回 `dirty-document`；同一会话已重载一次但仍未隔离时返回 `reload-loop-guarded`。
 */
export async function enableCoi(options: EnableCoiOptions = {}): Promise<CoiStatus> {
  const policy: CoiPolicy = options.policy === 'require-corp' ? 'require-corp' : 'credentialless';
  const reload = options.reload !== false;
  const current = getCoiStatus();

  if (current.isolated && (current.mode === 'native' || current.policy === policy)) {
    writeStorage('session', RELOAD_GUARD_KEY, null);
    if (current.mode === 'service-worker') writeStorage('local', STORAGE_KEY, policy);
    return getCoiStatus();
  }
  if (!current.secureContext) {
    return { ...current, policy, reason: 'insecure-context' };
  }
  if (isCrossOriginIframe()) {
    return { ...current, policy, reason: 'cross-origin-iframe' };
  }
  if (!current.serviceWorkerSupported) {
    return { ...current, policy, reason: 'service-worker-unavailable' };
  }
  if (!current.isolated && readStorage('session', RELOAD_GUARD_KEY) === '1') {
    return { ...current, policy, reason: 'reload-loop-guarded' };
  }
  if (options.isDirty?.()) {
    return { ...current, policy, reason: 'dirty-document' };
  }

  const wasControlledBeforeRegister = current.mode === 'service-worker';
  const sw = serviceWorkerContainer()!;
  writeStorage('local', STORAGE_KEY, policy);
  const url = resolveScriptUrl(policy, options.scriptUrl);
  const registration = await sw.register(url);
  await waitForWorkerActive(registration.installing ?? registration.waiting);

  const controller = sw.controller;
  const alreadyControlled = isCoiScriptUrl(controller?.scriptURL);
  if (controller && alreadyControlled) {
    await postWorkerMessage(controller, { type: 'coi-set-policy', policy });
    // 仅当本次导航加载前同策略 SW 就已接管却仍未隔离，才判定宿主/浏览器阻断了响应头并停止刷新；
    // 刚注册并通过 clients.claim() 接管的 SW 仍需触发一次重载，让导航响应真正携带 COOP/COEP 头。
    if (wasControlledBeforeRegister && !current.isolated && current.policy === policy) {
      return { ...getCoiStatus(), mode: 'service-worker', policy, reason: 'header-not-applied' };
    }
  }

  if (reload) {
    if (options.isDirty?.()) {
      return { ...getCoiStatus(), mode: 'service-worker', policy, reason: 'dirty-document' };
    }
    writeStorage('session', RELOAD_GUARD_KEY, '1');
    reloadCurrentPage();
  }

  const updated = getCoiStatus();
  return {
    ...updated,
    mode: updated.isolated && updated.mode === 'native' ? 'native' : 'service-worker',
    policy,
    reason: updated.isolated ? 'ok' : 'header-not-applied',
  };
}

/** 注销 coi-serviceworker 并清除本地 opt-in 偏好；有未保存改动且允许重载时返回 `dirty-document`。 */
export async function disableCoi(options: DisableCoiOptions = {}): Promise<CoiStatus> {
  const reload = options.reload !== false;
  const before = getCoiStatus();
  if (reload && options.isDirty?.()) {
    return { ...before, reason: 'dirty-document' };
  }

  writeStorage('local', STORAGE_KEY, null);
  writeStorage('session', RELOAD_GUARD_KEY, null);

  let unregistered = false;
  const sw = serviceWorkerContainer();
  if (sw) {
    const controller = sw.controller;
    if (controller && isCoiScriptUrl(controller.scriptURL)) {
      await postWorkerMessage(controller, { type: 'coi-unregister' });
      unregistered = true;
    }
    if (typeof sw.getRegistrations === 'function') {
      const registrations = await sw.getRegistrations();
      for (const reg of registrations) {
        const urls = [reg.active?.scriptURL, reg.waiting?.scriptURL, reg.installing?.scriptURL];
        if (urls.some(isCoiScriptUrl)) {
          const removed = await reg.unregister();
          if (removed) unregistered = true;
        }
      }
    }
  }

  if (unregistered && reload) {
    reloadCurrentPage();
  }
  return getCoiStatus();
}

/**
 * 仅在 URL 参数（`?coi=1|true|credentialless|require-corp|0|false|off`）或用户已持久化 opt-in 时执行；
 * 默认无参数且无偏好时零行为、零 Service Worker 注册、零重载。
 */
export async function initCoiFromLocation(options: InitCoiOptions = {}): Promise<CoiStatus> {
  const search = typeof globalThis.location?.search === 'string' ? globalThis.location.search : '';
  const raw = search ? new URLSearchParams(search).get('coi')?.trim().toLowerCase() : undefined;

  if (raw === '0' || raw === 'false' || raw === 'off') {
    return disableCoi(options);
  }
  if (raw === '1' || raw === 'true' || raw === 'credentialless' || raw === 'require-corp') {
    const policy: CoiPolicy = raw === 'require-corp' ? 'require-corp' : 'credentialless';
    if (globalThis.crossOriginIsolated === true) {
      const status = getCoiStatus();
      writeStorage('session', RELOAD_GUARD_KEY, null);
      if (status.mode === 'service-worker' && status.policy !== policy) {
        return enableCoi({ ...options, policy });
      }
      if (status.mode === 'service-worker') writeStorage('local', STORAGE_KEY, policy);
      return getCoiStatus();
    }
    return enableCoi({ ...options, policy });
  }

  const stored = normalizePolicy(readStorage('local', STORAGE_KEY));
  if (!stored) {
    return getCoiStatus();
  }
  if (globalThis.crossOriginIsolated === true) {
    writeStorage('session', RELOAD_GUARD_KEY, null);
    return getCoiStatus();
  }
  return enableCoi({ ...options, policy: stored });
}
