# WebPPT 1.x API 契约与迁移

`1.x` 稳定线（当前冻结线 `1.2.0`，向后兼容 `1.1.0` 与 `1.0.0` 基线）使用同版的九个包并通过包名导入。1.x 保持下列稳定路径、签名、命令语义与已声明的错误码兼容。删除、收窄输入、改变已有字段语义或不兼容的协议调整需要主版本决策与迁移说明。

核心包按魔数识别格式，Worker 无 DOM，基础运行时只依赖 fflate。预览和 PNG 使用 HTML 排版，独立 SVG 和打印使用原生文本。Editor 借用来源包，保存不自动关闭会话。等待导出结束后再释放字体、文稿和 Worker。

## 从 0.5–0.9 迁移

| 来源 | 宿主需要核对的变化 | 验证方式 |
|---|---|---|
| 0.5 坐标 | `elementFrameToSlideMatrix` 与 `elementParentToSlideMatrix` 沿实际渲染链计算。组合缩放只变换外框、路径和表格行列，字号、描边、内边距和效果半径保持物理尺寸。删除宿主额外的组合缩放，重点复核非等比组合中的任意角旋转。编辑父空间使用 `elementEditParentToSlideMatrix` | 用元素 ID 查询矩阵，核对旋转后的控制点和命中位置 |
| 0.5 图表与资源 | 共享工作簿按记录身份传播，旧局部覆盖需结合恢复帧、原始操作与协同检查点迁移。缺失证据或冲突的字段保持只读。恢复前注册对应扩展，避免跨稿复用局部 ID | `test:chart-shared` 的冷恢复与乱序矩阵 |
| 0.5 外观与旧格式 | 双色调用独立 `duotone`，不能用灰度、对比度反推。三维深度为文件实际挤出高度，写回前调用 `queryScene3D`。旧 PPT 复制使用 `copyPortableElements`，另存使用 `edit-core/ppt` 或生成 PPTX。未覆盖的旧格式对象显式拒绝 | appearance、v08-chart 与旧格式测试 |
| 0.6 交付 | 矢量 PDF 接入可嵌入字体及分段器，复杂绘制通过浏览器适配器局部栅格化并检查 issues。Node 原生 SVG 必须注入测量，PNG 另需光栅化器，分别处理 `node-measure-required` 与 `node-rasterizer-required` | vector-pdf 与 v06-integration 类型契约 |
| 0.6 视频与 OLE | 音轨和内嵌视频合成均默认关闭。含媒体时显式允许 `mediaPosters`，订阅 `onWarning` 区分提轨、加载和取帧失败。音频解码失败会终止音频导出。编辑内嵌 Office 文件使用 OLE 子路径，并保留未修改内容 | 视频脉冲、合成和 OLE 独立读取 |
| 0.7 → 0.8 | 0.7 未单独发布。命令工具、stdio 服务与 Skill 随 0.8 提供。通过 `agent` 接口提交单条或原子批次，等待保存落盘后确认保存点。MCP 握手从包清单取版本，关闭时取消并等待在途交付 | agent-tools、MCP 与模板测试 |
| 0.8 输入与保存 | ZIP 在解压前和输出时校验。默认最多 4,096 项、单项 128 MiB、总计 512 MiB、压缩比 1,000。只对可信输入调整 `zip` 的具体字段，处理 `ZipSafetyError.reason`，ZIP64 明确拒绝。备注修改补齐母版与主题关系，悬停链接、轴标题及字符属性遵循 OOXML 顺序，比较部件时考虑这些结构修正 | ZIP 负例、备注重开和双通道合法性 |
| 0.8 模板和工具 | `fillTemplate` 输入大纲使用版本 1，生成并校验副本。Agent `SetLink` 的链接目标与设计画布目标分开，保存和渲染均经过同一会话队列。产品 WebMCP 依赖浏览器能力探测 | 下方四份 Schema、模板填充与会话测试 |
| 0.9 图表与布局 | `chart-authoring` 创建图表，`chart-design` 设置趋势线、误差线和数据表。现代图表需在解析前调用 `prepareModernCharts` 或注册 `parseChartEx`，默认保留 Office 回退。SmartArt 优先使用有效 drawing，未缓存时解释布局定义，保持助理和连接身份 | [ChartEx 能力边界](chartex-native.md)与 SmartArt 布局测试 |
| 0.9 字体与构建 | 预览资源仍由会话释放。显式嵌入才写入 EOT，子集器由宿主注入。跨稿时保留所用样式，目标槽位冲突拒绝。发布包使用 ESM，声明相对路径含 .js；不要引用构建分块名，部署时需保留相对分块，包括按魔数加载的旧 PPT 解析器 | [字体接口](font-glyphs.md)、bundler、node16、nodenext 消费者 |
| 1.0 交互与输出 | 形状触发器点击只推进对应序列，宿主不要重复翻页；首批进页自动动画（`autoStartGroups` / `autoStartPending` / `playAutoStart`）随入页或切换结束自动起播；线性导出不模拟点击触发形状。静态输出取终态。WebM、MP4 与 GIF 按实际帧与按批停顿（`pauses`，保留 `click` 兼容）计时。打印范围按原稿一基页码计算。自定义放映由页面顺序驱动，保存时解析到原生页面身份 | v1 类型契约、两条文本路径与编辑器旅程 |

