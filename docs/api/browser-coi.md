# 浏览器 Cross-Origin Isolation（COI）支持

Web-PPT 默认在普通浏览器上下文中运行（解析、渲染、编辑、字体子集化、PDF / WebM / MP4 / GIF 导出均不强制要求跨源隔离），同时提供**默认关闭、按需启用**的 Cross-Origin Isolation（COI）支持，以便在启用 `SharedArrayBuffer`、多线程 WASM 或高精度计时时无缝工作。

## 为什么默认关闭

1. **首屏零成本与无闪刷**：GitHub Pages 等静态托管无法下发自定义 HTTP 响应头，依赖 Service Worker 注入头时必须经过一次额外重载；默认关闭可避免首屏 LCP 劣化和不必要的 Service Worker 驻留。
2. **保护未保存编辑**：编辑中触发页面重载会中断当前会话，因此未保存的脏文稿明确拒绝自动重载（返回 `reason: 'dirty-document'`）。
3. **第三方外链兼容**：严格 `COEP: require-corp` 会拦截未声明 CORP/CORS 头的第三方图片或音视频；默认策略为 `credentialless`，仅在显式需要兼容不支持 `credentialless` 的浏览器（如部分 Safari 版本）时切换到 `require-corp`。

## 两种启用方式

### 1. 原生 HTTP 响应头（推荐用于本地开发、预览与自托管）

`packages/site` 与 `packages/viewer` 的 Vite 配置默认不附加 COI 头；通过环境变量 `VITE_COI` 按需开启：

```bash
# 默认策略：COEP: credentialless
VITE_COI=1 npm run dev

# 严格策略：COEP: require-corp（面向不支持 credentialless 的 Safari 等环境）
VITE_COI=require-corp npm run dev
```

开启后，`server.headers` 与 `preview.headers` 统一注入：

| 响应头 | 值 |
|---|---|
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Embedder-Policy` | `credentialless`（默认）或 `require-corp` |
| `Cross-Origin-Resource-Policy` | `same-origin` |

生产环境使用 Nginx / Cloudflare / Vercel 等自托管时，直接配置上述三个响应头即可获得 `mode: 'native'` 隔离，无需注册 Service Worker。

### 2. 静态托管（GitHub Pages）Opt-in Service Worker

站点产物包含零外部依赖的 `coi-serviceworker.js`（位于 `packages/site/public/coi-serviceworker.js`，构建时原样输出至 `dist/coi-serviceworker.js`），配套客户端控制层 `packages/site/src/coi.ts`：

- 在 URL 附加 `?coi=1`（默认 `credentialless`）或 `?coi=require-corp` 即可按需启用并持久化偏好；
- 附加 `?coi=0` 主动注销 Service Worker 并清除本地偏好；
- 无 `?coi` 参数且未持久化开启时，`initCoiFromLocation()` 零网络、零 Service Worker 注册、零重载。

## 客户端控制与诊断接口（`packages/site/src/coi.ts`）

| 导出 | 说明 |
|---|---|
| `getCoiStatus()` | 同步、零副作用探测当前隔离态（Node / Worker / 浏览器安全调用） |
| `enableCoi(options?)` | 注册 `coi-serviceworker.js`（自动适配 `BASE_URL` 子路径如 `/web-ppt/`），按需重载；带脏文稿保护与单次防死循环守卫 |
| `disableCoi(options?)` | 清除本地偏好并注销 `coi-serviceworker.js`；有未保存改动时拒绝重载 |
| `initCoiFromLocation(options?)` | 按 URL `?coi=...` 或持久化偏好自动初始化；默认零开销 |

`CoiStatus` 返回字段：`isolated`、`sharedArrayBuffer`、`atomics`、`secureContext`、`serviceWorkerSupported`、`mode`（`'native' | 'service-worker' | 'disabled'`）、`policy`（`'credentialless' | 'require-corp'`）与稳定 `reason`：

| `reason` | 含义 |
|---|---|
| `ok` | `self.crossOriginIsolated === true`，跨源隔离已生效 |
| `disabled` | 未启用 COI（默认状态） |
| `insecure-context` | 非 HTTPS / 非 localhost 安全上下文，无法注册 Service Worker 或启用隔离 |
| `service-worker-unavailable` | 浏览器不支持或禁用了 Service Worker |
| `cross-origin-iframe` | 页面被跨源 iframe 嵌入，子文档无法单独获得跨源隔离 |
| `header-not-applied` | Service Worker 已注册/接管，但当前文档尚未经过带头导航（需重载或宿主阻止了响应头） |
| `dirty-document` | 当前文稿存在未保存改动，已阻止自动重载以防数据丢失 |
| `reload-loop-guarded` | 当前会话已执行过一次 COI 重载但仍未隔离，已自动熔断防止无限刷新 |

独立查看器（`packages/viewer`）在 `window.__webPptCoiStatus` 上暴露只读诊断属性，并支持通过 `?coi=1` / `?coi=0` 启停。

## 兼容性与功能边界

| 能力 | COI 下的行为与防护 |
|---|---|
| **演讲者双窗口**（`packages/site/src/show-stage.ts`） | `window.open('', '_blank', ...)` 打开同源 `about:blank` 观众窗，在 `COOP: same-origin` 下保持同源上下文；若受 COOP 或弹窗策略拦截导致 `child.document` 不可访问，捕获异常并回退为明确提示，不崩溃。 |
| **打印视图**（`packages/viewer/src/main.ts`） | 优先 `window.open` 新窗口打印；若被弹窗拦截或 COOP 隔离阻止文档写入，自动平滑回退到同源隐藏 `<iframe sandbox="allow-modals allow-same-origin" srcdoc>` 打印（与编辑器一致）。 |
| **内嵌媒体 / 字体 / Worker** | 内嵌图片与音视频均为同源 `blob:`/`data:`，不受 COEP 影响；`coi-serviceworker.js` 同时为同源脚本、Worker 与 WASM 补齐隔离头与 `CORP: same-origin`，并跳过 `only-if-cached` 非同源请求及 `status === 0` 不透明响应。 |
| **外部字体 CDN 与远程样本** | jsDelivr 带 `ACAO: *` 与 `CORP: cross-origin`；GitHub Pages 样本源带 `ACAO: *`。采用默认 `COEP: credentialless` 可同时兼容无 CORP 头的第三方外链资源。 |

## 验证

运行独立验证脚本：

```bash
node tooling/test-browser-coi.mjs
```

覆盖 `coi.ts` 全状态机单测、`coi-serviceworker.js` 响应头与消息单测、Vite 配置核查，以及本机 Headless Chrome 下默认关闭、原生 HTTP 响应头（`crossOriginIsolated === true` + `SharedArrayBuffer` + `Atomics`）和 `coi-serviceworker.js` 静态托管重载隔离三组端到端实测。
