# AGENTS.md

纯浏览器端 PPT 渲染引擎：`.pptx` / `.ppt` → 统一 JSON Schema → SVG。零服务端；基础包零框架，唯一运行时依赖是 fflate。

## 仓库

| 路径 | 说明 |
|---|---|
| `packages/core/` | `@web-ppt/core` —— 解析 / 渲染 / 导出，无框架无 DOM 依赖 |
| `packages/edit-core/` | `@web-ppt/edit-core` —— 编辑文档模型 + 渲染投影，无框架无 DOM 依赖 |
| `packages/collab/` | `@web-ppt/collab` —— 可选字段级 LWW 协同适配，以 `edit-core` 为 peer |
| `packages/agent-mcp/` | `@web-ppt/agent-mcp` —— 本机 stdio MCP server 与 Agent Skill，以 `core` / `edit-core` 为 peer |
| `packages/editor/` | `@web-ppt/editor` —— 编辑会话 + 三层 DOM 视图，无框架运行时依赖 |
| `packages/react/` | `@web-ppt/react` —— React 组件 + hook 薄适配，React 为 optional peer |
| `packages/vue/` | `@web-ppt/vue` —— Vue 组件 + composable 薄适配，Vue 为 optional peer |
| `packages/viewer-core/` | `@web-ppt/viewer-core` —— headless 状态机 + 播放层 |
| `packages/fonts/` | `@web-ppt/fonts` —— 字体替换表 + 按需加载器（可选，不含字体字节） |
| `packages/viewer/` | 开箱即用查看器（private） |
| `packages/site/` | 官网（private），含浏览器内实时 Demo |
| `fixtures/` | 测试样本，**全部由 `tooling/make-*.mjs` 确定性生成** |
| `tooling/` | 测试框架 / fixture 生成 / Office Online 与 LibreOffice 对照 / 性能基准 |
| `test/snapshots/` | 渲染快照基线（fixture × 页 × 两条文本路径） |
| `packages/*/api/` | 每个 `exports` 类型入口的公开 API 报告（API Extractor 生成），改公开导出时随代码提交，verify 核对 |
| `docs/` | 工程规范、API、规划与设计记录；分层与阅读顺序见 [docs/README.md](docs/README.md) |

`viewer` 与 `site` 通过**包名**消费上游，与外部用户走同一条路径——边界一旦被破坏，它们立刻编译失败。

**编辑器产品层使用 Cordis**：`packages/site/src/editor-application.ts` 是应用入口，页面、文稿、打开、恢复、文件及业务工具通过插件管理。新产品能力接入现有服务与文稿作用域；“无框架”指可发布的 SDK。分层与生命周期约定见 [docs/design/cordis-editor.md](docs/design/cordis-editor.md)。

## 命令

