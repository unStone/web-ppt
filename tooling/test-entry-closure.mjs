// core 默认入口全量非增长检查的回归：在合成的小仓库里真实运行 check-core-entry-closure.mjs 与两处单文件检查
// （check-chart-data-boundary.mjs、check-image-zip-boundary.mjs），核对三件事——单文件超过原阈值时两处原检查确实失败；
// 入口换成转发文件、或增长落在被共享的静态分块里时两处原检查通过而全量检查失败；动态 import() 与裸导入不计入、
// 实现标识只在静态分块里时全量检查失败。合成仓库满足两处原检查的全部结构约束，每次运行重新生成。
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { countedAssert } from './lib/counted-assert.mjs';
import { CORE_ENTRY_BASELINE, measureEntry } from './lib/entry-budget.mjs';

const { assert, record } = countedAssert('coreEntryClosure');
const root = resolve('.');
const out = join(root, 'out/entry-closure');
rmSync(out, { recursive: true, force: true });

const CHART = 'check-chart-data-boundary.mjs',
  ZIP = 'check-image-zip-boundary.mjs',
  CLOSURE = 'check-core-entry-closure.mjs';
const COPIED = [CHART, ZIP, CLOSURE, 'lib/entry-budget.mjs', 'lib/module-closure.mjs'];

// 合成一个满足两处单文件检查全部结构约束的仓库；packages/core/dist 的文件由场景给出
function repo(name, coreFiles) {
  repos++;
  const dir = join(out, name);
  const write = (file, source) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), source);
  };
  for (const file of COPIED) {
    write(`tooling/${file}`, readFileSync(join(root, 'tooling', file)));
  }
  write('packages/core/src/index.ts', 'export const entry = 1;\n');
  write(
    'packages/core/dist/image-zip.js',
    'export function presentationToImageZip() {}\n// concurrency 必须是\n// PresentationImageExportError\n',
  );
  write('packages/core/dist/chart-edit.js', 'export const chartEdit = 1;\n');
  write('packages/edit-core/dist/edit-core.js', 'export const editCore = 1;\n');
  write(
    'packages/edit-core/dist/chart.js',
    [
      "export * from '@web-ppt/edit-core';",
      "export * from '@web-ppt/edit-core/xml';",
      "export * from '@web-ppt/edit-core/opc';",
      '// chart-data 内嵌工作簿缺少 workbook 关系',
      'export const chart = /* @__PURE__ */ 1;',
      '',
    ].join('\n'),
  );
  for (const pkg of ['editor', 'react', 'vue']) {
    const upstream = pkg === 'editor' ? '@web-ppt/edit-core' : '@web-ppt/editor';
    write(`packages/${pkg}/dist/${pkg}.js`, `export const ${pkg} = 1;\n`);
    write(`packages/${pkg}/dist/chart.js`, `export * from '${upstream}/chart';\n`);
    write(`packages/${pkg}/dist/chart-shared.js`, `export * from '${upstream}/chart-shared';\n`);
  }
  for (const [file, source] of Object.entries(coreFiles)) write(`packages/core/dist/${file}`, source);
  return dir;
}

