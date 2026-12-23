/**
 * 在测试页面里取导出视频某一时刻的像素。本函数经 `createVideoFrameSampler.toString()` 送进页面执行，函数体必须自包含。
 *
 * `drawImage(video)` 画的是合成器最近一次「呈现」的帧。`loadeddata`、`seeked`、`readyState` 只说明解码与缓冲到位，
 * 不保证帧已经呈现：脱离文档的 `<video>` 没有合成层驱动更新，帧由 Chromium 在另一条线程的 render 回调里呈现，
 * 首帧与 seek 之后的首帧都可能晚于 `seeked`（Chromium 的兜底定时器是 250ms）。在那之前画布上什么都没有，
 * 读到的是全透明。所以这里用 requestVideoFrameCallback 确认已呈现帧覆盖目标时刻之后再画，并拒绝透明结果。
 */
export function createVideoFrameSampler() {
  const LIMIT_MS = 5000;
  if (typeof HTMLVideoElement === 'undefined' || !HTMLVideoElement.prototype.requestVideoFrameCallback)
    throw new Error('当前浏览器不支持 requestVideoFrameCallback，无法确认视频帧已经呈现');
  // 持续跟踪已呈现帧：回调里立刻再注册，所以最后一次呈现不会被漏掉；回调读到的是当时最新呈现的帧
  const track = (video) => {
    const state = { mediaTime: -Infinity, waiters: [] };
    const next = () =>
      video.requestVideoFrameCallback((now, metadata) => {
        state.mediaTime = metadata.mediaTime;
        const waiters = state.waiters;
        state.waiters = [];
        next();
        for (const resolve of waiters) resolve();
      });
    next();
    return state;
  };
  // 导出的 VP8 / VP9 帧没有透明通道：画出来仍是透明，说明 drawImage 没有拿到可画的帧，不能当作颜色参与判定
  const draw = (video, context, x, y, label) => {
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.drawImage(video, 0, 0);
    const pixel = Array.from(context.getImageData(x, y, 1, 1).data);
    if (pixel[3] !== 255) throw new Error(`${label}，drawImage 画不出内容（像素 ${JSON.stringify(pixel)}）`);
    return pixel;
  };
  return {
    /** 读取任意 `<video>` 当前可画的帧；没有呈现过帧的元素在这里必须被拒绝 */
    read(video, nx = 0.5, ny = 0.5) {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 16;
      canvas.height = video.videoHeight || 16;
      return draw(video, canvas.getContext('2d'), Math.round(nx * canvas.width), Math.round(ny * canvas.height), '没有呈现过帧的 <video>');
    },
    /**
     * 打开一段导出视频并等到首帧可画；`frameSeconds` 是帧间隔，用来判断已呈现帧是否覆盖目标时刻，
     * `limitMs` 是等首帧的上限
     */
    async open(blob, frameSeconds, limitMs = LIMIT_MS) {
      const video = document.createElement('video');
      video.muted = true;
      const url = URL.createObjectURL(blob);
      // 先注册再加载：Chromium 对注册了回调的隐藏视频会主动补出首帧
      const presented = track(video);
      try {
        await new Promise((resolve, reject) => {
          const settle = (error) => {
            clearTimeout(timer);
            if (error) reject(error);
            else resolve();
          };
          const timer = setTimeout(
            () => settle(new Error(`导出视频在 ${limitMs}ms 内没有可画的帧（readyState ${video.readyState}）`)),
            limitMs,
          );
          video.addEventListener('error', () => settle(new Error(`导出视频不能播放：code ${video.error.code}`)), {
            once: true,
          });
          video.addEventListener('loadeddata', () => settle(), { once: true });
          video.src = url;
        });
      } catch (error) {
        URL.revokeObjectURL(url);
        video.load();
        throw error;
      }
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext('2d');
      return {
        duration: video.duration,
        width: video.videoWidth,
        height: video.videoHeight,
        /**
         * 取 `seconds` 时刻的帧在归一化坐标 `(nx, ny)` 处的像素。`seconds` 要落在帧区间内部（取帧中点）：
         * 正落在帧起点上时，浏览器可能因时间戳取整选到前一帧，这里不会把它当作目标帧，而是等到超时后以明确错误失败。
         * 多次调用时时刻须落在不同的帧上。
         */
        async at(seconds, nx, ny) {
          const deadline = performance.now() + LIMIT_MS;
          presented.mediaTime = -Infinity;
          // seek 也要有上限：截断的媒体可能既不触发 seeked 也不报错
          await new Promise((resolve, reject) => {
            const settle = (error) => {
              clearTimeout(timer);
              video.onseeked = null;
              video.onerror = null;
              if (error) reject(error);
              else resolve();
            };
            const timer = setTimeout(
              () => settle(new Error(`导出视频在 ${LIMIT_MS}ms 内没有 seek 到 ${seconds.toFixed(3)}s（readyState ${video.readyState}）`)),
              LIMIT_MS,
            );
            video.onseeked = () => settle();
            video.onerror = () => settle(new Error(`导出视频 seek 到 ${seconds.toFixed(3)}s 失败：code ${video.error.code}`));
            video.currentTime = seconds;
          });
          // 目标时刻落在已呈现帧的一帧区间内才算到位
          while (!(presented.mediaTime <= seconds + 1e-3 && seconds - presented.mediaTime < frameSeconds - 1e-3)) {
            const remaining = deadline - performance.now();
            if (remaining <= 0) {
              const latest = Number.isFinite(presented.mediaTime) ? `${presented.mediaTime.toFixed(3)}s` : '无';
              throw new Error(`导出视频在 ${LIMIT_MS}ms 内没有呈现 ${seconds.toFixed(3)}s 的帧（最近呈现的帧 ${latest}）`);
            }
            await Promise.race([
              new Promise((resolve) => presented.waiters.push(resolve)),
              new Promise((resolve) => setTimeout(resolve, remaining)),
            ]);
          }
          return draw(
            video,
            context,
            Math.round(nx * canvas.width),
            Math.round(ny * canvas.height),
            `导出视频 ${seconds.toFixed(3)}s 的帧已呈现`,
          );
        },
        dispose() {
          URL.revokeObjectURL(url);
          video.load();
        },
      };
    },
  };
}