## 命令和协议

对照 0.5.0、0.6.0、0.8.0 和 0.9.0-beta.6 的分发表，前三版共享 64 个基础命令，0.9 增加 `SetEmbeddedFont` 和 `RemoveEmbeddedFont`。下列 66 个判别值组成 `Command`。扩展的工厂方法在调用处生成标准补丁或 `Extension` 操作，不能把工厂参数直接传给 `Editor.exec`。

<!-- commands -->
| 操作范围 | 判别值 |
|---|---|
| 扩展与文稿 | `Extension`、`SetTheme`、`SetEmbeddedFont`、`RemoveEmbeddedFont`、`SetMasterTextStyle` |
| 几何与外观 | `SetXfrm`、`SetFlip`、`RemoveElement`、`SetZ`、`SetName`、`SetAltText`、`SetLocked`、`SetElementHidden` |
| 排布与复制 | `ApplyFormat`、`ReplaceText`、`AlignElements`、`DistributeElements`、`Group`、`Ungroup`、`PasteElements` |
| 形状与图片 | `AddShape`、`AddImage`、`ReplaceImage`、`SetCrop`、`SetGeometry`、`ConvertToCustomGeometry`、`SetPreset` |
| 页面、表格和节 | `SetAdj`、`AddTable`、`AddSlide`、`MoveSlide`、`RemoveSlide`、`DuplicateSlide`、`AddSection`、`RenameSection`、`MoveSection`、`RemoveSection` |
| 背景与放映 | `SetSlideSize`、`SetBackground`、`SetBackgroundImage`、`SetBackgroundCrop`、`SetHidden`、`SetTransition`、`SetAnimations`、`SetLayout`、`SetNotes` |
| 文字与格式 | `SetFill`、`SetStroke`、`SetEffects`、`SetLink`、`EditText`、`SetRunProps`、`ClearFormat`、`SetParaProps`、`FitTextShape`、`SetBodyProps` |
| 表格结构与样式 | `InsertRow`、`InsertColumn`、`RemoveRow`、`RemoveColumn`、`SetRowHeight`、`SetColumnWidth`、`MergeCells`、`SplitCell`、`SetCellProps`、`SetTableStyle` |
<!-- /commands -->

