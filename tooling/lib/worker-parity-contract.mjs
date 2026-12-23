// Worker 解析入口契约的样本、期望值与断言。仓库测试（worker-parity-suite.mjs，入口是 test-worker-parity.mjs 与 test-worker-parity-dist.mjs）
// 与对发布 tarball 的隔离核对共用这一份，保证「发布包」与「工作区」按同一标准判定。
// 页面模块 worker-parity-browser.ts 负责在真实浏览器里取数，这里的函数只做判定。

/** 加密样本：主线程要求密码，Worker 只收 .pptx（Zip），按魔数拒绝 */
export const ENCRYPTED_FIXTURES = [
  'sample-encrypted-agile.pptx',
  'sample-encrypted-standard.pptx',
  'sample-ppt-encrypted-56.ppt',
  'sample-ppt-encrypted.ppt',
];
export const WORKER_ONLY_MESSAGE = 'Worker 仅支持 .pptx；.ppt 请在主线程解析';
export const PASSWORD_REQUIRED = '该文件已加密，需要提供打开密码';

export const CHART_DECK = 'fixtures/sample-chart.pptx',
  MEDIA_DECK = 'fixtures/sample-media.pptx',
  METAFILE_DECKS = ['fixtures/sample-metafile.pptx', 'fixtures/sample-emf-plus.pptx'];

// 图表类型与系列数据：Worker 的结果里必须出现这些类别、数值与系列名（页码从 0 开始）
export const CHART_CASES = [
  { file: CHART_DECK, slide: 0, groups: 1, texts: ['季度营收对比（簇状柱）', '第一季度', '1,280', '2,360', '2024 年', '2025 年'] },
  { file: CHART_DECK, slide: 1, groups: 2, texts: ['渠道占比（百分比堆叠）', '直营', '线上', '人力投入（堆叠条形）'] },
  { file: CHART_DECK, slide: 2, groups: 1, texts: ['月度净增（折线 + 标记）', '1月', '8月', '新增用户', '净增（含流失）'] },
  { file: CHART_DECK, slide: 3, groups: 2, texts: ['区域收入分布（饼图）', '36%', '华东', '海外', '两年对比（环形图）'] },
  { file: CHART_DECK, slide: 4, groups: 1, texts: ['投放效率（散点图）', '-4.0', '8.0'] },
  { file: CHART_DECK, slide: 5, groups: 2, texts: ['负载构成（堆叠面积）', 'CPU', 'IO'] },
  { file: CHART_DECK, slide: 6, groups: 2, texts: ['能力雷达（多系列）', '当前版本', '目标', '资源占用（填充雷达）'] },
  { file: CHART_DECK, slide: 7, groups: 1, texts: ['销量与同比增长率（主次坐标轴）', '销量（台）'] },
  { file: CHART_DECK, slide: 8, groups: 2, texts: ['区域销量（3D 簇状柱）', '上半年', '成本构成（3D 堆叠柱）'] },
  { file: CHART_DECK, slide: 9, groups: 2, texts: ['渠道占比（3D 饼图）', '负载趋势（3D 折线）'] },
  { file: MEDIA_DECK, slide: 3, groups: 2, texts: ['渠道投入 / 转化 / 规模（气泡图）'] },
  { file: MEDIA_DECK, slide: 4, groups: 2, texts: ['日 K 线（开高低收 + 涨跌柱）', '9/1', '9/12'] },
  { file: MEDIA_DECK, slide: 5, groups: 2, texts: ['渠道收入（子母饼：末 3 项拆到次饼）', '直营门店', '复合条饼（占比 < 6% 拆到次条）'] },
  { file: MEDIA_DECK, slide: 6, groups: 2, texts: ['反应转化率曲面（俯视等高线 · 自带色带）', '0.5h', '24h'] },
];

// 图元图片的内容：sample-metafile 的两张图由默认解码器画成数千条路径；
// sample-emf-plus 的 EMF+ Only 记录默认解码器不处理，只得到空 SVG 与一个矩形——这是两边一致的既有边界
export const METAFILE_CASES = [
  { file: METAFILE_DECKS[0], minChars: 100_000, paths: [3965, 3965] },
  { file: METAFILE_DECKS[1], maxChars: 400, paths: [0, 0] },
];

