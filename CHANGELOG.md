# 更新日志

本文件记录对使用者可见的变化。版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。发布过程的验证证据（npm 发布、安装验收、体积口径、真机验收状态）记录在 [docs/releases/](docs/releases/)。

## 1.1.1 - 2027-01-01

补丁版本：九包统一升级至 `1.1.1`（内部 peer 精确锁定），严格复用 `1.1.0` 公开 API 冻结清单（[docs/api/frozen-1.1.json](docs/api/frozen-1.1.json)，全部 100 个导出、66 条基础命令、4 份 Schema 与 4 个协议版本零变动，并持续验证向后兼容 `1.0.0` 基线）。发版校验与实测体积口径见[1.1.1 发布说明](docs/releases/1.1.1.md)。

本版在不触碰 SDK 冻结公开面的前提下，在 `@web-ppt/agent-mcp`（CLI / MCP / Skill）、官网产品层（`packages/site`）与渲染对照工具链交付 4 条多流程教学创作与实时协作能力线及微软在线 PPT 对照工具：

- **多流程动画编排、分步渲染、动画 Lint 与按步展开**：`@web-ppt/agent-mcp` 新增原生多流程动画引擎，支持结构化读取现有 `<p:timing>`（`animate --read` / `ppt_animations_read`）、编译 5 类声明式动画配方（`sequence-focus` / `flow-build` / `trigger-reveal` / `morph-evolve` / `timeline-patch`）与跨页 `AnimationPlan`（`animate --recipe|--plan` / `ppt_animate`）、9 项静态动画 Lint 诊断（`orphan-exit` / `overlap-without-exit` / `connector-before-node` / `missing-target` / `hidden-target` / `missing-trigger` / `hidden-trigger` / `too-many-steps` / `unsupported-animation-preset`，`animate --lint` / `ppt_animation_lint`）、逐点击步 `k = 0..N` 视觉渲染与终态结算（`animate --render-step` / `ppt_render_step`）以及按点击步展开静态讲义（`animate --expand-steps` / `ppt_expand_steps`）。
- **SVG 矢量图标写入、36 离线教学图标、原位替换与 6 类教学 Storyboard**：内置 36 个零网络 24×24 教学与流程矢量图标（覆盖 `flow` / `teaching` / `science` / `status` / `data` / `ui` 6 类，`icons` / `ppt_icons`）；支持任意 SVG 矢量几何转为原生可编辑 `custGeom` 形状；新增原位图片/图标/SVG/文案替换（`replace` / `ppt_replace_asset` / `ppt_replace_text`），保持稳定元素 ID、包围盒、层级与动画绑定并在跨类型图片 ↔ 矢量替换时自动重映射动画目标；新增 6 类教学 Storyboard 幻灯片生成器（`process-flow` / `step-solution` / `compare-grid` / `timeline` / `interactive-qa` / `concept-cards`，`storyboard` / `ppt_storyboard`），自动分配语义元素名并编排原生动画计划。
- **零依赖多人实时房间、锚点批注闭环、CLI / MCP 扩展与专项 Skill**：新增零额外运行时依赖的本机回环 WebSocket 实时协作房间（`serve` / `live` 与 `ppt_live_connect` / `ppt_live_status` / `ppt_live_sync` / `ppt_live_disconnect`）、元素/步号锚点审阅批注（`comments` 与 `ppt_comments_list` / `ppt_comments_add` / `ppt_comments_resolve`）与统一多格式导出（`pptx` / `svg` / `png` / `standalone-html`，`export` / `ppt_export`）；CLI 新增 8 个子命令（`animate` / `replace` / `icons` / `storyboard` / `comments` / `export` / `serve` / `live`），MCP 按需动态加载新增 17 个工具（总计 29 工具，默认入口 `4.49KB` gzip 与 stdio 无网络边界不变），新增经 `skills-ref` 校验的 `web-ppt-flow-authoring` Skill（内置 Skill 增至 6 份，既有 `web-ppt` Skill 逐字节不变）。
- **官网实时协作预览、画布图钉批注、多流程动画播控与按步展开导出**：官网编辑器新增实时房间协作插件（`editor.html?room=<id>&ws=<wsUrl>`）、画布锚点图钉批注、放映态多流程步骤控制条与按步展开讲义导出（中英文双语同步）；修复编辑器工具弹窗不再错误借入语言切换入口（#116）及无 DOM 环境导入 `present-mode` 的静态引用问题。
- **优先微软在线 PPT 渲染对照工具与依赖维护**：`npm run compare`（显式别名 `compare:office`）默认优先使用微软在线 PPT（PowerPoint for the Web / `view.officeapps.live.com`）作 Web 端渲染真值对比（支持 `--public-url` / `--public-base` / `--reference` / `--slide` / `--step`，含 DOM 精确裁切与防误裁守卫、错误弹窗拦截、动画步结算与翻页守卫、自包含 `compare.html` 与 `metrics.json`），离线备选保留为 `npm run compare:libreoffice`，Windows 真机门禁保持独立不变；同步升级 `@cfworker/json-schema`、`cordis`、`lucide`、`@biomejs/biome`、`@microsoft/api-extractor` 与 `jsdom`。

## 1.1.0 - 2026-12-28

次版本更新：九包统一升级至 `1.1.0`（内部 peer 精确锁定），冻结线升级至 `1.1.0`（[docs/api/frozen-1.1.json](docs/api/frozen-1.1.json)），同时保留并由自动化门禁校验对 `1.0.0` 基线（[docs/api/frozen-1.0.json](docs/api/frozen-1.0.json)）的严格向后兼容（全部 100 个导出、66 条基础命令、4 份 Schema 根类型与 4 个协议版本零破坏）。发版校验与实测体积口径见[1.1.0 发布说明](docs/releases/1.1.0.md)。

本版补齐 8 项渲染保真度与增量 Schema 能力：

- **文本制表符与首末段间距**：支持文本 `\t`（含 `<a:tab/>` 与 `a:t` 内原生制表符）与段落 `<a:tabLst>`（左 / 中 / 右 / 小数点对齐）、`defTabSz` 及空 `<a:tabLst/>` 显式清空继承制表位，HTML 与原生 SVG 双路径一致排版；支持 `<a:bodyPr spcFirstLastPara="1">` 精确控制首段段前与末段段后间距；`Paragraph` 增量新增 `tabs?` / `defTabSz?`（与 `ParagraphTabStop`），`TextBodyLayoutProperties` 新增 `spcFirstLastPara?`。
- **多路径自定义几何与固有文本框 `textRect`**：支持 `custGeom` 多 `<a:path>` 子路径独立 `fill`（含 `norm` / `none` / `darken` / `darkenLess` / `lighten` / `lightenLess` 明暗调制）与 `stroke` 开关；依据 ECMA-376 公式为全部 187 个预设形状及 `custGeom` 的 `<a:rect>` 计算固有 `textRect`（与 `TextBody.insets` 解耦，翻转时正确映射并同步编辑器文本覆盖层）；`@web-ppt/core` 增量新增 `PathFillMode` / `ShapeSubPath` / `TextRect` 与 `ShapeElement.subPaths?` / `textRect?`，`@web-ppt/core/geometry` 新增 `resolvePresetTextRect` / `ResolvedCustomGeometry` / `ResolvedCustomSubPath` / `CustomPathFillMode` / `TextRect`。
- **偏心径向渐变与形状渐变描边**：完整支持 `<a:path path="circle|rect|shape"><a:fillToRect>` 与 `<a:tileRect>` 偏心径向 / 矩形渐变映射；支持形状渐变描边 `<a:ln><a:gradFill>`（兼容水平/垂直 0 高 0 宽线，使用 `userSpaceOnUse` 避免零包围盒失效），覆盖 SVG 渲染、矢量 PDF 输出（含透明度回退诊断）与 `@web-ppt/edit-core` 保存写回；`Fill`（gradient 分支）增量新增 `radialPath?` / `fillToRect?` / `tileRect?`（与 `GradientRect` / `GradientFill`），`Stroke` 新增 `gradientFill?`。
- **图片色键透明 `<a:clrChange>`**：新增纯 JS、Worker 安全（零 DOM 依赖）的 PNG（含 `iCCP` 色彩空间兼容）、BMP/DIB 与基线 TIFF 色键抠图与变体缓存，支持 `useA="0"` 与容差匹配，自动对 `<a:blip><a:clrChange>` 像素透明化。
- **3D `lightRig/rot` 与曲面斜角高光**：解析 `<a:lightRig><a:rot>` 光源三维旋转角与顶/底斜角预设（`Shape3D` 增量新增 `lightRotX?` / `lightRotY?` / `lightRotZ?` / `bevelTopPreset?` / `bevelBottomPreset?`），引入 Blinn-Phong 柔和漫反射/高光着色、三环圆弧曲面斜角与正面球面光泽叠加。
- **回归基线与类型契约**：新增确定性回归固件 `fixtures/sample-v11-fidelity.pptx`（覆盖全部 8 项 1.1 能力与双路径/矢量 PDF 断言），审阅并更新受 `textRect` 精度提升影响的 62 份快照，并在 `tooling/type-contracts/v1.ts` 追加 1.1 增量类型正反例。

## 1.0.1 - 2026-12-28

补丁版本：九包统一升级至 `1.0.1`，严格保持 `1.0.0` 公开 API 零变动（100 个导出、66 条基础命令、4 份 Schema 与 4 个协议版本均未变化），与 `1.0.0` 共用同一份冻结清单。发版校验与实测体积口径见[1.0.1 发布说明](docs/releases/1.0.1.md)。

本版集中修复全样本库 Office 真值对比发现的 23 项渲染保真度、预设几何、图片解码、双路径排版与样本页外链交互问题（PR #111）：

