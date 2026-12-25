# 扩展编辑、渲染与导出

可选能力通过独立入口提供，官网编辑器按实际内容和用户操作加载。核心仍只依赖 fflate，解析可在 Worker 中运行。

| 能力 | 公开入口 | 官网操作 | 支持范围与边界 |
|---|---|---|---|
| Agent 结构化读出 | `@web-ppt/edit-core/describe` | 外部 Agent / SDK 接入 | 当前页、设计来源、稳定元素身份、页面坐标与段落文字；完整 JSON 预算与显式截断；[接口与 Schema](agent-describe.md) |
| Agent 布局检查 | `@web-ppt/edit-core/lint` 与 `/lint/sampler` | 外部 Agent / SDK 接入 | 七项确定性观察、真实测量、必需资源失败及取消；复杂颜色通过同协议的 SVG 采样器，详见[输入与支持范围](agent-layout-lint.md) |
| Agent 命令工具面 | `@web-ppt/edit-core/agent` | 外部 Agent / SDK / 协议适配层 | 全命令生成 Schema、原子批量、单元素查询、编辑后 lint、撤销 / 重做、Node 渲染与两种保存；[接口与失败协议](agent-command-tools.md) |
| 本机 MCP 与 Skill | `@web-ppt/agent-mcp` | Claude Code / Codex / 其他 MCP 宿主 | stdio 打开、读出、检查、渲染、编辑和保存；只读写调用方指定路径、无网络请求；[启动、配置与工具协议](agent-mcp.md) |
| 编辑器 WebMCP | 官网 Cordis 文稿插件 | 提供原生 WebMCP 的浏览器 Agent | 当前文稿的八个工具、同一历史 / 恢复 / 协同、取消与下载交付；不支持时不加载插件；[接口与边界](agent-webmcp.md) |
| 模板填充生成 | `@web-ppt/edit-core/fill` | 结构化大纲 / SDK 调用方 | 六类页面、八种原生图表、图片与文字适配、完整布局检查和副本设计调整；输入不变、规范化身份与跨进程字节确定性；[接口与边界](agent-template-fill.md) |
| 经典图表多级类别 | `@web-ppt/edit-core/chart` | 数据面板逐级编辑、空槽开关、类别与系列增删 | 两级/三级、横向矩阵、稳定身份及工作簿同步；[支持矩阵与只读边界](chart-hierarchical-categories.md) |
| 共享工作簿与图表 | `@web-ppt/edit-core/chart-shared` | 数据面板编辑，关联页面同步；复制、撤销与恢复 | 共享缓存、重叠/独立区域、多表及类别/XY 共同记录已验收；[支持范围与证据](../wayfinder/ppt-portability-fidelity/notes/shared-chart-progress.md)。旧身份无法证明时显示未恢复并拒绝保存；混合图自动轴域、标签布局与气泡半径仍有[外观差异](../wayfinder/ppt-portability-fidelity/notes/mixed-chart-rendering.md) |
| 经典图表类型与样式 | `@web-ppt/edit-core/chart-design` | 图表数据面板中的类型、排列、图例、标题、标签、配色 | 八类图表的兼容转换；遵循工作簿只读规则，类别型与 XY 数据不互转，组合图保留原生结构 |
| 新建图表 | `@web-ppt/edit-core/chart-authoring` 的 `AddChart` | 编辑会话在任意页从零插入原生图表 | ECMA-376 全部 16 种经典类型 + 七类 ChartEx（AlternateContent 双部件与经典回退）；内嵌工作簿与缓存一致；主题强调色与 +mn 字体默认外观；保存后进入既有数据 / 类型 / 样式编辑链；官网入口待产品确认；见[设计](../design/chart-authoring.md) |
| 图表趋势线 / 误差线 / 数据表 | 渲染解析自动加载；`@web-ppt/edit-core/chart-design` 的 `trendlines` / `errorBars` / `dataTable` 字段 | 文件已有元素如实绘制与编辑 | 六种趋势线拟合（类目 x = 1..n，散点实际 x，堆叠图按累计顶 / 占比）、五类误差线取值（堆叠与 3D 图组不画）、数据表替换类目标签带（底部横置类目轴的 2D 图）；公式 / R² 进入两条文本路径与矢量 PDF；官网入口待产品确认；见[设计与对照归因](../design/chart-analysis-rendering.md) |
| 现代图表数据 | `@web-ppt/edit-core/chart-ex` | 现代图表数据面板 | 七类 ChartEx 的分层数据与增删行；保持空值、零、小计身份及工作簿其他内容 |
| 批注编辑 | `@web-ppt/edit-core/comments` | 批注面板：新增、修改、删除、回复 | 字段级历史、恢复和协同；删除父批注时将回复提升为独立批注 |
| 页面适配 | `@web-ppt/edit-core/resize` | 页面尺寸 → 确保适合 | 全稿等比居中；同步文字、表格、效果、母版/版式与批注锚点；组合仅缩放根框；支持仅改画布 |
| 动画库 | `@web-ppt/edit-core/animations`、`@web-ppt/core/animation-timing` | 放映 → 动画库 | `createAnimationEditor(editor)` 支持 query、set、move、update 和 paint。`animationPresets` 列出选项及默认时长。可绘制折线与三次曲线、设置重复和文字顺序，触发器单独播放。无对应关键帧的原生预设在 `AnimStep.fallbackReason` 标记 `unsupported-animation-preset` 并以淡入或淡出显示。含未知时间节点、媒体命令或复合图表构建的时间树保留来源，禁止用动画库替换。 |
| SmartArt 创作 | `@web-ppt/edit-core/smartart` | 插入 → SmartArt、转换为 SmartArt、对象面板 | `createSmartArtEditor(editor)` 的 `add({slideId, rect, layout, nodes})`、`convert(id, layout)`、`switchLayout(id, layout)`，布局见 `SMART_ART_LAYOUTS`。节点文字、层级、排序与助理节点保留，使用布局引擎重排并写出原生五部件。转换跳过空段，缺父级时拒绝。跨稿粘贴新建对象前加载相同扩展 |
| OLE 内部编辑 | `@web-ppt/edit-core/ole` | 嵌入对象数据面板（含 DOCX run 级改字与 XLSX 样式 / 富文本） | 直接 OOXML、CFB Package/Ole10Native 中的 XLSX 单元格及 DOCX 普通段落（含表格单元格内段落）；支持 DOCX 单个 run 改字（相邻格式保留）、XLSX 单元格字体/填充/边框样式与 sharedStrings 富文本读写（含官网面板入口与 LibreOffice 外部验证）；保留未改部件，公式交宿主重算 |
| 放映 | `@web-ppt/viewer-core/present`、`@web-ppt/edit-core/show` | 放映 → 放映与绘图 | `ShowSession` 按文件范围、自定义页序、循环、计时与放映模式推进。演讲者视图共享一份状态，备注、时钟和下一步留在控制窗口。支持本机语言包时可选字幕。自定义放映按目录从 0 连续编号，重排或删除后应重新查询当前编号。自定义页序接口使用从零开始的索引，界面页码从一开始 |
| 墨迹 | `@web-ppt/edit-core/ink` | 放映与绘图 → 绘图工具，放映结束可选保留 | `createInkEditor(editor).add(slideId, strokes)` 插入原生 InkML 与兼容预览。笔、荧光笔、橡皮擦共用页面坐标，激光笔只在当前放映中显示。最后一笔可拟合直线、矩形、椭圆或三角形 |
| 地图 | `@web-ppt/core/chart-ex` | 自动显示具有 geoCache 的 regionMap | 使用文件自带边界，支持压缩缓存、四种投影、孔洞及跨日期变更线；无缓存时保留兼容图，不请求地图服务 |
| EMF+ | `@web-ppt/core/emf-plus` | 按内容自动加载 | 路径、透明色、渐变、基本形状/样条、图片、文字、裁剪、继续对象与 GetDC；未知绘图令 Dual 整体回退，Only 返回 unsupported。打开前 `prepareAdvancedRendering` 只解 `.emf` / `.wmf` 与版式 XML，不解照片/视频。默认 `parse()` 不先 inflate 未引用的 `/media/`、`/embeddings/` 和后页私有部件，当前页在第一次渲染前按名补解 |
| 三维 | `@web-ppt/core/three-d` | 三维外观面板与自动渲染 | XYZ 相机矩阵、正交/透视、挤出、背面和曲线斜角；透视正面仍含原生 SVG 文字；材质/光照及网格为近似。三维标记来自版式 XML，与媒体二次解压无关 |
| 数学公式 | `@web-ppt/edit-core/equations` | 插入 → 公式，选中原公式后可替换 | `parseEquation`、`formatEquation` 转换 UnicodeMath 与常用 LaTeX 子集。普通圆括号保留为可见定界符。UnicodeMath 的分式操作数和脚标参数可用圆括号分组，LaTeX 用花括号分组。支持分式、根式、脚标、大算符、定界符、矩阵、重音、极限与多行。非法输入由 `EquationError.offset` 定位，不可逆结构以 `irreversible-equation` 拒绝。 `createEquationEditor(editor, rasterize)` 接收 SVG 到 PNG 字节的函数，异步 add、insert、replace 先生成回退图，再提交 OMML 原子和历史。 |
| 字体与字形 | `@web-ppt/fonts/glyphs` 及可选 HarfBuzz / Worker / browser 子入口 | 字体与缺字 → 检查 / 本机替换 | 静态 TTF/glyf、合规 EOT、Latin/Han 横排 LTR；保留 UTF-16 簇、定位与许可限制。Cordis 随文稿释放资源；本机字体默认用于预览及图片 / SVG / 矢量 PDF 导出。复杂脚本、变量字体、CFF、WOFF 解压及非 400/700 浏览器样式绑定暂不支持；见[完整范围](font-glyphs.md) |
| 嵌入字体 | `@web-ppt/edit-core/font-embedding` | 字体与缺字 → 将字体嵌入 PPTX | 用户显式选择后写入完整字体或已用字符。读取许可、样式、冲突和恢复要求见[嵌入文稿](font-glyphs.md#嵌入文稿) |
| 导出字体子集化与替代内联 | core 导出选项 `fonts` + `@web-ppt/fonts/subset` / 默认入口 `exportFontFaces` | 导出 PNG / 独立 SVG / 打印 / 图片 ZIP 的字体体积与可移植性 | 嵌入字体按导出范围字符集精确子集化（引擎为宿主注入的 hb-subset wasm，输出确定性字节），无用量家族整脸剔除；替代字体只内联命中切片（含 `unicode-range` / `size-adjust`），独立 SVG 在未装字体的机器上不再回退。子集失败按稳定 reason 回退整字体内联；不传选项产物逐字节不变。实测与验收见[设计与实测](../design/export-font-subset.md) |
| 合并形状 | `@web-ppt/edit-core/merge` | 格式 → 对象 → 合并形状 | `createShapeMerger()` 的 `compute` 返回几何，`apply(editor, ids, operation)` 使用首个 ID 的样式、文字及剪除方向。支持 union、xor、fragment、intersect、subtract。图片保留原文件字节 |
| 打印 | `@web-ppt/core/print` | 文件 → 打印与预览 | `layoutPrintPages` 将筛选后的原始页排成纸张，支持整页、1/2/3/4/6/9 张讲义、备注页和大纲。将返回的 `Presentation` 传给 HTML、图片 PDF 或矢量 PDF 即可复用同一版式 |
| PDF | `@web-ppt/core/pdf` | 导出文档 → PDF | 直接下载图片页面 PDF；默认 2×、隐藏页、动画批次、原生批注/回复、进度和取消 |
| 矢量 PDF | `@web-ppt/core/pdf/vector` 与独立 `/browser` 适配 | 导出文档 → PDF（可搜索文字） | 需要实际且允许嵌入的字体字节；Latin/Han 横排 LTR、基础图形、渐变（含文字渐变与描边）/ 图案 / 图片和对象级特殊效果回退；缺失资源明确失败。已对照 MuPDF / poppler / CoreGraphics / PDFium 四独立实现，支持边界见[实现范围与已知差异](../wayfinder/ppt-portability-fidelity/notes/vector-pdf-implementation.md) |
| MP4 | `@web-ppt/viewer-core/mp4` | 导出文件 → MP4 | `presentationToMp4` 复用视频选项。WebCodecs H.264 要求偶数宽高，启用 `audio` 且有定时媒体时混音为双声道 AAC-LC。AAC 在同配置短流测量预填充，音轨按样本裁剪，需支持 WebCodecs AAC 解码。缺少相应编解码能力分别以 `h264-unavailable` 和 `aac-unavailable` 拒绝。快启文件的样本总量上限为 256 MiB |
| 动态 GIF | `@web-ppt/viewer-core/gif` | 导出文件 → GIF | `presentationToGif` 使用相同的动画分组和切换，默认 10 fps。上限为最长边 1920 px、30 fps、1800 帧、3 亿总像素。延迟使用相邻帧绝对时间取整到百分之一秒后的差值，媒体只支持显式允许的海报 |
| JPEG | `@web-ppt/core/jpeg` | 导出文件 → JPEG 或 JPEG ZIP | `slideToJpeg` 和 `presentationToJpegZip` 共用 PNG 光栅输入，质量为 0 到 1，默认 0.9。ZIP 保留原始页号。相同浏览器、字体与资源下结果可重复，不承诺不同浏览器使用相同的 JPEG 编码器 |
| 视频 | `@web-ppt/viewer-core/video` | 导出文档 → WebM | WebCodecs VP9/VP8、动画/切换、帧率/码率/停留时间。`audio: true` 按 timing 媒体语义混音为 Opus 48kHz 音轨（含 MP4/AAC 提轨）；`videoOverlay: true` 以 `<video>` 当前帧替代海报（处理裁剪、组变换、循环和透明度）。两项均默认关闭。音频素材解码失败终止导出，视频提轨或取帧失败允许保留海报，经 `onWarning` 以稳定 reason 暴露（`video-audio-decode-failed` / `video-overlay-unavailable` / `video-overlay-frame-unavailable`）。含嵌入媒体的文稿必须显式传 `mediaPosters: true`，开启 `audio` / `videoOverlay` 时同样必需：二者只覆盖带 timing 播放语义的媒体，失败时退回海报 |
| 无来源复制 | `@web-ppt/edit-core/generate` | 直接复制，再粘贴到另一文稿 | `copyPortableElements` 直接物化选中子树和资源；支持[公式、艺术字与高级文字效果](portable-rich-text.md)，保留祖先变换，复用生成保存的能力校验 |
| 原生 PPT | `@web-ppt/edit-core/ppt` | 导出文档 → PPT | 生成真正的 CFB/Escher 二进制文件，能力矩阵见下文 |

所有编辑扩展共用 `Editor` 的事务、撤销/重做、恢复及协同补丁。对象扩展更改的原生内容随 PPTX 补丁保存或生成保存一起写出；源资源释放后仍可保存。未知 OLE 宿主格式、布局能力外的 SmartArt 等对象不宣称具备完整内部编辑。

## 动画库播放边界

95 个预设均保存原生时间树。以下 51 个在浏览器按 `unsupported-animation-preset` 回退，另 44 个走现有播放映射，映射不保证与 PowerPoint 逐帧相同。

| 类型 | 预设名 | 浏览器表现 |
|---|---|---|
| 进入 14 | `boomerangIn`、`centerRevolveIn`、`creditsIn`、`curveUpIn`、`dropIn`、`expandIn`、`flipIn`、`peekIn`、`pinwheelIn`、`riseUpIn`、`spinnerIn`、`spiralIn`、`wedgeIn`、`whipIn` | 淡入 |
| 退出 15 | `boomerangOut`、`centerRevolveOut`、`contractOut`、`creditsOut`、`curveDownOut`、`dropOut`、`flipOut`、`peekOut`、`pinwheelOut`、`sinkDownOut`、`spinnerOut`、`spiralOut`、`stretchyOut`、`wedgeOut`、`whipOut` | 淡出 |
| 强调 22 | `blink`、`boldFlash`、`boldReveal`、`brushColor`、`colorPulse`、`complementaryColor`、`complementaryColor2`、`contrastingColor`、`darken`、`desaturate`、`fillColor`、`fontColor`、`growWithColor`、`lighten`、`lineColor`、`objectColor`、`pulse`、`shimmer`、`teeter`、`transparency`、`underline`、`wave` | 从透明度 0 恢复到 1，已可见对象会先消失再出现，颜色类强调不会变色 |

## API 使用

```ts
import { parse } from '@web-ppt/core';
import { prepareAdvancedRendering } from '@web-ppt/core/advanced-rendering';
import { createDoc, Editor } from '@web-ppt/edit-core';
import { createSlideSizeEditor } from '@web-ppt/edit-core/resize';
import { createCommentEditor } from '@web-ppt/edit-core/comments';

await prepareAdvancedRendering(bytes);
const presentation = await parse(bytes, { edit: true, keepPackage: true });
const editor = new Editor(createDoc(presentation));
createSlideSizeEditor(editor).setSize({ w: 1280, h: 720, fit: 'ensureFit' });
const comments = createCommentEditor(editor);
const slideId = editor.doc.slideOrder[0];
const commentId = comments.add(slideId, { author: '审阅者', text: '请核对数据', x: 100, y: 80 });
comments.reply(slideId, commentId, { author: '作者', text: '已核对', x: 100, y: 80 });
const pptx = await editor.save();
```

```ts
import { presentationToPdf } from '@web-ppt/core/pdf';
import { presentationToVideo } from '@web-ppt/viewer-core/video';
import { savePpt, PptSaveError } from '@web-ppt/edit-core/ppt';

const pdf = await presentationToPdf(presentation, { scale: 2, showComments: true });
const webm = await presentationToVideo(presentation, { fps: 24, slideDurationMs: 3000 });
try {
  const ppt = savePpt(editor.doc); // Uint8Array，application/vnd.ms-powerpoint
} catch (error) {
  if (error instanceof PptSaveError) console.log(error.issues); // 页码及原因；不生成半成品
  else throw error;
}
```

图片 PDF 与 WebM 在浏览器中执行；图片 PDF 的文字不可选中。矢量 PDF 的普通文字可搜索，效果回退区域为图片；浏览器图片规范化与局部回退由独立适配入口提供。`savePpt` 可在无 DOM 环境执行。导出不会修改编辑历史或伪造保存点。

## 原生 PPT 保存矩阵

该入口根据当前编辑投影生成一个新 `.ppt`，写入 `PowerPoint Document`、`Current User`、持久化目录、Escher 绘图和 Pictures 流。它保留支持对象的可编辑结构；原文件中未进入统一 Schema 的未知二进制记录不做逐字节保留。母版/主题的有效外观落到导出对象上。

| 内容 | 处理 |
|---|---|
| 页尺寸、顺序、隐藏页 | 保留；1–1000 页，边长 96–5376 px，顶层坐标受 PPT 的 16 位范围约束 |
| 横排文字 | UTF-16 中英文、字体、字号、粗斜体、单下划线、上下标、基础段落对齐/间距/单字符项目符号；PPT 字号量化到整点 |
| 形状 | 原生自定义路径与贝塞尔、纯色/透明填充、首尾两色的线性渐变（含各自透明度）、实线与十种预设虚线、五种默认尺寸箭头、位置、旋转、翻转、形状名 |
| 组合 | 原生嵌套及子坐标系，最多八层 |
| PNG/JPEG | 保留原始图像字节，源文稿释放后仍可写入；四边矩形裁剪写入 cropFrom* |
| 演讲者备注 | 原生 Notes 容器与占位符；保留段落与实际制表符 |
| 自动适应/竖排/多栏/艺术字/复杂字符格式/文字链接 | 明确拒绝 |
| 异形裁剪/图片效果、多色标/非端点色标/径向渐变、图案与图片形状填充、自定义虚线、非默认尺寸箭头 | 明确拒绝 |
| 表格、图表、SmartArt/OLE/墨迹、音视频、公式、三维或其他原生对象 | 明确拒绝，使用 PPTX 保存 |
| 批注、节、动画、页面切换 | 明确拒绝，使用 PPTX 保存 |

协议依据：[MS-PPT DocumentContainer](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-ppt/6254c4d1-5217-4e16-b20d-c04ddcce31c9)。独立 LibreOffice 重开已验证文字、贝塞尔形状、组合、图片与备注，以及四个象限的渐变方向与首尾色、终点透明度和四边裁剪；Windows PowerPoint 真机按用户要求跳过。线性渐变的首尾色由 fillAngle 的符号与 fillFocus 共同决定，读取 `.ppt` 时按 LibreOffice 的 PowerPoint 兼容规则还原，焦点 40–60 读为两侧对称的轴向渐变。

## 验证入口

| 命令 | 验证内容 |
|---|---|
| `npm run test:expanded` | 16 套源码契约：编辑/历史/恢复、两条保存、格式边界、钩子准备扫描、确定性输出 |
| `npm run test:expanded:dist` | 独立导入发布入口，验证跨包共享资源、扩展与渲染 hook；纳入 `verify` |
| `node tooling/test-site-editor-browser.mjs` | 实际官网操作、下载和重开；包含透明三维网格的多倍率像素回归 |
| `npm run test:fixtures:determinism` | 连续两次生成全部固件并逐字节比对 |

三维修正了相机轴映射和“材质改变挤出深度”的旧行为，因此仅更新 showcase 第七页的两条渲染快照。纯色表面直接投影为轮廓，避免设计工具中的大面积网格接缝；文字/纹理的透视三角形使用无重叠硬边遮罩。纹理与文字的三角近似在不同 SVG 阅读器中可能仍有细小接缝。
