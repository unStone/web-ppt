// Worker 解析入口的回归：模块 Worker 里 parseInWorker() 的结果必须与主线程 parse() 一致，入口必须能被各种打包器保留。
// 源码模式与发布产物模式都在真实 headless Chrome 里跑；发布产物模式另用 esbuild 与 Vite 的生产构建验证「自写 Worker 只 import 入口」。
// 失败对照随套件常驻：清除默认图表解析器 / 图元解码器后，对应的文稿必须退回 unsupported，证明本套件能检出这两类缺失。
// 样本、期望值与判定在 worker-parity-contract.mjs，与对发布 tarball 的隔离核对共用。
// 两种模式各有一个入口文件（test-worker-parity.mjs / test-worker-parity-dist.mjs）负责登记计数键：CI 合并计数前按入口文件静态读取
// 计数键，键必须是字面量，而两种模式的断言数不同，同一文件无法声明两个只在一种模式下记录的键。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';
import ts from '@typescript/typescript6';
import { build as viteBuild } from 'vite';
import {
  CHART_DECK,
  METAFILE_DECKS,
  checkBundledWorker,
  checkEntryChunk,
  checkManifest,
  checkReport,
  classifyFixtures,
  inspectList,
  summary,
} from './worker-parity-contract.mjs';
import { withChartBrowser } from './chart-browser-lab.mjs';