| 新增语义 | 调用入口 |
|---|---|
| 图表创建与分析 | `createChartAuthoringEditor` 接收 AddChart 载荷，`createChartDesignEditor` 处理趋势线、误差线和数据表 |
| SmartArt、动画和公式 | `createSmartArtEditor` 的 add、switchLayout、convert，`createAnimationEditor` 的 set、update、move、paint，`createEquationEditor` 的 add、insert、replace |
| 放映和笔迹 | `createShowEditor` 的 set、rehearse，`createInkEditor` 的 add、setPoints、setStyle 和 removeStroke |
| 字体与布尔运算 | `createFontEmbeddingEditor` 的 embed、remove；`createShapeMerger` 的 compute、apply。首选对象由首个 ID 指定，空结果保持原稿 |

| 协议 | 版本 | 存储与恢复 |
|---|---|---|
| `RecoveryFrame` | `1` | 持久化 sequence、identity、selection、dirty、patches 和资源引用。绑定原文稿，按序原子重放；临时 blob URL 不跨会话复用 |
| `CollabMessage` | `1` | 同一文稿内保留 replicaId、sequence、stamp、identity 和补丁批次，按字段和生命周期裁决。副本槽位唯一 |
| `CollaborationCheckpoint` | `1` | 与恢复帧共同保存寄存器、已见序列、删除标记、页序意图和延迟操作；裸模型不能还原这些信息 |
| `ExtensionMigrationReceipt` | `1` | 保留迁移路由、输入证据与赢家。缺失历史证据保持只读，禁止将未知操作当删除 |

四份 JSON Schema 使用 Draft-07。describe 的 `PresentationDescription`、lint 的 `LayoutLintReport`、fill 的 `TemplateFillOutline` 使用版本 1。工具 Schema 根 `AgentToolInputMap` 按 describe、element、lint、render、edit、undo、redo、save 分派，根节点没有 version 字段。旧客户端应拒绝未知的协议版本或未注册的扩展，收到新操作前先升级全部参与端。

## 曾标注实验性的能力

| 能力 | 决定 | 依据和边界 |
|---|---|---|
| 矢量 PDF 与浏览器适配 | 稳定 | 已有独立阅读器、文字提取、局部回退和字体失败契约。宿主需要提供有权限的字体 |
| WebM 音轨 | 稳定 | 48 kHz 混音、Opus 编码、跨页循环、取消和 FFmpeg 同步测试。浏览器需有编码器 |
| `videoOverlay` | 稳定 | 以现有循环、组变换、逐帧采样、内存和失败警告契约为界。宿主应处理提轨、加载和取帧失败 |
| EditContext、读屏辅助 | 稳定 | SDK 入口负责能力探测和释放。浏览器或辅助技术的可用性取决于系统环境 |
| 浏览器 WebMCP 注册、双屏定位和本机字幕 | 排除 | 仅为站点集成，依赖浏览器实验 API、设备或权限；stdio 服务、文件语义与放映状态接口仍稳定 |
| 二进制分块名、私有路径和像素逐平台一致 | 排除 | 受构建器、字体、解码器及浏览器影响。只承诺公开路径、声明与文档明确规定的输出行为 |

## 1.1 增量能力（向后兼容 1.0）

`1.1.0` 严格遵循 SemVer Minor 约定：既有 `1.0.0` 的全部 100 个导出路径、66 条基础命令、4 份 Schema 根类型与 4 个协议版本（`1`）均零删除、零收窄，并由 `tooling/check-api-freeze.mjs` 自动对照历史基线 [frozen-1.0.json](frozen-1.0.json) 强校验。以下全部为增量新增类型、可选字段与函数导出：

