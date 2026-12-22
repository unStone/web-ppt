# 本机 MCP server 与 Agent Skill

`@web-ppt/agent-mcp` 提供本地 stdio MCP server 和 `web-ppt` Agent Skill。它复用 [命令工具面](agent-command-tools.md)，不包含模型、HTTP 服务、远程传输、字体字节或光栅化器。文稿只在调用方指定的本地路径读写，工具调用不发起网络请求。

## 启动与配置

```bash
npm i @web-ppt/core@next @web-ppt/edit-core@next @web-ppt/agent-mcp@next
web-ppt-agent
```

无配置启动时，结构化编辑、几何 lint（`element-overlap`、`off-canvas`）和保存可用。`ppt_render` 在这种模式下不可用：SVG 需要真实 `measureText`，返回 `node-measure-required`；只注入测量后 PNG 还需要 `rasterize`，返回 `node-rasterizer-required`。显式请求文字检查返回 `measurement-required`。两个函数通过本地 JSON 配置注入：

```json
{
  "measureModule": "./measure.mjs",
  "rasterizerModule": "./rasterize.mjs"
}
```

```bash
web-ppt-agent --config ./web-ppt-agent.json
```

模块路径相对于 JSON 文件解析，只指向调用方明确选择的本地文件，不下载模块；`--config` 的文件路径相对于当前工作目录。模块分别导出与键同名的函数：

| 模块 | 导出 | 契约 |
|---|---|---|
| `measureModule` | `measureText(text, run, scale) => number` | 同步函数，必须覆盖服务器会渲染的全部文本；真实字宽来自宿主提供的字体，例如用 `harfbuzzjs` 整形。`@web-ppt/fonts/glyphs` 的 `withFontMeasurement` 只为回调里出现过的文本准备字宽，不能直接作为这个模块 |
| `rasterizerModule` | `rasterize(svg, { width, height }) => Uint8Array` | SVG 只带 `viewBox`，目标像素尺寸由第二个参数给出；`ppt_render` 的 `scale` 默认 2 |

两个模块的最小实现如下，`harfbuzzjs` 与 `@resvg/resvg-js` 由宿主安装，字体文件放在模块旁边：

```js
// measure.mjs：用一个常规字重的 TTF 量所有 run；粗体、斜体与按文种选字体由宿主扩展
import { readFile } from 'node:fs/promises';
import * as hb from 'harfbuzzjs';

const face = new hb.Face(new hb.Blob(new Uint8Array(await readFile(new URL('./NotoSerif-Regular.ttf', import.meta.url)))));
const font = new hb.Font(face);

export function measureText(text, run, scale) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  buffer.setDirection(hb.Direction.LTR);
  hb.shape(font, buffer);
  let em = 0;
  for (const { xAdvance } of buffer.getGlyphPositions()) em += xAdvance / face.upem;
  return em * run.size * scale * (run.baseline ? 0.65 : 1) + (run.spacing ?? 0) * text.length;
}
```

```js
// rasterize.mjs：按第二个参数给出的目标像素宽度光栅化
import { Resvg } from '@resvg/resvg-js';

export function rasterize(svg, { width }) {
  return new Resvg(svg, { background: 'white', fitTo: { mode: 'width', value: width } }).render().asPng();
}
```

stdout 只传 JSON-RPC；启动日志写 stderr。stdin EOF、SIGINT、SIGTERM 和 `ppt_close` 都会释放文档资源。

编程宿主可用 `createAgentMcpServer(options)` 注入同一组选项，或直接创建 `AgentMcpSessionManager`。

初始化的 `serverInfo.version` 是当前安装包的软件版本，唯一读取自身公开的 `@web-ppt/agent-mcp/package.json`。自行打包 Node 宿主时须保留该元数据的可解析性；源码与发布产物握手均校验版本一致。

## 工具

| 工具 | 必要输入 | 结果 |
|---|---|---|
| `ppt_open` | 本地 `path` | `sessionId` 与解析后的绝对路径 |
| `ppt_describe` | `sessionId` | 当前页面与元素结构 |
| `ppt_element` | `sessionId`、`id`、`query` | 单元素 describe 或当前样式 |
| `ppt_lint` | `sessionId`，可选检查项与阈值 | 当前布局报告 |
| `ppt_render` | `sessionId`、`slideNumber`、`format`，可选 `scale` 与输出 `path` | SVG / PNG 数据及可选输出路径；需要配置注入，否则返回 `node-measure-required` / `node-rasterizer-required` |
| `ppt_edit` | `sessionId`、非空 `commands`，可选 lint | 原子编辑、受影响 ID 与页内 lint |
| `ppt_undo` / `ppt_redo` | `sessionId` | 历史结果与编辑后观察 |
| `ppt_save` | `sessionId`、输出 `path` | 保存模式、OPC 统计与路径；不返回整份 Base64 |
| `ppt_close` | `sessionId` | 关闭确认 |

工具的根输入 Schema 展开到顶层 `properties`，避免客户端把数组或数字强制转换为字符串。命令字段和失败 reason 与 004 一致。`ppt_save` 先原子写入目标，再返回结果；底层需要字节时仍由 `AgentMcpSessionManager.save()` 提供。

## 会话与文件边界

- 同一 `sessionId` 的操作串行执行；保存和渲染的文件写入完成后，才执行下一项操作或完成关闭。
- 会话在打开成功后才公开。关闭时先取消活动 lint / render，再释放文档；后续调用返回 `session-disposed` 或 `target-not-found`。
- URL 不作为文件路径接受。打开、保存和渲染只使用调用方给出的本地路径。
- 保存使用同目录临时文件、同步关闭和 rename；失败删除临时文件，不留下半份 PPTX。
- `ppt_save` 根据包状态自动选择补丁或生成保存，不另造保存语义。
- 文件写入成功后才确认保存点；生成或写入失败保留文稿的脏状态。

错误以 `isError` 返回，JSON 包含 `reason`、`message`、`commandIndex`、`elementId`、`slideNumber`。编辑失败不修改文稿或历史；lint 观察失败与已提交编辑分开表示。

## Agent Skill

`skills/web-ppt/SKILL.md` 遵循 Agent Skills 规范，可用 `skills-ref validate` 校验。它指导 Agent 使用「打开 → describe → 编辑 → lint → render → 保存 → 关闭」循环，并说明稳定 ID、Base64 图片字节、常见 reason 和保存边界。宿主允许 shell 时，可用本地 `base64` 工具取得图片字节，不能用猜测内容替代。