// 在仓库根目录运行；assert 是入口文件带计数键的计数断言，由入口在结束后登记计数
export async function runWorkerParity({ dist, assert }) {
  const root = resolve('.'),
    directory = dist ? 'dist' : 'source',
    out = join(root, `out/worker-parity/${directory}`);
  mkdirSync(out, { recursive: true });

  // 包清单声明的是发布文件的副作用。源码别名下打包器同样按 @web-ppt/core 的包清单判断，
  // src/worker.ts 永远不在 sideEffects 里，所以「只 import 入口」的契约只在发布产物模式下有意义。
  checkManifest(JSON.parse(readFileSync(resolve(root, 'packages/core/package.json'), 'utf8')), assert);

  const { parity, legacy, encrypted } = classifyFixtures(readdirSync(resolve(root, 'fixtures')), assert);
  const path = (name) => `fixtures/${name}`,
    inspect = inspectList(),
    parityFiles = parity.map(path),
    boundaryFiles = [...legacy, ...encrypted].map(path);

  const paths = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile).config.compilerOptions.paths;
  // 对照 Worker 引用的入口见 tooling/lib/worker-parity-control-worker.js 的说明
  let entryCopy = '@web-ppt/core/worker';
  const support = join(root, 'out/worker-parity/support');
  if (!dist) {
    const source = readFileSync(resolve(root, 'packages/core/src/worker.ts'), 'utf8');
    const imports = source.match(/from '\.\/[^']+'/g) ?? [];
    assert.ok(imports.length > 0, 'Worker 入口源码应有相对导入');
    mkdirSync(support, { recursive: true });
    entryCopy = join(support, 'worker.ts');
    // 逐字副本只把相对导入改写成绝对路径；副本在包目录之外，打包器才会按代码本身判断它有副作用
    writeFileSync(entryCopy, source.replaceAll("from './", `from '${resolve(root, 'packages/core/src').replaceAll('\\', '/')}/`));

    // 两个入口共用的注册函数的四条约定：宿主先注册的不覆盖、缺省时补的就是主解析路径的经典图表解析器与图元解码器、
    // 重复调用幂等、入口加载后宿主仍可替换。这几个模块不依赖 DOM，打成 Node 包直接核对；发布产物模式下它们不是公开入口
    const src = resolve(root, 'packages/core/src').replaceAll('\\', '/');
    const registration = join(support, 'registration.ts');
    writeFileSync(
      registration,
      [
        `export { registerDefaultParsers } from '${src}/parse-defaults.ts';`,
        `export { getChartParser, setChartParser } from '${src}/chart/hook.ts';`,
        `export { hasMetafileDecoder, setMetafileDecoder } from '${src}/metafile.ts';`,
        `export { parseChart } from '${src}/chart/index.ts';`,
        `export { metafileToSvg } from '${src}/image/index.ts';`,
        '',
      ].join('\n'),
    );
    const registrationOut = join(support, 'registration.mjs');
    await esbuild({
      entryPoints: [registration],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'es2022',
      outfile: registrationOut,
      logLevel: 'silent',
    });
    const hooks = await import(pathToFileURL(registrationOut).href);
    assert.equal(hooks.getChartParser(), null, '加载入口之前不应有图表解析器');
    assert.equal(hooks.hasMetafileDecoder(), false, '加载入口之前不应有图元解码器');
    const hostParser = () => [];
    const hostDecoder = () => '<svg/>';
    hooks.setChartParser(hostParser);
    hooks.setMetafileDecoder(hostDecoder);
    hooks.registerDefaultParsers();
    assert.equal(hooks.getChartParser(), hostParser, '入口加载时宿主已注册的图表解析器不应被覆盖');
    assert.equal(hooks.hasMetafileDecoder(), true, '入口加载时宿主已注册的图元解码器不应被清掉');
    hooks.setChartParser(null);
    hooks.setMetafileDecoder(null);
    hooks.registerDefaultParsers();
    assert.equal(hooks.getChartParser(), hooks.parseChart, '缺省时注册的应是主解析路径的经典图表解析器');
    assert.equal(hooks.hasMetafileDecoder(), true, '缺省时应注册图元解码器');
    hooks.setMetafileDecoder(null);
    hooks.registerDefaultParsers();
    assert.equal(hooks.getChartParser(), hooks.parseChart, '重复调用不应改变已注册的图表解析器');
    assert.equal(hooks.hasMetafileDecoder(), true, '重复调用应补回被清掉的图元解码器');
    const replacement = () => [];
    hooks.setChartParser(replacement);
    hooks.registerDefaultParsers();
    assert.equal(hooks.getChartParser(), replacement, '入口加载之后宿主的替换不应被默认实现顶掉');
  }
  const alias = [];
  if (!dist) {
    // 较长的别名排在前面：字符串别名按前缀匹配，@web-ppt/core 也会命中 @web-ppt/core/worker
    const sorted = Object.entries(paths).sort(([a], [b]) => b.length - a.length);
    for (const [find, targets] of sorted) alias.push({ find, replacement: resolve(root, targets[0]) });
  }
  alias.push({ find: '@worker-parity-entry-copy', replacement: entryCopy });
  await viteBuild({
    configFile: false,
    root,
    base: `/out/worker-parity/${directory}/`,
    resolve: { alias },
    worker: { format: 'es' },
    build: {
      outDir: out,
      emptyOutDir: true,
      target: 'es2022',
      lib: { entry: resolve(root, 'tooling/lib/worker-parity-browser.ts'), formats: ['es'], fileName: () => 'page.mjs' },
    },
  });
  // 文档写法 new Worker(new URL('@web-ppt/core/worker', import.meta.url)) 生成的入口 chunk：以入口为起点，恰好一个
  const entryChunks = readdirSync(join(out, 'assets')).filter((name) => /^worker-[\w-]+\.js$/.test(name) && !name.includes('control'));
  assert.equal(entryChunks.length, 1, `应只有一个 Worker 入口 chunk，实际 ${entryChunks.join(', ') || '没有'}`);
  checkEntryChunk(readFileSync(join(out, 'assets', entryChunks[0]), 'utf8'), assert);

  // 发布产物模式：模拟使用者在包外自己写一个只有 import 的 Worker 文件，分别用 esbuild 与 Vite 做生产构建。
  // 目录放在 out/ 下，@web-ppt/core 按使用者的方式经 node_modules 解析到发布文件；空 tsconfig 避免读到仓库根的 paths。
  let bundles = null;
  if (dist) {
    const consumer = join(out, 'consumer');
    const esbuildOut = join(out, 'esbuild');
    const viteOut = join(out, 'vite');
    mkdirSync(consumer, { recursive: true });
    writeFileSync(join(consumer, 'worker.js'), "import '@web-ppt/core/worker';\n");
    writeFileSync(
      join(consumer, 'main.js'),
      [
        "import { parseInWorker } from '@web-ppt/core';",
        'export function run(bytes) {',
        "  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });",
        '  return parseInWorker(worker, bytes).finally(() => worker.terminate());',
        '}',
        '',
      ].join('\n'),
    );
    writeFileSync(join(consumer, 'tsconfig.json'), '{}\n');
    await esbuild({
      absWorkingDir: consumer,
      entryPoints: [join(consumer, 'worker.js')],
      bundle: true,
      minify: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      outfile: join(esbuildOut, 'worker.js'),
      tsconfig: join(consumer, 'tsconfig.json'),
      logLevel: 'silent',
    });
    await viteBuild({
      configFile: false,
      root: consumer,
      base: '/out/worker-parity/dist/vite/',
      worker: { format: 'es' },
      build: {
        outDir: viteOut,
        emptyOutDir: true,
        target: 'es2022',
        minify: true,
        lib: { entry: join(consumer, 'main.js'), formats: ['es'], fileName: () => 'main.js' },
      },
    });
    const esbuildText = readFileSync(join(esbuildOut, 'worker.js'), 'utf8');
    const workerChunks = readdirSync(join(viteOut, 'assets')).filter((name) => /^worker-.*\.js$/.test(name));
    assert.equal(workerChunks.length, 1, `Vite 应把自写 Worker 打成一个 chunk，实际 ${workerChunks.join(', ') || '没有'}`);
    const viteText = readFileSync(join(viteOut, 'assets', workerChunks[0]), 'utf8');
    checkBundledWorker('esbuild', esbuildText, assert);
    checkBundledWorker('Vite', viteText, assert);
    bundles = { esbuild: '/out/worker-parity/dist/esbuild/worker.js', vite: '/out/worker-parity/dist/vite/main.js' };
    writeFileSync(
      join(out, 'bundles.json'),
      `${JSON.stringify({ esbuildBytes: esbuildText.length, viteChunk: workerChunks[0], viteChunkBytes: viteText.length }, null, 2)}\n`,
    );
  }

  const page = `/out/worker-parity/${directory}/page.mjs`;
  const call = (fn, ...args) => `import('${page}').then(module=>module.${fn}(${args.map((arg) => JSON.stringify(arg)).join(', ')}))`;
  const report = await withChartBrowser(root, async (browser) => {
    const rows = [];
    // 分批调用：单次 DevTools 调用有 60 秒上限
    for (let index = 0; index < parityFiles.length; index += 20) {
      rows.push(...(await browser.evaluate(call('compareFixtures', parityFiles.slice(index, index + 20), inspect))));
    }
    const boundaries = await browser.evaluate(call('compareFixtures', boundaryFiles));
    // 三个对照各用一次调用：每个对照 Worker 的应答都有 15 秒上限，合并调用会先撞上 DevTools 的 60 秒上限
    const controls = {};
    for (const scenario of ['decoder', 'parser', 'both']) {
      controls[scenario] = await browser.evaluate(call('controlScenario', CHART_DECK, METAFILE_DECKS[0], scenario));
    }
    const corrupt = await browser.evaluate(call('corruptArchive'));
    // 每份文稿一次调用，理由同上
    let bundled = null;
    if (bundles) {
      for (const file of [CHART_DECK, ...METAFILE_DECKS]) {
        bundled = { ...bundled, ...(await browser.evaluate(call('compareBundled', bundles, [file]))) };
      }
    }
    await browser.evaluate(call('stop'));
    return { browser: browser.version.product, rows, boundaries, controls, corrupt, bundled };
  });

  checkReport(report, { parity, legacy, encrypted, assert });
  writeFileSync(join(out, 'report.json'), `${JSON.stringify({ ...summary(report, { parity, legacy, encrypted }), bundles }, null, 2)}\n`);
  console.log(
    `Worker 解析入口：${parity.length} 份 .pptx 与主线程一致，${legacy.length} 份 .ppt 与 ${encrypted.length} 份加密文件保持既有拒绝边界，三项失败对照成立${dist ? '，esbuild 与 Vite 的自写 Worker 均可运行' : ''}`,
  );
}