/** 失败对照：清除哪一项默认能力，哪一份文稿必须退回 unsupported */
export const CONTROL_SCENARIOS = [
  ['decoder', { chart: 'intact', metafile: 'lost' }],
  ['parser', { chart: 'lost', metafile: 'intact' }],
  ['both', { chart: 'lost', metafile: 'lost' }],
];

/** 按文件名归类固件：逐份对照的 .pptx、旧二进制 .ppt（Worker 既有边界）、加密样本；三者互斥且覆盖全部输入 */
export function classifyFixtures(names, assert) {
  const fixtures = names.filter((name) => /\.(pptx|ppt)$/.test(name)).sort();
  for (const name of ENCRYPTED_FIXTURES) assert.ok(fixtures.includes(name), `加密固件 ${name} 应存在`);
  const encrypted = ENCRYPTED_FIXTURES;
  return {
    parity: fixtures.filter((name) => name.endsWith('.pptx') && !encrypted.includes(name)),
    legacy: fixtures.filter((name) => name.endsWith('.ppt') && !encrypted.includes(name)),
    encrypted,
  };
}

/** 需要额外事实（图表页的文字、图元图片）的文稿与页码 */
export function inspectList() {
  return [CHART_DECK, MEDIA_DECK, ...METAFILE_DECKS].map((file) => ({
    file,
    slides: CHART_CASES.filter((item) => item.file === file).map((item) => item.slide),
  }));
}

/** 包清单：sideEffects 恰好列出两个带顶层副作用的入口——主入口注册默认解析能力，Worker 入口安装 onmessage */
export function checkManifest(manifest, assert) {
  const workerTarget = manifest.exports['./worker'].import;
  assert.ok(workerTarget.startsWith('./dist/'), `Worker 入口应指向发布文件，实际 ${workerTarget}`);
  assert.deepEqual(manifest.sideEffects, ['./dist/core.js', workerTarget], 'sideEffects 必须恰好列出带顶层副作用的两个入口');
  return workerTarget;
}

/** 入口安装的是 self.onmessage；打包器如果按 sideEffects 丢弃了对入口的 import，产物里就没有这个赋值 */
export function hasOnmessage(text) {
  return /\.onmessage\s*=/.test(text);
}

/** 文档写法 new Worker(new URL('@web-ppt/core/worker', import.meta.url)) 把入口本身当作 chunk 起点，必须带着 onmessage */
export function checkEntryChunk(text, assert) {
  assert.ok(hasOnmessage(text), 'Worker 入口 chunk 应安装 onmessage');
}

export function checkBundledWorker(bundler, text, assert) {
  assert.ok(hasOnmessage(text), `${bundler} 生产构建把 import '@web-ppt/core/worker' 摇掉了：sideEffects 没有登记 Worker 入口`);
}

const unsupportedDelta = (outcome) => (outcome.workerKinds?.unsupported ?? 0) - (outcome.mainKinds?.unsupported ?? 0);
const clearedName = (scenario) => (scenario === 'both' ? '两项默认能力' : scenario === 'decoder' ? '图元解码器' : '图表解析器');

