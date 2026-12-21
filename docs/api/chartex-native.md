# ChartEx 按需原生解析

原生实现已提供；完整 Office 保真验收仍在进行。SDK 默认继续使用文件中的 Office 预览，宿主可显式启用：

```ts
import { parse, setChartExParser } from '@web-ppt/core';
import { parseChartEx } from '@web-ppt/core/chart-ex';

setChartExParser(parseChartEx);
const presentation = await parse(file, { edit: true, keepPackage: true });
// 文稿在打开时固定解析能力；关闭 hook 不改变已经打开的惰性页面或编辑投影。
setChartExParser(null);
```

`renderChartExXml(xml, width, height, env)` 可单独输出 `SlideElement[]`。`env.readPart` 只读取 OPC 包内字节，
不访问外部工作簿或网络。两个入口均无 DOM 依赖，输出复用现有屏幕、独立 SVG、PNG 与打印路径。
官网和查看器已使用 `@web-ppt/core/modern-charts` 检查内容类型并自动按需加载；普通文件不下载布局模块，
加载失败保留来源预览。SDK 默认入口行为不变，完整真实语料与 Office 原生保真验收仍单独登记。

| 类型 | 实现 | 明确的退化 |
|---|---|---|
| 树状图 | 稳定面积排序、squarify、父标签、类别图例与点颜色 | 父路径歧义、负面积、重复完整叶路径、权重下溢回退 |
| 旭日图 | 父子权重、分层圆弧、短分支、整圆 | 同上；零值和空值不产生面积 |
| 直方图 / Pareto | 固定宽度/数量、Scott 自动分箱、左右闭合、上下溢出、类别聚合、累计百分比 | 无观测、无效边界、超限分箱回退 |
| 箱线图 | inclusive/exclusive 四分位、1.5 IQR 须、均值、内部点及异常点 | 空系列回退；隐藏异常点时仍为可见均值保留坐标范围 |
| 瀑布图 | 正负增量、累计连接、小计重置、点颜色 | 累计值非有限时回退 |
| 漏斗图 | 按源顺序居中的比例横条、类别与数值标签 | 负宽度、无正值回退 |
| 地图 | 使用文件自带 geoCache 边界：压缩缓存、四种投影、孔洞及跨日期变更线 | 无 geoCache 时 Office fallback；不附带或下载地图数据 |
| 未知类型 | Office fallback | — |

输入按命名空间识别，不依赖 XML 前缀。`dataId`、维度、点索引和类别长度必须唯一且对应；稀疏数值保持
`null`，空字符串不能变成零。定义名称与 A1 矩形范围可解析到内嵌工作簿，缓存与工作簿冲突时整对象回退。
公式计算、外链、歧义名称、错误单元格和缺失工作簿不会被猜测为有效数据。

解析器参考 Microsoft 的 [数值维度](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/37fbbd78-c3e6-4f33-9d0b-3fe428ad1c09)、
[系列布局属性](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/1ff5c9ad-828a-4d0c-be72-07754eba3588)与
[分箱定义](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/2e5dfc5a-d3b7-4390-bc00-188a2fefcb3a)。
自动布局的像素位置、字体和样式不声明与所有版本 Office 等价。

图表保持原子框架身份。画布可移动、复制、删除整图，不能单独编辑解析生成的孩子；源 ChartEx、工作簿和
MC 回退依赖继续保留。补丁保存、原包释放后的生成保存、恢复与外部补丁回放均保留源图表字节。
通用 OPC 子包继续只处理字节；主题/母版的派生视图及编辑文档接收新保存包时才继承解析上下文。
高级宿主自行派生解析包时可调用 `inheritPptxParsingContext(source, target)`，目标须属于同一文稿。

| 验证 | 证据与边界 |
|---|---|
| 默认回归 | `npm run test:chartex`；确定性八页固件，数学边界、命名空间、两条文本路径、编辑与保存 |
| 真实漏斗 | `node tooling/test-chartex-native.mjs --corpus`；额外验证真实漏斗原生输入与缓存冲突回退 |
| 真实浏览器 | `npm run test:editor:functional`；八页屏幕、独立 SVG 解码、PNG 像素与打印 HTML |
| LibreOffice | `npm run test:chart-media:libreoffice`；统一清单的无修复打开与 PDF 导出，不能单独证明原生布局等价 |
| Windows PowerPoint | 16.0 Build 4266 的交互桌面探针可打开八页固件及真实漏斗，但均显示图片；不构成原生布局 oracle |
| 体积 | `tooling/check-chartex-boundary.mjs`；默认 core/worker 不含布局与工作簿实现，独立 OPC 不引入 core |

