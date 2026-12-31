# 能力盘点与演进路线

> 更新日期 2027-01-01。`1.0.0` / `1.0.1` / `1.1.0` 已正式发布至 npm `latest`；九个包当前统一至 `1.1.1`（复用 `1.1.0` 冻结线并严格向后兼容 `1.0.0` 基线）。单票以 wayfinder 的 status 和 Resolution 为准。查看[兼容与迁移](api/api-stability.md)、[功能边界](api/expanded-capabilities.md)和[1.1.1 发布说明](releases/1.1.1.md)。

盘点当前的真实完成度，列全「读 / 写 / 交付」三条线的能力和缺口，给出到 1.0 的版本路径。缺口来自三处：现有开放票据、与 [HeyPuter presentation](https://github.com/HeyPuter/everything/tree/007af35ff7e31684d29030c0056c9d5a238dfc62/src/presentation)（2026-11-02 版本）的逐模块对比、上游 [office-kit/pptx](https://github.com/office-kit/pptx/tree/18b7e75cfa7fd1c6e9891ce1285a76c7889b644b) 0.28.0 的能力核对。
范围与词汇沿用 [编辑能力技术方案](design/editing-design.md) 与 [CONTEXT.md](../CONTEXT.md)。

判断做不做只用两条：**对使用者有没有成本**（运行时、体积、复杂度落不落到用户头上）、**有没有解法**。
工作量不是理由；能做成按需入口 / 可 tree-shake 的等于零成本。

---

## 1. 当前完成度

### 1.1 现状

| 线 | 状态 |
|---|---|
| 发布 | `1.0.0` / `1.0.1` / `1.1.0` 已发布至 npm `latest`；当前推进 `1.1.1` 补丁正式版发布（[1.1.1 说明](releases/1.1.1.md)）。历史记录见 [0.9](releases/0.9.0.md)、[1.0.0](releases/1.0.0.md)、[1.0.1](releases/1.0.1.md)、[1.1.0](releases/1.1.0.md) |
| 读：解析与渲染 | `.pptx` / `.ppt` / EMF / WMF / EMF+ / PICT 收敛到统一 Schema；187 个预设几何（含公式化 `textRect`）、多路径 `custGeom`、偏心径向渐变、形状渐变描边、图片色键透明 `clrChange`、纯 JS 基线 TIFF 软解码、三维相机投影与 `lightRig/rot` 曲面斜角高光、制表符 `tabLst` 与 `spcFirstLastPara`、15 种艺术字变形、OMML、ChartEx 与地图、加密文件、嵌入字体读取均已完成 |
| 写：编辑与保存 | 编辑主线（M0–M7）、七类扩展（图表深度编辑、批注、页面适配、SmartArt / OLE / 墨迹内部编辑、高级渲染、PDF / WebM、原生 `.ppt`、无来源复制）与内容流转（高级文本、多级类别、共享工作簿、字体 Provider、矢量 PDF、视频音轨与内嵌视频合成、旧 PPT 外观写入、OLE 深度编辑）已完成 |
| Agent 接口 | [研发地图](wayfinder/ppt-agent-interface/map.md) 001–008 全部完成：describe、lint、Node 渲染、命令工具面、MCP 与 Skill、WebMCP、模板填充与任务评测 |
| 桌面能力补齐 | [桌面地图](wayfinder/ppt-desktop-parity/map.md) 001、004–013 已关闭，002 / 003 SDK 与门禁已交付（补齐官网产品 UI）；014–020 不绑定 1.0 冻结，产品层能力按需推进 |
| 外部缺陷 | #7 组合缩放与 #8 英文撇号已于 2026-10-29 修复并关闭 |

### 1.2 验证状态

门禁关系与测试套件见[测试规范](engineering/testing.md)。断言数、快照数、指纹数和包体积由 `npm run verify` 按测试与构建产物核对，入口文档不另维护一套总数。
Windows PowerPoint 真机继续按用户要求暂缓；独立读取器通过不等于 Windows 验收通过。OOXML 结构与语义校验门禁已由[桌面 005](wayfinder/ppt-desktop-parity/tickets/005-ooxml-validation-gate.md)补齐（`npm run test:ooxml`）。

### 1.3 里程碑

| M | 内容 | 状态 |
|---|---|---|
| M0 | 地基：core 加法 + `EditDoc` + 投影渲染 | ✅ 全固件编辑等价指纹逐字节一致 |
| M1 | 保存链路：保留型 XML + zip 直通 + 补丁引擎 | ⚠️ 自动证明全绿，**PowerPoint 真机验收缺席** |
| M2 | 选择与变换：三层视图、命中、手柄、吸附、层级、对齐、剪贴板、历史 | ✅ |
| M3 | 文本编辑：覆盖层、IME、扁平模型、段落/run 属性、autofit、Safari engine 行盒 | ✅ |
| M4 | 内容能力：插入形状/图片/表格、填充描边效果、裁剪、超链接、页管理、备注 | ✅ |
| M5 | 打磨：格式刷、查找替换、选择窗格、锁定、崩溃恢复、切换效果 | ✅ |
| M6 | 扩展：动画、顶点、表样式、协同适配包 | ✅ 四项全部独立验收 |
| M7 | 设计：主题、母版、版式、三套按需模板与统一交付旅程 | ✅ Chrome + 11 件 Office 清单 |
| 扩展 | 图表/批注/页面适配/内部对象编辑、高级渲染、直接导出与旧 PPT | ✅ 七类能力完成；支持边界见能力矩阵 |
| M8 | Agent 读写接口 | ✅ 001–008 全部完成 |
| M9 | 桌面能力补齐：新建图表 / SmartArt、SmartArt 引擎、动画库、公式、放映、导出、导入安全与 OOXML 门禁 | 接近完成（001、004–013 已关闭；002 / 003 SDK 与门禁已交付，待官网 UI 收口） |

---

## 2. 功能清单

“缺口”列的票据编号：**桌面**指[桌面能力补齐](wayfinder/ppt-desktop-parity/map.md)，**Agent** 指 [Agent 读写接口](wayfinder/ppt-agent-interface/map.md)。

### 2.1 读：解析与渲染

| 域 | `.pptx` | `.ppt` | 缺口 |
|---|---|---|---|
| 预设几何 | ✅ 187 个（ECMA-376 全集） | ✅ MSOSPT 全表 | — |
| 自定义几何 | ✅ custGeom + gdLst 公式 + arcTo | ✅ pVertices / pSegmentInfo | — |
| 填充 | ✅ 纯色/线性/径向渐变/图片/平铺/图案/主题色变换 | ✅ 纯色/渐变/图片 | — |
| 描边 | ✅ 虚线/箭头/端点/连接 | ✅ 虚线/箭头 | — |
| 效果 | ✅ 外阴影/内阴影/发光/柔化/倒影 | ⚠️ 格式本身没有 | 无解，非缺陷 |
| 3D | ✅ 挤出/斜角/轮廓/材质/视角 | ⚠️ 缺可信样本 | 真实相机投影；材质、光照与网格为近似 |
| 文本 | ✅ 完整 + 15 种艺术字变形 | ✅ 基础字符与段落 | 包络型艺术字只弯基线 |
| 样式继承 | ✅ 母版→版式→占位符→段落→run | ✅ TxMasterStyle | — |
| 图片 | ✅ 裁剪/裁进形状/透明度/灰度/双色调 | ✅ Pictures 流 | — |
| EMF/WMF/PICT | ✅ 解码为 SVG | ✅ | EMF+ 按需入口支持常见绘图；未知记录按格式回退 |
| 表格 | ✅ tableStyles/条纹/合并/边框/垂直对齐 | ✅ 网格启发式 | — |
| 图表 | ✅ 经典 16 种 + 次坐标轴 + 3D + 趋势线 / 误差线 / 数据表（桌面 003 已交付） | ✅ 经内嵌 EMF | ChartEx 完整真实语料与 Office 原生验收待补 |
| SmartArt | ✅ 优先使用 drawing，无缓存时解释 layoutDef 的十种标准算法 | ❌ | 部分真实布局仍需独立对照 |
| 媒体·墨迹·评论·节 | ✅ | ❌ | — |
| 组合 | ✅ 嵌套 + 子坐标系 | ✅ 展平 | — |
| 切换 / 动画 | ✅ 40 种切换含 Morph / 四类按点击分批 | ✅ 6 种 / 5 步 | 缩放定位对象只显示回退图片（桌面 020） |
| 加密 | ✅ 标准 AES-ECB / 敏捷 AES-CBC | ✅ RC4 CryptoAPI | — |
| 数学公式 | ✅ OMML 解析与结构化 SVG 排版 | ❌ | 数学字体与复杂细节继续对照 |
| 嵌入字体 | ✅ EOT 读取与经用户选择的许可写入、可选子集化 | — | 复杂脚本、可变字体与 MTX 写入未验证 |
| 导入安全 | ✅ 中央目录与名称校验；条目数、大小、压缩比和实际输出上限；稳定 reason | ✅ 同一安全边界 | ZIP64 以 `zip64-unsupported` 拒绝；上限可由宿主覆盖（桌面 004 已完成） |

PNG、JPEG 及其批量 ZIP，独立 SVG、打印 HTML、图片与矢量 PDF、WebM、MP4 和 GIF 通过[按需接口](api/expanded-capabilities.md)交付。打印支持讲义、备注页和大纲。视频默认关闭音轨与嵌入视频合成，编码能力由浏览器决定。

### 2.2 写：编辑命令与按需扩展

| 域 | 已实现 | 未实现 |
|---|---|---|
| 变换 | `SetXfrm` `SetFlip` `AlignElements` `DistributeElements` `Group` `Ungroup` | — |
| 结构 | `RemoveElement` `SetZ` `PasteElements` `SetName` `SetAltText` `SetLocked` `SetElementHidden` | — |
| 形状 | `AddShape` `SetFill` `SetStroke` `SetEffects` `SetGeometry` `ConvertToCustomGeometry` `SetPreset` `SetAdj` + 按需 `SetScene3D`、合并形状与图片轮廓 | — |
| 图片 | `AddImage` `ReplaceImage` `SetCrop` + 按需 `SetPictureFx`（透明度/灰度/双色调） | — |
| 文本 | `EditText` `SetRunProps`（含高亮/字距/大小写/上下标/精确下划线与单双删除线）`ClearFormat` `SetParaProps`（含项目符号/编号）`SetBodyProps` `FitTextShape` `ReplaceText` | — |
| 公式 | UnicodeMath / LaTeX 子集、插入、替换、跨稿复制和 OMML 写回 | 手写识别不提供 |
| 表格 | `AddTable` `InsertRow` `InsertColumn` `RemoveRow` `RemoveColumn` `MergeCells` `SplitCell` `SetRowHeight` `SetColumnWidth` `SetCellProps` `SetTableStyle` + 单元格文字 | — |
| 页面 | `AddSlide` `RemoveSlide` `MoveSlide` `DuplicateSlide` `AddSection` `RenameSection` `MoveSection` `RemoveSection` `SetSlideSize` `SetLayout` `SetBackground` `SetBackgroundImage` `SetBackgroundCrop` `SetHidden` `SetNotes` `SetTransition` | 批量页眉页脚（桌面 017） |
| 动画 | 95 项预设、时间轴、触发器、动画刷、运动路径及原生保存 | 未覆盖的播放效果给出明确回退原因 |
| 页面适配 | 按需 `resize`：全稿确保适合，同步文字/效果/表格/母版/版式/批注锚点 | — |
| 链接与动作 | `SetLink`（元素级 + run 级） | 悬停动作、结束放映 / 播放声音等动作类型（桌面 017） |
| 格式 | `ApplyFormat`（格式刷） | — |
| 版式/母版/主题 | `SetTheme` + 主题目录；版式/母版设计画布 + 复用元素/背景/切换命令 + `p:txStyles`；三套按需模板 | 主题库扩充、`.thmx` / `.potx` 交换（桌面 016） |
| 经典图表 | 按需新建、数据、多级类别与类型/样式编辑，cache/内嵌工作簿同步；`chart-shared` 共享工作簿联动编辑 | 画布未绘制父级分组轴；无法证明来源的旧数据只读 |
| 现代图表 | ChartEx 新建、分层数据、增删行、工作簿同步 | 完整 Office 真机验收 |
| 批注 | 新增、修改、删除、回复与字段级历史/协同 | — |
| 媒体 | 按需 `AddMedia`：PCM WAV / MP4（含分片）/ 显式外链、默认音频图标、`ReplaceMediaPoster`；框架/官网入口、历史与保存、选中媒体播放与失败提示 | 录制旁白与摄像头（桌面 019）；Windows PowerPoint 实测 |
| SmartArt/OLE/墨迹 | 七类 SmartArt 创建、切换、转换，OLE 与 InkML 编辑 | 未识别宿主格式及布局边界见能力矩阵 |
| 字体 | 文稿授权检查、预览替换与 PPTX 完整字体或子集嵌入 | 静态 TrueType 全字体与子集已用 LibreOffice 验证 |
| 无来源复制 | 按需 `generate.copyPortableElements`：选中子树、资源、公式/艺术字/高级文字效果直接跨文稿复制 | 丢失原生语义及能力范围外的对象明确拒绝，见[支持矩阵](api/portable-rich-text.md) |

保存：补丁保存（原包直通，只改脏 part）、生成保存（无原包时确定性生成）、`.ppt` 编辑另存 `.pptx`，以及有明确能力校验的原生 `.ppt` 生成保存。
原生 `.ppt` 根据当前投影生成新文件，不保留未知二进制记录；支持内容与拒绝条件见[保存矩阵](api/expanded-capabilities.md#原生-ppt-保存矩阵)。

### 2.3 工程与产品

| 能力 | 状态 |
|---|---|
| 发布包 | 九包当前统一为 `1.1.1`（`1.0.0` / `1.0.1` / `1.1.0` 已发布），历史发布、OIDC 与安装验收按各版记录保留 |
| 框架适配 | ✅ React + Vue 薄适配，单一 adapter contract，Svelte / WC 可直接复用 |
| 崩溃恢复 | ✅ 版本化帧 + IndexedDB 分块 + 原子换代 + 挂载前决策 |
| 协同 | ✅ 字段级 LWW、分数序、可插拔 provider、BroadcastChannel 双标签页 |
| 无障碍 | ✅ 选择窗格键盘导航 / 锁定 / 隐藏；✅ 按需画布对象目录、替代文字、选择状态及阅读顺序；面向作者的检查器缺失（桌面 014） |
| 浏览器输入 | ✅ 按需 EditContext；IME 单事务、选区与候选位置；加载失败和不支持时保留 contenteditable |
| 性能契约 | ✅ 抗环境负载，功能失败与预算超标分离 |
| 官网编辑页 | ✅ 独立 `editor.html`，本机打开/模板新建/编辑/保存/恢复；只有普通视图（大纲、备注页、阅读视图见桌面 018） |
| 放映 | 双窗口演讲者、笔和激光笔、设置与自定义页序、排练计时、按环境开启的本机字幕。物理双屏及麦克风未实测 |
| 审阅 | ✅ 批注；演示文稿比较缺失（桌面 015） |
| 触屏 / 移动 | ✅ 手指细描边容差 + 双指缩放/平移 + 长按上下文 seam；查看模式保留页面滚动 |
| 国际化 | ✅ 官网三页完整中英文、SEO、原地切换、动态工具/上下文名称及错误恢复，详见[验收矩阵](ux/site-i18n.md) |
| 文件保存 UX | ✅ 产品层 File System Access + 下载双路径、会话目标与另存为、延迟保存点及失败重试；详见[本机文件保存](api/local-file-save.md) |
| 保存产物校验 | ✅ LibreOffice 重开 + 独立读取器 + ECMA-376 XSD 与 Open XML SDK 双通道门禁（桌面 005 已关闭，`npm run test:ooxml`）；Windows PowerPoint 真机仍豁免 |

---

## 3. 缺口与取舍判定

### 3.1 对比摘要

与 HeyPuter presentation 逐模块对比后的结论如下，作为本节缺口的来源之一。

| 维度 | HeyPuter presentation | 本仓库 | 判断 |
|---|---|---|---|
| 形态与许可 | Puter 上的私有应用，AGPL-3.0-only | 9 个可发布 SDK 包，MIT | 定位不同；对方代码不可移植 |
| 格式覆盖 | 只读 `.pptx`；`.ppt`、加密、ZIP64 直接拒绝；不解码 EMF / WMF；无 ChartEx、OMML 渲染与艺术字变形 | 全部支持 | 本仓库领先 |
| 架构 | 渲染器直接依赖 pptx 库；编辑画布每次整页重绘为图片；撤销为整包快照（30 步 / 80MB） | 渲染只依赖 Schema；三层增量 DOM；命令补丁历史与协同 | 本仓库领先 |
| SmartArt 与图表细节 | 布局与图表分析 | 十种标准布局算法、趋势线、误差线和数据表 | 真实语料持续对照 |
| 创作面 | 图表、SmartArt、主题、公式与形状 | 新建和编辑、时间轴与曲线运算 | 主题交换等见桌面 014–018 |
| 放映与交付 | 演讲者、笔、录制及视频 | 演讲者、笔、MP4、GIF、讲义和 PDF | 录制见桌面 019 |
| 工程验证 | Vitest 约 2471 用例、Playwright 约 923 用例（含 axe），无渲染快照 | 逐字节快照、LibreOffice SSIM 对照、真机门禁、确定性固件 | 本仓库领先；导入安全（桌面 004）与 OOXML 校验（桌面 005）均已完成 |

外部代码的参考规则（上游 MIT 可移植、HeyPuter AGPL 不移植）见[桌面地图](wayfinder/ppt-desktop-parity/map.md#外部代码参考规则)。

### 3.2 开放缺口

```mermaid
flowchart TD
    G["开放缺口"] --> A["RC 反馈与发布授权"]
    G --> C["PowerPoint 原生验收与五类 ChartEx 语料"]
    G --> E["LibreOffice 字体消费与设备验证"]
    G --> F["桌面 014–020"]
```

| 缺口 | 用户有成本？ | 有解法？ | 判定 |
|---|---|---|---|
| Windows 真机验收 | 有 | 有 | 本轮明确豁免，未经实测，不作为通过证据 |
| ChartEx 真实语料 | 有 | 有 | 漏斗与瀑布已实测，另五类见[逐类边界](api/chartex-native.md) |
| SmartArt / OLE 真实样本、高级渲染根因 | 依样本而定 | 有（公开语料 + `npm run compare`） | [portability 008](wayfinder/ppt-portability-fidelity/tickets/008-native-object-scope.md) / [009](wayfinder/ppt-portability-fidelity/tickets/009-render-fidelity-scope.md)，不绑定版本；008 的样本同时服务桌面 001 |
| LibreOffice 嵌入字体 | 有 | 受读方格式支持限制 | 四份静态 TrueType 样本的 PDF 字形与源字体一致。详见[桌面 012](wayfinder/ppt-desktop-parity/tickets/012-font-embedding-write.md) |
| 无障碍检查器、比较、主题交换、页眉页脚与动作、视图、录制、缩放定位 | 有（各自面向特定场景） | 有（复用 lint / describe / 现有命令） | 桌面 [014](wayfinder/ppt-desktop-parity/tickets/014-accessibility-checker.md)–[020](wayfinder/ppt-desktop-parity/tickets/020-zoom-objects.md)，不绑定版本 |
| 拼写检查 | 已查明根因（`text-input-plan.ts` / `text-editor.ts` 未接管 `insertReplacementText`，直接开启会导致 DOM 与 `EditDoc` 失同步） | 有（补齐受控替换链路后按需启用） | 保持默认关闭以守住快照与零风险，先补齐受控纠错提交链路，登记在桌面地图 Not yet specified |
| 同义词与翻译 | 待定 | 需要在线服务或大体积本机词典 | 词典来源与语言覆盖未确定，登记在桌面地图 Not yet specified |
| 墨迹转文字 / 转公式 | 有 | **无**（跨平台浏览器没有本机手写识别） | 不提供；墨迹转形状归入桌面 009 |
| 云端存储、账号、内置 AI 助手 / 生成服务 | — | 违背零服务端与不内置模型 | **不做**；浏览器内 Agent 走已实现的 WebMCP |
| 宏 / 模板市场 / 服务端转换 / `.odp` | — | — | **不做**（非目标） |

---

## 4. 演进路线

1.0 之前每批公开 API 扩展用 minor 版本标记。本节只分配内容和发布条件，不承诺日期。

```mermaid
flowchart LR
    V6["0.6.0<br/>已发布"] --> V7["0.7.0<br/>未单独发布<br/>能力并入 0.8 beta"]
    V7 --> V8["0.8.0<br/>导入安全 · OOXML 门禁<br/>Agent 第三批转正"]
    V8 --> V9["0.9.0<br/>新建图表 · 图表细节 · SmartArt<br/>动画库 · 公式 · 放映 · 导出 · 字体 · 合并形状"]
    V9 --> V1["1.0.0<br/>API 冻结"]
```

| 版本 | 内容 | 票据 | 发布条件 |
|---|---|---|---|
| **0.6.0**（八包 `latest`） | 矢量 PDF 转正、视频音轨与内嵌视频合成、OLE 官网入口；Agent describe、lint、Node 渲染 | 已关闭 | ✅ 2026-11-02 发布；Windows 真机经维护者决定延后且未计为通过 |
| **0.7.0**（未单独发布） | Agent 命令工具面、MCP server 与 Agent Skill；新增 `@web-ppt/agent-mcp` | Agent 004 / 005（已关闭） | 首发流水线终止后，能力并入 `0.8.0-beta.1` |
| **0.8.0-beta.1–3**（`next` 为 beta.3） | Agent 第三批、九包发布与安装验收、MCP 握手版本修正 | Agent 004–008（已关闭） | ✅ 2026-11-04 发布；四项门禁、CI、OIDC、隔离安装与真实 CLI 握手通过 |
| **0.8.0**（九包 `latest`） | Agent 第三批转正；导入安全与 OOXML 门禁 | Agent 004–008、桌面 004 / 005（已关闭） | ✅ 2026-11-06 发布；四项门禁 + OOXML 门禁；原列入本版的桌面 002 / 003 经维护者确认顺延到 0.9.0；Windows 真机经维护者决定延后且未计为通过 |
| **0.9.0 线** | 创作、放映、打印、字体和形状编辑 | 桌面 001–003 / 006–013 | 版本线已有 beta 记录，八项新增能力并入本地集成 |
| **1.0.0** | 公开入口、命令与协议冻结 | [兼容契约](api/api-stability.md) | RC 反馈、发布待授权，真机仅本轮豁免 |

版本分配的理由：

- 0.8.0 先做导入安全与 OOXML 门禁，后续所有新建能力（图表、SmartArt、公式、字体）的保存产物都在这道门禁下验收。新建图表（002）与图表细节（003）应维护者要求不阻挡 0.8.0 转正，顺延到 0.9.0；新建图表复用 Agent 007 模板填充的原生图表生成能力。
- 桌面 001 的布局解释器已完成，006 复用同一求值路径。
- P3 票（桌面 014–020）与长尾格式票不绑定版本，关闭时随当时的 beta 线发布；1.0 之后以 minor 版本追加，不改变已冻结的接口。

---

## 5. 已实现能力的技术方案索引

技术方案与验收证据维护在对应票据或 API 文档中，本表只做索引。

| 能力 | 方案与证据 |
|---|---|
| 表格结构与单元格格式 | [0.6 票据 001](wayfinder/ppt-editing-completeness/tickets/001-table-structure-editing.md) |
| 项目符号与自动编号 | [0.6 票据 002](wayfinder/ppt-editing-completeness/tickets/002-bullets-and-numbering.md) |
| 预设形状切换与调节柄 | [0.6 票据 003](wayfinder/ppt-editing-completeness/tickets/003-preset-shape-adjustments.md) |
| 字符高级格式与清除格式 | [0.6 票据 004](wayfinder/ppt-editing-completeness/tickets/004-advanced-run-formatting.md) |
| 分布、替代文字、节与页面尺寸 | [0.6 票据 005](wayfinder/ppt-editing-completeness/tickets/005-common-object-and-slide-commands.md) |
| 触屏编辑手势 | [0.6 票据 006](wayfinder/ppt-editing-completeness/tickets/006-touch-editing-gestures.md) |
| 批量导出幻灯片图片 | [0.6 票据 007](wayfinder/ppt-editing-completeness/tickets/007-batch-image-export.md) |
| 主题、版式、母版与内置模板 | [0.7 地图](wayfinder/ppt-template-theme/map.md)及其票据 |
| 经典图表数据编辑 | [0.8 票据 001](wayfinder/ppt-data-fidelity/tickets/001-chart-data-editing.md)；类型与样式见[能力矩阵](api/expanded-capabilities.md) |
| ChartEx 解析、回退与编辑 | [按需 API 与验收边界](api/chartex-native.md)、[兼容回退](wayfinder/ppt-data-fidelity/tickets/008-alternate-content-fallback.md)、[真实语料调查](wayfinder/ppt-data-fidelity/tickets/002-chartex-fallback-corpus.md) |
| 七类扩展编辑、渲染与导出 | [能力矩阵](api/expanded-capabilities.md)、[交付记录](wayfinder/ppt-expanded-capabilities/map.md) |
| 内容流转、矢量 PDF 与音视频 | [研发地图](wayfinder/ppt-portability-fidelity/map.md)、[执行计划](wayfinder/ppt-portability-fidelity/plan.md) |
| Agent 全部读写接口 | [研发地图](wayfinder/ppt-agent-interface/map.md)与 `docs/api/agent-*.md` |
| 浏览器平台能力的对策 | [浏览器平台能力与对策](research/browser-platform.md) |

---

## 6. 现行范围决策

本表取代首个完整版本与历史票据中对应的范围外决策。

| 项 | 当前决定 | 边界 |
|---|---|---|
| 图表数据、类型与样式编辑 | ✅ 已实现 | 不兼容转换与不可写工作簿明确拒绝 |
| 母版 / 版式编辑 | ✅ 已实现 | 沿用统一设计画布及继承模型 |
| 审阅批注工作流 | ✅ 已实现 | 新增、修改、删除、回复与原生保存 |
| `.ppt` 原生生成保存 | ✅ 已实现 | 基于投影生成；支持矩阵外拒绝，不保留未知二进制记录 |
| SmartArt / OLE / 墨迹内部编辑 | ✅ 已实现 | 按可识别格式编辑；未知格式维持框架级操作 |
| 三维相机投影与挤出 | ✅ 已实现 | 材质/光照和纹理网格为近似，不包含通用三维建模 |
| 地图 / EMF+ / PDF / WebM | ✅ 按需实现 | 地图需 geoCache；EMF+ 有记录边界；WebM 音轨与内嵌视频合成默认关闭 |
| Agent 读写接口 | ✅ 已实现 | 只提供确定性读出、检查、渲染、命令与模板填充；不内置模型、不调用模型服务；私有评测通过显式命令调用外部 Agent |
| 桌面能力补齐 | **纳入 0.8–0.9** | 范围见[桌面地图](wayfinder/ppt-desktop-parity/map.md)；涉及最终用户流程的票先确认用户流程与验收标准 |
| 外部代码参考 | **只移植 MIT 来源** | office-kit/pptx（`18b7e75`）可移植并登记来源；HeyPuter presentation（AGPL）只作功能对比，不复制、不移植 |
| 墨迹转文字 / 转公式 | **不提供** | 跨平台浏览器没有本机手写识别；墨迹转形状在桌面 009 |
| 云端存储 / 账号 / 内置 AI 助手 | **维持范围外** | 违背零服务端与不内置模型；浏览器内 Agent 走 WebMCP |
| 宏 / 模板市场 / 内置模型与生成服务 / 服务端转换 / `.odp` | **维持范围外** | 不属于当前纯浏览器渲染与编辑目标 |

---

## 7. 下一步计划与交付

### 7.1 到 1.0 的分版本计划

§4 给出每个版本装什么，本节给出执行顺序、每项剩余工作与发布前的检查项。票据关闭以各自的完成条件为准；表中「剩余」只摘要差距，不替代票据。

```mermaid
flowchart LR
    subgraph P08["0.8.0"]
      S4["桌面 004 导入安全"]
      V5["桌面 005 OOXML 门禁"]
    end
    subgraph P09["0.9.0 能力线"]
      C2["桌面 002 新建图表"]
      C3["桌面 003 图表细节"]
      E1["桌面 001 SmartArt 引擎"] --> E6["桌面 006 新建 SmartArt"]
      T7["桌面 007–013"]
    end
    subgraph P10["1.0.0"]
      Z["API 冻结<br/>ChartEx 语料 · Windows 真机"]
    end
    V5 --> P09
    P08 --> P09
    P09 --> Z
```

#### 补丁线

| 项 | 剩余 | 完成判定 |
|---|---|---|
| CI 偶发失败 | `Runtime.evaluate` 超时的根因已定位并修复（被 `Fetch.enable` 拦截却未失败的请求永久挂起）；编辑性能预算（50MB 恢复、210 页回环超 500ms）为 `continue-on-error` 采样，根因待查 | 根因写入对应测试或[测试规范](engineering/testing.md)；master 连续推送 CI 绿 |
| 已发布版本的缺陷 | 用户反馈的问题 | 以补丁版发布，不混入下一 minor 的能力 |

#### 0.8.0：导入安全 · OOXML 门禁

Agent 004–008 随 `0.8.0-beta.3` 交付，桌面 004 导入安全与 005 OOXML 门禁已完成，0.8.0 以此转正。原列入本版的桌面 002 / 003 应维护者发版要求顺延到 0.9.0。

| 票据 | 结果 |
|---|---|
| 桌面 [004](wayfinder/ppt-desktop-parity/tickets/004-import-archive-limits.md) 导入安全 | ✅ 统一安全读取、可配置上限、57 项断言 |
| 桌面 [005](wayfinder/ppt-desktop-parity/tickets/005-ooxml-validation-gate.md) OOXML 门禁 | ✅ 双通道进入 CI 与发布流水线、148 份产物零错误、例外逐条登记、负例拦截 |

#### 0.9.0：创作、放映与交付补齐

| 票据 | 本地结果 | 依赖 |
|---|---|---|
| 桌面 [002](wayfinder/ppt-desktop-parity/tickets/002-chart-authoring.md) 新建图表 | 16 种经典与 7 种现代类型的插入命令 | 无 |
| 桌面 [003](wayfinder/ppt-desktop-parity/tickets/003-chart-analysis-rendering.md) 图表细节 | 趋势线、误差线与数据表编辑 | 无 |
| 桌面 [001](wayfinder/ppt-desktop-parity/tickets/001-smartart-layout-engine.md) SmartArt 引擎 | 十种标准布局算法，001 已关闭 | 无 |
| 桌面 [006](wayfinder/ppt-desktop-parity/tickets/006-smartart-authoring.md) 新建 SmartArt | 七类布局创建、切换、文字转换 | 001 |
| 桌面 [007](wayfinder/ppt-desktop-parity/tickets/007-animation-catalog.md) 动画库 | 95 项预设、动画窗格和运动路径 | 无 |
| 桌面 [008](wayfinder/ppt-desktop-parity/tickets/008-equation-editing.md) 公式 | 原生 OMML 及兼容 PNG | 无 |
| 桌面 [009](wayfinder/ppt-desktop-parity/tickets/009-presenting-tools.md) 笔与放映工具 | 文件设置、双窗口、墨迹和排练计时 | 无 |
| 桌面 [010](wayfinder/ppt-desktop-parity/tickets/010-video-image-export.md) MP4 / JPEG / GIF | MP4、JPEG、ZIP 和动画 GIF | 无 |
| 桌面 [011](wayfinder/ppt-desktop-parity/tickets/011-handout-notes-print.md) 讲义与备注页 | 统一打印预览与两种 PDF | 无 |
| 桌面 [012](wayfinder/ppt-desktop-parity/tickets/012-font-embedding-write.md) 嵌入字体写入 | 完整字体、子集、跨稿与生成文稿通过 LibreOffice 字形核验 | 无 |
| 桌面 [013](wayfinder/ppt-desktop-parity/tickets/013-merge-shapes.md) 合并形状 | 五种布尔运算与图片裁剪 | 无 |

#### 1.0.0：API 冻结

| 核对项 | 本地结果 |
|---|---|
| [API 契约](api/api-stability.md) | 九个包的 100 个导出、四份 JSON Schema、66 项命令与协议版本逐项核验。实验性能力逐项列明稳定或排除及理由 |
| 迁移 | 覆盖 0.5–0.9 的接入行为，`tooling/type-contracts/v1.ts` 在源码和 NodeNext 产物执行正反例 |
| 真实语料 | 漏斗与瀑布有完整原件的哈希、两条渲染及保存重开证据。其余五类见[能力边界](api/chartex-native.md) |
| 真机 | Windows PowerPoint 本轮经维护者明确豁免，未测，仍有修复提示和跨平台保真风险 |
| 发布 | 未发布。RC 反馈与正式发布单独申请授权 |

#### 不绑定版本

| 票据 | 下一步 |
|---|---|
| [portability 008](wayfinder/ppt-portability-fidelity/tickets/008-native-object-scope.md) SmartArt / OLE 真实样本 | 已关闭（matrix1 / orgChart1 六份 PowerPoint 样本已登记 `libreoffice-smartart`）；剩余 radial 与嵌入 `.xlsx` 真实原件继续作为外部语料缺口跟踪 |
| [portability 009](wayfinder/ppt-portability-fidelity/tickets/009-render-fidelity-scope.md) 高级渲染 | 对已登记的 EMF+ 与三维样本跑 `npm run compare` 出候选清单，再做根因矩阵 |
| 桌面 [014](wayfinder/ppt-desktop-parity/tickets/014-accessibility-checker.md)–[020](wayfinder/ppt-desktop-parity/tickets/020-zoom-objects.md) | 无障碍检查器、比较、主题交换、页眉页脚与动作、视图、录制、缩放定位；开工前先确认用户流程 |

内容流转、PDF 与音视频的范围、依赖和共同验收条件见[下一阶段执行计划](wayfinder/ppt-portability-fidelity/plan.md)。

### 7.2 Agent 读写接口

[研发地图](wayfinder/ppt-agent-interface/map.md)的八张票据已全部完成，范围、依赖和验收以各票据为准。目标已经实现：Agent 不依赖 LibreOffice 与桌面 Office，就能读懂、修改并验证 `.pptx` / `.ppt`，产物保持原生可编辑。仓库只提供确定性能力，不内置模型。行业现状与依据见[调研](research/ai-presentation-landscape.md)。

```mermaid
flowchart LR
    D["结构化读出<br/>describe"] --> T["命令工具面<br/>一次编辑，一次观察"]
    L["布局检查<br/>lint"] --> T
    R["无 Office 渲染<br/>Node SVG / PNG"] --> T
    T --> M["MCP server<br/>+ Agent Skill"]
    T --> W["编辑器 WebMCP"]
    T --> F["模板填充生成"]
    M --> E["Agent 任务评测集"]
```

| 能力 | 交付入口 | 状态 |
|---|---|---|
| 结构化读出与布局检查 | [describe](api/agent-describe.md)、[lint](api/agent-layout-lint.md) | ✅ 稳定 Schema、确定性输出与七类检查 |
| 无 Office 渲染 | [Node 渲染](api/agent-node-render.md) | ✅ 同字体跨端指纹与外部对照 |
| 命令工具面 | [命令工具](api/agent-command-tools.md) | ✅ 全命令 Schema、原子编辑与编辑后观察 |
| MCP server + Agent Skill | [MCP](api/agent-mcp.md) | ✅ 真实 Agent、无网络、安装与握手验收 |
| 编辑器 WebMCP | [WebMCP](api/agent-webmcp.md) | ✅ 原生 Chrome 固定任务与不支持时零成本 |
| 模板填充生成 | [模板填充](api/agent-template-fill.md) | ✅ 内置与外部模板、原生图表与确定性生成 |
| Agent 任务评测集 | [评测规范](engineering/agent-evaluation.md) | ✅ 真实配对证据与离线复判；结果不作为发布门禁 |

### 7.2.1 1.0 冻结后的零破坏扩展脉络

在严格守住 1.0.0 公开 API 冻结清单（9 包 100 个导出、66 条基础命令、4 份 Schema 与 4 个协议版本）的前提下，后续增量优先落位在不触碰冻结面的三类载体上：

| 方向 | 载体与冻结兼容 | 重点能力 |
|---|---|---|
| 终端 CLI 与专项 Skills | `@web-ppt/agent-mcp` 的 `bin`（`src/cli.ts`）与 `skills/*`，不改包公开导出签名、保持默认 stdio 兼容与无网络边界 | 独立子命令（`info` / `describe` / `element` / `lint` / `render` / `edit` / `fill` / `a11y` / `diff` / `validate`）、MCP `ppt_info` / `ppt_fill`，以及 `web-ppt-cli` / `web-ppt-template-fill` / `web-ppt-audit` / `web-ppt-webmcp` 专项 Skill |
| 浏览器 WebMCP 与 COI | 私有 `packages/site` 与 `packages/viewer`，默认关闭零首屏成本 | `document.modelContext` / `navigator.modelContext` 双命名空间兼容、声明式 HTML 表单标注、`ppt_info` / `ppt_a11y` / `ppt_fill` / `ppt_export`、控制台 CLI 桥接，以及按需跨源隔离（`VITE_COI` 响应头、静态托管 opt-in `coi-serviceworker`、演讲者双窗口与打印兼容加固） |
| 官网桌面产品补齐 | 私有 `packages/site` Cordis 插件与 `packages/editor` 内部输入修正 | 桌面 002 / 003 图表创作与分析面板、014 无障碍检查器、015 演示文稿比较、018 大纲 / 备注页 / 阅读三视图，以及 `insertReplacementText` 拼写纠错提交链路修复 |

### 7.3 验证与发布

| 顺序 | 动作 | 当前状态 | 完成条件 |
|---|---|---|---|
| 1 | OOXML 合法性 | [双通道门禁已建立](engineering/testing.md#76-ooxml-合法性门禁) | 保存物经结构与语义校验，负例必须拦截 |
| 2 | 真实语料 | [逐类记录](api/chartex-native.md) | 继续补充具有可验证来源与许可的 PowerPoint 原件 |
| 3 | Windows PowerPoint | 本轮豁免，未记为通过 | 实机结果须绑定提交与工件 |
| 4 | 版本交付 | [1.0.0 本地冻结](releases/1.0.0.md) | 先取得 RC 授权并收集反馈，正式发布另行授权 |