/** 浏览器取数之后的全部判定。assert 由调用方提供：仓库测试传入计数断言，隔离核对传入 node:assert */
export function checkReport(report, { parity, legacy, encrypted, assert }) {
  const failed = report.rows.filter((row) => !row.same);
  for (const row of failed) {
    console.error(
      `${row.file} 主线程与 Worker 不一致：${JSON.stringify(row.firstDiff ?? { mainError: row.mainError, workerError: row.workerError })}`,
    );
  }
  assert.equal(failed.length, 0, `${failed.length} 份 .pptx 固件在 Worker 里的解析结果与主线程不一致（首份 ${failed[0]?.file}）`);

  for (const item of CHART_CASES) {
    const row = report.rows.find((candidate) => candidate.file === item.file);
    const facts = row.slidesFacts.find((slide) => slide.slide === item.slide);
    const missing = item.texts.filter((text) => !facts.texts.includes(text));
    assert.equal(facts.groups, item.groups, `${item.file} 第 ${item.slide + 1} 页的图表组数量`);
    assert.deepEqual(missing, [], `${item.file} 第 ${item.slide + 1} 页的类别、数值或系列名缺失`);
  }
  for (const item of METAFILE_CASES) {
    const row = report.rows.find((candidate) => candidate.file === item.file);
    assert.equal(row.workerImages.length, item.paths.length, `${item.file} 在 Worker 里的图元图片数量`);
    for (const [index, image] of row.workerImages.entries()) {
      const main = row.mainImages[index];
      const where = `${item.file} 第 ${image.slide + 1} 页第 ${image.element + 1} 个图元`;
      assert.equal(image.svg, true, `${where} 在 Worker 里应是解码后的 SVG`);
      assert.equal(image.hash, main.hash, `${where} 的 SVG 内容应与主线程一致`);
      assert.equal(image.paths, item.paths[index], `${where} 的路径数量`);
      assert.ok(
        item.minChars ? image.chars >= item.minChars : image.chars <= item.maxChars,
        `${where} 解码后的规模应为${item.minChars ? `至少 ${item.minChars} 字符` : `至多 ${item.maxChars} 字符`}，实际 ${image.chars} 字符`,
      );
    }
  }

  for (const row of report.boundaries) {
    const name = row.file.slice('fixtures/'.length);
    const expected = encrypted.includes(name) ? PASSWORD_REQUIRED : null;
    assert.equal(row.mainError ?? null, expected, `${name} 在主线程的${expected ? '拒绝原因' : '解析'}`);
    assert.equal(row.workerError, WORKER_ONLY_MESSAGE, `${name} 应被 Worker 按既有边界拒绝`);
  }
  assert.ok(report.corrupt.mainError && report.corrupt.workerError, '带 PK 魔号的非 ZIP 字节两边都应拒绝');
  assert.equal(report.corrupt.workerReason, report.corrupt.mainReason, '损坏的归档在两边的拒绝原因应一致');

  for (const [scenario, expected] of CONTROL_SCENARIOS) {
    const outcomes = report.controls[scenario];
    for (const deck of ['chart', 'metafile']) {
      const outcome = outcomes[deck];
      if (expected[deck] === 'intact') {
        assert.deepEqual(outcome.workerKinds, outcome.mainKinds, `只清除${clearedName(scenario)}时，${deck} 文稿的元素种类不应变化`);
      } else {
        assert.ok(unsupportedDelta(outcome) > 0, `清除${clearedName(scenario)}后，${deck} 文稿应有元素退回 unsupported`);
      }
    }
  }

  // 自写 Worker 的打包器产物：图表文稿与主线程逐项一致；图元文稿核对元素种类与图片内容——
  // 新建的 Worker 各有自己的 id 计数器，SVG 里的 id 不会与主线程相同
  for (const [file, outcomes] of Object.entries(report.bundled ?? {})) {
    const metafile = METAFILE_CASES.find((item) => item.file === file);
    for (const bundler of ['esbuild', 'vite']) {
      const outcome = outcomes[bundler];
      if (metafile) {
        assert.deepEqual(outcome.workerKinds, outcome.mainKinds, `${bundler} 产物的 Worker 解析 ${file} 的元素种类应与主线程一致`);
        for (const [index, image] of outcome.workerImages.entries()) {
          assert.equal(image.svg, true, `${bundler} 产物的 Worker 解析 ${file} 应得到解码后的 SVG 图元`);
          assert.equal(image.paths, metafile.paths[index], `${bundler} 产物的 Worker 解析 ${file} 的第 ${index + 1} 个图元路径数量`);
        }
      } else {
        if (!outcome.same) console.error(`${bundler} 产物解析 ${file} 与主线程不一致：${JSON.stringify(outcome)}`);
        assert.equal(outcome.same, true, `${bundler} 生产构建的自写 Worker 解析 ${file} 应与主线程一致`);
      }
    }
  }
}

export function summary(report, { parity, legacy, encrypted }) {
  return {
    browser: report.browser,
    parity: { fixtures: parity.length, same: report.rows.filter((row) => row.same).length },
    boundaries: { legacy: legacy.length, encrypted: encrypted.length, corruptReason: report.corrupt.workerReason },
    controls: report.controls,
    bundled: report.bundled,
  };
}
