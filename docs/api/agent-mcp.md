# 本机 CLI、MCP server 与 Agent Skills

`@web-ppt/agent-mcp` 提供本地终端 CLI（`web-ppt-agent` / `web-ppt`）、本地 stdio MCP server 与 5 份 Agent Skills。它复用 [命令工具面](agent-command-tools.md) 与 [模板填充生成](agent-template-fill.md)，不包含模型、HTTP 服务、远程传输、字体字节或光栅化器。文稿只在调用方指定的本地路径读写，所有命令与工具调用不发起网络请求。

## 安装与运行时配置

```bash
npm i @web-ppt/core @web-ppt/edit-core @web-ppt/agent-mcp
web-ppt-agent              # 默认启动 stdio MCP server（向后兼容）
web-ppt-agent mcp          # 显式启动 stdio MCP server
web-ppt-agent --help       # 查看全部终端 CLI 子命令
```

无配置启动时，结构化读出、元信息查询、无障碍审计、文档对比、结构校验、几何 lint、编辑与保存均可直接使用。文字/字体检查、模板填充与 SVG 渲染需要真实 `measureText`，PNG 渲染还需要 `rasterize`。通过 `--config <本地 JSON 文件>` 注入：

```json
{
  "measureModule": "/absolute/path/runtime.mjs",
  "rasterizerModule": "/absolute/path/runtime.mjs",
  "fonts": {
    "available": ["Arial", "Calibri"],
    "embedded": []
  }
}
```

模块分别导出同名函数；相对路径按配置文件所在目录解析，只指向调用方明确选择的本地文件，不下载模块。`fonts` 为可选字段，供需要字体库存的 `lint` / `fill` 使用。

编程宿主可用 `createAgentMcpServer(options)` 注入同一组选项，或直接创建 `AgentMcpSessionManager`。

初始化的 `serverInfo.version` 与 `--version` 唯一读取自身公开的 `@web-ppt/agent-mcp/package.json`。自行打包 Node 宿主时须保留该元数据的可解析性；源码与发布产物握手均校验版本一致。

## 终端 CLI 子命令

所有数据子命令向 stdout 输出确定性 JSON（`{ ok: true, value }`，支持 `--pretty`），错误与运行日志写 stderr（`{ ok: false, error }`）。`--commands` 与 `--outline` 均支持内联 JSON、`@<本地文件>` 或 `-`（从 stdin 读取）。

| 子命令 | 说明 |
|---|---|
| `info <file>` | 页数、尺寸、来源格式（`pptx`/`ppt`）、隐藏页、节、母版/版式、声明与嵌入字体（`collectFonts`）及媒体/图表/SmartArt/批注/备注统计 |
| `describe <file> [--max-chars <n>] [--id-prefix <p>]` | 输出页面、元素稳定 ID、占位符、外框、段落与备注结构 |
| `element <file> --id <id> --query <q> [--cell r,c] [--range s,e]` | 读取单个元素的 `describe`/`fill`/`stroke`/`effects`/`crop`/`link`/`run`/`paragraph`/`body`（`--range` 支持 `s,e`、`p:r:off,p:r:off` 或 JSON） |
| `lint <file> [--checks <csv\|all>] [--config <json>] [--fail-on-issues]` | 执行布局检查；未注入测字时默认跑几何项，显式请求文字/字体检查缺注入时诚实拒绝 |
| `render <file> --slide <n\|all> --format <svg\|png> [--out <path\|dir>] [--scale <n>] [--config <json>]` | 无 Office 渲染单页或全部页面为原生 SVG / PNG 并原子落盘 |
| `edit <file> --commands <json\|@file\|-> [--out <dest.pptx>] [--dry-run] [--lint <csv>] [--config <json>]` | 单事务原子执行命令并返回编辑后布局观察；必须指定 `--out` 或 `--dry-run` |
| `fill --template <aurora\|editorial\|midnight\|path> --outline <json\|@file\|-> --out <dest.pptx> [--no-repair] [--allow-issues] [--checks <csv>] [--config <json>]` | 按内置或本地 `.pptx`/`.potx` 模板与大纲生成原生可编辑 PPTX |
| `a11y <file> [--fail-on-issues]` | 纯结构无障碍审计（缺 `altText`、缺/重标题、阅读顺序偏差、表格缺标题行与合并单元格） |
| `diff <baseFile> <targetFile>` | 基于 `describePresentation` 的确定性结构对比（新增/删除/修改页、元素文本/外框/属性与备注差异） |
| `validate <file>` | 魔数（`PK`/`D0CF11E0`）+ ZIP 安全预检 + 解析 + `describe` 寻址校验 + 几何 `lint` 一键体检 |
| `mcp [--config <json>]` | 显式启动本机 stdio MCP server（无参数或仅传 `--config` 时默认进入此模式） |
| `help` / `--help` / `--version` | 输出 CLI 用法与当前包版本 |