| 入口 | 增量新增符号 / 可选字段 | 用途 |
|---|---|---|
| `@web-ppt/core` | `ParagraphTabStop`；`Paragraph.tabs?`、`Paragraph.defTabSz?` | 文本制表符 `\t` 与段落 `tabLst` / `defTabSz`（含左/中/右/小数点对齐） |
| `@web-ppt/core` | `PathFillMode`、`ShapeSubPath`；`ShapeElement.subPaths?` | `custGeom` 多 `<a:path>` 子路径独立 `fill` / `stroke` 与明暗调制 |
| `@web-ppt/core` | `Shape3D.lightRotX?` / `lightRotY?` / `lightRotZ?` / `bevelTopPreset?` / `bevelBottomPreset?` | 3D 场景 `lightRig/rot` 光源旋转与曲面圆弧斜角高光着色 |
| `@web-ppt/core` | `GradientRect`、`GradientFill`；`Fill`（gradient 分支）`radialPath?` / `fillToRect?` / `tileRect?` | 偏心径向 / 矩形渐变（`a:path` + `a:fillToRect` + `a:tileRect`） |
| `@web-ppt/core` | `TextRect`；`ShapeElement.textRect?` | 预设与自定义几何固有 `<a:rect>` 文本排布框（解耦于 `TextBody.insets`） |
| `@web-ppt/core` | `TextBodyLayoutProperties.spcFirstLastPara?` | `a:bodyPr@spcFirstLastPara` 控制首段段前与末段段后间距 |
| `@web-ppt/core` | `Stroke.gradientFill?` | 形状渐变描边 `a:ln/a:gradFill`（支持 SVG、矢量 PDF 与保存写回） |
| `@web-ppt/core/geometry` | `resolvePresetTextRect`、`TextRect`、`CustomPathFillMode`、`ResolvedCustomGeometry`、`ResolvedCustomSubPath` | ECMA-376 187 个预设几何的公式化文本框求值与自定义几何子路径解析结果 |

## 1.2 增量能力（向后兼容 1.1 / 1.0）

`1.2.0` 严格遵循 SemVer Minor 约定：既有 `1.0.0` 与 `1.1.0` 的全部 100 个导出路径、66 条基础命令、4 份 Schema 根类型与 4 个协议版本（`1`）均零删除、零收窄，并由 `tooling/check-api-freeze.mjs` 自动对照历史基线 [frozen-1.0.json](frozen-1.0.json) 与 [frozen-1.1.json](frozen-1.1.json) 强校验。以下全部为增量新增导出路径、类型、可选字段与函数重载：

| 入口 | 增量新增符号 / 可选字段 | 用途 |
|---|---|---|
| `@web-ppt/core` | `WasmResult`、`WasmBytesSource`、`WasmBytesLoader`、`WasmPortReason`、`WasmPortError`、`LazyWasmPortOptions`、`WasmPort`、`createLazyWasmPort`、`resolveWasmBytes`、`FontCompressor`、`SlideRasterizer`、`AsyncImageDecoder`、`ImageOptimizer`；`ExportFontOptions.compressor?`、`PngExportOptions.rasterize?`、`PngExportOptions.signal?` | 异步可选注入 WASM 端口契约、懒加载编排（零 DOM、零新依赖）与导出管线可选压缩/光栅化接口 |
| `@web-ppt/core/wasm-adapters` | `createResvgRasterizer`、`ResvgAdapterError`、`createAsyncImageDecoder`、`createAsyncImageOptimizer`、`ImageAdapterError` 及配套类型 | 按需跨端异步 WASM 适配器（resvg 三端光栅化、高阶图像解码与优化），不进默认闭包 |
| `@web-ppt/fonts/subset` | `createHarfBuzzSubsetter` 重载支持 `() => Promise<BufferSource>` | 字体子集化器懒加载扩展，保持传入 `BufferSource` 的既有立即实例化语义 |
| `@web-ppt/fonts/woff2` | `createWoff2Compressor` 及 `Woff2CompressFn` / `Woff2CompressorOptions` / `Woff2ExportMapping` / `Woff2ModuleExports` / `Woff2Source` | 宿主提供模块的 WOFF2 字体压缩懒加载适配，零内置二进制 |

## 逐入口冻结清单

