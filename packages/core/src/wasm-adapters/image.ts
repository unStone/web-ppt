/**
 * 异步图像解码与瘦身优化适配器（按需子入口，零 DOM、零外部依赖、不携带二进制）。
 *
 * - `createAsyncImageDecoder`：覆盖高阶 TIFF / CMYK / HEIC / AVIF 等可选 WASM 解码回退，
 *   暴露符合 `AsyncImageDecoder` 的实例并提供 `toVectorPdfImageNormalizer()`。
 * - `createAsyncImageOptimizer`：匹配 `ImageOptimizer`，支持最大尺寸 / 质量 / 目标格式默认值与单次覆盖，
 *   保持确定性透传并在失败时返回稳定 reason code。
 */
import type { VectorPdfImageNormalizer, VectorPdfImageRequest, VectorPdfImageResult } from '../pdf/vector-types';
import type { AsyncImageDecoder, ImageOptimizer } from '../types';
import { createLazyWasmPort, resolveWasmBytes } from '../wasm-port';
import type { WasmBytesLoader, WasmBytesSource, WasmPortReason } from '../wasm-port';

export type ImageDecoderAdapterReason =
  'image-decoder-init-failed' | 'image-decode-failed' | 'image-decoder-disposed' | 'image-decode-aborted';

export type ImageOptimizerAdapterReason =
  'image-optimizer-init-failed' | 'image-optimize-failed' | 'image-optimizer-disposed' | 'image-optimize-aborted';

export type ImageAdapterReason = ImageDecoderAdapterReason | ImageOptimizerAdapterReason;

