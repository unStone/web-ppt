import type { FontCompressor } from '@web-ppt/core';

/**
 * 标准 WOFF2 C ABI 的最小导出面（参考 Google woff2 `ConvertTTFToWOFF2` 的 C 包装）。
 * 不同构建产物命名不一，可通过 `options.exports` 映射符号名，或通过 `options.bind`
 * 完全接管导出解析与线性内存调用。
 */
export interface Woff2ModuleExports {
  memory: WebAssembly.Memory;
  malloc(size: number): number;
  free(ptr: number): void;
  /** standalone 构建在调用其余导出前需先执行初始化 */
  _initialize?(): void;
  /** 计算输入字节数压缩后的最大输出缓冲字节数 */
  woff2_max_compressed_size(inputSize: number): number;
  /**
   * 执行压缩：输入 `(srcPtr, srcLen, outPtr, outLenPtr)`。
   * 调用前 `outLenPtr` 写入缓冲容量（uint32 LE）；返回非 0 表示成功，
   * 并将实际压缩字节数写回 `outLenPtr`。
   */
  woff2_compress(srcPtr: number, srcLen: number, outPtr: number, outLenPtr: number): number;
}

/** 自定义导出符号名映射，兼容命名不同的 WOFF2 构建 */
export interface Woff2ExportMapping {
  memory?: string;
  malloc?: string;
  free?: string;
  initialize?: string;
  maxCompressedSize?: string;
  compress?: string;
}

/** 单次压缩函数签名；返回 `null` 表示压缩失败并交由调用方回退 */
export type Woff2CompressFn = (bytes: Uint8Array, mime: 'font/ttf' | 'font/otf') => Uint8Array | null;

/** WOFF2 二进制来源：直接传入字节，或传入首次压缩时才执行的懒加载函数 */
export type Woff2Source = BufferSource | (() => Promise<BufferSource>);

export interface Woff2CompressorOptions {
  /** 自定义导出符号名映射 */
  exports?: Woff2ExportMapping;
  /** 完全自定义的实例绑定函数（优先于 `exports` 映射） */
  bind?: (instance: WebAssembly.Instance) => Woff2CompressFn;
  /** 传给 `WebAssembly.instantiate` 的 imports 对象 */
  imports?: WebAssembly.Imports;
  /** 判定标准 C ABI `woff2_compress` 返回码是否成功，默认非 0 为成功 */
  successCheck?: (status: number) => boolean;
}

const FAIL = { ok: false as const, reason: 'woff2-compress-failed' as const };
const DISPOSED_ERROR = 'compressor 已释放，不能继续压缩';

function createAbortError(signal: AbortSignal): Error {
  const detail = signal.reason instanceof Error ? signal.reason.message : signal.reason ? String(signal.reason) : '压缩已取消';
  const error = new Error(detail);
  error.name = 'AbortError';
  return error;
}

function isLinearMemory(value: unknown): value is WebAssembly.Memory {
  if (typeof value !== 'object' || value === null || !('buffer' in value)) return false;
  const buffer = (value as { buffer?: unknown }).buffer;
  return (
    typeof buffer === 'object' && buffer !== null && 'byteLength' in buffer && typeof (buffer as ArrayBufferLike).byteLength === 'number'
  );
}

function isSupportedMime(mime: string): mime is 'font/ttf' | 'font/otf' {
  return mime === 'font/ttf' || mime === 'font/otf';
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError(signal));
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