## 原始 PowerPoint 输入与已知差异

使用 `node tooling/test-chartex-powerpoint.mjs --fetch` 在本地获取缺失的三份完整 PPTX，按[来源清单](../../fixtures/chartex-corpus.json)核对文件长度、SHA-256 和内嵌工作簿。去掉 `--fetch` 可离线复验。原件只保留在忽略的 `corpus/chartex/`，输出与 Chrome 对照图保存在 `out/chartex-powerpoint/`。

| 类型 | 证据、许可与验收边界 |
|---|---|
| 瀑布 | [pptx-automizer 固定提交](https://github.com/singerla/pptx-automizer/blob/7b8bc72508c14c99298f814b1a2f44bc1aeecd0a/__tests__/pptx-templates/ChartWaterfall.pptx)的德文样本来自[MIT 仓库](https://github.com/singerla/pptx-automizer/blob/7b8bc72508c14c99298f814b1a2f44bc1aeecd0a/LICENSE)，[python-pptx 讨论附件](https://github.com/scanny/python-pptx/issues/583#issuecomment-570254017)含英文原件。两份模板均未单列再分发许可。两者声明 PowerPoint 16.0000，Choice 为 cx1，回退为 PNG。8 个类别和数值与各自内嵌工作簿逐点一致，含两个负值和 0、4、7 三个小计。原生投影均有 36 个子元素，柱体方向与小计位置可对照，标题、逐柱标签、图例和刻度与预览图仍有差异 |
| 漏斗 | [LibreOffice 固定输入](https://github.com/LibreOffice/core/blob/5c7c41ef9e216bbe95dd6b5e8770ee6483728d55/chart2/qa/extras/data/pptx/funnel-pp1.pptx)声明 PowerPoint 来源，二进制独立权利待核清。原生投影 12 个子元素，隐藏系列不混入。条宽与留白尚未证明等价 |
| 树状 | LibreOffice 的 treemap.xlsx 有稀疏父级与重复标签，未找到带明确来源及可用许可的 PowerPoint 原始 PPTX。真实父层级继承、留白与回退未验 |
| 旭日 | sunburst.xlsx 仅提供工作簿数据。缺原始 PPTX 和单独可用的预览资产许可，层序映射、短分支与原生环形几何未验 |
| 直方图 / Pareto | SimpleHistogram.xlsx 和 paretoLine.xlsx 可核对公式来源，缺 PowerPoint 原件及对应许可。分箱边界、累计轴及 MC 回退未验 |
| 箱线 | boxWhisker.xlsx 仅覆盖数据来源，缺 PowerPoint 原件及对应许可。分位数、异常点和原生标记的视觉位置未验 |
| 地图 | regionMap.xlsx 提供 geoCache 读取证据，缺可授权的 PowerPoint 原件及其回退图。地图边界和投影的跨平台一致性未验 |

未取得原件的五类沿用[上游清单的许可边界](../../fixtures/chartex-corpus.json)。核查范围包括 LibreOffice 的 chart2 PPTX 目录、python-pptx 公开附件及 pptx-automizer、pptx-ts、openpptx、OpenPresentation、OfficeCLI 的测试目录。单有应用程序元数据无法排除生成器写入，另核对模板来源和结构。以上实测覆盖 Chrome 的屏幕路径、独立 SVG 和修改备注后两条保存路径重开，不包含本轮 Windows PowerPoint 桌面实测。

因此 [语料票](../wayfinder/ppt-data-fidelity/tickets/002-chartex-fallback-corpus.md)、
[层级票](../wayfinder/ppt-data-fidelity/tickets/003-chartex-hierarchy-rendering.md)、
[统计票](../wayfinder/ppt-data-fidelity/tickets/004-chartex-statistical-rendering.md)及
[集成票](../wayfinder/ppt-data-fidelity/tickets/007-v08-integration-readiness.md)保持开放。
