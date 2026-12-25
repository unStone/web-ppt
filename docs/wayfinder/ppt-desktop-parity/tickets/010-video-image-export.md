---
title: MP4、JPEG 与 GIF 导出
status: closed
priority: P2
labels:
  - wayfinder:task
parent: ../map.md
blocked_by: []
---

## Question

用户怎样直接导出各平台都能播放的 MP4，以及 JPEG 图片和动态 GIF？

## 现状

`viewer-core/video` 只输出 WebM（VP9 / VP8，可选 Opus 音轨）；图片导出只有 PNG（单页与 ZIP）。微信、iOS 相册与 PowerPoint 自身更普遍接受 MP4。

## 范围

| 格式 | 说明 |
|---|---|
| MP4 | WebCodecs H.264（或 HEVC / AV1，按浏览器支持探测）+ AAC 音轨；自写 ISO BMFF 封装（`ftyp` / `moov` / `mdat`，支持快速开始）；复用 WebM 的时间轴、动画、切换、音频混音与取消 |
| JPEG | 与 PNG 同一光栅链路，质量参数；单页与 ZIP |
| GIF | 动画批次或固定停留时间生成帧，调色板量化与 LZW 编码；尺寸与帧率上限 |
| 失败 | 浏览器不支持编码器时以稳定 reason 拒绝，不回退成其他格式 |

## 完成条件

- MP4 由 FFmpeg 与浏览器 `<video>` 解析，时长、帧率、音画同步按 [portability 006](../../ppt-portability-fidelity/tickets/006-video-audio-track.md) 的测量方法验证。
- JPEG / GIF 输出确定（同输入同字节），GIF 帧数与延迟有断言。
- 按需入口，默认闭包体积不变。

## 参考

上游无视频导出。封装格式依据 ISO/IEC 14496-12 与 14496-14；GIF 依据 GIF89a 规范。

## 不做

- 服务端转码。

## Resolution

在编辑器「导出文件」增加 MP4、GIF、JPEG 单页与 ZIP。复用放映顺序、动画分组、媒体混音和取消信号，按实际编码帧计时。详见[按需能力表](../../../api/expanded-capabilities.md)。

| 验收 | 实测 |
|---|---|
| MP4 | Chrome 播放与 FFmpeg 解码，320 × 180、12 fps、24 帧、2 秒。连续六段 95 ms 向上取整后画面在 1 秒切换，AAC 起点 1.000042 秒。另测 12、24、30、60 fps 各十页五段脉冲，20 个起点偏差均为 +0.042 ms。无编码器环境在 `mp4-results.json` 标明未实测 |
| JPEG / ZIP / GIF | 同环境逐字节比较，ZIP 解包对照原单页，GIF 为 6 帧且每帧 100 ms |
| 失败与取消 | 缺 H.264、缺 AAC、质量越界、GIF 超限和取消均拒绝，站点下载按文件头核查 |
| 复验 | `node tooling/test-media-exports.mjs`、`node tooling/test-site-editor-browser.mjs --video-only` |