[机器可读清单（1.2.0）](frozen-1.2.json)记录当前冻结线的导出目标、声明报告摘要、Schema 摘要、命令与协议版本；历史基线保留在 [frozen-1.0.json](frozen-1.0.json) 与 [frozen-1.1.json](frozen-1.1.json) 中用于自动验证 1.0 / 1.1 → 1.2 向后兼容。`npm run verify` 先用 API Extractor 比对实际产物，再核对本页和清单。类型正反例位于 [v1.ts](../../tooling/type-contracts/v1.ts)，会在源码和已构建包上执行。报告、Schema 或公开签名变化必须先完成兼容性评审，不能只更新版本号。

同 `major.minor` 且 `patch >= 0` 的补丁正式版（如 `1.2.0`、`1.2.1`、`1.2.2`）及其规范的 `rc.N` 候选版（如 `1.2.0-rc.N`、`1.2.1-rc.N`）共用同一份 `1.2.0` 冻结清单：`check-api-freeze.mjs` 要求九包实际版本完全一致，且仅放行上述补丁正式版与 `rc.N` 候选版（拒绝 `1.0.x`、`1.1.x`、`1.3.0`、`2.0.0`、`0.9.0` 以及 `beta`、构建元数据等其他后缀），内部 peer 精确等于实际版本；核对时统一映射到冻结线 `1.2.0`，清单字节不变。规则的正反例见 `tooling/test-frozen-release.mjs`。

