# 查看器与渲染

`@web-ppt/core` 负责解析 / 渲染 / 导出，`@web-ppt/viewer-core` 在其上提供导航、缩放、搜索、动画批次与播放。本文覆盖只读查看器的公开入口；编辑器见[编辑器接入](editor.md)，格式能力与边界见[格式能力](format-capabilities.md)与[格式限制](format-limitations.md)。

## 安装

```bash
npm i @web-ppt/core @web-ppt/viewer-core
```

## 基本用法

```ts
import { parse, slideToSvgFile, presentationToPrintableHtml } from '@web-ppt/core';
import { Viewer } from '@web-ppt/viewer-core';

const pres = await parse(file);                       // File | Blob | ArrayBuffer | Uint8Array
const viewer = new Viewer(container, pres, { animate: true, autoAdvance: true });

viewer.next();                                        // 有待播动画时先播动画，否则翻页
viewer.playNextAnimation();                           // 单独推进一批动画
viewer.finishAnimations();                            // 跳到本页动画终态
viewer.setZoom(1.5);
viewer.search('关键词');                               // → 命中的页索引数组
const png = await viewer.exportPng(2, viewer.index);  // → Blob

// 想让视频 / 音频真的能播（会引入 foreignObject，仅屏幕预览可用）。
// 视频带原生控件；音频不露控件，点击喇叭封面播放 / 暂停（宿主放映层应把 [data-media-toggle] 排除出「点击翻页」）
const v2 = new Viewer(container, pres, { media: 'player' });
// 动画时间线里的媒体调用（如上一动画之后自动播放）被浏览器拒绝时，容器收到该事件
container.addEventListener('web-ppt-playback-error', (e) => console.warn((e as CustomEvent).detail));
// 触发器动画（PowerPoint 的「单击下列对象时开始效果」）由 Viewer 自己处理：点到触发形状只播它的序列，
// 主序列进度不变；这次点击不会冒泡到宿主挂在祖先上的「点到幻灯片就前进」监听。
// 触发形状带 data-ppt-trigger；监听若挂在查看器容器自身或捕获阶段，stopPropagation 挡不住，用这个标记排除

const svg = await slideToSvgFile(pres, pres.slides[0]);
const html = await presentationToPrintableHtml(pres); // 浏览器打印即得 PDF
// 有动画的页按点击批次展开成多页，逐步揭示的结构不会被压平
const stepped = await presentationToPrintableHtml(pres, { animationSteps: true });
```

`exportPng(scale = 2, i = viewer.index)` 把第 `i` 页（从 0 开始的页索引）渲染成 PNG：`scale` 是相对页面尺寸的放大倍数，1280×720 的页面在默认倍率下得到 2560×1440；省略 `i` 时导出当前页，`viewer.index` 随翻页变化。

宿主移除查看器（路由切换、组件卸载）或在同一容器里打开另一份文稿之前调用 `viewer.destroy()`。它会移除点击与键盘监听、取消对状态机的订阅、停止播放、切换动画与自动换片、清空容器并清掉 SVG 缓存。销毁后的实例不再重绘容器，方法调用不会报错，但不要再使用它；需要继续显示就在同一容器上新建 `Viewer`。

## 导入安全上限

`parse()` 在解压前检查 EOCD、中央目录、条目名称、声明大小和压缩比，解压时再核对实际输出；核心解析、Worker、保存原包、OLE 与内嵌工作簿共用这套边界。默认上限如下，宿主可通过 `zip` 逐项覆盖：

| 选项 | 默认值 | 含义 |
|---|---:|---|
| `maxEntries` | 4096 | 单个 ZIP 的条目数 |
| `maxEntryBytes` | 128 MiB | 单条目声明与实际解压大小 |
| `maxTotalBytes` | 512 MiB | 全包声明与实际解压总量 |
| `maxCompressionRatio` | 1000 | 单条目声明解压大小 / 压缩大小 |

