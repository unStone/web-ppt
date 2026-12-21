# 第三方声明

## PathKit WASM 1.0.0

[Skia PathOps](https://github.com/google/skia/tree/main/modules/pathkit) 为 `@web-ppt/edit-core/merge` 提供曲线布尔运算和描边轮廓。Copyright (c) 2011 Google Inc. All rights reserved. BSD-3-Clause 许可全文随独立入口写入 `dist/pathkit-LICENSE.txt`。

## gifenc 1.0.3

[`gifenc`](https://github.com/mattdesl/gifenc) 提供 GIF 调色板量化和 LZW 编码，仅随 `@web-ppt/viewer-core/gif` 分发。Copyright (c) 2017 Matt DesLauriers。适用下方 MIT 许可全文。

## office-kit/pptx

- 来源：`https://github.com/office-kit/pptx/tree/18b7e75cfa7fd1c6e9891ce1285a76c7889b644b`
- 许可：MIT，版权归属原项目作者。
- Copyright (c) 2026 Yuichiro Yamashita
- `packages/edit-core/src/animations/templates.ts` 和 `catalog.ts` 使用上述版本的动画预设数据、模板记号与方向参数。时间树物化、校验和播放由 WebPPT 实现。
- 使用：`tooling/ooxml-validate/Program.cs` 参考其 `tools/ooxml-validate/Program.cs`，按本仓库输入和报告方式调整。

原项目许可文本：

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
