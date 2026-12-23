/**
 * 解析 Worker 入口。
 *
 * 解析一份 200 页的文件在主线程要 ~380ms，足以让 UI 卡顿一整帧序列。
 * 放进 Worker 后主线程零阻塞。
 *
 * 图片不能在 Worker 里建 blob URL——那样的 URL 主线程用不了。
 * 因此 Worker 输出 `asset:N` 令牌 + 原始字节，由主线程兑现成真实 URL。
 *
 * 解析器经 hook 取用默认图表解析器与图元解码器，这个入口与主入口一样要注册，
 * 否则同一份文件在这里的图表与图元会退回 unsupported。
 */
import { parsePptxDeferred } from './pptx/parser';
import { registerDefaultParsers } from './parse-defaults';
import type { ZipLimitOptions, ZipSafetyReason } from './zip';

export interface WorkerRequest {
  id: number;
  bytes: ArrayBuffer;
  zip?: ZipLimitOptions;
}

export interface WorkerResponse {
  id: number;
  ok: boolean;
  /** 序列化后的 Presentation（图片为 asset:N 令牌） */
  presentation?: unknown;
  assets?: { mime: string; data: ArrayBuffer }[];
  error?: string;
  reason?: ZipSafetyReason;
}

registerDefaultParsers();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, bytes, zip } = e.data;
  try {
    const view = new Uint8Array(bytes);
    if (!(view[0] === 0x50 && view[1] === 0x4b)) {
      throw new Error('Worker 仅支持 .pptx；.ppt 请在主线程解析');
    }
    const { presentation, assets } = parsePptxDeferred(view, zip);

    // dispose 是函数，无法结构化克隆，剥掉
    const { dispose, ...plain } = presentation;
    void dispose;

    const buffers = assets.map((a) => {
      // 复制一份出来才能作为 transferable，避免动到原 zip 内存
      const copy = a.data.slice();
      return { mime: a.mime, data: copy.buffer as ArrayBuffer };
    });

    const res: WorkerResponse = { id, ok: true, presentation: plain, assets: buffers };
    (self as unknown as Worker).postMessage(
      res,
      buffers.map((b) => b.data),
    );
  } catch (err) {
    const error = err as Error & { reason?: ZipSafetyReason };
    const res: WorkerResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      reason: error.reason,
    };
    (self as unknown as Worker).postMessage(res);
  }
};