```ts
const pres = await parse(file, {
  zip: { maxTotalBytes: 256 * 1024 * 1024, maxCompressionRatio: 300 },
});
```

重复名称（含大小写与 `/` / `\\` 变体）、路径穿越、伪造大小和超限输入抛出 `ZipSafetyError`，其 `reason` 是稳定的 `zip-*` 代码。ZIP64 当前以 `zip64-unsupported` 明确拒绝。Worker 使用同一配置：`parseInWorker(worker, bytes, { zip })`。

## 图片 ZIP 导出

整份导出图片时显式加载按需入口；默认包含隐藏页并取每页动画终态，`skipHidden` 可跳过隐藏页，文件名始终保留原页码：

```ts
import { presentationToImageZip } from '@web-ppt/core/image-zip';

const zip = await presentationToImageZip(pres, {
  scale: 2,
  skipHidden: true,
  concurrency: 2, // 1–8；限制同时存活的 canvas / Blob
  onProgress: ({ completed, total, fileName }) => console.log(completed, total, fileName),
});
```

## Worker 解析

Worker 里没有 `DOMParser`（Window-only API），`parseXml` 会自动回退到自带的 `xml-lite`。图片不能跨线程传 blob URL，Worker 输出 `asset:N` 令牌 + 原始字节，主线程兑现成真实 URL。

```ts
import { parseInWorker } from '@web-ppt/core';

const worker = new Worker(new URL('@web-ppt/core/worker', import.meta.url), { type: 'module' });
const pres = await parseInWorker(worker, bytes);   // 主线程零阻塞
```

入口只接收 `.pptx`，`.ppt` 与加密文件在这里被拒绝，需要在主线程解析；经典图表与 EMF / WMF 图片的解析结果与主线程相同。自写 Worker 文件只写 `import '@web-ppt/core/worker'` 时，按 `sideEffects` 摇树的打包器不会丢弃这个导入。

## 接自己的 UI

`Viewer` 只是 `PresentationState` 之上的薄 DOM 绑定。React / Vue / Svelte 可以直接驱动状态机：

```ts
import { PresentationState, playGroup, playTransition } from '@web-ppt/viewer-core';

const st = new PresentationState(pres, { animate: true, skipHidden: true });
st.subscribe((c) => {
  if (c.type === 'slide') setIndex(c.index);          // c.transition 非空时该播切换
  if (c.type === 'animation' && c.group) {
    const handle = playGroup(el, c.group);
    // c.interactive 是触发形状的 id：这一批属于交互序列，播完要告诉状态机
    const trigger = c.interactive;
    if (trigger !== undefined) void handle.finished.then(() => st.settleInteractive(trigger));
  }
});
st.next();                     // 有待播动画先播动画，否则翻页
st.hiddenElementIds;           // 当前批次下应隐藏的元素 id（含尚未触发的交互序列）
// 点击命中元素时先问状态机：是触发形状就只播它的序列，不再调用 next()
if (st.isInteractiveTrigger(elementId)) st.playInteractive(elementId);
else st.next();
st.search('关键词');            // → 命中的页索引数组
```

## 稳定渲染

需要做增量更新、字符串比较或同页多视图时，显式指定稳定的 SVG 命名空间前缀：

```ts
import { renderSlideToSvg } from '@web-ppt/core';

const svg = renderSlideToSvg(pres, pres.slides[0], { idPrefix: 'editor-slide-1-' });
// 同一页 + 同一前缀的结果确定；同时挂载的每份 SVG 必须使用不同前缀。
```

需要书签、批注或编辑器回写锚点时，再开启编辑解析并交给 `EditDoc`；普通预览不承担这些对象与原包的内存。低层用法见[编辑器接入 § 低层 EditDoc](editor.md#低层-editdoc)。

## 相关

- [格式能力矩阵](format-capabilities.md)
- [格式限制](format-limitations.md)
- [API 稳定性与迁移](api-stability.md)
- [批注面板](comments.md)
- [性能与保真基准](../engineering/performance.md)
- [浏览器增强](browser-editing.md)