let repos = 0;
let runs = 0;
function run(dir, script) {
  runs++;
  const result = spawnSync(process.execPath, [join(dir, 'tooling', script)], { cwd: dir, encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}
function passes(dir, script, why) {
  const result = run(dir, script);
  assert.equal(result.status, 0, `${script} 应通过（${why}）：${result.output}`);
  return result;
}
function fails(dir, script, pattern, why) {
  const result = run(dir, script);
  assert.notEqual(result.status, 0, `${script} 应失败（${why}）`);
  assert.match(result.output, pattern, `${script} 的失败原因（${why}）`);
  return result;
}

// 可压缩填充：gzip 后只有几十字节，用来只顶高 raw
const filler = (bytes) => `/*${'a'.repeat(bytes)}*/\n`;
// 伪随机填充（最小标准线性同余）：base36 文本 gzip 后仍保留约六成字节，用来顶高 gzip
function noise(characters, seed = 1) {
  let state = seed;
  let text = '';
  for (let count = 0; count < characters; count += 6) {
    state = (state * 48_271 + 11) % 2_147_483_647;
    text += state.toString(36).padStart(6, '0');
  }
  return `/*${text}*/\n`;
}
const sizeOf = (text) => ({ raw: Buffer.byteLength(text), gzip: gzipSync(text).length });
const distSize = (dir, file) => statSync(join(dir, 'packages/core/dist', file)).size;

// 最小布局：三个检查都通过，通过行写明对照版本
{
  const dir = repo('plain', { 'core.js': 'export const core = 1;\n' });
  for (const script of [CHART, ZIP]) passes(dir, script, '最小布局');
  assert.match(passes(dir, CLOSURE, '最小布局').output, /全量未超过 1\.0\.0-rc\.2/, '通过行写明对照版本');
}

// 单文件超过原阈值（可压缩）：只有量 raw 的那处原检查失败
{
  const source = filler(310_000);
  const size = sizeOf(source);
  assert.ok(size.raw > 307_344 && size.gzip <= 92 * 1024, `合成条件：raw 超过预算 A、gzip 在预算 B 内，实际 ${JSON.stringify(size)}`);
  const dir = repo('single-raw', { 'core.js': source });
  fails(dir, CHART, /core 默认入口体积回归/, '单文件 raw 超过原阈值');
  passes(dir, ZIP, 'gzip 在 92KB 内');
  passes(dir, CLOSURE, '单文件小于 RC.2 全量');
}

// 单文件超过原阈值（不可压缩）：两处原检查都失败；单文件仍在 RC.2 全量之内，全量检查通过
{
  const source = noise(200_000);
  const size = sizeOf(source);
  assert.ok(size.gzip > 94_208, `合成条件：gzip 超过两处原阈值，实际 ${size.gzip}`);
  assert.ok(
    size.raw <= CORE_ENTRY_BASELINE.raw && size.gzip <= CORE_ENTRY_BASELINE.gzip,
    `合成条件：单文件仍在 RC.2 全量之内，实际 ${JSON.stringify(size)}`,
  );
  const dir = repo('single-gzip', { 'core.js': source });
  fails(dir, CHART, /core 默认入口体积回归/, '单文件 gzip 超过原阈值');
  fails(dir, ZIP, /默认 core 入口超过 92KB gzip 预算/, '单文件 gzip 超过 92KB');
  passes(dir, CLOSURE, '单文件小于 RC.2 全量');
}

// 转发文件：入口只有一行转发，实现在分块里且超过 RC.2 全量。两处原检查只读入口文件，全量检查失败
for (const [name, source, item] of [
  ['forwarder-gzip', noise(280_000), 'gzip'],
  ['forwarder-raw', filler(400_000), 'raw'],
]) {
  const size = sizeOf(source);
  assert.ok(size[item] > CORE_ENTRY_BASELINE[item], `合成条件：分块的 ${item} 超过对照，实际 ${JSON.stringify(size)}`);
  const dir = repo(name, { 'core.js': "export * from './impl.js';\n", 'impl.js': source });
  passes(dir, CHART, '入口只是一行转发');
  passes(dir, ZIP, '入口只是一行转发');
  fails(dir, CLOSURE, new RegExp(`全量超过已发布的 1\\.0\\.0-rc\\.2（超出 ${item}）`), '转发文件后面的分块把全量顶过对照');
}

// 共享分块：入口引用 a.js 与 b.js，两者都引用 shared.js。分块增长后每个文件都在原阈值内，去重总量超过对照
{
  const files = {
    'core.js': "import './a.js';\nimport './b.js';\nexport const core = 1;\n",
    'a.js': "import './shared.js';\nexport const a = 1;\n",
    'b.js': "import './shared.js';\nexport const b = 1;\n",
  };
  const dir = repo('shared-over', { ...files, 'shared.js': `export const shared = 1;\n${filler(395_900)}` });
  assert.ok(distSize(dir, 'core.js') <= 307_344, '合成条件：入口文件远小于原阈值');
  passes(dir, CHART, '增长在共享分块里');
  passes(dir, ZIP, '增长在共享分块里');
  const failure = fails(dir, CLOSURE, /全量超过已发布的 1\.0\.0-rc\.2（超出 raw）/, '共享分块把去重总量顶过对照');
  // 失败信息里的合计等于四个文件各算一次：shared.js 被两个文件引用，只计一次
  const actual = JSON.parse(failure.output.match(/\{"baseline":.*\}/)[0]).actual;
  const total = ['core.js', 'a.js', 'b.js', 'shared.js'].reduce((sum, file) => sum + distSize(dir, file), 0);
  assert.equal(actual.raw, total, '失败信息里的合计是去重后的总量');
  assert.ok(actual.raw > CORE_ENTRY_BASELINE.raw, '去重总量确实超过对照');

  passes(
    repo('shared-within', { ...files, 'shared.js': `export const shared = 1;\n${filler(395_000)}` }),
    CLOSURE,
    '共享分块小一些，去重总量回到对照以内',
  );

  const noisy = noise(280_000);
  assert.ok(
    sizeOf(noisy).gzip > CORE_ENTRY_BASELINE.gzip && sizeOf(noisy).raw < CORE_ENTRY_BASELINE.raw,
    '合成条件：共享分块 gzip 超过对照、raw 没超',
  );
  const gzipDir = repo('shared-gzip', { ...files, 'shared.js': noisy });
  assert.ok(
    ['core.js', 'a.js', 'b.js', 'shared.js'].reduce((sum, file) => sum + distSize(gzipDir, file), 0) <= CORE_ENTRY_BASELINE.raw,
    '合成条件：四个文件的 raw 合计没超对照',
  );
  fails(gzipDir, CLOSURE, /全量超过已发布的 1\.0\.0-rc\.2（超出 gzip）/, '共享分块把 gzip 总量顶过对照');
}

// 动态导入与裸导入不计入：按需块再大也不进全量
{
  const dir = repo('lazy', {
    'core.js': "import 'fflate';\nexport * from '@web-ppt/core';\nexport const load = () => import('./lazy.js');\nexport const core = 1;\n",
    'lazy.js': noise(600_000),
  });
  passes(dir, CLOSURE, '按需块与裸导入不计入');
  assert.equal(measureEntry(join(dir, 'packages/core/dist/core.js')).files, 1, '闭包只有入口文件');
}

// 实现标识只在静态分块里：单文件检查的哨兵只读 core.js，全量检查失败
for (const [name, chunk, sentinel] of [
  ['sentinel-zip', 'export function presentationToImageZip() {}\n', 'presentationToImageZip'],
  ['sentinel-chart', '// 内嵌工作簿缺少 workbook 关系\n', '内嵌工作簿缺少 workbook 关系'],
]) {
  const dir = repo(name, { 'core.js': "import './chunk.js';\nexport const core = 1;\n", 'chunk.js': chunk });
  passes(dir, ZIP, '单文件哨兵只读入口文件');
  fails(dir, CLOSURE, new RegExp(`静态分块包含只能按需加载的实现：${sentinel}`), '实现标识在静态分块里');
}

console.log(`core 默认入口全量非增长检查：通过；合成仓库 ${repos} 个，三个脚本真实运行 ${runs} 次`);
record();