- **OOXML 兼容与图形填充 / 描边 / 3D**：兼容 OOXML Strict 百分号数值写法（`alpha` / `shade` / `srcRect` 等）、颜色 `alphaMod` / `alphaOff` 组合透明度、自定义虚线 `a:custDash`（按线宽缩放）、`a:grpFill` 组合继承填充与 SmartArt `<dsp:txXfrm>` 旋转形状内直立文字拆分；规范化 `custGeom` 嵌套同向子路径绕向（外框顺时针 + 内孔逆时针自动镂空）；支持图片 `a:scene3d` 透视投影并消除灰斜角裁边；修正 `smGrid` / `ltUpDiag` 图案填充周期与线宽，以及宽屏径向渐变 `userSpaceOnUse` 正圆投影。
- **预设几何与纯 JS TIFF 软解码**：按 ECMA-376 规范修正 `verticalScroll`、`horizontalScroll`、`wave`、`doubleWave`、`flowChartPunchedTape` 5 个预设形状几何；新增纯 JS、Worker 安全（无 DOM 依赖）的基线 TIFF 6.0 软解码（支持小端 `II` / 大端 `MM`，按文件魔数识别并兼容伪扩展名），接入媒体 URL 自动转码为 PNG。
- **超链接、项目符号与双路径文本排版**：修复文本超链接默认主题 `hlink` 色与单下划线、`ahyp:hlinkClr="tx"` 保留文字原色及显式 `u="none"` 不覆盖下划线，无 `buClr` 超链接列表项的项目符号保留文字原色；空段落抑制项目符号且不推进 `buAutoNum` 自动编号；修复母版跨部件 `<a:buBlip>` 解析、符号字体 `SYMBOL_BULLETS` 字体守卫（非符号字体原样保留字符）与原生 SVG 图片项目符号 `<image>` 输出；修复双路径悬挂缩进对齐与放大项目符号（`buSzPct`）撑高行距问题；消除 HTML 路径 `<16px` 段落及异字体 CSS strut 膨胀；修复原生 SVG 垂直对齐溢出被钳制、上下标基线追踪复位、西文弯引号误触发 CJK 标点挤压、原生 SVG 两端对齐（`justify` 末行不拉宽）及跨 run 西文词簇拆词问题。
- **样本页外链交互与回归基线**：官网样本库预览与「对比 Office」分屏模式统一放行幻灯片外链原生新标签页点击（沿用核心危险协议过滤与 `target="_blank" rel="noopener noreferrer"`），并补齐可点击光标、悬停与键盘焦点反馈样式；新增确定性回归固件 `fixtures/sample-fidelity-regressions.pptx` 与双路径回归断言并同步渲染快照基线。

## 1.0.0 - 2026-12-28

九包统一发布 `1.0.0` 稳定版（npm `latest`），内部 peer 精确锁定。公开路径、四份 Schema、编辑命令及消息版本见[迁移表与冻结清单](docs/api/api-stability.md)，发布与验证边界见[1.0.0 发布说明](docs/releases/1.0.0.md)（此前 `1.0.0-rc.2` 经 npm `next` 分发完成候选验证）。