退出码约定：`0` 成功；`1` 运行/文档/保存失败，或开启 `--fail-on-issues` 且检出问题（stdout 仍保留完整 JSON 报告），或 `validate` 未通过；`2` 参数、未知选项、URL 路径（`invalid-path`）或 JSON 解析错误。

## MCP 工具

无参数启动 `web-ppt-agent` 或 `web-ppt-agent mcp` 时，stdout 只传 JSON-RPC，启动日志写 stderr。stdin EOF、SIGINT、SIGTERM 和 `ppt_close` 都会释放文档资源。

| 工具 | 必要输入 | 结果 |
|---|---|---|
| `ppt_open` | 本地 `path` | `sessionId` 与解析后的绝对路径 |
| `ppt_info` | `sessionId` | 当前文稿页数、尺寸、版式/母版/节、隐藏页、备注页与元素类型统计 |
| `ppt_describe` | `sessionId` | 当前页面与元素结构 |
| `ppt_element` | `sessionId`、`id`、`query` | 单元素 describe 或当前样式 |
| `ppt_lint` | `sessionId`，可选检查项与阈值 | 当前布局报告 |
| `ppt_render` | `sessionId`、`slideNumber`、`format`，可选输出 `path` | SVG / PNG 数据及可选输出路径 |
| `ppt_edit` | `sessionId`、非空 `commands`，可选 lint | 原子编辑、受影响 ID 与页内 lint |
| `ppt_undo` / `ppt_redo` | `sessionId` | 历史结果与编辑后观察 |
| `ppt_save` | `sessionId`、输出 `path` | 保存模式、OPC 统计与路径；不返回整份 Base64 |
| `ppt_fill` | `template`（内置名或本地路径）、`outline`、输出 `path` | 原生生成 PPTX 路径、字节数、绑定 ID、修复记录、lint 与 describe |
| `ppt_close` | `sessionId` | 关闭确认 |

工具的根输入 Schema 展开到顶层 `properties`，避免客户端把数组或数字强制转换为字符串。命令字段和失败 reason 与[命令工具面](agent-command-tools.md)一致。`ppt_save` 与 `ppt_fill` 先原子写入目标，再返回结果（不返回整份 Base64）；底层需要字节时仍由 `AgentMcpSessionManager.save()` 提供。

## 会话与文件边界

- 同一 `sessionId` 的操作串行执行；保存和渲染的文件写入完成后，才执行下一项操作或完成关闭。
- 会话在打开成功后才公开。关闭时先取消活动 lint / render，再释放文档；后续调用返回 `session-disposed` 或 `target-not-found`。
- URL 不作为文件路径接受。打开、模板读取、保存和渲染只使用调用方给出的本地路径。
- 保存使用同目录临时文件、同步关闭和 rename；失败删除临时文件，不留下半份 PPTX。
- `ppt_save` 与 `edit` 根据包状态自动选择补丁或生成保存，不另造保存语义。
- 文件写入成功后才确认保存点；生成或写入失败保留文稿的脏状态。

错误以 `isError`（MCP）或 stderr JSON（CLI）返回，包含 `reason`、`message`、`commandIndex`、`elementId`、`slideNumber`。编辑失败不修改文稿或历史；lint 观察失败与已提交编辑分开表示。

## Agent Skills

`packages/agent-mcp/skills/` 随包发布 5 份遵循 Agent Skills 规范、均可通过 `skills-ref validate` 校验的 Skill：

- `skills/web-ppt/SKILL.md`：本机 MCP 工具循环（打开 → describe → 编辑 → lint → render → 保存 → 关闭）；
- `skills/web-ppt-cli/SKILL.md`：终端与无 MCP 环境下的 `web-ppt-agent` CLI 工作流；
- `skills/web-ppt-template-fill/SKILL.md`：按大纲与模板从零生成原生 PPTX 的工作流；
- `skills/web-ppt-audit/SKILL.md`：布局 7 项 lint + 结构无障碍 `a11y` + 字体审计修复闭环；
- `skills/web-ppt-webmcp/SKILL.md`：浏览器原生 WebMCP 与 Console CLI 协同指南。
