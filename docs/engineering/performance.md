# 性能与保真基准

本页记录浏览器实测性能、保真度基线与对照方法。能力范围见[格式能力矩阵](../api/format-capabilities.md)，测试门禁与快照说明见[测试规范](testing.md)。

## 渲染性能

浏览器实测，210 页 / 11280 元素：

| 指标 | 数值 |
|---|---|
| **惰性首屏**（解析 + 第 1 页 + 渲染） | **42ms** |
| 全量解析 | 376ms（1.8ms/页） |
| 单页渲染 | 0.09ms |
| 缓存命中（重复访问同页） | 0ms |
| JS 堆 | 40 MB（0.19 MB/页） |

| 优化 | 效果 |
|---|---|
| **惰性解析**（默认开启） | 每页首次访问时才解析，首屏 376ms → 42ms（**9×**） |
| **Worker 解析** | 主线程零阻塞；实测与主线程忙循环并发 573ms vs 串行 942ms |
| **缩略图虚拟化** | 210 页初始只渲染 7 个，滚动时按需补 |

耗时分布（浏览器）：XML 解析 30%（原生 `DOMParser`）、Schema 构建 63%、解压 7%、渲染 <1%。

**WebAssembly 在这条路径上帮不上**——XML 解析已是原生 C++，Schema 构建是 DOM 遍历 + 字符串 + 建对象，全是 WASM 的弱项，且跨边界封送成本会吃掉收益。

Worker 用法与 `asset:N` 令牌说明见[查看器与渲染 § Worker 解析](../api/viewer.md#worker-解析)。

## 渲染保真度

渲染保真度不靠“看着差不多”判断，而是优先拿 **微软在线 PPT（PowerPoint for the Web / Office Online）作为 Web 端默认 ground truth 逐档比对**，同时保留 **Windows PowerPoint 真机验收**（[powerpoint-runner.md](powerpoint-runner.md)）与本机 **LibreOffice 离线对照**（`npm run compare:libreoffice`）。例如历史修复的主题色 `shade`/`tint` 偏差：

| 档位 | LibreOffice 参考 | sRGB 直乘（旧） | 线性 RGB（现） |
|---|---|---|---|
| shade 20% | rgb(33,56,97) | rgb(14,23,39) Δ69 | rgb(28,51,93) Δ8 |
| tint 60% | rgb(176,187,222) | rgb(143,170,220) Δ37 | rgb(176,188,222) Δ1 |

`npm run compare -- <file-or-https-url>`（别名 `npm run compare:office`）默认以微软在线 PPT（`view.officeapps.live.com`）为真值源，支持 `--public-url` / `--public-base` 在线抓取或用 OneDrive PowerPoint Web 截图配合 `--reference <png>` 离线量化对比，并支持 `--slide` / `--step` 指定页码与动画步，产出 `metrics.json` 与单文件自包含 `compare.html`（并排 / 叠加 / 卷帘滑块 / 差异热力图与 SSIM / MAE / Δmax / 差异像素占比）。无公网托管且未提供截图时，可使用离线备选 `npm run compare:libreoffice -- <file>`。

快照只能发现“变了”，不能证明“一开始就对”。判断保真度时必须结合独立进程指纹与微软在线 PPT / 真机对照，具体门禁与快照基线见[测试规范](testing.md)。