- `@web-ppt/agent-mcp` 新增独立离线终端 CLI（`web-ppt` / `web-ppt-agent`，支持 `info`/`describe`/`element`/`lint`/`render`/`edit`/`fill`/`a11y`/`diff`/`validate`/`mcp` 11 个子命令、`@file` 与 `-` stdin 管道及原子保存）、扩展 MCP 工具集至 12 项（新增 `ppt_info` / `ppt_fill`），并附带 4 份经 `skills-ref` 校验的专项 Agent Skills（`web-ppt-cli`、`web-ppt-template-fill`、`web-ppt-audit`、`web-ppt-webmcp`）。
- 官网与编辑器新增浏览器 WebMCP 双命名空间注册（`document` / `navigator.modelContext`，12 工具 + 声明式表单 + `?cli=1` 控制台 CLI）及可选 Browser COI 跨源隔离模式（COOP 安全的双屏放映与打印降级）。
- 编辑器新增图表新建（全部 23 种经典/现代图表）与趋势线/误差线/数据表分析面板、无障碍检查器（含内联修复与 JSON 导出）、演示文稿比较（逐页/逐元素 Diff 与按项接受）、主题库与 `.thmx`/`.potx` 交换、普通/大纲/备注页/阅读四视图切换；顶栏收拢为 2 层（48px 深色融合顶栏 + 48px 工具栏），隐私标识下沉至底部状态栏，并修复图表与各类模态框头部错位、条件字段隐藏与独立双栏滚动。
- 官网样本库预览新增可选「对比 Office」左右分屏模式（`&compare=office`），默认关闭零外链请求，开启后自动切入动画演示模式并将翻页控制条归入左栏；COI 开启或非公网/本地/加密文件自动降级提示。
- 修复 OOXML Strict（`http://purl.oclc.org/ooxml/presentationml/main`）动画时间轴（`p:timing`）、页面切换（`p:transition`）与形状/关系兼容分支被忽略的问题：Strict 替换动画页在静态渲染与放映分步中不再叠字，编辑态保持只读原样直通不混写命名空间。
- 修复 `.pptx` 段前 / 段后的百分比写法（`a:spcBef` / `a:spcAft` 里的 `a:spcPct`）被忽略，段落挤在一起；文本框首段的段前与末段的段后不再占高度（`.ppt` 同样生效）。
- 修复编辑器拼写检查 `insertReplacementText` 选区失步问题。
- 新增七类 SmartArt 创建、布局切换和文字转换，95 项动画预设、路径和时间轴编辑，以及 UnicodeMath / LaTeX 子集与 OMML 的双向转换和行内编辑。
- 增加双窗口演讲者视图、墨迹与形状转换、放映设置和排练计时。字幕只使用浏览器可用的本机识别。
- 增加 MP4、JPEG、GIF、讲义、备注页与大纲。宣告不支持编码器时停止对应导出。打印与两种 PDF 使用同一份排版。
- 字体面板支持许可检查、可选子集、嵌入和移除。字体随引用对象跨文稿复制，损坏的 OS/2 表偏移将被拒绝。形状格式面板提供五种曲线布尔运算和图片轮廓裁剪。
- 修正自定义放映目录与活动引用、公式可见括号、EOT 名称与嵌入标志。MP4 音轨按同配置编解码实测延迟裁剪。动画入口随包附带 office-kit 许可，浏览器播放回退见[清单](docs/api/expanded-capabilities.md#动画库播放边界)。
- 回归验证新增两份原始 PowerPoint 瀑布图。校验图表样式及 Dublin Core 的完整 XSD 依赖，避免校验器自身失败被漏报。

- SmartArt 布局定义引擎补齐 ECMA-376 §21.4.2 全部十种标准算法（桌面 001）：新增 `lin`、`cycle`（含径向中心映射与相邻连线）、`pyra`、`hierRoot` / `hierChild`（含助理节点与横向 / 侧挂自适应）和 `conn` 连线。组织结构图、流程图、循环图、金字塔等没有缓存 drawing 的 SmartArt 按文件自带的 `dgm:layoutDef` 排布，不再回退到布局族启发式。
- SmartArt 布局定义引擎的求值范围扩大：过渡点轴（`parTrans` / `sibTrans`）、`step` 与 `hideLastTrans`，条件函数 `pos` / `revPos` / `posOdd` / `posEven`，全部 64 种约束类型（含 `userA`–`userZ`）与 `ruleLst` 收缩规则。
- SmartArt 编辑：读写保留助理节点（`type="asst"`），重排后的连线带唯一 `modelId`。
- `@web-ppt/core/diagram-engine`：`DiagramPoint` 新增可选的 `parTransId` / `sibTransId` / `hierBranch` / `dir`。
- 修复发布包的类型声明在 `moduleResolution: node16` / `nodenext` 下失效（#74）：九个包都是 ESM，`.d.ts` 沿用了源码里无扩展名的相对导入，而 Node ESM 解析要求显式扩展名，导入解析失败后导出静默变成 `any`。声明文件里的相对导入现在带 `.js` 扩展名，`bundler` 下的使用方式不变。`npm run verify` 新增按三种解析复核声明导入，并按使用者的 `node16` / `nodenext` 配置真实编译全部类型入口。
- 新增触发器动画播放（#84）：PowerPoint 的交互序列（`p:timing` 里 `nodeType="interactiveSeq"`）此前被当成主序列的点击批次，任意一次点击都会播出；现在点击触发形状时才播放。`Viewer` 自己处理触发形状的点击——只播该序列、主序列进度不变、这次点击不再冒泡到宿主的翻页监听；自建 UI 用 `PresentationState` 的 `isInteractiveTrigger` / `playInteractive` / `settleInteractive`。序列播放中再点触发形状，按文件的 `restart` 属性立即重播、忽略或播完后不再响应。
- `Slide` 新增可选的 `interactiveSequences`；`@web-ppt/core` 新增 `interactiveGroups` 与 `playbackHidden`。分步打印、分步 PDF 与视频是线性播放，不包含触发器动画，其入场目标全程隐藏；静态浏览与静态导出仍取终态。
- 修复首个效果设为「与上一动画同时 / 上一动画之后」的页面要多点一次才出现的问题：这类页面（`.pptx` 主序列首批带 `evt="onBegin"`，`.ppt` 为同义节点类型）现在进页即自动播放，`Viewer` 在切换效果结束后起播；后续点击批次、隐藏页跳过不受影响，「上一步」不会撤销这一批。外层批次的启动条件与效果的 nodeType 矛盾时以条件为准，onBegin 的延时计入批次起点。
- `PresentationState` 新增 `autoStartPending` / `playAutoStart()`，`@web-ppt/core` 与 `@web-ppt/viewer-core` 公开 `autoStartGroups`。`videoPlan()` 返回的每页在保留向后兼容字段 `click` 的同时新增按批停顿 `pauses`（进页自动批次为 0）；视频与 GIF 导出因此不在这一批前插停顿，分步 PDF / 打印 HTML 不再输出它播放前那张放映里看不到的画面。

## 0.9.0-beta.6 - 2026-11-15

九包发布到 npm `next`。本版修复 SmartArt 布局定义引擎的求值语义并交付 composite 约束代数（桌面 001 第三批）：

- 修复 0.9.0-beta.4 起没有缓存 drawing 的 SmartArt 排布错误：snake 类（如 bList2）全部形状叠在同一位置。布局定义引擎改为两阶段求值（实例树构建 + 自顶向下约束布局）：choose 分支里的算法、形状与约束并入所在节点，`forName` 约束作用于目标子节点，`presOf` 按轴选择绑定数据点（一个形状可承载多个点），多段轴与 1 起计的 `st` 按规范求值。
- SmartArt composite 约束代数：`l` / `t` / `r` / `b` / `ctrX` / `ctrY` 及偏移、兄弟引用与 `ar` 宽高比；cycle4（四象限 + 四角）由引擎排布。matrix1 与 PowerPoint 缓存逐形状一致，snake 与 cycle4 满足 LibreOffice 参照断言。
- SmartArt 文本：数据模型 run 直设的字号优先于布局约束字号；溢出时收缩、同一布局节点统一字号；90° / 270° 旋转形状与 PowerPoint 缓存同构；按 `zOrderOff` 排绘制顺序（snake 的父节点文本不再被矩形遮住）；编辑后保存的 drawing 写出旋转与多点合并文本。
- 修复 SmartArt 编辑后保存的数据模型扩展：`dgm:extLst` 里原有的 `a:ext`（`dataModelExt`）此前查找不到，保存会另追加一个不合 schema 的 `dgm:ext`，读取端仍按第一个指针打开旧缓存 drawing；现在复用原有扩展指向新 drawing，缺失时补写 `a:ext`。
- 引擎只保留经真值验证的 composite / snake / tx / sp 算法；hierRoot / hierChild / lin / cycle / pyra / conn 返回 `unsupported-algorithm`，由启发式族布局排布（组织结构图等）。
- `@web-ppt/core/diagram-engine` API 变化：`EngineShape` 新增 `rot` / `ptIds` / `hideGeom`；`EngineRenderOptions.textOf` 增加字号参数，移除未使用的 `fallbackFontSize`；`evaluateLayoutDef` 选项改为导出的 `EvaluateOptions`（`{ dir, textOf }`，移除 `trace`）；移除从未生效的 `setSmartArtLayoutEngine` / `smartArtLayoutEngineEnabled`。`@web-ppt/core/diagram-edit` 的 `layoutDiagramXml` 返回的 `nodes` 改为与元素一一对应的 `string[][]`。

## 0.9.0-beta.5 - 2026-11-15

九包发布到 npm `next`。本版是缺陷修复版：

- 修复无填充 + 渐变描边（`a:noFill` + `a:ln/a:gradFill`）的文字被输出为完全透明（#58）：`TextRun.outline` 新增 `gradientFill` 结构值；原生 `<text>`（独立 SVG、打印）与矢量 PDF 绘制线性渐变描边，`foreignObject` HTML 路径（屏幕预览、PNG）以首个色标绘制实色描边。
- 无原包生成保存可写回文字渐变描边（`a:ln/a:gradFill`）与文字无填充（`a:noFill`）；矢量 PDF 不再因无填充文字（`fill="transparent"`）整体失败。

## 0.9.0-beta.4 - 2026-11-14

九包发布到 npm `next`。本版完成 SmartArt 布局引擎对组织结构图的接管并接线默认路径（桌面 001 第二批）：

- 修复覆盖守恒误触发：`parseDataModel` 现携带点真实类型（node / asst / doc），引擎的 `ptType=nonAsst` 过滤按语义实现——orgChart 的子层（此前被全部过滤掉）正确展开。
- 引擎接线 SmartArt 默认渲染路径（graphic-frame 解析与编辑重排）：引擎优先，覆盖守恒等 reason 触发时回退启发式族布局。真实样本对照：orgChart1 数据点全覆盖（形状含容器与连线），snake 类与 PowerPoint 缓存逐形状一致；lint 的 Node/Canvas 一致性恢复。
- 颜色循环按形状序号（此前全局计数器导致引擎形状颜色漂移）。
- 已知边界：cycle4 的 composite 平铺约束代数与 radial 真实样本（portability 008 登记）待后续，当前覆盖守恒回退启发式不劣化。

## 0.9.0-beta.3 - 2026-11-14

九包发布到 npm `next`。本版交付 SmartArt 布局定义引擎骨架（桌面 001 第一批）：

- 新增 `@web-ppt/core/diagram-engine` 子入口：按文件自带 `dgm:layoutDef`（ECMA-376 §21.4.2）求值 SmartArt 布局——layoutNode 树（choose/if/else、forEach 十类轴、ref 引用）、十种算法（lin/snake/cycle/pyra/hierRoot/hierChild/conn/tx/sp/composite）、约束子集（w/h/primFontSz/间距/居中/定位，refType 作用域引用）与 ruleLst 字号收缩。
- 稳定 reason 显式回退：极简 layoutDef（`minimal-layout-definition`）、未知构造（`unsupported-*`）与覆盖守恒（`incomplete-coverage`——引擎绑定数据点不足时不输出不完整结果），回退调用方既有路径。
- `test-smartart-engine`（源码 + dist）：五个真实样本（LibreOffice core 语料，portability 008 登记）函数级求值对照——snake 类与 PowerPoint 缓存逐形状一致、matrix 类文本集合一致、orgChart1/cycle4 守恒回退不劣化；几何确定性。
- 默认不接线：SmartArt 默认渲染路径保持启发式（orgChart 层级分支方向与 composite 完整 l/t/w/h 约束代数交付后接线），引擎经子入口供宿主显式使用；radial 类真实样本仍缺（portability 008 登记）。

## 0.9.0-beta.2 - 2026-11-14

九包发布到 npm `next`。本版交付桌面补齐线的两张票据：新建图表（桌面 002）与图表趋势线 / 误差线 / 数据表（桌面 003），连同主线上累积的工具链迁移。

### 新建图表（桌面 002）

- 新增 `@web-ppt/edit-core/chart-authoring` 按需入口：`AddChart` 命令在编辑会话的任意页上从零插入原生可编辑图表，覆盖 ECMA-376 全部 16 种经典绘图类型（含 3D 与曲面）与七类 ChartEx（AlternateContent 双部件与经典回退）；类别 / 系列（含空值）在命令边界 fast-fail（股价 4 系列 OHLC、饼族单系列、点数对齐、容量上限），历史 / 恢复 / 协同共用主编辑器。
- 内嵌工作簿按图组语义铺列（类目列 / XY 双列 / 气泡三列 / OHLC 分组），单元格引用与图表缓存一致；默认外观为主题强调色与 +mn 字体。
- 部件按 `ppt/charts/chartN.xml`（ChartEx 用 `chartExN.xml`）约定命名写入保存计划，移除后部件与内容类型同步回收；首次保存后既有数据 / 类型 / 样式 / 共享工作簿编辑链自动识别新图表。
- 23 型保存产物进入 OOXML 合法性门禁（XSD + Open XML SDK 双通道）；LibreOffice 无修复打开抽样通过。

### 图表趋势线 / 误差线 / 数据表（桌面 003）

- `c:trendline`（六种拟合）、`c:errBars`（五类取值）与 `c:dTable` 从只保留 XML 进入解析与渲染：两条文本路径与矢量 PDF 都包含公式 / R² 标签与表格文字；堆叠图按累计顶 / 占比拟合；趋势线占独立图例条目。
- `@web-ppt/edit-core/chart-design` 新增 `trendlines` / `errorBars` / `dataTable` 三个整值替换字段（undefined 保持 / 空数组移除），写入按 dml-chart.xsd 序列落位。
- LibreOffice 对照归因：其导入器丢弃对数趋势线、双图组数据表重复铺列为其自身行为；幂趋势线系数口径差异按线性化 R² 口径记录（[设计与对照](docs/design/chart-analysis-rendering.md)）。

### 工具链（主线上累积）

- 包之间的 peer 依赖改为精确版本（例如 `@web-ppt/editor@0.8.1` 要求 `@web-ppt/core@0.8.1`）：九个包必须同版本，混装时 npm 在安装阶段报告冲突，不再到运行时才出错。
- 修复发布声明文件的 3 处相对导入（`@web-ppt/core` 的 `pptx/geometry`、`@web-ppt/edit-core` 的 `templates` 与 `lint`）被 TypeScript 解析到无类型的 JS 产物：`CreateBlankPptxOptions`、`PresentationDescription` 等类型在宿主侧不再退化为 `any`，关闭 `skipLibCheck` 时也不再报 TS7016。
- 全部包声明 `engines.node >= 22`。Node 20 已于 2026-04-30 停止维护，CI 改为在 Node 22 与 24 上验证；浏览器端用法不受影响。
- 构建工具由 Vite 5.4 升级到 Vite 8.3：打包改用 Rolldown，转译与压缩改用 Oxc。公开 API、入口文件名和 `exports` 指向的路径均不变，发布产物的字节随之变化：
  - 默认入口及其相对静态分块的 gzip 体积：core 138.01 → 135.69KB、edit-core 186.67 → 172.93KB、editor 59.56 → 57.35KB、collab 12.20 → 11.35KB、viewer-core 14.09 → 11.18KB、fonts 3.44 → 2.87KB、agent-mcp 3.10 → 3.05KB、vue 1.34 → 1.31KB、react 1.12 → 1.17KB。
  - 按需入口大多减小；`@web-ppt/core/geometry/handles` 增加 4.4%（20.44 → 21.33KB），原因是保留空白的库产物中数组改为逐行排版。
  - 共享分块重新拆分：`@web-ppt/core/geometry` 入口变为转发文件，实现在与默认入口共用的共享分块中；edit-core 共享分块的文件名随之改变。分块文件名不属于公开接口，请始终通过 `exports` 子路径导入。
  - 产物格式：`@__PURE__` 标注与 JSDoc 注释保留，普通注释删除；缩进改为制表符，模块边界处增加源文件路径注释（如 `// src/geometry/guides.ts`）。
  - 在仓库内开发需要 Node 22.12+（Vite 8 的要求）；发布包的运行环境要求不变。

## 0.9.0-beta.1 - 2026-11-12

九包发布到 npm `next`，开启 0.9 线。本版交付导出字体子集化与替代字体内联（[设计与实测](docs/design/export-font-subset.md)）：

- 新增导出字体选项 `fonts`（PNG / 独立 SVG / 打印 / 图片 ZIP）：`subsetter` 按导出范围字符集精确子集化嵌入字体，导出范围没有用量的家族整脸剔除；子集失败按稳定 reason（`subset-failed` / `unused-family` / `subsetter-error`，经 `onFontFallback` 观察）回退整字体内联，回退结果不劣于旧行为。不传该选项时导出产物逐字节不变。打印整稿使用并集字符集，同一字体跨页共享一份 data URI。
- `EmbeddedFont` 增加可选 `unicodeRange` / `sizeAdjust`，导出 SVG 的 `@font-face` 按声明输出。
- `@web-ppt/fonts` 新增可选入口 `@web-ppt/fonts/subset`：`createHarfBuzzSubsetter(wasm)` 把宿主提供的 harfbuzzjs `harfbuzz-subset.wasm` 转成 core 的 `FontSubsetter`，包内不携带 wasm 与字体字节，输出确定性字节（同输入两次一致，变量字体钉默认轴）；默认入口新增 `exportFontFaces(usages)`，把替代字体命中的 fontsource 切片转成 data URI 的 `EmbeddedFont[]`（含 `unicode-range` 与等线西文实测 `size-adjust`），独立 SVG 在未安装该字体的机器上不再回退系统字体。
- 官网与查看器的导出入口显式开启；引擎不可用时降级整字体内联，不阻断导出。
- 实测（12.2KB 中文固件字体）：子集 2.5KB，单页导出 SVG 16.9KB → 3.9KB；子集开 / 关两次导出 PNG 光栅字节一致。

破坏性变更核对：无 API 撤除；`fonts` 选项缺省行为不变。

`@web-ppt/collab` 发布入口为 12.20KB gzip；排除 peer 的完整测试薄包为 14,333B gzip，两种口径分别核对。

Windows PowerPoint 真机验收继续延后，未记为通过。

## 0.8.0 - 2026-11-06

0.8.0 稳定版：`0.8.0-beta.3` 的全部内容转正到 `latest`，包括 Agent 命令工具面、本机 MCP server 与 Agent Skill（`@web-ppt/agent-mcp` 首个稳定版）、模板填充 `@web-ppt/edit-core/fill`、编辑器 WebMCP 与 Agent 配对评测工具。相对 0.6.0 的逐项变化见下方 `0.8.0-beta.1` 至 `0.8.0-beta.3` 条目。本版另含：

- 新增导入安全上限：`parse()` 在解压前检查 EOCD、中央目录、条目名称、声明大小与压缩比，解压时再核对实际输出；默认上限为 4096 个条目、单条目 128 MiB、总量 512 MiB、压缩比 1000，可通过 `zip` 选项逐项覆盖，`parseInWorker` 使用同一配置。核心解析、Worker、保存原包、OLE 与内嵌工作簿共用这套边界；重复名称、路径穿越、伪造大小和超限输入抛出 `ZipSafetyError`（`reason` 为稳定的 `zip-*` 代码），ZIP64 以 `zip64-unsupported` 明确拒绝。
- 修复保存产物的 OOXML 结构：图表数据编辑与图表设计把轴标题写到 `numFmt` 之后（schema 规定标题在数字格式之前）；非折线 / 散点图系列残留 `c:smooth`；生成式文字的字符与段落属性（`ln`、填充、字体、项目符号尺寸等）按 schema 顺序写入。
- 修复形状悬停超链接的保存：目标页删除后悬空引用未清理；给仅有悬停链接的形状新增点击链接时，`hlinkClick` 误写到 `hlinkHover` 之后（cNvPr 的 schema 顺序要求其在前）。

破坏性变更核对：无 API 撤除；超出默认 ZIP 上限或结构异常的输入改为抛出 `ZipSafetyError`，需要更大文件时通过 `zip` 选项放宽。

安装：无版本号安装即得 0.8.0，九包必须同版本；`@next` 标签留给 0.9 线。原计划随 0.8.0 交付的新建图表与图表细节渲染（桌面 002 / 003）顺延到 0.9.0。发布验证见 [0.8.0 发布记录](docs/releases/0.8.0.md)。

## 0.8.0-beta.3 - 2026-11-04

- 修复 `@web-ppt/agent-mcp` 初始化握手报告的 `serverInfo.version` 停在 `0.8.0-beta.1`：版本改为读取自身公开的包清单，与实际安装版本一致。

## 0.8.0-beta.2 - 2026-11-04

`@web-ppt/agent-mcp` 在本版握手时仍报告 `0.8.0-beta.1`，已在 `0.8.0-beta.3` 修复；SDK 编辑行为与 `0.8.0-beta.1` 一致。本版其余改动只涉及仓库测试与评测工具，见 [0.8.0 发布记录](docs/releases/0.8.0.md)。

## 0.8.0-beta.1 - 2026-11-04

九包需安装同一版本。`0.7.0` 的已实现能力一并纳入本次 beta；`@web-ppt/agent-mcp` 首版为本次 beta。

- 新增 `@web-ppt/edit-core/fill`：按结构化大纲选择模板版式，生成标题、章节、正文、双栏、图片及八种原生图表；生成副本可修复出血、字体、对比度和文字适配，完整检查后保存并规范化重开。输入保持不变，大纲 Schema 公开，跨进程产物字节确定。
- 修复备注增量保存缺少备注母版闭包导致独立读取器超时；仅作用显式改写或新建备注，保持未编辑来源字节、已有母版设计和完整撤销语义。
- 官网编辑器按需提供八个原生 WebMCP 工具，浏览器 Agent 可读取、检查、修改、撤销重做、渲染和下载当前文稿，复用现有历史、恢复与协同。切换或关闭文稿时注销并取消工具；不支持接口时不加载插件。
- 修复 Agent `SetLink` 命令误把超链接目标当作母版或版式目标而拒绝合法链接。
- 修复本机 MCP 保存和渲染的文件写入未完整纳入会话队列；关闭与后续操作等待交付结束，保存写入成功后才确认保存点。
- 新增 `@web-ppt/edit-core/agent` 命令工具面：全部公开命令由 TypeScript 生成 JSON Schema，支持单条 / 批量原子编辑、受影响页布局观察、单元素样式查询、撤销 / 重做、Node SVG / PNG 渲染及保存；独立按需入口不引入 MCP / 模型依赖。
- 新增 `@web-ppt/agent-mcp` 本机 stdio MCP server 与 Agent Skill：打开、describe、单元素查询、lint、SVG/PNG 渲染、原子编辑、撤销/重做、保存和关闭；会话串行、关闭取消、原子落盘且无网络请求。真实 Claude Code 与 Codex 固定任务产物已通过 LibreOffice 与 Quick Look。

## 0.6.0 - 2026-11-02

0.6.0 稳定版：`0.6.0-beta.1` 的全部内容转正到 `latest`，包括 Agent 结构化读出、布局检查与 Node 无 Office 渲染，矢量 PDF 正式入口，视频音轨与内嵌视频合成，以及 OLE DOCX / XLSX 深度编辑官网入口。相对 0.5.0 的逐项变化见下方 `0.6.0-beta.1` 条目。

安装：无版本号安装即得 0.6.0，八包必须同版本；`@next` 标签留给 0.7 线。

## 0.6.0-beta.1 - 2026-10-31

0.6.0 第一批与第二批全部七张票据收口：Agent Node 渲染、矢量 PDF 转正、视频音轨证据、内嵌视频合成、OLE 深度编辑官网入口。

- 新增 `@web-ppt/core/node` 按需入口（Agent 无 Office 渲染）：`renderSlideSvgInNode` / `renderSlidePngInNode` 在纯 Node 环境渲染 `.pptx` / `.ppt` 为原生 `<text>` SVG 或宿主光栅化 PNG；测字与光栅化全部注入（推荐 `@web-ppt/fonts/glyphs` 的 `withFontMeasurement`），缺注入抛稳定 reason（`node-measure-required` / `node-rasterizer-required`）不退回估算断行；跨进程确定性按资源字节寻址口径验证，与浏览器原生路径 148/152 页整页 SVG 指纹逐字节一致（差异页归因：公式测量源 / 艺术字字距放大）。
- 矢量 PDF 转为正式入口（去除实验性标记）：验收对照扩展到 MuPDF / poppler / CoreGraphics / PDFium 四个独立实现；文字提取（含中文与组合字符）对第三方文本引擎有效，文字渐变（Pattern colorspace）在 PDFium 下方向断言通过。透明文字渐变与渐变变换方言经裁决无输入语义来源（渲染层不产出该形态），覆盖检查器按稳定原因显式拒绝。
- 内嵌视频合成（`videoOverlay`，仍默认关闭）升级：组链经 `placeGroupChild` 折算、元素 rotate / flip / 裁剪 / 透明度 / CSS filter 与媒体间层叠在画布按 SVG 渲染一致重建；`playback.loop` 循环取模；跨页策略为元素随所属页呈现。可变帧率按时间戳取帧、60s 长视频内存有界（<60MB）、`video-overlay-frame-unavailable` 稳定复现样本（MSE 缺口媒体）均通过独立验收。
- 视频音轨（`audio`，已随 0.5.0-beta.6 发布）补齐验收证据：FFmpeg 独立测量的脉冲与画面标记同轴（偏差 ≤130ms 声明边界）、`AbortSignal` 取消与资源释放、循环音频跨页持续。
- OLE 嵌入文档官网面板补齐：嵌入 DOCX 的 run 级改字（保留相邻 run 格式）、嵌入 XLSX 的单元格样式（字体 / 填充 / 边框）与 sharedStrings 富文本入口，中英文文案与撤销语义齐全；`readEmbeddedPackage` 自 `@web-ppt/edit-core/ole` 公开导出供宿主提取嵌入文档；改写后的 DOCX / XLSX 经 LibreOffice 打开与重写往返验证（文字、颜色与 run 边界保留）。

## 0.5.0 - 2026-10-29

0.5.0 稳定版：`0.5.0-beta.7` 的全部内容转正到 `latest`，编辑线自此成为稳定能力——编辑文档模型与三层视图、模板/主题/母版/版式设计画布、图表数据与样式、批注、页面确保适合、SmartArt/OLE/墨迹内部编辑、高级渲染、PNG/SVG/批量 ZIP/可打印 HTML/图片 PDF 与实验性矢量 PDF/WebM 导出、原生 `.ppt` 生成保存、无来源富文本复制，以及 Agent `describe` 结构化读出与 `lint` 布局检查按需入口。相对 0.4.5 的逐项变化见下方 `0.5.0-beta.1` 至 `0.5.0-beta.7` 条目。

破坏性变更核对：无 API 撤除；0.5 线新增能力均为增量或按需入口，唯一语义变化是 `elementFrameToSlideMatrix` / `elementParentToSlideMatrix` 改为沿渲染链求值（仅非等比组合内非 90° 整数倍旋转等场景结果不同，见 beta.7 条目）。

安装：无版本号安装即得 0.5.0，八包必须同版本；`@next` 标签留给 0.6 线。

## 0.5.0-beta.7 - 2026-10-26

### 新增

- 新增按需 `@web-ppt/edit-core/lint` 七项布局检查与 `/lint/sampler` SVG 颜色采样协议：稳定元素定位、真实字体测量、显式资源错误、进度与取消，随包提供生成 Schema。
- 新增按需 `@web-ppt/edit-core/describe`：从当前 `EditDoc` 读出页面、设计来源、稳定元素 ID、页面外框和段落文字；支持完整 JSON 的字符 / token 预算及显式截断，随包发布由 TypeScript 类型生成的 JSON Schema。
- `presentationToVideo` 新增实验性 `videoOverlay`：导出时以 `<video>` 当前帧替代内嵌视频的海报帧，媒体起始时刻与音轨共用同一时间轴；默认关闭时产物不变。
- `savePpt` 原生写入首尾两色线性渐变（两端透明度分别保留）、十种预设虚线、五种默认尺寸箭头、图片四边矩形裁剪与形状名；图案填充、多色标或径向渐变、自定义虚线与非默认箭头尺寸仍以 `PptSaveError` 拒绝
- `@web-ppt/edit-core/ole` 新增 `setRun`（嵌入 DOCX 单个 run 改字，相邻格式保留）、`setCellStyle`（嵌入 XLSX 字体 / 填充 / 边框）与 `setCellRichText`（sharedStrings 富文本）；`OleParagraph` 新增 `runs` 与表格行列 `table`，`OleCell` 新增 `styleIndex`、`style` 与 `richText`
- 实验性矢量 PDF 支持 dashed / dotted / double / wavy 文字装饰线，以及文字描边（描边轨在填色轨之下，等效 `paint-order:stroke`）。

### 修复

- 编辑性能基准统一使用完整源码别名和同一个运行时，不再依赖尚未构建的 dist 或重复的会话 WeakMap；增加干净构建状态的真实回归。
- 组合同时带旋转与非等比缩放时不再拒绝解组：解组改按 `placeGroupChild` / `placeGroupFrame` 的渲染外框回填孩子 frame，旋转子元素的宽高按转角象限承接组缩放；非等比缩放下预设形状的渲染路径会固化为自由形状覆盖，保存写回 `custGeom`，箭头、圆角等依赖宽高比例的几何不再变形。只有需要改变旋转的框架对象（图表 / OLE 等）仍显式拒绝。
- 读取 `.ppt` 时线性渐变不再一律按竖向、前景色在上渲染：方向取自 fillAngle，首尾色按 fillAngle 的符号与 fillFocus 还原（与 LibreOffice 的 PowerPoint 兼容规则一致，焦点 40–60 为两侧对称渐变），终点透明度取自 fillBackOpacity；图片的 cropFrom* 裁剪与 wzName 形状名不再丢失。
- `presentationToVideo` 的 `videoOverlay`：内嵌视频加载失败或超时不再静默退回海报帧，改为经 `onWarning` 以稳定原因 `video-overlay-unavailable` 暴露（附页号与元素名），seek 超时或帧不可用报 `video-overlay-frame-unavailable`，导出均不中断；就绪条件改为首帧可画，避免只取到元数据时首帧停在海报上。未开启 `videoOverlay` 时产物不变。
- 修复 `.pptx` 媒体源解析只认经典 `a:audioFile` / `a:videoFile` 引用：PowerPoint 2010+ 内嵌 mp3 / mp4 等时把经典关系写成 `Target="NULL"` 外链、字节只挂在 `p14:media` 的 `r:embed` 上，此前 `MediaInfo.src` 为 `null`，player 模式不生成播放器、编辑生成保存会丢失媒体字节。现按经典引用 → `p14:media`（`r:link` 优先于 `r:embed`）逐个取第一个可解析目标：包内关系要求部件存在，外链关系要求是带 scheme 的 URL；正常文件的解析结果不变。
- 修正视频导出过期说明：`presentationToVideo` 已支持可选音轨；含内嵌媒体时 `mediaPosters: true` 在开启 `audio` / `videoOverlay` 时仍必需，拒绝信息与文档同步说明原因。
- 英语缩写中的弯撇号（`I’m`、`that’s`）不再按全角标点挤压半个 em，避免撇号与后一个字母重叠（#8）。中文句读的挤压规则不变。
- 对象动画「伸展」按 PowerPoint 子类型播放：水平展开（across）从中线向两侧长，自底部 / 顶部 / 左侧 / 右侧钉住对应边长出，不再一律从中心缩放并淡入；退场缩回同一条边。「挥舞」按 PowerPoint 的 `sin(2.5π·t)` 宽度（横向为高度）轨迹翻转并叠加淡入，中途会转到背面镜像，不再是一次 `rotateY`。
- 组合缩放只映射子元素外框：渲染时把 `chOff` / `chExt` 折算进子元素的位置、尺寸、路径与表格行列，不再对子树整体 `scale()`，描边、字号、内边距与效果半径保持物理尺寸（与 PowerPoint、LibreOffice 一致）。WPS 产出的归一化组合（子坐标空间不足 1px）不再出现千像素描边或逐字换行；普通缩放组合内的字号与描边也不再随组放大，非等比组合里的旋转子元素保持矩形。编辑器按同一份刚体外框工作：选择框、命中、框选、对齐 / 分布、吸附、裁剪、顶点与调节柄不再把非等比组合里的旋转子元素当成斜切的平行四边形；缩放与旋转在父组渲染坐标里计算后换算回模型，旋转跨过 45° 等边界时画面宽高保持不变（模型宽高随组缩放承接的轴向互换），粘贴进非等比组合同样按画面落位。`@web-ppt/core` 公开 `placeGroupChild`、`placeGroupFrame` 与 `unplaceGroupFrame`；`@web-ppt/edit-core` / `@web-ppt/editor` 公开 `renderedElement`、`renderedFrameToSlideMatrix`、`renderedContentToSlideMatrix`、`elementParentToRenderedParentMatrix`、`elementEditFrame`、`elementEditParentToSlideMatrix`、`slideToElementEditParentPoint` 与 `editFrameToModelFrame`（edit-core 另有 `groupEditChildrenToSlideMatrix`、`groupEditFrameToModelFrame`）；`elementFrameToSlideMatrix` 与 `elementParentToSlideMatrix` 改为沿渲染链求值，只在非等比组合内的非 90° 整数倍旋转、或此类组合嵌套时结果不同（#7）。
- `wedgeRectCallout` / `wedgeRoundRectCallout` 按 ECMA-376 guide 求值：尾巴从尾尖所在一侧的边伸出，圆角取 `adj3`；此前底座固定在下边，尾尖朝上时尾巴穿过整个框只剩一条细线（#7 附件）。
- 非占位符形状 `p:style` 的 `fontRef` 颜色压过 presentation `defaultTextStyle` 的方案色，形状自身 `lstStyle` 与 `rPr` 仍优先；PowerPoint 默认形状里的白字不再渲染成黑字。
- 背景 `bgRef` 按 ST_StyleMatrixColumnIndex 取主题样式：`1001` 起对应 `bgFillStyleLst` 第 1 项、`1`–`999` 对应 `fillStyleLst`；此前 `idx="1001"` 被夹到列表末项，最常见的白色背景被画成主题第三档渐变。
- run 的字体栈只在文字含复杂文种（阿拉伯文、希伯来文、泰文、天城文等）时才纳入 `a:cs` 字体；此前拉丁字体缺席时 `cs`（如 WPS 常写的 Arial Black）会接管拉丁字母，标题被撑宽断行。新增公开函数 `textRunFontStack` 供编辑投影共用。
- 只写 `asvg:svgBlip`、`a:blip` 上没有位图兼容副本的图片（WPS 插入的图标）按 SVG 部件渲染，不再显示为不支持的对象。
- 有封面且源可用的音频不再叠加灰色播放标识（封面本身就是喇叭图标）；`media: 'player'` 下音频不显示原生控件条，`Viewer` 点击封面播放 / 暂停，播放被拒绝时同样派发 `web-ppt-playback-error`。官网查看器改用 player 模式，放映中点击媒体不翻页。
- 等线缺席时西文改用合成字族：`local()` 引用系统 Arial 度量族，粗体 `size-adjust: 95.4%`、下划线 `74.6%`，只在页面出现等线时声明；`@web-ppt/fonts` 的替换路径对 Arimo 套用同一组参数。取代窄体回退与连续空格半字宽的处理；依据是 #8 附带的 PowerPoint 导出图逐词拟合，断行与填空线长度与 PowerPoint 一致。
- `Viewer` 执行动画时间线里的 `mediacall` 媒体调用（`playFrom` / `pause` / `stop` 等），`afterPrev` 等定时触发的音视频按时播放，切页或取消时暂停；`play()` 被浏览器拒绝时容器派发 `web-ppt-playback-error`。媒体调用步骤不再给图标留下强调动画的半透明终态（#7）。

## 0.5.0-beta.6 - 2026-10-10

### 新增

- `presentationToVideo` 新增可选音轨：`audio: true` 时解析 timing 树媒体节点（`p:audio` 的音量 / 静音 / 循环 / 触发批次），按页时间轴确定性混音后以 Opus 48kHz 编码进 WebM 双轨；视频文件的 AAC 音轨同样提取混入，无音轨或解码失败经 `onWarning` 以稳定原因跳过、不阻断导出。无音频媒体时仍为无声视频，默认关闭时产物与上一版逐字节一致。公开 `WebmWriter` 音频轨与 `mixAudioClips` 混音核；`MediaInfo` 扩展 `spid` 与 `playback` 播放语义。
- 实验性矢量 PDF 的文字渐变原生支持（Pattern colorspace）：任意轴线性渐变、同段多 run 各自分框（按字形墨迹范围）、下划线 / 删除线继承渐变。坐标口径经 MuPDF / poppler / CoreGraphics 三实现实测裁决；透明渐变因渲染层无输入语义暂按稳定原因回退。

### 改进

- CJK 标点挤压补全 PowerPoint 完整规则：连续标点对、行首起始标点与行尾句读无条件收半格；断行判定仍按全角，与 PowerPoint 断行基线一致。
- 网络字体到货后的重排补齐数学布局缓存失效：`invalidateTextMeasureCaches` 公开导出，`Viewer.refresh()` 完整覆盖字体环境变化。
- 文档体系新增功能设计标准、分层依赖规范与 `.pptx` / `.ppt` 规范地图；依赖方向由 `check-architecture-boundary` 在 build 与 verify 机械审计。

### 修复

- 修复矢量 PDF 跨页复用渐变 Pattern 时未在当前页注册资源导致的整段取色错误（单页导出不触发）。
- 修正 README 已知限制与能力矩阵的三处失真（EMF+ / OMML / 3D）及打开密码文件的能力描述。

## 0.5.0-beta.5 - 2026-09-10

### 新增

- 高级文本生成保存与跨文稿复制支持公式、艺术字及已声明的高级文字效果；经典图表支持多级类别与共享工作簿同步，保留历史、恢复、协同和原生保存闭环。
- 新增实验性 `@web-ppt/core/pdf/vector` 及独立 browser 适配入口：支持范围内的文字可搜索，图形保留矢量，特殊效果按对象回退为图片并返回位置说明。
  编辑器导出窗口通过 Cordis 文件 / 字体服务提供入口，缺字体可定位并加载本机字体后重试；取消、换稿和退出等待实际资源消费结束。此版本不代表 005 整项验收完成；复杂文字效果、更多 SVG 组合、其他 PDF 阅读器及长文稿成本仍待收口。
- 新增 `@web-ppt/fonts/glyphs` 可选字体 Provider 及 HarfBuzz、Worker、FontFace 适配：验证原始容器与嵌入限制，返回定位字形、轮廓和 UTF-16 原文簇；整形器和字体字节由宿主提供。
  产品编辑器由 Cordis 文稿服务检查、应用和释放字体，提供中英文缺字诊断与本机替换；原始字体模式避免主线程重复解压，替换和安装失败会归还旧字体预算。当前字体资源用于预览及图片 / SVG / 实验性矢量 PDF 导出，不写入 PPTX。
- 可选 `@web-ppt/collab/migration` 入口为扩展字段保留带原 stamp 的 `set/del` 操作证据；来源元素或页面删除后仍可恢复。
  与默认入口共用协同会话和回滚，旧检查点缺少证据时保持未知；共享图表可按原操作裁决矛盾字段和删除，后续原操作可补齐缺失证据。
- 编辑核心可原子执行已裁决的扩展迁移凭据，保留来源操作、删除赢家和冷恢复语义；拒绝不完整来源及父子字段冲突。
  可选协同入口在远端接收和延迟消息消费时重新裁决，保留更晚本地操作；默认入口拒绝凭据，原始版本不会替换为运输消息的时钟。
  恢复日志在提交前准备声明，旧字段按原地址和顺序重放；解析器乱序释放不会复活旧实例。
- 包体积核对改为默认入口及全部相对静态分块逐文件 gzip 后求和，修正旧表漏算共享分块的问题；peer 与动态入口仍另计。
- 官网编辑产品层通过同一 Cordis 应用管理文稿、打开、新建、恢复、文件、业务工具与页面状态；页面插件持有模式、导航、历史和视口，入口仅保留启动及重试。
  新打开取消旧模板和图片选择，退出先停止页面与 SDK 编辑输入，再等待已提交文件交付，最后释放文稿、监听、观察器和弹窗；重建后命令不重复。发布 SDK 保持无框架依赖。
- 图片插入、替换和背景接口支持 `options.signal`；取消会释放待选入口，并在读取、解码及提交边界阻止迟到修改，
  避免应用退出等待文件交付期间旧工具继续写入文稿。
- 共享图表入口迁移独立数据区域的旧局部编辑，保留旧撤销历史、协同时钟及迟到消息；支持加载前复制页及
  多旧所有者/新旧数据的相等或不同字段合并。删除整张原页及中间副本后，幸存副本仍可编辑、保存和冷恢复。
  可选协同入口让复制快照继承可证明的原 set/del 版本，保留副本远端更新后的撤销重做，并裁决已加载共享入口的迟到复制。
  缺失原版本或同版本矛盾的字段、无来源记录及日志的旧裸模型、身份冲突仍保留只读，完整范围见迁移记录。

### 验证与范围

- `@web-ppt/collab` 发布入口为 12.20KB gzip；包含相对静态分块。排除 peer 的完整测试薄包为 14,333B gzip，两种口径分别核对。
- 字体及 PDF 独立读取依赖固定版本并接入 CI / 发布环境；矢量 PDF 源码与产物契约纳入常规功能和一致性门禁。
- 保留 beta.4 的密码弹窗与 CI 稳定性修复。视频仍无音轨、内嵌视频合成和长尾格式扩展待后续；Windows PowerPoint 真机继续暂缓。
- 模块成果与下一步见[本轮交付说明](https://github.com/unStone/web-ppt/blob/master/docs/releases/0.5.0-beta.5.md)。

## 0.5.0-beta.4 - 2026-09-09

### 剩余功能收口

- 补齐四个产品入口的只读批注面板、PNG/SVG/ZIP 标记与打印正文；生成保存不再丢失批注，复制页独立分配批注部件和索引。
- 批注复制覆盖连续保存、撤销/重做、来源释放、外部补丁、恢复、最大索引及显式 Internal/未知 XML 扩展。
- 十页混合固件贯通七种原生现代布局、地图回退、经典数据、WAV/MP4、图片/立体和批注；新增包名产物契约及 0.8 功能完成度门禁。
- 新增按需图片效果和立体编辑，官网控件共用历史、恢复、协同与两条保存；双色调在 PNG/独立 SVG 中使用真实颜色。
- 官网与查看器遇到 ChartEx 自动按需启用原生解析，加载失败继续显示来源预览；SDK 默认行为不变。
- 新增可选画布读屏目录和 EditContext，真实 Chromium 覆盖预编辑、连续输入、撤销及加载失败回退。
- 修复经典图表系列标题与子节点顺序、零挤出重开及未加载扩展时双色调生成保存丢失。
- 补充混合内容保存旅程、公开 API 契约和迁移说明；Windows 真机按用户要求暂缓。

### 新增

- 新增 `@web-ppt/core/chart-ex` 与显式解析 hook：树状图、旭日、直方图/Pareto、箱线、瀑布和漏斗输出原生 Schema；
  地图、歧义数据与不支持的来源保留 Office fallback。主题、母版与保存后继续沿用文稿打开时的解析配置。
  SDK 默认入口不加载实现；官网按内容类型自动加载。其他类型真实 PPTX 和 Office 原生布局验收尚未完成。
- 官网增加中英文基础入口：三张页面输出静态英文镜像与双语 SEO，URL 优先于本机偏好和浏览器语言；
  原地切换保留文稿、选区和撤销历史，中文默认不下载英文词库。编辑页打开/保存/图片 ZIP、转换确认、
  模板选择、本机恢复、动态工具与无障碍文案均已接入；模板和恢复提示内可直接切换语言。
- 媒体按需入口支持 PCM WAV / MP4（含分片）、显式 HTTP(S) 外链、确定性音频图标和独立海报替换；
  editor / React / Vue 和官网媒体工具转发同一 API，默认入口不加载媒体校验或图标。
  官网支持选中媒体试听、失效外链提示与按需媒体日志恢复，外链仅在点击播放时访问；切换文稿和关闭工具释放播放器。
- 经典图表新增按需数据编辑入口，支持系列、类别和数值增删改；稀疏覆盖贯通历史、恢复与协同，保存同时同步
  图表缓存和内嵌工作簿。官网数据检查器动态加载，默认入口不携带图表编辑实现。
- 主题、母版、版式与内置模板现已组成同一条公开编辑链：主题经 `exec`，母版与版式经 `execDesign`
  精确传播到依赖页，页面直设继续优先；三套模板共用历史、恢复、字段级协同与保存协议。
- 新增独立按需模板入口：极光、刊页、夜幕三套确定性配方各自物化主题、母版、五种常用版式和可编辑标题页；
  官网、无框架 editor 与 React/Vue 只转发同一目录，默认入口不加载配方或预览数据。
- 编辑模型补齐字符、自动编号和图片项目符号；结构化来源值、富文本剪贴板、格式刷、表格文字、恢复、协同
  以及补丁/生成保存使用同一套项目符号语义。
- 新增预设形状切换、DrawingML 调节值和独立 `@web-ppt/editor/adjustments` 拖柄入口；187 个预设中
  120 个含句柄的定义由固定规范源生成，未使用时不进入 editor 主包。
- 高级字符格式新增 17 种精确下划线、双删除线、高亮、字距、大小写与基线上下标；`ClearFormat` 删除
  来源直设并保留文字、动态字段、公式和链接身份。
- 新增按需入口 `@web-ppt/core/image-zip`：以稳定原页码命名批量导出动画终态 PNG，支持隐藏页策略、
  1–8 路有界并发、确定性 ZIP 元数据与逐页进度；任一页失败会携带页码原子拒绝，不返回半成品。
  它复用单页 data URI + `foreignObject` 光栅化与 `SecurityError` 原生文本回退，不引入第二套渲染器。
- 编辑模型、无框架 editor 与 React/Vue 类型入口补齐对象等距分布、替代文字、节管理和页面尺寸；四组能力
  贯通来源恢复、历史/恢复、字段级协同及保留型/生成式保存，页面尺寸采用不重排元素的“最大化”语义。
- 无框架 editor 新增仅触屏启用的细描边命中容差、双指缩放/平移和 500ms 长按上下文请求；导航结果经
  adapter 与 React/Vue 公开 seam 交给宿主，不写模型、历史、恢复日志或保存内容，查看模式保留页面滚动。
- `EditorSession.toPresentation()` 公开当前编辑态只读投影，让官网可直接批量导出图片 ZIP，同时保持脏状态
  与保存点不变；资源生命周期仍由会话统一拥有。

### 改进

- `@web-ppt/collab` 发布入口为 11.76KB gzip；契约测试使用的完整薄包在排除 peer 后为 14,288B gzip。

### 修复

- 官网打开加密 `.pptx` / `.ppt` 时弹出密码对话框：错误密码可原地重试，正确后继续查看；core 暴露可识别的 `PasswordRequiredError`，避免界面依赖错误文案判断。
- 官网内联 CSS 后仅删除无引用产物，并等 Vite 生成预加载清单后再检查，避免共享样式缺失导致动态编辑模块打不开。
- 无封面媒体新增海报后可保存；兼容分支媒体继续保留整壳限制。生成保存不再重放旧海报关系。
- 公开 Patch 事件补齐图片资源闭包，修复接收端撤销回收后无法重做；提交及历史双向闭包超限在提交前原子拒绝，
  合并历史超限则保留独立撤销单元。
  无 OOXML 所属页的新建对象可恢复，仍被无来源海报引用的资源不可被远端删除。
- MC 兼容内容按声明命名空间与实际能力选择；真实 ChartEx 漏斗回退图恢复显示，编辑以完整兼容外壳为身份。
  移动、复制、层级、撤销与两条保存同步保留所有表示及原始数据；编辑会话保留兼容来源，原包释放后仍可生成保存，缺失或冲突的源依赖明确报错。
- 复制、外部补丁回放和恢复分配对象 ID 时计入未显示的兼容分支，避免新增形状撞 ID；OPC 写回不再因
  Node Buffer 的切片共享内存而污染调用方输入。
- 0.7 集成验收打通“模板 → 主题 → 母版 → 版式 → 普通页面 → 保存重开”，并修复普通页面事务可绕过
  设计画布权限的问题；普通页面权限隔离现由唯一提交入口统一执行。
- LibreOffice 与 Windows PowerPoint 改为消费同一份 11 件 Office 清单；清单、产物字节和 PowerPoint
  报告均绑定当前提交，避免两套验收范围悄然分叉。
- 0.6 跨能力新建旅程打通表格、项目符号、预设形状、高级字符、等距分布、替代文字、节、页面尺寸、
  触屏与批量导出；恢复后分别走补丁和生成保存，再由 Chrome 与 LibreOffice 重开验证。
- 生成保存现在保留动态页码字段与替代文字；此前这些能力单独测试可用，但从空白文稿混合编辑后会拒绝
  动态字段或丢失 `cNvPr@title/@descr`。

## 0.5.0-beta.3 - 2026-08-31

### 新增

- `@web-ppt/edit-core` 新增稳定表格网格：任意位置插删行列、行高列宽、合并拆分与直接单元格格式都按
  稳定行列身份寻址，并通过公开 `queryTableGrid` 与纯数据命令进入历史、恢复和保存链路。
- 表格 tombstone 与完整合并真值让删除只改变可见投影；被合并覆盖的文字和格式休眠而不销毁，拆分、撤销及
  保存重开后仍恢复同一逻辑格。`@web-ppt/collab` 同步覆盖并发插删、合并和“至少保留一行一列”的确定性收敛；
  发布入口为 11.76KB gzip；契约测试使用的完整薄包在排除 peer 后为 14,288B gzip，两种口径不混用。

### 改进

- 发布前一致性门禁统一核对版本、许可证、链接、断言数、快照数、包体积和发布包清单，并把 0.6 后续能力拆为
  可独立验收的 Wayfinder 票据。

## 0.5.0-beta.2 - 2026-08-30

### 新增

- 无原包文档现在可确定性生成完整 PPTX；`.ppt` 编辑后可明确另存为 `.pptx`，官网同时贯通空白新建、
  真实版式加页、保存下载与本机恢复。
- 编辑模型与无框架 DOM 层新增组合/解组、九级文本列表升降级、附录 B 快捷键、上下文工具栏、
  顶点编辑扩展和表格样式应用/写回。
- 新增可选的 `@web-ppt/collab`：字段级 LWW、分数序与确定性页序重物化把 `Editor` 补丁流接到
  可插拔 provider，支持离线幂等回放、remove-wins、远端历史 rebase 和 BroadcastChannel 双标签页。
  OOXML 元素身份由 provider 分配的副本 slot 精确分区；协同包不进入单机 `editor` 入口。
  发布入口为 10.70KB gzip；契约测试使用的完整薄包在排除 peer 后为 13,023B gzip，两种口径不混用。

### 改进

- 官网延后加载编辑引擎，样本在构建期预渲染并内联关键 CSS，同时补齐 WCAG 对比度与稳定 chunk 命名。
- 浏览器性能契约将功能失败与预算超标分离，并在检测到并行负载时只允许一次全新 Chrome 重测。

## 0.5.0-beta.1 - 2026-08-27

### 新增

- `@web-ppt/edit-core`、`@web-ppt/editor` 与框架适配层新增元素动画编辑闭环：稳定
  `SlideId` / `ElementId` 时间线支持来源恢复、显式清空、撤销恢复、删除/复制页联动，以及
  view/edit 共用的无副作用即时预览。首个安全目录覆盖入场/退场的 appear、fade、fly、wipe、zoom、
  dissolve，强调 spin/grow 和 2–256 顶点运动路径；复杂 MCE、build、扩展或条件时间树会标记
  `sourceReadonly`，只有调用方明确整条替换才写回；公开 `MAX_ANIMATION_STEPS=128`，保证允许写入的
  最重时间线仍能在有界解析预算内完整回读。
- 元素动画保存按 OOXML 官方 preset/filter 重建规范 `p:tnLst`，保留 timing 根属性、`bldLst`、
  `extLst` 与无关 MCE，并精确回读 trigger、delay、duration、方向和路径。真实 Chrome 实测 60 元素
  启动、200 页批量提交、单页反馈 p95 为 0.8/3.5/0.4ms；确定性 5 页固件及 LibreOffice 打开验证通过。

- `@web-ppt/editor` 新增显式启用的纯浏览器自动保存：完整源字节 SHA-256 把同内容输入绑定到同一日志，
  IndexedDB 以串行批次原子追加恢复帧，并按分块数、总估算字节、记录数和保留期压缩清理。`openEditor`
  在解析和挂载前完成 restore/discard/cancel 决策，clean 尾帧不提示；adapter 与 React/Vue 共用
  `recovering + onRecovery` seam；原子代际占位拒绝旧页面在 discard 后复活日志。真实 Chrome 中 50MB
  指纹为 42.2ms，1,000 帧写入/关闭重开恢复为 131.5/14.9ms，压缩后 10 个分块，同步提交增量 0.000ms。

- `@web-ppt/edit-core` 新增版本化 `RecoveryFrame`、`Editor.subscribeRecovery()` 与
  `restoreRecoveryFrames()`：事务、撤销/重做、非历史写入、选区、保存点、图片资源和身份水位都能按
  严格序号写成纯 JSON。会话图片 URL 在 patch 中先变成保留 token，资源闭包缺失会原子拒绝；回放先在
  写时复制模型上完整验真，并拒绝身份水位倒退，坏尾帧不会污染目标；恢复保留选区与脏状态，
  但不伪造旧历史。未订阅时普通编辑零日志深拷贝。210 页 / 50MB 基准中，1,000 帧为 316.3KB，
  JSON 往返 1.6ms、回放 269.9ms；`@web-ppt/editor.openEditor()` 可在挂载前透传同一日志。

- `renderSlideToSvg` 新增 `RenderOptions.idPrefix`。指定后，同一页与同一前缀会生成
  逐字节相同的 SVG，供编辑器增量更新和确定性比较使用；省略时仍维持全局唯一 id，
  主视图与缩略图同时挂载不会发生 defs 冲突。
- 新增 `renderElementToSvg(element, options) → { markup, defs }`。编辑器可用每元素唯一的
  稳定 `idPrefix` 只重渲脏元素，并在同一次 DOM 更新中替换它自己的节点与 defs；
  整页与元素入口复用同一分发和两条文本路径，不存在第二套近似渲染器。
- 新增无 DOM 的 `renderTextBodyToHtml(text, width, height, options)`。屏幕预览和后续
  contenteditable 覆盖层共用同一份段落、run、CJK 标点、分栏与 autofit 排版；默认输出
  可反解的编辑标记，并隔离危险链接协议，原生 SVG 文本导出路径保持独立。
- 新增纯函数 `layoutText(text, width, height, options)`。它与原生 `<text>` 输出共用断行、
  CJK 挤压、分栏、行距及 autofit，并公开段落/run 身份、UTF-16 字符区间与光标停靠点，
  供 Safari engine 模式命中选区；竖排返回仿射变换，公式保持原子，测量器可注入。
- `renderTextBodyToHtml` 新增 `{ layout: 'engine' }`：直接把 `layoutText()` 的视觉行与源 UTF-16
  半开区间序列化为绝对定位、禁止二次断行的可编辑 HTML。`@web-ppt/editor` 的 `textMode: 'svg'`
  以及 `auto` Safari 降级现在让静态 SVG 与 `contenteditable` 共用这组行盒；硬换行、空 run/段、
  项目符号、RTL、竖排、分栏、公式和裸 autofit 在进入、输入、提交与退出时保持同一布局。真实
  Chrome 的 2,000 字符完整上屏多轮 p95 为 8.3–17.8ms、行盒最大偏差 0.009px；editor 入口为
  27.46KB gzip。
- `parse` 新增完全可选的 `edit` / `keepPackage`：前者保留页与元素的 OOXML 回写锚点、
  占位符身份，后者通过 `Presentation.package` 保留原始 ZIP 与解压 part。默认解析的
  对象形状和资源生命周期不变；`dispose()` 会同时释放保留的原包。
- `.pptx` 与 `.ppt` 的编辑解析会额外保留预设形状的 `preset + adj` 语义（OOXML 含
  版式/母版继承），并新增纯函数 `resolveGeomPath`；编辑投影改变宽高后可重新求值路径，
  不再复用解析期烘焙的几何。
- 新增无 DOM、无框架的 `@web-ppt/edit-core`：把解析结果转换为带稳定身份与分数 z 序的
  扁平 `EditDoc`，以 `src` / `ovr` 分离源值和用户改动，并通过 `toSlide` 投影回现有
  渲染 Schema。元素、组祖先和页面缓存按修改路径精确失效；图表、SmartArt、OLE、
  墨迹与媒体只开放框架级变换，内部派生节点不可误编辑。
- `@web-ppt/edit-core` 新增无 DOM 的 `Editor`、可 JSON 序列化的 `SetXfrm` 与双向 patch。
  事务失败整体回滚；撤销/重做恢复选区，同路径改动按 500ms 分组，远端 origin 不进入本地历史，
  默认保留 200 组 / 8MB。固定种子 200 条命令通过撤销、重做与 JSON 回放全等，500 条非法命令
  不污染文档；210 页实测 200 组撤销/重做含脏页重渲均约 0.5ms/次，历史约 64KB。
- 新增按需入口 `@web-ppt/edit-core/xml`：无 DOM 的保留型 XML 树支持 UTF-8 / UTF-16
  字节回环、限定名与 namespace URI 查询、属性最小改写和 OOXML sequence 有序插入；声明、
  注释、PI、前缀、属性顺序、自闭合形态及 `AlternateContent` 不被重建。默认编辑模型入口为
  8.28KB gzip，保存期 XML 入口独立为 7.14KB gzip。
- 新增按需入口 `@web-ppt/edit-core/opc`：无修改保存复用原始字节；脏 part 定点重压，净条目的
  本地头、extra field 与压缩流逐字直通。新增/删除 part、重复保存和确定性输出均有契约；zip64、
  数据描述符、存档注释、加密条目、未知压缩与多磁盘格式会给出原因并整包重压。入口为 4.27KB gzip，
  210 页 / 50.6MB 修改并序列化 3 页后的实测保存为 84.0ms；保存结果可随文档或独立释放。
- 新增 M0 自动门禁：29 份固件（含吸附、加密 OOXML、RC4 `.ppt` 与 hardcases）的只读链路和
  编辑投影分别在独立进程渲染，两条文本路径共 232 对原始 SVG 指纹必须完全一致；
  210 页基准同时强制检查默认路径零编辑状态、编辑常驻内存增量、文本行盒与提交重渲预算。
- `@web-ppt/editor` 在编辑模式直接消费浏览器 SVG 命中：组默认选外层，双击 / Escape
  逐层进退，Alt+点击按 `elementsFromPoint` z 序循环；选择只更新交互层，多视图各自拥有监听器。
- `@web-ppt/editor` 公开元素本地 / 幻灯片 / 屏幕坐标变换，并为普通、旋转翻转和嵌套组元素绘制
  OBB、8 个缩放柄与旋转柄。手柄尺寸不随 zoom 变化；真实 Chrome 三档缩放的最大矩阵偏差为
  0.000px，9 个手柄的位置与尺寸最大偏差同为 0.000px，60 元素页完整选择框上屏 p95 为 0.100ms。
- `@web-ppt/editor` 支持主指针拖动单选与多选：3px 阈值后以 pointer capture 和 rAF 合并幽灵帧，
  松手只提交一个可撤销 `SetXfrm` 事务；嵌套旋转翻转组按各自父空间换算。取消、丢失捕获、切页、
  view 模式和销毁均不写模型。真实 Chrome 嵌套幽灵偏差 0.000px，60 元素拖动帧 p95 0.100ms。
- `@web-ppt/editor` 绑定 8 个恒屏幕尺寸缩放柄，支持单选/多选、旋转翻转与嵌套组、Shift 等比、
  Alt 中心缩放及过锚翻面；移动与缩放共用可回收的 pointer capture/rAF 状态机，松手一次提交并可
  精确保存。真实 Chrome 三档 zoom 的手柄/锚点最大偏差 0.009px，缩放帧 p95 0.100ms；60 个
  45° 元素的近奇异多选缩放 p95 0.600ms。
- `@web-ppt/editor` 绑定旋转柄：单选按元素父空间处理自身翻转与多层旋转/翻转组，多选围绕共同 AABB
  中心同步旋转；角度跨 ±180° 连续累计，Shift 可动态吸附 15°，松手以一个事务精确保存。真实 Chrome
  三档 zoom 的嵌套/多选幽灵最大偏差为 0.000/0.009px，60 元素旋转帧 p95 0.300ms，可信 pointer
  capture 与撤销门禁通过。
- `@web-ppt/editor` 的移动手势新增屏幕 6px 吸附：画布中线/边缘、显式页边距、同组兄弟边缘/中线与
  横纵等距按稳定优先级逐轴裁决；`Ctrl` 可动态关闭，视图也可用 `snapping` / `setSnapping()` 全局切换。
  对齐线和双向等距箭头只进入 interaction SVG，取消零提交。真实 Chrome 三档 zoom、缩放组和等距线
  最大偏差均为 0.000px，60 元素吸附帧 p95 0.200ms，可信 pointer capture 与撤销门禁通过；editor
  发布入口实测为 15.87KB gzip。

## 0.4.5

### 修复

- **`@web-ppt/viewer-core` 与 `@web-ppt/fonts` 的 npm 页面在 0.4.4 里仍是中文**。
  包内容是对的（tarball 里躺着英文版），错的是 npm 用来渲染页面的那份元数据。

  原因是 npm 认哪个文件当 README 并不看「是不是叫 README.md」：
  `@npmcli/package-json` 用 `{README,README.*}` 去 glob 再取第一个像 markdown
  的命中，而 0.4.4 引入的 `README.zh-CN.md` 同样匹配 `README.*`，实测还排在
  `README.md` 前面。`files` 只挡住了 tarball，挡不住元数据。

  本地化 README 改用连字符（`README-zh-CN.md`），并在 `sync-package-docs.mjs`
  里加了守卫：包目录里出现 `README.*` 旁支就直接让发布失败。

## 0.4.4

本版没有代码改动，只动文档——但 npm 上看到的东西全变了，所以值得单独发一版。

### 变更

- **npm 页面改英文**。三个包的 README 与 `description` 之前全是中文，
  而 npm 的读者以国际开发者为主，等于最有说服力的能力矩阵对他们不存在。
  现在 `@web-ppt/core` 的 npm 页取仓库的 `README.en.md`，另两个包各自
  维护英文版，中文移到同目录的 `README.zh-CN.md`，两边顶部互链。

  GitHub 首页仍是中文，两个入口各自面向自己的人群。

- **README 首屏补了演示 GIF 与定位段**。GIF 由 `npm run demo-gif` 录制，
  录的是仓库自己生成的 `fixtures/showcase.pptx`，引擎改了重跑即可，
  不是一次性的手工录屏。

## 0.4.3

### 变更

- **静态画面改回动画终态**，撤销 0.4.1 里改成初始态的那次调整。

  对齐 PowerPoint 的模型：普通视图与缩略图看到的是「这一页演完的样子」，
  按 F5 进入演示才从第一步开始建。所以**进全屏时画面跳一次是预期行为**，
  不是 bug —— 0.4.1 当时是把这个跳变当成缺陷去消除的，方向错了。

  「不能简单摊开全画」这条不变：一页里入场与退场的元素属于不同时刻，
  全画出来等于把几帧叠在一起。全员退场的收尾页终态是空白，那种情况仍然
  退回全部可见。

## 0.4.2

### 修复

- **动画目标是「组」时，整组藏不住**。`visibility` 和 `display:none` 不一样：
  它虽然继承，但后代显式写 `visible` 会把祖先的 `hidden` 顶掉。查看器原本给
  隐藏集之外的每个元素都写死 `visible`，于是组藏了、组里每个形状却各自写着
  `visible`，整组照常显示——看着就像「预览显示的还是动画终态」。

  现在不在隐藏集里就清空这条声明，让继承自然生效。之前只在动画目标为叶子形状
  的样本上验过，那种结构没有子元素，所以一直没暴露。

## 0.4.1

全是中文排版的修正。四处都由同一份小学课件暴露出来，每一处都拿 PowerPoint
自己写进文件的 `spAutoFit` 框高做的判据 —— 那个高度是它按实际行数算完存下来的，
等于文件自己作证该排几行。

### 修复

- **CJK 标点挤压**。汉字和全角标点都占一整格，但标点的墨迹只占半格
  （`，` `。` 的墨在左半格，`（` `《` 在右半格）。一行放不下时 PowerPoint 会把
  这些空半格挤掉，我们没做，于是多断出一行。规则取「放不下才挤」：放得下时
  保持全角。两条渲染路径算同一笔账——原生 `<text>` 用逐字符 `dx`，
  HTML 用负边距，都与字体无关，不依赖字体是否提供 `halt` 半角替换字形。

  顺带一句：这类问题**换字体救不了**。所有中文字体的方格一样大，黑体、
  PingFang、思源黑体量出来完全相同
- **量不到字时的中文估宽**。回退估算原本把每个字符都当 0.55em，中文因此窄掉
  将近一半。Node / jsdom 里恒走这条路，于是**自动缩放对中文一直缩不够**——
  autofit 固件实测旧值排出来 204px、框只有 140px，仍然溢出；按全角整格算
  之后是 146px
- **百分比行距的基准**。`lnSpc/spcPct` 是「单倍行距」的百分比，而单倍行距是
  **字体的行高**（≈1.2em），不是字号。把 150% 直接当 CSS `line-height:1.5` 用，
  每行矮两成。中文文档里 1.5 倍行距是标配，影响面不小；行距偏紧还会连累
  自动缩放与居中 / 底对齐文本的位置
- **静态画面改取动画初始态**（原本取终态）。缩略图、主视图、进演示模式后的
  第一帧现在是同一个画面，不再「先把这页演完、再从头演一遍」。
  「不能全部画出来」的理由不变：一页里入场与退场的元素属于不同时刻，摊开画
  等于把几帧叠在一起。例外从「全员退场的收尾页」换成「整页都带入场动画的
  封面页」——那种情况初始态一片空白，退回全部可见

### 其它

- 测试：1848 → **1873 项断言**，快照 160 → 162 个。`sample-autofit.pptx` 补一页
  把百分比行距与绝对行距放在一起对照——之前 17 个固件里没有一个用过
  `spcPct`，这条路径从没被走过
- `@web-ppt/viewer-core` 与 `@web-ppt/fonts` 本版无改动，跟随版本号对齐

## 0.4.0

本版围绕**字体**：嵌入字体此前从来没有真正生效过，替换字体则完全没有。
顺带修掉一个让静态画面把动画的几帧叠在一起的问题。

### 新增

- **嵌入字体真的能用了**。PowerPoint 的 `ppt/fonts/*.fntdata` 不是裸 TTF，是 EOT 容器，
  而且实测**全部**开着 MTX 压缩（POI 语料 6/6、ORCID 样本 10/10）。此前把这段字节
  原样当 `font/ttf` 塞进 `@font-face`，浏览器一个都不认，只在控制台留一行
  `invalid sfntVersion`。现在 core 自己剥容器（含异或混淆），MTX 解压走
  `setFontDecoder()` 注入——官网接的是 [`mtx-decompressor`](https://www.npmjs.com/package/mtx-decompressor) 的 `eotToTtf`，
  core 本身仍然只依赖 fflate。解不出来就跳过这个字体，不再塞浏览器注定拒绝的字节
- **`collectFonts(slides)`**：统计若干页用到哪些字体、每个字体要渲染哪些字。
  纯函数、只依赖 `types.ts`，`.ppt` 链路同样适用，Worker 里能跑
- **新包 [`@web-ppt/fonts`](packages/fonts)**（gzip 2.8KB，**包里零字节字体**）：
  文件没带字体、本机也没装时的兜底。拉丁换**度量兼容**的免费字体
  （Calibri→Carlito、Arial→Arimo 等，前进宽度逐字相等，断行与 PowerPoint 对齐），
  中文换思源系 / 霞鹜文楷。切片指向钉死版本的 fontsource，按 `unicode-range` 只下用到的那几片
- **`Viewer.refresh()`**：重渲当前页而不动页码与动画进度。网络字体到货后必须重渲——
  排版是同步的、加载是异步的，首帧一定是按回退字体断的行

### 修复

- **静态渲染取动画终态，而不是「全部可见」**。一页里入场与退场的元素属于不同时刻，
  全画出来等于把几帧叠在一起：ORCID 那份样本的第 7 页三段文字本该逐条替换，
  叠起来一个字都读不出。终态会清空整页时（全员退场的收尾页）退回全部可见
- **run 没写 `a:latin` 时落到主题的 minorFont**。ECMA-376 的继承链最后一站就是
  `fontScheme/minorFont`，此前直接当「没有字体」，渲染掉到 CSS 通用回退上，
  字宽与 PowerPoint 对不齐。真实文件大多在母版 txStyles 里写了 `+mn-lt` 所以少见，
  但这是「断行对不齐」的一个隐藏来源
- 字体栈去重：主题的 ea 字体常常正好是回退列表里的 `PingFang SC`，之前会拼出重复项

### 其它

- 测试：1689 → **1848 项断言**，快照 158 → 160 个；新增 `sample-embedfont.pptx`
  覆盖嵌入字体的四种容器形态（未压缩 EOT / 未压缩+异或 / MTX 压缩 / 裸 TTF）
- `@web-ppt/core` gzip 84KB 不变；`@web-ppt/viewer-core` 6.8KB → 7.4KB
- 两个既有包的 peer 依赖同步升到 `^0.4.0`

## 0.3.0

本版把 ECMA-376 的几处主要缺口补齐，并首次拿 **Apache POI 的 242 个公开测试文件**跑批验证：
排除 22 个故意损坏的模糊测试样本后，真实文件成功率 **210/220 = 95.5%**。

### 新增

- **预设几何补齐到规范全集**：163 → **187 个**。此前缺的 24 个走的是
  `PRESETS[name] ?? PRESETS.rect`，会**静默画成矩形**，不报错也不进 `unsupported`——
  `accentCallout*` 这类常见形状出现即无声画错
- **运动路径动画**：`p:animMotion@path` 此前从未被读取，`presetClass="path"` 一律退化成淡入。
  现按弧长等距重采样成位移点，播放层走 linear 缓动（PowerPoint 的路径动画是匀速）
- **切换效果 21 → 41 种**：补上 PowerPoint 2010+ 的全部 19 种 p14 扩展，以及 p159 的
  **morph**——按形状 id 在前后两页之间配对做几何补间，不是淡入淡出
- **数学公式 OMML 真排版**：此前只把 `m:t` 拼成一行文字（分式变成 `a+b/2c`）。
  现做完整箱模型排版，覆盖分式 / 根式 / 上下标 / 大算符 / 定界符 / 矩阵 / 重音 / 极限等 12 类结构
- **加密文档**：
  - `.pptx` 标准加密（AES-ECB）与敏捷加密（AES-CBC 分段）
  - `.ppt` 老式 RC4 CryptoAPI（40 / 56 / 128 位）
  - 用法 `parse(input, { password })`；密码错误抛 `WrongPasswordError`，与「文件损坏」区分开
- **PICT（Apple QuickDraw）解码器**：Mac 版 PowerPoint 存的 OLE 预览与图片此前只能是裂图
- **SmartArt 无缓存 drawing part 时自行排布**：python-pptx / Google Slides 导出的文件
  常常只写数据与版式定义，此前只能得到灰色占位框。现支持线性 / 循环 / 金字塔 / 层级 /
  蛇形 / 辐射六种布局族

### 修复

- `borderCallout2` 的引线是三点**开放**子路径，会被 `fill` 补成实心楔形——引线画成了黑三角
- 后台标签页的 `document.timeline` 是暂停的，`Animation.finished` 永不 resolve，
  切换的收尾逻辑（移除旧图层）就永远不执行，配合自动换片会让图层持续堆积
- OLE 预览优先读 `p:oleObj` 内嵌的 `p:pic`（Office 2010+ 的主要写法），旧式 VML 快照作为后备

### 其它

- `@web-ppt/core` gzip 68KB → 84KB（新增的解码器与公式排版；加密与 PICT 走 hook 注入，可 tree-shake）
- 测试：1298 → **1689 项断言**，快照 142 → 158 个
- `@web-ppt/viewer-core` 的 peer 依赖同步升到 `^0.3.0`

## 0.2.0 及更早

见 [提交历史](https://github.com/unStone/web-ppt/commits/master)。
