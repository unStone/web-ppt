/**
 * 导出字体 WOFF2 压缩适配器入口。
 *
 * `createWoff2Compressor` 仅提供懒加载与线性内存 ABI 适配；压缩模块字节由宿主提供。
 * 产出的 `FontCompressor` 可直接作为 core 导出选项 `fonts.compressor` 传入。
 */
export {
  createWoff2Compressor,
  type Woff2CompressFn,
  type Woff2CompressorOptions,
  type Woff2ExportMapping,
  type Woff2ModuleExports,
  type Woff2Source,
} from './adapter';
