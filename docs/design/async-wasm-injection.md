# 异步可选注入 WASM 架构设计

状态：已实施。本文记录 `@web-ppt/core`、`@web-ppt/fonts` 及相关扩展包在引入 WebAssembly 能力时的统一架构范式、生命周期契约、端口矩阵、反模式与验收标准；分层规则见 [architecture-rules.md](../engineering/architecture-rules.md)，交互与回退规则见 [design-standard.md](../engineering/design-standard.md)。

## 1. 背景与设计目标

WebPPT 坚持「纯端侧、零服务端、基础包只依赖 fflate、Worker 无 DOM」四条不变量。字体子集化、WOFF2 压缩、跨端 SVG 光栅化、高阶图像解码、路径布尔运算以及 WebCodecs 编解码缺失回退都天然适合由 WASM 承担，但直接把 `.wasm` 二进制或重型封装打进主包会破坏体积预算、环境无关性与许可边界。

本方案确立统一的**异步可选注入 WASM**范式：

| 目标 | 判定方式 |
|---|---|
| 默认闭包零增长 | 未显式导入按需子入口或未注入适配器时，`packages/core/dist/core.js` 不包含任何适配器代码或二进制 |
| 零外部新依赖 | 发布包 `dependencies` 保持现状（core 仅 `fflate`，fonts 零运行时依赖） |
| 零 DOM 与跨端同构 | 端口与适配器不在模块顶层或运行时触碰浏览器 DOM，可在 Worker、Node 与浏览器三端运行 |
| 显式回退与默认逐字节不变 | 未注入端口时导出产物与既有路径逐字节一致；注入后失败必带稳定 `reason` 显式回退，禁止静默降级 |
| 可控生命周期 | 懒加载、并发去重、失败可重试、支持 `AbortSignal` 与幂等 `dispose()` |

```mermaid
flowchart LR
  Host["宿主应用（浏览器 / Worker / Node）"]
  subgraph Core["@web-ppt/core"]
    Types["types.ts 端口契约"]
    Port["wasm-port.ts 懒加载编排"]
    Pipe["browser-export.ts / node-export.ts / pdf/vector"]
  end
  subgraph Opt["按需子入口（默认不进 core.js）"]
    Adapters["@web-ppt/core/wasm-adapters<br/>resvg / image"]
    Woff2["@web-ppt/fonts/woff2<br/>WOFF2 压缩"]
    Subset["@web-ppt/fonts/subset<br/>HarfBuzz 子集化"]
  end
  Bin["宿主提供的 WASM 字节 / 后端工厂"]

  Host -->|懒加载器 / BufferSource| Opt
  Bin -->|按需实例化| Opt
  Opt -->|仅 import type 或复用 wasm-port| Types
  Opt --> Port
  Host -->|可选参数注入| Pipe
  Pipe -->|回退 / 稳定 reason| Host
```

## 2. 架构范式：三层解耦

1. **契约层（L1 `types.ts` + `wasm-port.ts`）**：定义环境无关的异步端口接口（`FontCompressor`、`SlideRasterizer`、`AsyncImageDecoder`、`ImageOptimizer` 等）与结构化结果 `WasmResult<T, R>`，并提供 `createLazyWasmPort` 统一管理懒初始化、去重、重试与销毁。
2. **适配器层（按需子入口）**：如 `@web-ppt/core/wasm-adapters`、`@web-ppt/fonts/woff2`、`@web-ppt/fonts/subset`，负责把具体后端或线性内存 C ABI 包装为统一端口。**发布包不打包任何 `.wasm` 二进制**，不声明重型运行期依赖，不直接依赖私有包。
3. **消费层（导出 / 渲染管线）**：如 `browser-export.ts`、`node-export.ts`、`pdf/vector.ts`。仅通过可选参数接收端口实例；缺省时走既有零成本路径，注入后失败则按稳定 `reason` 上报并执行约定回退。

| 注入点选择 | 适用场景 | 仓库案例 |
|---|---|---|
| 全局 hook（`setXxx`） | 解析期必需、体积大且多处复用、默认不进主入口闭包 | `setChartParser`、`setMetafileDecoder`、`setDecryptor`、`setFontDecoder` |
| 可选接口参数 | 导出/渲染期按任务注入、作用域与单次导出或会话绑定、支持显式关闭 | `ExportFontOptions.subsetter` / `compressor`、`PngExportOptions.rasterize`、`VectorPdfOptions.rasterize` / `normalizeImage` |