| 公开路径 | 结论 | 冻结内容 |
|---|---|---|
| `@web-ppt/agent-mcp` | 稳定 | 本机 stdio 服务、文件会话、队列与取消。工具清单与参数见工具 Schema |
| `@web-ppt/agent-mcp/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/collab` | 稳定 | 字段级 LWW、文档与副本身份、消息和检查点 |
| `@web-ppt/collab/migration` | 稳定 | 旧扩展地址迁移、身份复制与冲突证据 |
| `@web-ppt/collab/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/core` | 稳定 | 魔数解析、统一 Schema、渲染、动画分批（含 `autoStartGroups`）、PNG、独立 SVG 和可打印 HTML |
| `@web-ppt/core/advanced-rendering` | 稳定 | 高级绘图处理器的显式注册与资源准备 |
| `@web-ppt/core/animation-timing` | 稳定 | 时间树与动画播放步骤转换 |
| `@web-ppt/core/chart-edit` | 稳定 | 图表内部结构和数据读取 |
| `@web-ppt/core/chart-ex` | 稳定 | ChartEx 原生解析与预览回退 |
| `@web-ppt/core/diagram-edit` | 稳定 | DiagramML 节点、布局关系与显示缓存 |
| `@web-ppt/core/diagram-engine` | 稳定 | SmartArt 布局求值和稳定回退原因 |
| `@web-ppt/core/emf-plus` | 稳定 | EMF+ 指令和不支持的记录处理 |
| `@web-ppt/core/geometry` | 稳定 | 预设与自定义几何求值 |
| `@web-ppt/core/geometry/handles` | 稳定 | 预设调节柄求值及反解 |
| `@web-ppt/core/image-zip` | 稳定 | PNG 批量导出、页号与进度 |
| `@web-ppt/core/ink-edit` | 稳定 | InkML 读取、投影与编辑数据 |
| `@web-ppt/core/jpeg` | 稳定 | JPEG 单页与 ZIP、质量、取消与错误 |
| `@web-ppt/core/modern-charts` | 稳定 | 检测现代图表后按需加载 |
| `@web-ppt/core/node` | 稳定 | 注入测量与光栅化的无 DOM 渲染 |
| `@web-ppt/core/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/core/pdf` | 稳定 | 图片 PDF、批注与进度 |
| `@web-ppt/core/pdf/vector` | 稳定 | 矢量 PDF、字体接口、局部图片回退和诊断 |
| `@web-ppt/core/pdf/vector/browser` | 稳定 | 浏览器图片规范化与局部栅格化 |
| `@web-ppt/core/print` | 稳定 | 纸张、母版、页范围、讲义、备注与大纲排版 |
| `@web-ppt/core/three-d` | 稳定 | 三维场景和投影 |
| `@web-ppt/core/wasm-adapters` | 稳定 | 异步可选注入的 resvg 光栅化、高阶图像解码与优化适配器（零 DOM、零内置二进制） |
| `@web-ppt/core/worker` | 稳定 | Worker 消息、取消与资源交接 |
| `@web-ppt/core/zip` | 稳定 | 受限 ZIP 预检、读取与原因码 |
| `@web-ppt/edit-core` | 稳定 | 文档、命令、投影、事务、恢复、选择和历史 |
| `@web-ppt/edit-core/agent` | 稳定 | 八类工具输入、原子执行与观测 |
| `@web-ppt/edit-core/agent/schema.json` | 稳定 | AgentToolInputMap 的 JSON Schema |
| `@web-ppt/edit-core/animations` | 稳定 | 动画库、运动路径、触发与时间轴编辑 |
| `@web-ppt/edit-core/appearance` | 稳定 | 图片效果、立体场景编辑与保存 |
| `@web-ppt/edit-core/cfb` | 稳定 | 复合二进制容器读写 |
| `@web-ppt/edit-core/chart` | 稳定 | 图表数据与系列、点身份 |
| `@web-ppt/edit-core/chart-authoring` | 稳定 | AddChart 与原生图表创建 |
| `@web-ppt/edit-core/chart-design` | 稳定 | 图表设计、趋势线、误差线与数据表 |
| `@web-ppt/edit-core/chart-ex` | 稳定 | 现代图表数据编辑及回退一致性 |
| `@web-ppt/edit-core/chart-shared` | 稳定 | 共享工作簿与多视图编辑 |
| `@web-ppt/edit-core/comments` | 稳定 | 批注、回复与作者身份 |
| `@web-ppt/edit-core/describe` | 稳定 | 结构化文稿描述、截断和定位 |
| `@web-ppt/edit-core/describe/schema.json` | 稳定 | PresentationDescription 的 JSON Schema |
| `@web-ppt/edit-core/equations` | 稳定 | UnicodeMath 与 LaTeX 子集、插入、替换与错误位置 |
| `@web-ppt/edit-core/fill` | 稳定 | 结构化大纲填充、离线校验及副本保存 |
| `@web-ppt/edit-core/fill/schema.json` | 稳定 | TemplateFillOutline 的 JSON Schema |
| `@web-ppt/edit-core/font-embedding` | 稳定 | 字体登记、移除、许可与可选子集化 |
| `@web-ppt/edit-core/generate` | 稳定 | 空白 PPTX、原包释放后的生成保存和可移植复制 |
| `@web-ppt/edit-core/ink` | 稳定 | 绘制、编辑、移动和移除笔迹 |
| `@web-ppt/edit-core/lint` | 稳定 | 布局诊断、测量注入和问题位置 |
| `@web-ppt/edit-core/lint/sampler` | 稳定 | 浏览器对比度采样 |
| `@web-ppt/edit-core/lint/schema.json` | 稳定 | LayoutLintReport 的 JSON Schema |
| `@web-ppt/edit-core/media` | 稳定 | 音频和视频插入、属性编辑 |
| `@web-ppt/edit-core/merge` | 稳定 | 曲线布尔运算与可编辑结果 |
| `@web-ppt/edit-core/ole` | 稳定 | 内嵌 XLSX 和 DOCX 读取、修改与回写 |
| `@web-ppt/edit-core/opc` | 稳定 | 部件、关系、资源和归档补丁 |
| `@web-ppt/edit-core/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/edit-core/ppt` | 稳定 | 原生二进制 PPT 另存和不支持内容诊断 |
| `@web-ppt/edit-core/resize` | 稳定 | 页面改尺寸和内容适配 |
| `@web-ppt/edit-core/save` | 稳定 | 保留型 PPTX 保存与原包生命周期 |
| `@web-ppt/edit-core/show` | 稳定 | 文件放映设置、自定义放映与排练计时 |
| `@web-ppt/edit-core/smartart` | 稳定 | 原生 SmartArt 的新增、转换、布局切换与节点编辑 |
| `@web-ppt/edit-core/templates` | 稳定 | 模板、预览与版式实例化 |
| `@web-ppt/edit-core/xml` | 稳定 | 无 DOM 的保留型 XML 树公共操作 |
| `@web-ppt/editor` | 稳定 | DOM 会话、视图、原生交互和命令桥接 |
| `@web-ppt/editor/accessibility` | 稳定 | 辅助技术导航与播报接口 |
| `@web-ppt/editor/adjustments` | 稳定 | 图形调节柄交互 |
| `@web-ppt/editor/chart` | 稳定 | 图表编辑会话 |
| `@web-ppt/editor/chart-shared` | 稳定 | 共享图表会话 |
| `@web-ppt/editor/design` | 稳定 | 母版与版式设计画布 |
| `@web-ppt/editor/edit-context` | 稳定 | 可选输入增强、探测和释放。浏览器原生 EditContext 行为不在保证内 |
| `@web-ppt/editor/media` | 稳定 | 音视频编辑会话 |
| `@web-ppt/editor/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/editor/templates` | 稳定 | 模板编辑会话 |
| `@web-ppt/editor/vertex` | 稳定 | 自由形状顶点编辑 |
| `@web-ppt/fonts` | 稳定 | 字体替代、加载、内联与释放 |
| `@web-ppt/fonts/glyphs` | 稳定 | 字体许可、解析、分段、字形度量和整形接口 |
| `@web-ppt/fonts/glyphs/browser` | 稳定 | 浏览器字体安装与作用域释放 |
| `@web-ppt/fonts/glyphs/harfbuzz` | 稳定 | 宿主注入的 HarfBuzz 适配 |
| `@web-ppt/fonts/glyphs/worker` | 稳定 | 字体 Worker 请求、取消与释放 |
| `@web-ppt/fonts/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/fonts/subset` | 稳定 | 宿主提供 WASM 的字体子集化（支持懒加载工厂） |
| `@web-ppt/fonts/woff2` | 稳定 | 宿主提供模块的 WOFF2 字体压缩懒加载适配 |
| `@web-ppt/viewer-core` | 稳定 | 查看状态、搜索、缩放、分批、进页自动播放（`autoStartGroups` / `autoStartPending` / `playAutoStart`）与交互触发播放 |
| `@web-ppt/viewer-core/comments` | 稳定 | 只读批注展示 |
| `@web-ppt/viewer-core/gif` | 稳定 | 调色板、帧率限制、延时与取消 |
| `@web-ppt/viewer-core/mp4` | 稳定 | H.264、AAC 探测与快启封装 |
| `@web-ppt/viewer-core/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/viewer-core/present` | 稳定 | 文件页序、定时、导航及演讲者状态 |
| `@web-ppt/viewer-core/video` | 稳定 | WebM、可选 Opus、时间轴（`videoPlan` 含 `pauses` 与兼容字段 `click`）、警告与取消 |
| `@web-ppt/react` | 稳定 | React 组件、Hook 与会话所有权 |
| `@web-ppt/react/chart` | 稳定 | 图表适配 |
| `@web-ppt/react/chart-shared` | 稳定 | 共享图表适配 |
| `@web-ppt/react/media` | 稳定 | 音视频适配 |
| `@web-ppt/react/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/react/templates` | 稳定 | 模板适配 |
| `@web-ppt/vue` | 稳定 | Vue 组件、组合式函数与会话所有权 |
| `@web-ppt/vue/chart` | 稳定 | 图表适配 |
| `@web-ppt/vue/chart-shared` | 稳定 | 共享图表适配 |
| `@web-ppt/vue/media` | 稳定 | 音视频适配 |
| `@web-ppt/vue/package.json` | 稳定 | 包身份、版本与公开路径元数据 |
| `@web-ppt/vue/templates` | 稳定 | 模板适配 |
