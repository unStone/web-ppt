/**
 * 跨端异步 resvg 光栅化适配器（按需子入口，零 DOM、零外部依赖、不携带二进制）。
 *
 * 将宿主提供的 resvg 后端（或字节流 + init 适配器）包装为统一生命周期实例，
 * 同时导出匹配 `SlideRasterizer`、`NodeRasterizer`、`VectorPdfRasterizer` 三个端口的视图。
 */
import type { NodeRasterizer } from '../node-export';
import type { VectorPdfRasterRequest, VectorPdfRasterResult, VectorPdfRasterizer } from '../pdf/vector-types';
import type { SlideRasterizer } from '../types';
import { createLazyWasmPort, resolveWasmBytes } from '../wasm-port';
import type { WasmBytesLoader, WasmBytesSource, WasmPortReason } from '../wasm-port';

export type ResvgAdapterReason = 'resvg-init-failed' | 'resvg-render-failed' | 'rasterizer-disposed' | 'resvg-aborted';

export class ResvgAdapterError extends Error {
  readonly reason: ResvgAdapterReason;
  readonly detail?: string;
  readonly cause?: unknown;
  constructor(reason: ResvgAdapterReason, message: string, options?: { cause?: unknown; detail?: string }) {
    super(message);
    this.name = 'ResvgAdapterError';
    this.reason = reason;
    this.detail = options?.detail;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

export interface ResvgRenderInput {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly fonts?: readonly Uint8Array[];
  readonly signal?: AbortSignal;
}

export interface ResvgBoxOutput {
  readonly bytes: Uint8Array;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
}

export type ResvgRenderOutput = Uint8Array | ResvgBoxOutput | null;

export interface ResvgBackend {
  render(input: ResvgRenderInput): ResvgRenderOutput | Promise<ResvgRenderOutput>;
  dispose?(): void;
}

export interface ResvgInitOptions {
  readonly fonts?: readonly Uint8Array[];
}

export interface ResvgBinaryLoader {
  readonly wasm: WasmBytesLoader | WasmBytesSource;
  init(wasm: Uint8Array, options?: ResvgInitOptions): ResvgBackend | Promise<ResvgBackend>;
}

export type ResvgLoader = (() => ResvgBackend | Promise<ResvgBackend>) | ResvgBinaryLoader;

export interface CreateResvgRasterizerOptions {
  /** 可选字体字节列表；在初始化与每次渲染时透传给后端 */
  readonly fonts?: readonly Uint8Array[];
  /** 可选字体懒加载函数；仅在首次初始化时调用一次 */
  readonly loadFonts?: () => readonly Uint8Array[] | Promise<readonly Uint8Array[]>;
  /** 诊断名称，仅用于错误文案 */
  readonly name?: string;
}

export interface ResvgRasterizerAdapter {
  /** 是否已完成初始化且尚未销毁 */
  readonly ready: boolean;
  /** 是否已调用 dispose() */
  readonly disposed: boolean;
  /** 渲染自包含 SVG 为 PNG 字节 */
  render(input: { svg: string; width: number; height: number; signal?: AbortSignal }): Promise<Uint8Array>;
  /** 适配浏览器 / Worker `slideToPng` 的 `options.rasterize`（`SlideRasterizer`） */
  toSlideRasterizer(): SlideRasterizer;
  /** 适配 `@web-ppt/core/node` 的 `renderSlidePngInNode`（`NodeRasterizer`） */
  toNodeRasterizer(): NodeRasterizer;
  /** 适配 `@web-ppt/core/pdf/vector` 的 `VectorPdfOptions.rasterize`（`VectorPdfRasterizer`） */
  toVectorPdfRasterizer(): VectorPdfRasterizer;
  /** 幂等销毁；在途初始化收束后自动补调后端 dispose() */
  dispose(): void;
}

function errorDetail(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function mapPortReason(reason: WasmPortReason): ResvgAdapterReason {
  switch (reason) {
    case 'wasm-disposed':
      return 'rasterizer-disposed';
    case 'wasm-aborted':
      return 'resvg-aborted';
    case 'wasm-init-failed':
      return 'resvg-init-failed';
  }
}

function throwIfAborted(signal: AbortSignal | undefined, name: string): void {
  if (!signal?.aborted) return;
  const detail = signal.reason === undefined || signal.reason === null ? '操作已取消' : errorDetail(signal.reason);
  throw new ResvgAdapterError('resvg-aborted', `${name} 已取消：${detail}`, { detail });
}

function validateRenderRequest(input: { svg: string; width: number; height: number }, name: string): void {
  if (typeof input?.svg !== 'string' || input.svg.length === 0) {
    throw new ResvgAdapterError('resvg-render-failed', `${name} 需要非空 SVG 字符串`);
  }
  if (!Number.isFinite(input.width) || !Number.isFinite(input.height) || input.width <= 0 || input.height <= 0) {
    throw new ResvgAdapterError('resvg-render-failed', `${name} 收到无效目标尺寸：${String(input.width)}×${String(input.height)}`);
  }
}

function isNonEmptyBytes(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array && value.length > 0;
}

function normalizeBoxOutput(
  raw: ResvgRenderOutput,
  fallbackWidth: number,
  fallbackHeight: number,
  name: string,
): VectorPdfRasterResult | null {
  if (raw === null) return null;
  if (raw instanceof Uint8Array) {
    if (raw.length === 0) {
      throw new ResvgAdapterError('resvg-render-failed', `${name} 返回了空的 PNG 字节`);
    }
    return { bytes: raw, x: 0, y: 0, width: fallbackWidth, height: fallbackHeight };
  }
  if (raw && typeof raw === 'object' && isNonEmptyBytes(raw.bytes)) {
    const x = raw.x ?? 0;
    const y = raw.y ?? 0;
    const width = raw.width ?? fallbackWidth;
    const height = raw.height ?? fallbackHeight;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      throw new ResvgAdapterError('resvg-render-failed', `${name} 返回了无效的紧边界尺寸`);
    }
    return { bytes: raw.bytes, x, y, width, height };
  }
  throw new ResvgAdapterError('resvg-render-failed', `${name} 必须返回非空 Uint8Array、含 bytes 的边界对象或 null`);
}

function validateLoader(loader: ResvgLoader): void {
  if (typeof loader === 'function') return;
  if (loader && typeof loader === 'object' && typeof loader.init === 'function' && 'wasm' in loader) return;
  throw new ResvgAdapterError('resvg-init-failed', 'resvg loader 必须是工厂函数或包含 wasm 与 init 的对象');
}

function raceSignal<T>(promise: Promise<T>, signal: AbortSignal | undefined, name: string): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    const detail = signal.reason === undefined || signal.reason === null ? '操作已取消' : errorDetail(signal.reason);
    return Promise.reject(new ResvgAdapterError('resvg-aborted', `${name} 已取消：${detail}`, { detail }));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      const detail = signal.reason === undefined || signal.reason === null ? '操作已取消' : errorDetail(signal.reason);
      reject(new ResvgAdapterError('resvg-aborted', `${name} 已取消：${detail}`, { detail }));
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
 * 创建跨端异步 resvg 光栅化适配器。
 *
 * 构造时不触发任何加载或实例化；首次调用 render / 任一端口方法才加载。
 * 并发调用共享同一个初始化 Promise；初始化失败会清除缓存允许重试。
 */
export function createResvgRasterizer(loader: ResvgLoader, options: CreateResvgRasterizerOptions = {}): ResvgRasterizerAdapter {
  validateLoader(loader);
  const name = options.name ?? 'resvg 光栅化器';
  let resolvedFonts: readonly Uint8Array[] | undefined = options.fonts ? [...options.fonts] : undefined;

  const port = createLazyWasmPort<ResvgBackend>(
    async () => {
      const fonts = resolvedFonts ?? (options.loadFonts ? [...(await options.loadFonts())] : undefined);
      let backend: ResvgBackend;
      if (typeof loader === 'function') {
        backend = await loader();
      } else {
        const bytes = await resolveWasmBytes(loader.wasm);
        backend = await loader.init(bytes, fonts ? { fonts } : undefined);
      }
      if (!backend || typeof backend.render !== 'function') {
        throw new Error('resvg 后端缺少 render 方法');
      }
      resolvedFonts = fonts;
      return backend;
    },
    {
      name,
      onDispose: (backend) => {
        backend.dispose?.();
      },
    },
  );

  const acquireBackend = async (signal?: AbortSignal): Promise<ResvgBackend> => {
    if (port.disposed) {
      throw new ResvgAdapterError('rasterizer-disposed', `${name} 已销毁`);
    }
    throwIfAborted(signal, name);
    const result = await port.acquire(signal);
    if (!result.ok) {
      throw new ResvgAdapterError(mapPortReason(result.reason), `${name} 不可用${result.detail ? `：${result.detail}` : ''}`, {
        detail: result.detail,
      });
    }
    if (port.disposed) {
      throw new ResvgAdapterError('rasterizer-disposed', `${name} 已销毁`);
    }
    throwIfAborted(signal, name);
    return result.value;
  };

  const renderRaw = async (input: { svg: string; width: number; height: number; signal?: AbortSignal }): Promise<ResvgRenderOutput> => {
    if (port.disposed) {
      throw new ResvgAdapterError('rasterizer-disposed', `${name} 已销毁`);
    }
    throwIfAborted(input?.signal, name);
    validateRenderRequest(input, name);
    const backend = await acquireBackend(input.signal);
    let raw: ResvgRenderOutput;
    try {
      const task = Promise.resolve().then(() =>
        backend.render({
          svg: input.svg,
          width: input.width,
          height: input.height,
          fonts: resolvedFonts,
          signal: input.signal,
        }),
      );
      raw = await raceSignal(task, input.signal, name);
    } catch (error: unknown) {
      if (error instanceof ResvgAdapterError) throw error;
      if (input.signal?.aborted) throwIfAborted(input.signal, name);
      throw new ResvgAdapterError('resvg-render-failed', `${name} 渲染失败：${errorDetail(error)}`, {
        cause: error,
        detail: errorDetail(error),
      });
    }
    if (port.disposed) {
      throw new ResvgAdapterError('rasterizer-disposed', `${name} 已销毁`);
    }
    throwIfAborted(input.signal, name);
    return raw;
  };

  const render = async (input: { svg: string; width: number; height: number; signal?: AbortSignal }): Promise<Uint8Array> => {
    const raw = await renderRaw(input);
    if (raw instanceof Uint8Array) {
      if (raw.length === 0) {
        throw new ResvgAdapterError('resvg-render-failed', `${name} 返回了空的 PNG 字节`);
      }
      return raw;
    }
    if (raw && typeof raw === 'object' && isNonEmptyBytes(raw.bytes)) {
      return raw.bytes;
    }
    throw new ResvgAdapterError('resvg-render-failed', `${name} 必须返回非空 PNG 字节（Uint8Array）`);
  };

  return {
    get ready(): boolean {
      return port.ready;
    },
    get disposed(): boolean {
      return port.disposed;
    },
    render,
    toSlideRasterizer(): SlideRasterizer {
      return async ({ svg, width, height, signal }) => render({ svg, width, height, signal });
    },
    toNodeRasterizer(): NodeRasterizer {
      return async (svg, size) => render({ svg, width: size.width, height: size.height });
    },
    toVectorPdfRasterizer(): VectorPdfRasterizer {
      return async (request: VectorPdfRasterRequest): Promise<VectorPdfRasterResult | null> => {
        const raw = await renderRaw(request);
        return normalizeBoxOutput(raw, request.width, request.height, name);
      };
    },
    dispose(): void {
      port.dispose();
    },
  };
}
