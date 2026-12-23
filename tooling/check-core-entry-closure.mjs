/** core 默认入口的全量非增长检查：入口文件加它全部相对静态分块的去重总量，不得超过已发布的 1.0.0-rc.2；只能按需加载的实现不得挪进静态分块。 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_ENTRY_BASELINE, exceeded, measureEntry } from './lib/entry-budget.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'packages/core/dist/core.js');
// 与两处单文件检查守的是同一批实现标识：批量 ZIP 导出（check-image-zip-boundary.mjs）、图表数据与 SpreadsheetML 补丁器（check-chart-data-boundary.mjs）
const sentinels = [
  'presentationToImageZip',
  'concurrency 必须是',
  'PresentationImageExportError',
  'chart-data',
  '内嵌工作簿缺少 workbook 关系',
];

const measured = measureEntry(entry);
const over = exceeded(measured.closure, CORE_ENTRY_BASELINE);
if (over.length) {
  throw new Error(
    `core 默认入口全量超过已发布的 ${CORE_ENTRY_BASELINE.version}（超出 ${over.join('、')}）：`
      + JSON.stringify({ baseline: CORE_ENTRY_BASELINE, actual: measured.closure, files: measured.detail }),
  );
}
const leaked = sentinels.filter((sentinel) => measured.source.includes(sentinel));
if (leaked.length) throw new Error(`core 默认入口的静态分块包含只能按需加载的实现：${leaked.join('、')}`);
console.log(
  `core 默认入口全量未超过 ${CORE_ENTRY_BASELINE.version}：${measured.files} 个文件 ${measured.closure.raw}/${measured.closure.gzip}B（对照 ${CORE_ENTRY_BASELINE.raw}/${CORE_ENTRY_BASELINE.gzip}B）`,
);
