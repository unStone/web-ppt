import { readFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { moduleClosure } from './module-closure.mjs';

/**
 * 对照值：已发布的 `@web-ppt/core@1.0.0-rc.2` 的默认入口静态分块去重总量。
 *
 * 来源是 npm registry 的 `web-ppt-core-1.0.0-rc.2.tgz`（dist.shasum `f1d3ecc6af0737870d66b448fa83bf7cc4dac7bd`），
 * 解包后按 measureEntry 的算法量 `dist/core.js`：5 个文件，395,889 B raw / 142,333 B gzip。
 * 对照值取上一个已发布版本，不取当前构建：之后的构建超过它就是增长。要改这个数必须单独决定并在这里写明新的来源。
 *
 * 两处既有预算（`check-chart-data-boundary.mjs`、`check-image-zip-boundary.mjs`）量的是 `core.js` 单文件，
 * 阈值是 2026-09 单文件时代的读数，与这里互不替代。
 */
export const CORE_ENTRY_BASELINE = Object.freeze({ version: '1.0.0-rc.2', raw: 395_889, gzip: 142_333 });

/**
 * 一个入口的全量读数：入口文件本身，加上从它出发经相对路径的静态 import / export … from 递归可达的全部文件，去重。
 * raw 是各文件字节数之和，gzip 是各文件分别 gzipSync（zlib 默认级别）后求和，与 README 体积声明的算法相同。
 * 动态 import() 的目标与裸导入（依赖、peer）不在首开之内，moduleClosure 不跟随。
 */
export function measureEntry(entry) {
  const closure = moduleClosure(entry);
  const detail = closure.files.map((file) => {
    const bytes = readFileSync(file);
    return { file: relative(dirname(entry), file), raw: bytes.length, gzip: gzipSync(bytes).length };
  });
  return {
    files: closure.files.length,
    closure: { raw: closure.raw, gzip: closure.gzip },
    source: closure.source,
    detail,
  };
}

/** 实际读数里超出对照的数值项；对照里的说明性字段不比较 */
export function exceeded(actual, baseline) {
  return Object.keys(baseline).filter((key) => typeof baseline[key] === 'number' && actual[key] > baseline[key]);
}
