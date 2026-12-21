---
title: 嵌入字体写入 PPTX
status: closed
assignee: zcode
priority: P2
labels:
  - wayfinder:task
parent: ../map.md
blocked_by: []
---

## Question

用户在本机字体下完成的文稿，怎样把许可允许的字体写进 `.pptx`，让没有该字体的电脑也按原样显示？

## 现状

core 能读取嵌入字体（剥 EOT 容器，MTX 经 `setFontDecoder` 注入）；`@web-ppt/fonts/glyphs` 的本机字体只用于预览与导出，不写入 PPTX。

## 范围

| 部分 | 说明 |
|---|---|
| 许可检查 | 读取 OS/2 `fsType`：禁止嵌入的字体拒绝；仅预览打印、可编辑、可安装分别标注 |
| 容器 | 生成 EOT 容器（不压缩，按规范可选异或混淆），常规 / 粗体 / 斜体 / 粗斜体分别写入 `p:embeddedFontLst` |
| 子集 | 可选只嵌入文稿用到的字形（PowerPoint “仅嵌入使用的字符”），保留 `cmap` 与度量 |
| 命令 | 嵌入 / 移除字体命令进入历史、恢复与保存；复制粘贴时随元素携带 |
| 产品入口 | 「字体与缺字」中的「将字体嵌入 PPTX」 |

## 完成条件

- 嵌入后保存重开，core 读回的字体与原字节（或子集）一致；LibreOffice 使用嵌入字体显示。
- `fsType` 各取值有正反例固件；禁止嵌入的字体原子拒绝。
- 复杂脚本、CFF、变量字体的限制与 `api/font-glyphs.md` 现有边界一致，并写明。

## Resolution

编辑器「字体与缺字」默认只在文稿作用域加载本机文件。用户勾选「将字体嵌入 PPTX」后，可选择完整字体或仅已用字符。面板显示家族、字重样式、许可和嵌入范围，并支持移除。关闭或换稿取消尚未提交的读取。

| 验收 | 结果与复验 |
|---|---|
| 权利与字节 | `node tooling/test-font-embedding-flow.mjs` 验 OS/2 越界、限制嵌入、位图、禁止子集、仅预览、可编辑及可安装。HarfBuzz 核对原字体和子集的字符映射与前进宽度，EOT 读回逐字节比对 |
| 持久化 | 四种样式分别写入部件，目录按 regular、bold、italic、boldItalic 排序。恢复日志保留资源，源稿移除后撤销恢复原件。跨稿粘贴仅携带所选对象引用的字体，相同资源去重，冲突拒绝整次粘贴 |
| 消费者 | `node tooling/test-desktop-office.mjs` 用四个独立的 LibreOffice 26.2.5.2 无头配置打开全槽、子集、跨稿粘贴和生成文稿。PDF 均使用 `WebPPTGlyphLatin-Regular`，实际绘制的 ABC 字形轮廓与源 TTF 一致。未声明嵌入属性的旧示例不能作为读者能力的对照 |
| 边界 | 写入采用非压缩 EOT。字体工具只接收可验证的静态单字体 TTF。CFF、可变字体、集合和复杂脚本的边界见[字体接口](../../../api/font-glyphs.md) |

Windows PowerPoint 实机仅本轮豁免，未验证其缺字环境下的呈现或编辑行为。

## 参考

上游无字体写入。容器依据 W3C Embedded OpenType 提交文档；嵌入列表依据 ECMA-376 §19.2.1.9。

## 不做

- 绕过字体许可位的嵌入。