跨端 WASM 能力优先使用**可选接口参数**，让资源作用域严格对齐调用方会话或任务，避免全局可变状态造成跨文稿污染。

## 3. 五态与生命周期治理

所有异步 WASM 适配器遵循 [design-standard.md §1](../engineering/design-standard.md#1-交互状态五态与世代令牌) 的五态模型：

```mermaid
stateDiagram-v2
  [*] --> Idle: 创建适配器（零加载）
  Idle --> Initializing: 首次调用 / 并发复用同一 Promise
  Initializing --> Ready: 校验导出与后端成功
  Initializing --> Idle: 失败并清除缓存（允许重试）
  Initializing --> Disposed: 初始化期间调用 dispose()
  Ready --> Ready: 后续调用复用实例
  Ready --> Disposed: dispose()（幂等销毁）
  Disposed --> [*]: 后续调用返回 *-disposed 或拒绝
```

| 状态 | 行为约束 |
|---|---|
| 空闲（Idle） | 构造适配器时不得触发 `fetch`、`loader()` 或 `WebAssembly.instantiate` |
| 加载中（Initializing） | 多个并发调用共享同一个初始化 Promise，确保底层字节只拉取、实例化一次 |
| 成功（Ready） | 后续调用直接复用已就绪实例；线性内存操作每次 `malloc` 后必须重新取 `new Uint8Array(memory.buffer)` 视图，防止扩容悬空 |
| 失败（Failed → Idle） | 清除挂起的初始化 Promise，允许后续调用重试；通过稳定 `reason` 暴露原因，不吞异常 |
| 取消（Aborted） | 初始化前、等待期间与返回前检查 `AbortSignal`；已取消调用不得污染其他未取消并发调用的共享初始化任务 |
| 已销毁（Disposed） | `dispose()` 幂等；若销毁发生在初始化在途时，待在途实例收束后补调其 `dispose()`，防止资源泄漏；销毁后所有方法返回稳定 `*-disposed` reason 或抛出对应错误 |

### 3.1 资源作用域表

| 资源 | 创建作用域 | 使用作用域 | 释放方式 |
|---|---|---|---|
| `WasmPort` 实例（如 `resvg` / `image` / `woff2`） | 宿主会话或导出批次 | 同会话 / 同导出批次 | 宿主在会话结束或 `finally` 中调用 `dispose()`；迟到初始化结果自动补调销毁 |
| 单次调用 `AbortSignal` | 单次导出 / 渲染请求 | 当次 `compress` / `rasterize` / `decode` / `optimize` | 请求结束后不残留监听器 |
| 线性内存临时缓冲（C ABI） | 单次调用函数栈 | 当次调用 | `try ... finally` 成对 `free` |
| 导出字体内联缓存 | 单次导出任务（如打印整稿） | 任务内跨页复用 | 任务结束随局部变量回收 |

## 4. 现有与新增端口矩阵

| 能力域 | 入口 / 位置 | 端口契约 | 现状与定位 | 稳定 reason / 回退策略 |
|---|---|---|---|---|
| 字体子集化 | `@web-ppt/fonts/subset` | `FontSubsetter` | 既有；`createHarfBuzzSubsetter` 扩展支持 `() => Promise<BufferSource>` 懒加载，零内置二进制 | `subset-failed` / `subsetter-error` / `unused-family` → 回退整字体或剔除未用家族 |
| WOFF2 压缩 | `@web-ppt/fonts/woff2` + `ExportFontOptions.compressor` | `FontCompressor` | 新增；子集产出 sfnt（`font/ttf` / `font/otf`）后按需压缩为 `font/woff2` | `woff2-compress-failed` / `compressor-error` → 通知 `onFontFallback` 并回退未压缩 sfnt |
| 跨端 SVG 光栅化（resvg） | `@web-ppt/core/wasm-adapters` | `SlideRasterizer` / `NodeRasterizer` / `VectorPdfRasterizer` | 新增；统一 `createResvgRasterizer`，同时适配浏览器无 DOM / Worker `slideToPng`、Node `renderSlidePngInNode` 与矢量 PDF 局部回退 | `resvg-init-failed` / `resvg-render-failed` / `rasterizer-disposed` / `resvg-aborted`；矢量 PDF 端口另支持返回 `null` 或携带原因上抛 |
| 图像解码瘦身与高阶格式 | `@web-ppt/core/wasm-adapters` + 既有 `image/tiff.ts` | `AsyncImageDecoder` / `VectorPdfImageNormalizer` | 新增异步端口；既有基线 TIFF 6.0 软解仍保留在 core（零新依赖，复用 fflate inflateSync），高阶 TIFF / CMYK / HEIC 等交由宿主按需注入 WASM 解码器 | `image-decoder-init-failed` / `image-decode-failed` / `image-decoder-disposed` / `image-decode-aborted` → 回退原字节或显式报错 |
| 图像缩放与重编码优化 | `@web-ppt/core/wasm-adapters` | `ImageOptimizer` | 新增；支持 `maxWidth` / `maxHeight` / `quality` / `targetMime` 默认参数合并与单次覆盖，要求同参确定性输出 | `image-optimizer-init-failed` / `image-optimize-failed` / `image-optimizer-disposed` / `image-optimize-aborted` → 失败显式返回错误，由宿主回退原图 |
| 路径布尔运算 | `@web-ppt/edit-core/merge` | `Kit`（PathKit 契约） | 既有；由宿主注入 `PathKit` 实例，核心包不携带二进制；空结果保持原稿 | `merge-invalid-input` / `merge-invalid-frame` / `merge-invalid-geometry` / `merge-no-stroke` / `merge-path-failed` |
| WebCodecs 编解码回退 | `@web-ppt/viewer-core/video` / `mp4` | 宿主运行时探测 + 可选回退预留 | 既有；依赖浏览器 WebCodecs，缺少编码器时显式拒绝（`h264-unavailable` / `aac-unavailable`）；后续如需在无 WebCodecs 环境导出视频，可按同范式增加可选 WASM 编码端口（不进默认闭包） | `h264-unavailable` / `aac-unavailable` / `video-audio-decode-failed` / `video-overlay-unavailable` / `video-overlay-frame-unavailable` |

## 5. `wasm-adapters` 接口与适配细节

### 5.1 `createResvgRasterizer(loader, options?)`

- **输入形态**：既支持工厂函数 `() => ResvgBackend | Promise<ResvgBackend>`（已封装好后端实例或 JS 绑定），也支持 `{ wasm: WasmBytesLoader | WasmBytesSource, init: (wasm: Uint8Array, options?: ResvgInitOptions) => ResvgBackend | Promise<ResvgBackend> }` 形式，方便直接对接不同 resvg 构建产物。
- **字体注入**：支持在 `options.fonts` 中传入字体字节数组（或按需 `loadFonts` 函数），统一透传给后端。
- **三个视图**：
  - `toSlideRasterizer()` → 匹配 `SlideRasterizer`，接收 `{ svg, width, height, signal? }`，返回 `Promise<Uint8Array | Blob>`，可直接传入 `slideToPng` 的 `options.rasterize`（纯原生 `<text>` SVG，不触碰 DOM）。
  - `toNodeRasterizer()` → 匹配 `NodeRasterizer`，可直接传入 `renderSlidePngInNode(..., { measureText, rasterize: adapter.toNodeRasterizer() })`；失败抛出携带 `.reason` 的 `ResvgAdapterError`。
  - `toVectorPdfRasterizer()` → 匹配 `VectorPdfRasterizer`，接收 `{ svg, width, height, signal? }`，将 SVG 按紧边界（或后端原生/像素边界）输出透明 PNG 及幻灯片坐标。
- **透明裁剪**：`ResvgRenderOutput` 仅接受 `Uint8Array | ResvgBoxOutput | null`。透明裁剪与紧边界计算由后端承担并返回 `ResvgBoxOutput`（含 `bytes` 与可选 `x` / `y` / `width` / `height`）；后端返回 `null` 时矢量 PDF 端口原样透传（全透明跳过）；仅返回 PNG 字节（`Uint8Array`）时自动补齐 `{ x: 0, y: 0, width, height }` 默认边界，不在无 DOM 适配器内假设 `canvas` 存在。

### 5.2 `createAsyncImageDecoder(loader)`

- 统一包装异步图像解码后端（高阶 TIFF / CMYK / HEIC / AVIF 等），输入 `{ bytes, mimeType, signal? }`，其中 `mimeType: string` 必填且非空。
- 通过 `toVectorPdfImageNormalizer()` 暴露符合 `VectorPdfImageNormalizer` 的适配器，直接接入矢量 PDF 的 `normalizeImage` 选项，返回非预乘 sRGB RGBA 像素缓冲与尺寸。
- 边界校验：拒绝空字节、非 `Uint8Array` 或无效尺寸 / 长度不匹配的 RGBA 返回值。

### 5.3 `createAsyncImageOptimizer(loader, defaults?)`

- 统一包装异步图像优化后端（缩放、转码、质量压缩）。
- `defaults` 支持 `maxWidth`、`maxHeight`、`quality`、`targetMime`；单次调用参数覆盖默认值。
- 确定性约束：适配器本身不引入时间戳或随机数；同字节同参数下结果完全取决于后端确定性。
- 失败显式回退：后端返回失败或抛异常时统一归一化为 `{ ok: false, reason: 'image-optimize-failed', ... }`，不吞错。

## 6. 反模式清单

| 反模式 | 后果 | 正确做法 |
|---|---|---|
| 在 `packages/core/src/index.ts` 或默认路径里静态 `import` 适配器 | 默认闭包体积暴涨，破坏 tree-shaking | 放在 `./wasm-adapters`、`./woff2` 等独立子入口，由 `check-*-boundary.mjs` 强制 |
| 在发布包内打包二进制模块或在源码里硬编码其文件后缀路径 | 包体积失控、受打包器差异破坏 | 宿主经 `BufferSource` 或懒加载函数注入；边界审计禁止相关字面量 |
| 构造适配器时立即触发加载或实例化 | 首屏抢占带宽与内存，未使用能力也付出成本 | 首次业务调用才触发，并共享初始化 Promise |
| 失败后缓存 rejected Promise | 瞬时网络抖动或临时内存不足导致永久不可用 | `catch` 分支清除挂起 Promise，允许后续调用重试 |
| 线性内存 `malloc` 后复用旧 `Uint8Array(memory.buffer)` 视图 | 内存扩容后视图脱离（detached）或读写越界 | 每次可能触发分配的调用后重新构造视图 |
| 用 `document` / `window` / `Image` / `canvas` 实现适配器 | 破坏 Worker 与 Node 跨端可用性 | 保持零 DOM，由 `check-wasm-adapters-boundary.mjs` 与 `check-architecture-boundary.mjs` 双重拦截 |
| 吞掉异常或返回空字节而不带 `reason` | 线上问题难以定位，违反「禁止静默降级」 | 所有失败与回退必须携带稳定 reason code |
| 把 `dispose()` 做成未收束的同步置空 | 初始化在途时 `dispose()` 会漏掉刚创建的后端实例 | 销毁后等待在途初始化完成并补调后端 `dispose()` |

## 7. 验收标准

| 维度 | 验证脚本 / 门禁 | 必须覆盖的断言 |
|---|---|---|
| 默认闭包与零 DOM 边界 | `tooling/check-wasm-adapters-boundary.mjs` | `core.js` 不含 `wasm-adapters`、`createResvgRasterizer`、`createAsyncImageDecoder`、`createAsyncImageOptimizer`；`core` `dependencies` 仅 `fflate`；`wasm-adapters.js` 零 DOM API 且无二进制字面量 |
| 字体 WOFF2 边界 | `tooling/check-font-glyph-boundary.mjs` | `woff2` 子入口零 DOM、不打包二进制、不运行时 import `@web-ppt/core` |
| 核心端口契约 | `tooling/test-wasm-ports.mjs` | 懒加载、并发去重、失败重试、`AbortSignal`、`dispose()`；`ExportFontOptions.compressor` 成功/回退/默认逐字节不变；`slideToPng` 自定义 `rasterize`（含无 DOM 路径） |
| WOFF2 适配器 | `tooling/test-font-woff2.mjs` | 真实最小合法 WebAssembly 二进制模块实例化、线性内存读写、去重、重试、非 sfnt 回退、`AbortSignal`、`dispose()`、确定性一致、`createHarfBuzzSubsetter` 懒加载 |
| 跨端光栅化与图像适配器 | `tooling/test-wasm-adapters.mjs` | `createResvgRasterizer` 与 `renderSlidePngInNode`、矢量 PDF 端口、`slideToPng` 端口联调；`createAsyncImageDecoder` / `createAsyncImageOptimizer` 懒加载、并发去重、失败重试、`AbortSignal`、`dispose()` 与稳定 reason code |
| API 稳定性与架构门禁 | `npm run check && npm test && npm run build && npm run verify` | 1.0 → 1.1 向后兼容冻结基线通过、声明导入含 `.js` 扩展名、分层依赖 R1–R6 全绿 |
