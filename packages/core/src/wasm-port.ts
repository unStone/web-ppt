/**
 * 异步可选 WASM 端口通用契约与懒加载编排。
 *
 * 零 DOM、零外部依赖、不携带任何 WASM 二进制。
 * 为 WOFF2 压缩、resvg 光栅化、图像解码/瘦身、路径布尔等按需能力提供统一的五态生命周期：
 * - 首次调用才加载并实例化（懒加载）
 * - 并发调用共享同一个初始化 Promise（去重）
 * - 初始化失败后清除缓存允许重试
 * - AbortSignal 逐调用方取消（不污染其他并发调用方，且及时移除监听）
 * - 幂等 dispose()（在途初始化完成后自动回收，销毁后调用明确返回 wasm-disposed）
 */

export type WasmResult<T, R extends string = string> = { ok: true; value: T } | { ok: false; reason: R; detail?: string };

export type WasmBytesSource = BufferSource | Uint8Array;

export type WasmBytesLoader = (signal?: AbortSignal) => WasmBytesSource | Promise<WasmBytesSource>;

export type WasmPortReason = 'wasm-aborted' | 'wasm-disposed' | 'wasm-init-failed';

export class WasmPortError extends Error {
  readonly reason: WasmPortReason;
  readonly detail?: string;
  readonly cause?: unknown;
  constructor(reason: WasmPortReason, message: string, options?: { cause?: unknown; detail?: string }) {
    super(message);
    this.name = 'WasmPortError';
    this.reason = reason;
    this.detail = options?.detail;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

export interface LazyWasmPortOptions<T> {
  /** 可选诊断名称，仅用于错误文案 */
  readonly name?: string;
  /** 实例销毁回调；dispose() 时对已实例化（或在途完成）的实例至多调用一次 */
  readonly onDispose?: (instance: T) => void;
}

export interface WasmPort<T> {
  /** 是否已完成初始化且尚未销毁 */
  readonly ready: boolean;
  /** 是否已调用 dispose() */
  readonly disposed: boolean;
  /**
   * 懒加载并获取实例（结构化结果，不抛出初始化/取消/销毁异常）。
   * 并发调用共享同一个初始化 Promise；单方 signal 取消不影响其他调用方。
   */
  acquire(signal?: AbortSignal): Promise<WasmResult<T, WasmPortReason>>;
  /**
   * 懒加载并获取实例（异常版，失败/取消/销毁时抛出 {@link WasmPortError}）。
   */
  load(signal?: AbortSignal): Promise<T>;
  /** 幂等销毁；已实例化对象执行 onDispose，在途初始化完成后立即回收。 */
  dispose(): void;
}

function errorDetail(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function abortDetail(signal: AbortSignal): string {
  const reason: unknown = signal.reason;
  if (reason === undefined || reason === null) return '操作已取消';
  return errorDetail(reason);
}

function reasonMessage(name: string, reason: WasmPortReason, detail?: string): string {
  const suffix = detail ? `：${detail}` : '';
  switch (reason) {
    case 'wasm-disposed':
      return `${name} 已销毁${suffix}`;
    case 'wasm-aborted':
      return `${name} 加载已取消${suffix}`;
    case 'wasm-init-failed':
      return `${name} 初始化失败${suffix}`;
  }
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined, name: string): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(
      new WasmPortError('wasm-aborted', reasonMessage(name, 'wasm-aborted', abortDetail(signal)), { detail: abortDetail(signal) }),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      const detail = abortDetail(signal);
      reject(new WasmPortError('wasm-aborted', reasonMessage(name, 'wasm-aborted', detail), { detail }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/**
 * 解析 WASM 字节输入（支持直接传字节或懒加载函数），统一返回 `Uint8Array`。
 */
export async function resolveWasmBytes(source: WasmBytesLoader | WasmBytesSource, signal?: AbortSignal): Promise<Uint8Array> {
  if (signal?.aborted) {
    const detail = abortDetail(signal);
    throw new WasmPortError('wasm-aborted', reasonMessage('WASM 字节', 'wasm-aborted', detail), { detail });
  }
  const raw =
    typeof source === 'function'
      ? await raceWithAbort(
          Promise.resolve().then(() => source(signal)),
          signal,
          'WASM 字节',
        )
      : source;
  if (raw instanceof Uint8Array) return raw;
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  return new Uint8Array(raw);
}

/**
 * 创建一个带懒加载、并发去重、失败重试、AbortSignal 取消与幂等销毁语义的 WASM 端口。
 *
 * 初始化函数不接收单个调用方的 signal，避免某个调用方取消时中断其余共享同一个初始化 Promise 的调用方。
 */
export function createLazyWasmPort<T>(loader: () => T | Promise<T>, options: LazyWasmPortOptions<T> = {}): WasmPort<T> {
  const name = options.name ?? 'WASM 端口';
  const onDispose = options.onDispose;

  let disposed = false;
  let initialized = false;
  let instance: T | undefined;
  let inFlight: Promise<WasmResult<T, WasmPortReason>> | null = null;

  const ensureInit = (): Promise<WasmResult<T, WasmPortReason>> => {
    if (inFlight) return inFlight;
    let started: Promise<T>;
    try {
      started = Promise.resolve(loader());
    } catch (error: unknown) {
      started = Promise.reject(error);
    }
    const task: Promise<WasmResult<T, WasmPortReason>> = started.then(
      (value): WasmResult<T, WasmPortReason> => {
        if (inFlight === task) inFlight = null;
        if (disposed) {
          onDispose?.(value);
          return { ok: false, reason: 'wasm-disposed', detail: `${name} 已在初始化期间销毁` };
        }
        instance = value;
        initialized = true;
        return { ok: true, value };
      },
      (error: unknown): WasmResult<T, WasmPortReason> => {
        if (inFlight === task) inFlight = null;
        if (disposed) {
          return { ok: false, reason: 'wasm-disposed', detail: `${name} 已销毁` };
        }
        return { ok: false, reason: 'wasm-init-failed', detail: errorDetail(error) };
      },
    );
    inFlight = task;
    return task;
  };

  return {
    get ready(): boolean {
      return initialized && !disposed;
    },
    get disposed(): boolean {
      return disposed;
    },
    async acquire(signal?: AbortSignal): Promise<WasmResult<T, WasmPortReason>> {
      if (disposed) return { ok: false, reason: 'wasm-disposed', detail: `${name} 已销毁` };
      if (signal?.aborted) return { ok: false, reason: 'wasm-aborted', detail: abortDetail(signal) };
      if (initialized) return { ok: true, value: instance as T };
      try {
        return await raceWithAbort(ensureInit(), signal, name);
      } catch (error: unknown) {
        if (error instanceof WasmPortError && error.reason === 'wasm-aborted') {
          return { ok: false, reason: 'wasm-aborted', detail: error.detail };
        }
        return { ok: false, reason: 'wasm-init-failed', detail: errorDetail(error) };
      }
    },
    async load(signal?: AbortSignal): Promise<T> {
      const result = await this.acquire(signal);
      if (result.ok) return result.value;
      throw new WasmPortError(result.reason, reasonMessage(name, result.reason, result.detail), { detail: result.detail });
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (initialized) {
        const current = instance as T;
        instance = undefined;
        initialized = false;
        onDispose?.(current);
      }
    },
  };
}
