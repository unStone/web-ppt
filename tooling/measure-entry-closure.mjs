// 打印一个入口文件的静态分块去重总量，算法与 check-core-entry-closure.mjs 相同。
// 用法: node tooling/measure-entry-closure.mjs <入口文件>
// 复核对照值：`npm pack @web-ppt/core@1.0.0-rc.2` 后解包，对 package/dist/core.js 运行，应得到 5 个文件 395889 / 142333。
import { resolve } from 'node:path';
import { measureEntry } from './lib/entry-budget.mjs';

const [entry] = process.argv.slice(2);
if (!entry) throw new Error('用法: node tooling/measure-entry-closure.mjs <入口文件>');
const measured = measureEntry(resolve(entry));
for (const file of measured.detail) console.log(`${String(file.raw).padStart(8)} ${String(file.gzip).padStart(8)}  ${file.file}`);
console.log(`合计 ${measured.files} 个文件：raw ${measured.closure.raw}，gzip ${measured.closure.gzip}`);
