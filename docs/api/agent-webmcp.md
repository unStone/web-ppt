# 编辑器 WebMCP 与浏览器 Console CLI

官网编辑器探测到浏览器原生 `document.modelContext.registerTool`（优先）或 `navigator.modelContext.registerTool`（Chrome 146+ 原型回退）时，按需为当前文稿注册工具。浏览器 Agent 与手动编辑共享同一个 Editor、历史、恢复日志及协同补丁；页面不调用模型服务。

当前接口依据 [Chrome Imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api) 和 [WebMCP 草案](https://webmachinelearning.github.io/webmcp/)。Chrome 本地验证可启用 `chrome://flags/#enable-webmcp-testing`；部署使用浏览器要求的 origin trial 配置。两种命名空间均不可用时不加载插件代码块，既有编辑流程零成本继续工作。

## Imperative 工具

| 工具 | 输入 | 结果 |
|---|---|---|
| `ppt_describe` | 可选字符预算 `maxChars` | 当前页面、元素身份与内容 |
| `ppt_element` | 元素 `id`、`query` | 元素当前样式或文字属性 |
| `ppt_lint` | 检查项与阈值 | 现有布局报告 |
| `ppt_render` | `slideNumber`、`format`，可选 `scale` | 自包含原生文字 SVG 或 Base64 PNG |
| `ppt_edit` | 非空 `commands`，可选 `lint` | 原子编辑、受影响对象与布局观察 |
| `ppt_undo` / `ppt_redo` | 空对象 | 同一历史中的撤销或重做 |
| `ppt_save` | 空对象 | 下载 PPTX 副本，返回 `fileName` 与字节数 `bytes` |
| `ppt_info` | 空对象 | 当前文稿摘要（页数、尺寸、对象/字体统计、选中、历史及浏览器 COI 状态） |
| `ppt_a11y` | 可选 `checks`、`slideNumbers` | 确定性无障碍报告（缺替代文字、缺/重标题、阅读顺序偏差、表格标题行与合并格） |
| `ppt_fill` | `template`（`aurora` / `editorial` / `midnight`）、`outline`，可选 `fileName`、`repair`、`requireClean`、`checks`、`fonts` | 按需加载 `@web-ppt/edit-core/fill` 生成原生 PPTX 并触发下载交付，返回统计、绑定、修复与 lint（不返回整份 Base64） |
| `ppt_export` | `format`（`svg` / `png` / `jpeg` / `pdf` / `html` / `jpegZip` / `imageZip`），单页需 `slideNumber`，可选 `scale`、`quality`、`download`、`fileName` | 走串行文件任务导出并下载（单页 `download: false` 可直接返回数据） |

核心 8 个工具的输入 Schema 与[命令工具面](agent-command-tools.md)相同，并展开根对象；工具绑定当前文稿，不需要 `sessionId`。

```js
const ctx = document.modelContext ?? navigator.modelContext;
const tools = await ctx.getTools();
const info = tools.find(tool => tool.name === 'ppt_info');
const result = JSON.parse(await ctx.executeTool(info, {}));
```

## Declarative HTML 表单

导出文件弹窗（`editor-export-tools.ts`，`toolname="ppt_export_dialog"`）与打印与预览弹窗（`editor-print.ts`，`toolname="ppt_print_dialog"`）为 `<form>` 及控件提供标准 `toolname`、`tooldescription`、`toolparamdescription` 属性，均**不启用 `toolautosubmit`**，保留用户确认后再提交的安全边界。

## Browser Console CLI（`?cli=1`）

`packages/site/src/editor-browser-cli.ts` 提供 `attachBrowserCli` / `maybeAttachBrowserCli`，仅在 URL 带 `?cli=1` 或显式调用时将 `window.webPptCli` 挂载到浏览器控制台，并按需懒加载与 WebMCP 同构的工具执行器：

- 方法：`help()`、`coiStatus()`、`info()`、`describe()`、`element()`、`lint()`、`a11y()`、`edit()`、`undo()`、`redo()`、`render()`、`fill()`、`export()`、`save()`、`dispose()`。
- 默认 URL 不挂载 `window.webPptCli`，也不加载 WebMCP 插件代码块。

## 边界与生命周期

| 边界 | 行为 |
|---|---|
| 探测与清理 | 优先 `document.modelContext`，回退 `navigator.modelContext`；注销同时触发 `AbortSignal` 与 `unregisterTool(name)`（如宿主提供） |
| 写入 | 每次重新核对当前文稿、编辑模式、只读状态、旧 PPT 转换确认和文件任务状态 |
| 并发 | 文稿内调用串行；切换和关闭先注销、取消工具，再等待真实资源使用结束 |
| 取消 | 未提交的命令拒绝；已经提交的命令保留，过期观察返回 `lint.status: failed` |
| 保存 | 生成期间文稿变化则拒绝；下载交付成功后才确认保存点，失败保留脏状态 |
| 字体 | 使用浏览器真实测字；系统字体库存无法精确取得时，`ppt_lint` 字体检查返回 `font-inventory-required`，`ppt_fill` 未显式传入 `fonts` 时默认运行不依赖字体库存的 6 项检查，不伪造库存 |
| 资源 | 图片尺寸与对比度使用真实浏览器解码；无法加载或解码时明确报错 |

调用返回 `{ ok: true, value }` 或 `{ ok: false, error }`，沿用 Agent 的定位字段。额外 reason 包括 `aborted`、`document-unavailable`、`document-not-writable`、`document-busy`、`document-stale`、`document-changed` 与 `canvas-unavailable`；既有命令和 lint 的 reason 原样保留。

`npm run test:webmcp` 覆盖双命名空间注册与 `unregisterTool` 清理、12 个工具的真实编辑/模板填充/无障碍审计/导出/保存重开、声明式表单与 WebM 导出选项、Browser Console CLI、历史、IndexedDB 恢复、协同及取消生命周期。注册平台边界替身用于确定性取消与失败注入；原生浏览器发现和调用另行验收，不能将替身断言记为 origin trial 验证。