| 命令 | 说明 |
|---|---|
| `npm run check` | 全仓类型检查与 Biome 静态检查、格式检查（走源码，**不需要先构建**）；规则只收能指向真实缺陷的项，取舍写在 `biome.jsonc`；格式不符用 `npm run format` 重排 |
| `npm test` | 全部功能测试与编辑器性能采样。分套件命令与断言数只登记在[测试规范 §8](docs/engineering/testing.md#8-测试套件)，由 `verify` 与实测比对，这里不另抄一份 |
| `npm run fixtures` | 重新生成全部测试文件 |
| `npm run build` | 构建九个发布包 |
| `npm run dev` | 启动 viewer |
| `npm run verify` | 跨产物一致性：许可证 / 版本与精确 peer / 链接 / 文档数字与实测比对、发布包公开面约束、声明文件导入解析与公开 API 报告（`npm run verify -- --net` 另查外链可达） |
| `npm run release:version -- X.Y.Z` | 九个发布包改到同一版本，包之间的 peer 精确锁定，同步 lock 文件 |
| `npm run compare -- <file-or-https-url>` | 优先用微软在线 PPT（PowerPoint for the Web / `view.officeapps.live.com`，显式别名 `compare:office`）做 Web 端渲染真值对比，支持 `--public-url` / `--public-base` / `--reference` / `--slide` / `--step`，产出 `metrics.json` 与自包含 `compare.html`（SSIM / MAE / Δmax / 差异像素占比 + 热力图）；离线备选 `npm run compare:libreoffice`，Windows PowerPoint 真机验收（`npm run test:edit:powerpoint`）保持独立不变 |
| `npm run test:ooxml` | OOXML 合法性门禁：全部保存产物过 ECMA-376 XSD + Open XML SDK 双通道（结构 / 语义负例各一例必须拦截）。依赖 xmllint 与 .NET 8，且要先跑功能测试落盘产物；CI 在构建后执行，例外逐条登记在 `tooling/lib/ooxml-validation.mjs` |

**改完代码必须跑**：`npm run check && npm test && npm run build && npm run verify`。四条都绿才算完成
（`verify` 要读测试落盘的断言数与 `dist` 产物体积，所以排在最后）。

## 不可破坏的约束

1. **`render/` 只能依赖 `types.ts`**。渲染层不认识任何文件格式；加新输入格式不该动它一行。
2. **格式按魔数识别**，不看扩展名：`PK` → pptx，`D0CF11E0` → ppt。
3. **两条文本渲染路径**：`foreignObject` + HTML 排版（屏幕预览、PNG 导出）与原生 `<text>` + 自实现测量断行（独立 SVG 文件、打印 HTML）。理由是**可移植性**：`foreignObject` 只有浏览器认，Inkscape / librsvg / 设计工具打开会整块丢失文本。交出去的文件必须走 `<text>`，别合并这两条路径。
4. **`core` 不碰 `document`**，要能在 Worker 里整包运行（`xml-lite.ts` 就是为此存在：Worker 里没有 `DOMParser`）。
5. **依赖方向单向且可审计**：发布包只 import 声明的 deps/peer；`geometry/` 零外部依赖；core 的浏览器 DOM 只允许出现在五个白名单文件。由 `tooling/check-architecture-boundary.mjs` 在 build 与 verify 强制；分层模型、落位决策与反模式见 [docs/engineering/architecture-rules.md](docs/engineering/architecture-rules.md)。
6. **功能设计按设计标准走**：交互五态与世代令牌、稳定 reason code 的显式回退、默认关闭产物逐字节不变、确定性优先、方向断言硬幅值如实、资源注册与使用同作用域——规则与真实案例见 [docs/engineering/design-standard.md](docs/engineering/design-standard.md)。

## 已知陷阱

踩过的坑，改动前先读：

| 陷阱 | 说明 |
|---|---|
| **渲染结果同进程不可重复** | defs id 来自跨解析累加的全局计数器（同页多个 SVG 不能撞 id，是有意设计）。同一份文件连渲两次，产物不同。要比对渲染结果**必须在独立进程里算**，见 `tooling/lib/ppt-fingerprint.mjs` |
| **快照挡不住「一开始就错」** | 快照只能发现「变了」。判断 Web 端渲染保真度**优先并默认使用微软在线 PPT（PowerPoint for the Web / Office Online）做 ground truth**（`npm run compare -- <file-or-https-url>`，支持 `--public-url` / `--public-base` 或 OneDrive 截图 `--reference`，产出单文件 `compare.html`，直接 open，不需要 dev server）；`npm run compare:libreoffice` 保留为离线备选，Windows PowerPoint 真机验收（`npm run test:edit:powerpoint`）保持不动。历史教训：`shade`/`tint` 曾在 sRGB 里直乘，最大偏差 Δ69，快照一路绿着。注意在线与离线参考引擎在字体、抗锯齿上仍有实现差异，SSIM 不会到 1，用途是**横向比较改动前后**和定位整片偏色，不是及格线 |
| **固件覆盖盲区** | 加能力时**必须同时加固件**。隐藏页曾经零固件覆盖，让一个 `skipHidden` 的真 bug 在 986 项断言下活了很久 |
| **LibreOffice 转换非确定性** | `.ppt` 样本由 LibreOffice 转出，字节不可重复。`make-ppt-samples.mjs` 因此按**渲染结果**而非字节比对，内容没变就保留原文件 |
| **固件必须确定性** | `npm run fixtures` 重跑两次字节必须一致，CI 会验。写生成脚本时不要引入时间戳 / 随机数 |
| **图元固件不能读取运行缓存** | `sample-metafile.pptx` 的媒体来自 `tooling/metafile-assets/` 的固定项目自有资源并校验哈希；`out/metafile` 中的本机 LibreOffice 导出只用于运行时对照，不能作为固件生成输入，否则字体或软件版本会改变已提交样本 |
| **文档数字会悄悄过期** | 断言数、快照数、包体积、版本号散落在 README / README.en / AGENTS / 官网十几处，改一处忘另一处没有任何提示。实测下来快照数（176→178）、七个包的体积、官网 JSON-LD 的 `softwareVersion`（停在 0.3.0）全都漂了，README 还写着「七个发布包」。`npm run verify` 把这些拉到一处比对——**改数字前先跑它拿实测值，不要照抄旧值** |
| **npm 认的 README 不一定是 README.md** | `@npmcli/package-json` 用 `{README,README.*}` 去 glob 再取第一个像 markdown 的命中——`README.zh-CN.md` 同样匹配，实测还排在 `README.md` 前面。结果是 tarball 里是英文版（`files` 挡住了别的），npm 页面显示的却是中文版，只有 `npm view <pkg> readme` 看得出来（0.4.4 就这么翻了车）。本地化 README 一律用连字符 `README-zh-CN.md`；`sync-package-docs.mjs` 里有守卫，别绕过 |
| **package-lock 不能用镜像源** | 用 `--registry=npmmirror` 装依赖会把镜像 URL 烘进 lock，新版 npm 直接 `EALLOWREMOTE` 拒绝。装依赖一律用官方源；本机代理导致 TLS 失败时用 `env -u HTTP_PROXY -u HTTPS_PROXY npm i` 绕开 |
| **画布污染只发生在 `blob:`** | 含 `foreignObject` 的 SVG 经 **blob: URL** 加载会让画布被判污染（`toBlob` 抛 `SecurityError`），换成 **`data:` URI 就不会**——实测 Chrome 148 仍是这样。Chromium 曾提案让 blob: 也不污染（原计划 M131），至今未生效，别依赖。所以 `slideToPng` 走 data: URI + `foreignObject`，排版与屏幕预览逐像素一致 |
| **`toBlob` 要排队等空闲** | Chromium 的 `canvas.toBlob` 与 `OffscreenCanvas.convertToBlob` 把 PNG 编码排进主线程空闲任务：拿不到空闲周期先等 1 秒启动超时，启动后被饿住还要等满 5 秒完成超时。2560×1440 页实测编码只要十几毫秒，可见页面却等了 6.7 秒，CI 上图片 ZIP 因此偶发超时。光栅导出统一走 `canvas-png.ts` 的同步 `toDataURL`，别改回 `toBlob` |
| **SVG-as-image 是隔离上下文** | 被 `<img>` 加载的 SVG 拿不到宿主页面的 `@font-face` / FontFace API 注册的字体（实测：未知字体名与页面已注册字体的渲染结果完全一致）。**系统已安装字体可用，其余必须把 `@font-face` 连同 base64 字体内联进 SVG 的 `<style>`**——`svg.ts` 的 `embeddedFonts` 就是干这个的，别把它优化掉 |
| **WebKit 不给 `foreignObject` 应用 SVG 缩放** | [WebKit bug 23113](https://bugs.webkit.org/show_bug.cgi?id=23113)，2008 年至今，新的 LBSE 引擎才修。我们的幻灯片是 `viewBox` + `width:100%`，永远处于被缩放状态，受影响的 Safari / iOS 上 foreignObject 里的文本会按 1× 排版并错位。`viewer-core/foreign-object.ts` 做运行时探测，中招就整页切到原生 `<text>`（代价：文本不可选中）。**不要用 UA 判断，也不要照搬 marpit-svg-polyfill 的 `getScreenCTM()` 补偿**——那套要求 foreignObject 位于原点，而我们的嵌在每个形状各自的 translate/rotate 里 |
| **嵌入字体不是 TTF** | `ppt/fonts/*.fntdata` 是 EOT 容器，而且实测**全部**开着 MTX 压缩（POI 语料 6/6、ORCID 样本 10/10）。把这段字节直接当 `font/ttf` 塞进 `@font-face`，浏览器只会报 `invalid sfntVersion` 然后整份丢掉。`font/eot.ts` 负责剥容器；MTX 解压走 `setFontDecoder` hook（官网接的是 `mtx-decompressor` 的 `eotToTtf`），core 本身仍然只依赖 fflate |
| **visibility 会被后代顶掉** | `visibility:hidden` 和 `display:none` 不一样：它虽然继承，但后代显式写 `visible` 会把祖先的 hidden 顶掉。所以按隐藏集设可见性时，不在集合里的必须**清空**声明而不是写 `visible` —— 动画目标是**组**时，组藏了、组里每个形状却各自写着 visible，整组白藏 |
| **中文的宽度是一整格** | 汉字与全角标点都占 1em，任何中文字体量出来都一样——所以「换字体」修不了中文的断行问题。一行放不下时 PowerPoint 靠**标点挤压**（收掉 `，` `。` 的空半格）而不是缩字，`render/cjk-punct.ts` 做的就是这件事。同理，量不到字时的回退估算必须把全角按整格算，按 0.55em 估会窄掉将近一半，自动缩放跟着一起错 |
| **行距的基准不是字号** | `lnSpc/spcPct` 是「单倍行距」的百分比，而单倍行距是**字体行高**（我们取 1.2em），不是字号。把 150% 直接当 CSS `line-height:1.5` 用，每行矮两成。`spcPts` 是绝对点值，走另一条换算，两者别混 |
| **量不到就得记住量不到** | `text-measure.ts` 的 2D 上下文探测必须只做一次。Node / jsdom / 反指纹浏览器里 `getContext('2d')` 恒为 null，不缓存这个结论就会在每次测字时新建一个 `<canvas>`，一页文本能造出上千个 |
| **媒体的经典引用可能是 `NULL`** | PowerPoint 2010+ 内嵌 mp3 / mp4 等时，`a:audioFile` / `a:videoFile` 的 `r:link` 常指向 `Target="NULL" TargetMode="External"`，字节只在 `p:extLst` 里 `p14:media` 的 `r:embed` 上。只取经典引用就得到空源（issue #7）。`parseMedia` 按候选顺序取第一个能解析的目标，判定依据是关系的 TargetMode 与部件是否存在，别按字符串 `"NULL"` 特判 |
| **备注不能只有 notesSlide** | 新增或改写备注必须同时具备 notesMaster、主题、Content-Type、notesSlide 隐式关系与 Presentation 显式目录/关系。缺闭包时 LibreOffice 可容忍，Quick Look 会超时。未编辑旧来源保持字节直通；补关系前先捕获基线，撤销与共享备注分叉才能恢复原包 |
| **`chart/` 是解析器不是渲染器** | 它读 chart XML 产出 `SlideElement[]`。依赖 `pptx/color`·`text` 是正当复用（chart XML 本身就是 OOXML），不要试图「解耦」——那只会让 DrawingML 颜色解析复制一份 |
| **TypeScript 7 主包没有 JS API** | `typescript@7` 的主入口只剩版本信息（`ts.sys`、`ts.createSourceFile` 都是 `undefined`），新 API 预计 7.1 才提供。类型检查与声明产出走原生 `tsc`；工具脚本里的语法解析、tsconfig 读取、模块解析一律从官方兼容包 `@typescript/typescript6` 导入。另一个 CLI 差异：命令行传文件时若发现 tsconfig.json 会报 TS5112，需要 `--ignoreConfig` |
| **声明文件的相对导入要带扩展名** | 九个包都是 ESM。`tsc` 按 bundler 解析原样输出无扩展名的相对导入，`node16` / `nodenext` 下解析失败、导出静默变成 `any`，开着 `skipLibCheck` 时连报错都没有（issue #74）。声明产出后由 `tooling/fix-dts-import-extensions.mjs` 按实际产出的声明文件补扩展名，目录导入必须写成 `X/index.js`——dist 里同名还有 Vite 入口 `X.js`。新增声明产出步骤时带上它；`check-dts-resolution` 与 `check-dts-consumer` 在 verify 复核 |
| **Chrome 158 改了两处计算样式** | ① 没有 `mask-image` 时，mask 各 longhand 的计算值只保留第一层（157 原样返回整串）。把关键帧声明喂给探针元素做归一化时必须**先全部赋值再读**：`getKeyframes()` 返回的键是字母序，`maskImage` 排在 `maskSize` 之后，逐个赋值后立刻读会让多层蒙版丢层。② `justify-content: flex-start` / `flex-end` 的计算值序列化成 `flow-start` / `flow-end`。断言计算样式时别写死其中一种写法。runner 滚动升级期间同一提交时红时绿，先查失败作业日志里的 UA 是 `Chrome/157` 还是 `Chrome/158` |

## 分层

三条输入链路各自独立收敛到 `types.ts`：

```mermaid
flowchart LR
  PPTX[".pptx（Zip + OOXML）"] --> T["types.ts 统一 Schema"]
  PPT[".ppt（CFB + Escher）"] --> T
  META["EMF / WMF（GDI 流）"] --> T
  T --> R["render/"] --> SVG["SVG"]
```

`src/geometry/` 是**格式无关的公共层**（ECMA-376 全部 187 个预设形状求值，零 import），两条链路共用。读 OOXML 的部分留在 `pptx/geometry.ts`。图表与图元文件解码器经 hook 注入，可 tree-shake。

## 发布

九个包的 `package.json` 版本改成同一个值后打 tag，`release.yml` 走 npm Trusted Publishing（OIDC），
**Secrets 里不存任何凭据**。流水线顺序、发版 checklist、OIDC 环境要求与常见失败见
[docs/engineering/releasing.md](docs/engineering/releasing.md)。

⚠️ **新包的第一次发布走不了 OIDC**：npm 要求包已存在才能配置 Trusted Publishing，
而包要先发布才会存在。新增包时得先在本地 `npm publish` 发一版，再去 npm 的包设置里
配好 trusted publisher，之后才交给流水线。

## 约定

- **注释与提交信息用中文**，遵循 Conventional Commits（破坏性变更用 `!`）
- **注释解释「为什么」，不复述「做了什么」**。非显然的约束、踩过的坑、格式规范的怪异之处才值得写
- 文档能用图和表格表达的一律用图表，文字精简
- 新文档按 [docs/README.md](docs/README.md) 的分层放置；功能进度只写在 wayfinder 票据的 `status` 与 Resolution，跨地图汇总只写在 `docs/roadmap.md`，设计与迭代记录完成后冻结
- 改 README / 官网里的数字（断言数、体积、性能）时**先实测**，不要照抄旧值
- **提交与收尾时检查文档同步**（挂在项目上，跨客户端生效）：git pre-commit hook（`.githooks/`，`prepare` 脚本经 `core.hooksPath` 安装）检查暂存区，ZCode 的 Stop hook（`.zcode/config.json`）检查工作区，共用 `tooling/check-doc-sync.mjs`；改动触及 `packages/*/src`、固件、测试脚本、快照或流水线时列出待复查文档并首次拦截，同一批文件的重试放行。文档已更新或改动无关时直接重试即可。