function bindDefaultExports(instance: WebAssembly.Instance, options: Woff2CompressorOptions): Woff2CompressFn {
  const map = options.exports ?? {};
  const memoryName = map.memory ?? 'memory';
  const mallocName = map.malloc ?? 'malloc';
  const freeName = map.free ?? 'free';
  const initName = map.initialize ?? '_initialize';
  const maxSizeName = map.maxCompressedSize ?? 'woff2_max_compressed_size';
  const compressName = map.compress ?? 'woff2_compress';

  const rawExports = instance.exports as Record<string, unknown>;
  const memory = rawExports[memoryName];
  const malloc = rawExports[mallocName];
  const free = rawExports[freeName];
  const initialize = rawExports[initName];
  const maxCompressedSize = rawExports[maxSizeName];
  const compress = rawExports[compressName];

  const missing: string[] = [];
  if (!isLinearMemory(memory)) missing.push(memoryName);
  if (typeof malloc !== 'function') missing.push(mallocName);
  if (typeof free !== 'function') missing.push(freeName);
  if (typeof maxCompressedSize !== 'function') missing.push(maxSizeName);
  if (typeof compress !== 'function') missing.push(compressName);

  if (missing.length > 0) {
    throw new Error(`传入的模块不是有效的 WOFF2 压缩构建：缺少 ${missing.join(' / ')} 导出`);
  }

  const mem = memory as WebAssembly.Memory;
  const allocFn = malloc as (size: number) => number;
  const freeFn = free as (ptr: number) => void;
  const maxSizeFn = maxCompressedSize as (inputSize: number) => number;
  const compressFn = compress as (srcPtr: number, srcLen: number, outPtr: number, outLenPtr: number) => number;
  const isSuccess = options.successCheck ?? ((status: number) => status !== 0);

  if (typeof initialize === 'function') {
    (initialize as () => void)();
  }

  return (bytes: Uint8Array) => {
    if (bytes.length === 0) return null;
    const rawMax = maxSizeFn(bytes.length);
    if (!Number.isFinite(rawMax) || rawMax <= 0) return null;
    const maxOut = Math.floor(rawMax);

    // 每次 malloc 或调用压缩函数后都可能触发 memory.grow，必须重新构造视图避免悬空缓冲
    const srcPtr = allocFn(bytes.length) >>> 0;
    if (!srcPtr) return null;
    try {
      const outPtr = allocFn(maxOut) >>> 0;
      if (!outPtr) return null;
      try {
        const lenPtr = allocFn(4) >>> 0;
        if (!lenPtr) return null;
        try {
          if (srcPtr + bytes.length > mem.buffer.byteLength || lenPtr + 4 > mem.buffer.byteLength) return null;
          new Uint8Array(mem.buffer).set(bytes, srcPtr);
          new DataView(mem.buffer).setUint32(lenPtr, maxOut, true);

          const status = compressFn(srcPtr, bytes.length, outPtr, lenPtr);
          if (!isSuccess(status)) return null;

          if (lenPtr + 4 > mem.buffer.byteLength) return null;
          const outLen = new DataView(mem.buffer).getUint32(lenPtr, true);
          if (outLen === 0 || outLen > maxOut || outPtr + outLen > mem.buffer.byteLength) return null;

          // 拷出独立缓冲，与线性内存解耦
          return new Uint8Array(mem.buffer).slice(outPtr, outPtr + outLen);
        } finally {
          freeFn(lenPtr);
        }
      } finally {
        freeFn(outPtr);
      }
    } finally {
      freeFn(srcPtr);
    }
  };
}

/**
 * 构造导出用的 WOFF2 字体压缩适配器。
 *
 * 与 `subset/harfbuzz` 同一形态：模块字节（或懒加载函数）由宿主提供，
 * 本包不携带、不下载任何字体字节或 WebAssembly 二进制。
 *
 * 生命周期：
 * - 首次调用 `compress` 且输入 MIME 为 `font/ttf` / `font/otf` 时才触发加载与实例化；
 * - 并发调用共享同一个初始化 Promise 去重；
 * - 初始化失败后清除缓存，允许后续调用重试；
 * - 单个调用方的 `AbortSignal` 只取消该次等待，不污染其他并发调用方；
 * - `dispose()` 幂等，销毁后调用 `compress` 立即抛错。
 */
export function createWoff2Compressor(source: Woff2Source, options: Woff2CompressorOptions = {}): FontCompressor {
  let compressFn: Woff2CompressFn | undefined;
  let pending: Promise<Woff2CompressFn> | undefined;
  let disposed = false;

  const instantiate = async (): Promise<Woff2CompressFn> => {
    const bytes = typeof source === 'function' ? await source() : source;
    const { instance } = await WebAssembly.instantiate(bytes, options.imports ?? {});
    return options.bind ? options.bind(instance) : bindDefaultExports(instance, options);
  };

  const ensureReady = (): Promise<Woff2CompressFn> => {
    if (disposed) return Promise.reject(new Error(DISPOSED_ERROR));
    if (compressFn) return Promise.resolve(compressFn);
    if (!pending) {
      pending = Promise.resolve()
        .then(instantiate)
        .then((fn) => {
          if (disposed) throw new Error(DISPOSED_ERROR);
          compressFn = fn;
          return fn;
        })
        .catch((error: unknown) => {
          // 失败后清除缓存，允许后续调用重试
          pending = undefined;
          throw error;
        });
    }
    return pending;
  };

  return {
    async compress(input) {
      if (disposed) throw new Error(DISPOSED_ERROR);
      if (input.signal?.aborted) throw createAbortError(input.signal);
      // 仅接受 sfnt（TTF/OTF）；其余容器直接返回稳定 reason，不触发懒加载
      if (!isSupportedMime(input.mime)) return FAIL;

      const fn = await raceWithAbort(ensureReady(), input.signal);
      if (disposed) throw new Error(DISPOSED_ERROR);
      if (input.signal?.aborted) throw createAbortError(input.signal);

      try {
        const result = fn(input.bytes, input.mime);
        if (!result || result.length === 0) return FAIL;
        return { ok: true, bytes: result, mime: 'font/woff2' };
      } catch {
        return FAIL;
      }
    },
    dispose() {
      // 线性内存没有显式释放接口；解除引用交给 GC，标记防止后续误用
      disposed = true;
      compressFn = undefined;
      pending = undefined;
    },
  };
}