export class ImageAdapterError extends Error {
  readonly reason: ImageAdapterReason;
  readonly detail?: string;
  readonly cause?: unknown;
  constructor(reason: ImageAdapterReason, message: string, options?: { cause?: unknown; detail?: string }) {
    super(message);
    this.name = 'ImageAdapterError';
    this.reason = reason;
    this.detail = options?.detail;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

/* ── 异步图像解码器 ───────────────────────────── */

export type ImageDecodeBackendResult =
  | { readonly ok: true; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly ok: false; readonly reason?: string; readonly detail?: string }
  | { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

export interface ImageDecoderBackend {
  decode(input: {
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly signal?: AbortSignal;
  }): ImageDecodeBackendResult | Promise<ImageDecodeBackendResult>;
  dispose?(): void;
}

export interface ImageDecoderBinaryLoader {
  readonly wasm: WasmBytesLoader | WasmBytesSource;
  init(wasm: Uint8Array): ImageDecoderBackend | Promise<ImageDecoderBackend>;
}

export type ImageDecoderLoader = (() => ImageDecoderBackend | Promise<ImageDecoderBackend>) | ImageDecoderBinaryLoader;

export interface AsyncImageDecoderAdapter extends AsyncImageDecoder {
  readonly ready: boolean;
  readonly disposed: boolean;
  /** 适配 `@web-ppt/core/pdf/vector` 的 `VectorPdfOptions.normalizeImage` */
  toVectorPdfImageNormalizer(): VectorPdfImageNormalizer;
}

/* ── 异步图像优化器 ───────────────────────────── */

export interface ImageOptimizerDefaults {
  readonly maxWidth?: number;
  readonly maxHeight?: number;
  readonly quality?: number;
  readonly targetMime?: string;
}

export type ImageOptimizeBackendResult =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly mimeType: string; readonly width?: number; readonly height?: number }
  | { readonly ok: false; readonly reason?: string; readonly detail?: string }
  | { readonly bytes: Uint8Array; readonly mimeType?: string; readonly width?: number; readonly height?: number };

export interface ImageOptimizerBackend {
  optimize(input: {
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly maxWidth?: number;
    readonly maxHeight?: number;
    readonly quality?: number;
    readonly targetMime?: string;
    readonly signal?: AbortSignal;
  }): ImageOptimizeBackendResult | Promise<ImageOptimizeBackendResult>;
  dispose?(): void;
}

export interface ImageOptimizerBinaryLoader {
  readonly wasm: WasmBytesLoader | WasmBytesSource;
  init(wasm: Uint8Array): ImageOptimizerBackend | Promise<ImageOptimizerBackend>;
}

export type ImageOptimizerLoader = (() => ImageOptimizerBackend | Promise<ImageOptimizerBackend>) | ImageOptimizerBinaryLoader;

export interface AsyncImageOptimizerAdapter extends ImageOptimizer {
  readonly ready: boolean;
  readonly disposed: boolean;
}

/* ── 公共工具 ─────────────────────────────────── */

function errorDetail(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function abortDetail(signal: AbortSignal): string {
  const reason: unknown = signal.reason;
  if (reason === undefined || reason === null) return '操作已取消';
  return errorDetail(reason);
}

function raceSignal<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject({ __aborted: true, detail: abortDetail(signal) });
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject({ __aborted: true, detail: abortDetail(signal) });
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

function isAbortMarker(error: unknown): error is { __aborted: true; detail: string } {
  return Boolean(error && typeof error === 'object' && '__aborted' in error && (error as { __aborted?: unknown }).__aborted === true);
}

function mapDecoderPortReason(reason: WasmPortReason): ImageDecoderAdapterReason {
  switch (reason) {
    case 'wasm-disposed':
      return 'image-decoder-disposed';
    case 'wasm-aborted':
      return 'image-decode-aborted';
    case 'wasm-init-failed':
      return 'image-decoder-init-failed';
  }
}

function mapOptimizerPortReason(reason: WasmPortReason): ImageOptimizerAdapterReason {
  switch (reason) {
    case 'wasm-disposed':
      return 'image-optimizer-disposed';
    case 'wasm-aborted':
      return 'image-optimize-aborted';
    case 'wasm-init-failed':
      return 'image-optimizer-init-failed';
  }
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validateDecodeResult(
  raw: ImageDecodeBackendResult,
): { ok: true; width: number; height: number; rgba: Uint8Array } | { ok: false; reason: ImageDecoderAdapterReason; detail: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'image-decode-failed', detail: '解码后端返回了空结果' };
  }
  if ('ok' in raw && raw.ok === false) {
    return { ok: false, reason: 'image-decode-failed', detail: raw.detail ?? raw.reason ?? '图像解码失败' };
  }
  const { width, height, rgba } = raw as { width?: unknown; height?: unknown; rgba?: unknown };
  if (!isPositiveSafeInt(width) || !isPositiveSafeInt(height)) {
    return { ok: false, reason: 'image-decode-failed', detail: `无效图像尺寸：${String(width)}×${String(height)}` };
  }
  if (!(rgba instanceof Uint8Array) || rgba.length !== width * height * 4) {
    return {
      ok: false,
      reason: 'image-decode-failed',
      detail: `RGBA 缓冲区长度与尺寸不匹配：期望 ${width * height * 4}，实际 ${rgba instanceof Uint8Array ? rgba.length : String(rgba)}`,
    };
  }
  return { ok: true, width, height, rgba };
}

/**
 * 创建异步图像解码适配器。
 *
 * 懒加载、并发初始化去重、失败可重试、支持 `AbortSignal` 与幂等 `dispose()`。
 */
export function createAsyncImageDecoder(loader: ImageDecoderLoader): AsyncImageDecoderAdapter {
  const name = '异步图像解码器';
  const port = createLazyWasmPort<ImageDecoderBackend>(
    async () => {
      let backend: ImageDecoderBackend;
      if (typeof loader === 'function') {
        backend = await loader();
      } else {
        if (!loader || typeof loader !== 'object' || typeof loader.init !== 'function' || !('wasm' in loader)) {
          throw new Error('图像解码器 loader 必须是工厂函数或包含 wasm 与 init 的对象');
        }
        const bytes = await resolveWasmBytes(loader.wasm);
        backend = await loader.init(bytes);
      }
      if (!backend || typeof backend.decode !== 'function') {
        throw new Error('图像解码后端缺少 decode 方法');
      }
      return backend;
    },
    {
      name,
      onDispose: (backend) => {
        backend.dispose?.();
      },
    },
  );

  const decode: AsyncImageDecoder['decode'] = async (input) => {
    if (port.disposed) {
      return { ok: false, reason: 'image-decoder-disposed', detail: `${name} 已销毁` };
    }
    if (input?.signal?.aborted) {
      return { ok: false, reason: 'image-decode-aborted', detail: abortDetail(input.signal) };
    }
    if (!input || !(input.bytes instanceof Uint8Array) || input.bytes.length === 0) {
      return { ok: false, reason: 'image-decode-failed', detail: '输入图像字节必须为非空 Uint8Array' };
    }
    if (typeof input.mimeType !== 'string' || input.mimeType.trim().length === 0) {
      return { ok: false, reason: 'image-decode-failed', detail: '输入 mimeType 不能为空' };
    }
    const acquired = await port.acquire(input.signal);
    if (!acquired.ok) {
      return { ok: false, reason: mapDecoderPortReason(acquired.reason), detail: acquired.detail };
    }
    if (port.disposed) {
      return { ok: false, reason: 'image-decoder-disposed', detail: `${name} 已销毁` };
    }
    if (input.signal?.aborted) {
      return { ok: false, reason: 'image-decode-aborted', detail: abortDetail(input.signal) };
    }
    try {
      const task = Promise.resolve().then(() =>
        acquired.value.decode({
          bytes: input.bytes,
          mimeType: input.mimeType,
          signal: input.signal,
        }),
      );
      const raw = await raceSignal(task, input.signal);
      if (port.disposed) {
        return { ok: false, reason: 'image-decoder-disposed', detail: `${name} 已销毁` };
      }
      if (input.signal?.aborted) {
        return { ok: false, reason: 'image-decode-aborted', detail: abortDetail(input.signal) };
      }
      return validateDecodeResult(raw);
    } catch (error: unknown) {
      if (isAbortMarker(error)) {
        return { ok: false, reason: 'image-decode-aborted', detail: error.detail };
      }
      if (input.signal?.aborted) {
        return { ok: false, reason: 'image-decode-aborted', detail: abortDetail(input.signal) };
      }
      return { ok: false, reason: 'image-decode-failed', detail: errorDetail(error) };
    }
  };

  return {
    get ready(): boolean {
      return port.ready;
    },
    get disposed(): boolean {
      return port.disposed;
    },
    decode,
    toVectorPdfImageNormalizer(): VectorPdfImageNormalizer {
      return async (request: VectorPdfImageRequest): Promise<VectorPdfImageResult> => {
        const result = await decode({ bytes: request.bytes, mimeType: request.mimeType, signal: request.signal });
        if (!result.ok) {
          const reason = result.reason as ImageDecoderAdapterReason;
          throw new ImageAdapterError(reason, `${name} 规范化失败：${result.detail ?? reason}`, { detail: result.detail });
        }
        return { width: result.width, height: result.height, rgba: result.rgba };
      };
    },
    dispose(): void {
      port.dispose();
    },
  };
}

function validateOptimizerParams(params: { maxWidth?: number; maxHeight?: number; quality?: number; targetMime?: string }): string | null {
  if (params.maxWidth !== undefined && !isPositiveSafeInt(params.maxWidth)) {
    return `无效 maxWidth：${String(params.maxWidth)}`;
  }
  if (params.maxHeight !== undefined && !isPositiveSafeInt(params.maxHeight)) {
    return `无效 maxHeight：${String(params.maxHeight)}`;
  }
  if (
    params.quality !== undefined
    && (typeof params.quality !== 'number' || !Number.isFinite(params.quality) || params.quality < 0 || params.quality > 1)
  ) {
    return `无效 quality（须为 0..1 的有限数）：${String(params.quality)}`;
  }
  if (params.targetMime !== undefined && (typeof params.targetMime !== 'string' || params.targetMime.trim().length === 0)) {
    return 'targetMime 不能为空字符串';
  }
  return null;
}

/**
 * 创建异步图像优化适配器（缩放 / 重编码 / 质量压缩）。
 *
 * 默认参数可通过 `defaults` 注入并在单次调用时覆盖；适配器自身不引入时间戳或随机数，
 * 失败一律通过稳定 reason code 显式返回，交由宿主决定回退原图。
 */
export function createAsyncImageOptimizer(loader: ImageOptimizerLoader, defaults: ImageOptimizerDefaults = {}): AsyncImageOptimizerAdapter {
  const name = '异步图像优化器';
  const port = createLazyWasmPort<ImageOptimizerBackend>(
    async () => {
      let backend: ImageOptimizerBackend;
      if (typeof loader === 'function') {
        backend = await loader();
      } else {
        if (!loader || typeof loader !== 'object' || typeof loader.init !== 'function' || !('wasm' in loader)) {
          throw new Error('图像优化器 loader 必须是工厂函数或包含 wasm 与 init 的对象');
        }
        const bytes = await resolveWasmBytes(loader.wasm);
        backend = await loader.init(bytes);
      }
      if (!backend || typeof backend.optimize !== 'function') {
        throw new Error('图像优化后端缺少 optimize 方法');
      }
      return backend;
    },
    {
      name,
      onDispose: (backend) => {
        backend.dispose?.();
      },
    },
  );

  const optimize: ImageOptimizer['optimize'] = async (input) => {
    if (port.disposed) {
      return { ok: false, reason: 'image-optimizer-disposed', detail: `${name} 已销毁` };
    }
    if (input?.signal?.aborted) {
      return { ok: false, reason: 'image-optimize-aborted', detail: abortDetail(input.signal) };
    }
    if (!input || !(input.bytes instanceof Uint8Array) || input.bytes.length === 0) {
      return { ok: false, reason: 'image-optimize-failed', detail: '输入图像字节必须为非空 Uint8Array' };
    }
    if (typeof input.mimeType !== 'string' || input.mimeType.trim().length === 0) {
      return { ok: false, reason: 'image-optimize-failed', detail: '输入 mimeType 不能为空' };
    }
    const merged = {
      maxWidth: input.maxWidth ?? defaults.maxWidth,
      maxHeight: input.maxHeight ?? defaults.maxHeight,
      quality: input.quality ?? defaults.quality,
      targetMime: input.targetMime ?? defaults.targetMime,
    };
    const paramError = validateOptimizerParams(merged);
    if (paramError) {
      return { ok: false, reason: 'image-optimize-failed', detail: paramError };
    }

    const acquired = await port.acquire(input.signal);
    if (!acquired.ok) {
      return { ok: false, reason: mapOptimizerPortReason(acquired.reason), detail: acquired.detail };
    }
    if (port.disposed) {
      return { ok: false, reason: 'image-optimizer-disposed', detail: `${name} 已销毁` };
    }
    if (input.signal?.aborted) {
      return { ok: false, reason: 'image-optimize-aborted', detail: abortDetail(input.signal) };
    }

    try {
      const task = Promise.resolve().then(() =>
        acquired.value.optimize({
          bytes: input.bytes,
          mimeType: input.mimeType,
          maxWidth: merged.maxWidth,
          maxHeight: merged.maxHeight,
          quality: merged.quality,
          targetMime: merged.targetMime,
          signal: input.signal,
        }),
      );
      const raw = await raceSignal(task, input.signal);
      if (port.disposed) {
        return { ok: false, reason: 'image-optimizer-disposed', detail: `${name} 已销毁` };
      }
      if (input.signal?.aborted) {
        return { ok: false, reason: 'image-optimize-aborted', detail: abortDetail(input.signal) };
      }
      if (!raw || typeof raw !== 'object') {
        return { ok: false, reason: 'image-optimize-failed', detail: '优化后端返回了空结果' };
      }
      if ('ok' in raw && raw.ok === false) {
        return { ok: false, reason: 'image-optimize-failed', detail: raw.detail ?? raw.reason ?? '图像优化失败' };
      }
      const { bytes, mimeType, width, height } = raw as { bytes?: unknown; mimeType?: unknown; width?: unknown; height?: unknown };
      if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
        return { ok: false, reason: 'image-optimize-failed', detail: '优化后端返回了空的图像字节' };
      }
      const resolvedMime = typeof mimeType === 'string' && mimeType.trim().length > 0 ? mimeType : (merged.targetMime ?? input.mimeType);
      if (width !== undefined && !isPositiveSafeInt(width)) {
        return { ok: false, reason: 'image-optimize-failed', detail: `优化后端返回了无效宽度：${String(width)}` };
      }
      if (height !== undefined && !isPositiveSafeInt(height)) {
        return { ok: false, reason: 'image-optimize-failed', detail: `优化后端返回了无效高度：${String(height)}` };
      }
      return { ok: true, bytes, mimeType: resolvedMime, width, height };
    } catch (error: unknown) {
      if (isAbortMarker(error)) {
        return { ok: false, reason: 'image-optimize-aborted', detail: error.detail };
      }
      if (input.signal?.aborted) {
        return { ok: false, reason: 'image-optimize-aborted', detail: abortDetail(input.signal) };
      }
      return { ok: false, reason: 'image-optimize-failed', detail: errorDetail(error) };
    }
  };

  return {
    get ready(): boolean {
      return port.ready;
    },
    get disposed(): boolean {
      return port.disposed;
    },
    optimize,
    dispose(): void {
      port.dispose();
    },
  };
}
