/**
 * 跨端异步 WASM 光栅化与图像编解码适配器测试。
 *
 *   node tooling/test-wasm-adapters.mjs [--dist]
 *
 * 全程在纯 Node（无 DOM / 无 jsdom / 无浏览器）环境下验证：
 * - createResvgRasterizer 与 renderSlidePngInNode、slideToPng（无 DOM 路径）、矢量 PDF 端口联调
 * - createAsyncImageDecoder 与 toVectorPdfImageNormalizer 联调
 * - createAsyncImageOptimizer 默认参数覆盖、确定性输出与失败显式回退
 * - 全部适配器的懒加载、并发去重、失败重试、AbortSignal、dispose 与稳定 reason code
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'out/wasm-adapters-test');
mkdirSync(out, { recursive: true });

const dist = process.argv.includes('--dist');
const lib = dist ? await loadDist() : await loadSourceBundle();
const { parse, slideToPng, renderSlidePngInNode, createResvgRasterizer, createAsyncImageDecoder, createAsyncImageOptimizer } = lib;

const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const deferred = () => {
  let resolveFn;
  let rejectFn;
  const promise = new Promise((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
};
const measureText = (text, run, scale) => text.length * run.size * scale * 0.55;

async function rejectReason(fn) {
  try {
    await fn();
    assert.fail('预期抛错但未抛错');
  } catch (error) {
    return error.reason ?? `(无 reason: ${error.message})`;
  }
}

async function loadDist() {
  const core = await import('@web-ppt/core');
  const node = await import('@web-ppt/core/node');
  const adapters = await import('@web-ppt/core/wasm-adapters');
  return { ...core, ...node, ...adapters };
}

async function loadSourceBundle() {
  const entry = join(out, 'entry.ts');
  writeFileSync(
    entry,
    [
      `export * from '${join(root, 'packages/core/src/index.ts')}';`,
      `export * from '${join(root, 'packages/core/src/node-export.ts')}';`,
      `export * from '${join(root, 'packages/core/src/wasm-adapters/index.ts')}';`,
    ].join('\n') + '\n',
  );
  const bundle = join(out, 'bundle.mjs');
  execFileSync('npx', ['esbuild', entry, '--bundle', '--format=esm', '--platform=node', '--log-level=warning', `--outfile=${bundle}`], {
    cwd: root,
    stdio: 'inherit',
  });
  return import(pathToFileURL(bundle).href);
}

let assertions = 0;
const check = (cond, msg) => {
  assert.ok(cond, msg);
  assertions++;
};
const checkEq = (actual, expected, msg) => {
  assert.deepEqual(actual, expected, msg);
  assertions++;
};

const fixtureBytes = new Uint8Array(readFileSync(join(root, 'fixtures/sample.pptx')));
const pres = await parse(fixtureBytes, { lazy: false });
const slide = pres.slides[0];

try {
  // ── 1. createResvgRasterizer：懒加载、并发去重、失败重试、字体透传与三端口联调 ──
  {
    const gate = deferred();
    let initCalls = 0;
    let renderCalls = 0;
    let fontLoadCalls = 0;
    let disposedCount = 0;
    const fakeFont = new Uint8Array([0, 1, 0, 0]);
    let seenFonts = null;
    let seenSvg = '';
    let seenSize = null;

    const adapter = createResvgRasterizer(
      () => {
        initCalls++;
        return gate.promise;
      },
      {
        loadFonts: async () => {
          fontLoadCalls++;
          return [fakeFont];
        },
      },
    );

    checkEq(initCalls, 0, '构造 resvg 适配器时不触发 loader');
    checkEq(fontLoadCalls, 0, '构造 resvg 适配器时不触发 loadFonts');
    checkEq(adapter.ready, false, '初始 ready 为 false');

    // 并发三次调用应共享同一个初始化 Promise，其中一次主动取消不得影响其余两次
    const abortCtrl = new AbortController();
    const p1 = adapter.render({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', width: 100, height: 50 });
    const p2 = adapter.render({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', width: 100, height: 50 });
    const p3 = adapter.render({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', width: 100, height: 50, signal: abortCtrl.signal });
    await Promise.resolve();
    checkEq(initCalls, 1, '并发调用只触发一次初始化');
    abortCtrl.abort(new Error('单方取消'));
    checkEq(await rejectReason(() => p3), 'resvg-aborted', '单方取消返回稳定 reason resvg-aborted');

    gate.resolve({
      render(input) {
        renderCalls++;
        seenFonts = input.fonts ?? null;
        seenSvg = input.svg;
        seenSize = { width: input.width, height: input.height };
        return PNG_MAGIC;
      },
      dispose() {
        disposedCount++;
      },
    });
    const [b1, b2] = await Promise.all([p1, p2]);
    checkEq(b1, PNG_MAGIC, '并发请求 1 正常返回 PNG');
    checkEq(b2, PNG_MAGIC, '并发请求 2 正常返回 PNG');
    checkEq(initCalls, 1, '并发去重后初始化总次数仍为 1');
    checkEq(fontLoadCalls, 1, '字体懒加载总次数为 1');
    checkEq(renderCalls, 2, '取消的请求未进入 backend.render');
    checkEq(seenFonts?.length, 1, '字体字节已透传给后端');
    checkEq(adapter.ready, true, '初始化完成后 ready 为 true');

    // 与 renderSlidePngInNode 联调
    const nodePng = await renderSlidePngInNode(pres, slide, {
      measureText,
      rasterize: adapter.toNodeRasterizer(),
      scale: 1,
    });
    checkEq(nodePng, PNG_MAGIC, 'toNodeRasterizer 可直接传入 renderSlidePngInNode');
    check(seenSvg.includes('<text'), 'Node 路径传入的 SVG 含原生 <text>');
    check(!seenSvg.includes('foreignObject'), 'Node 路径不含 foreignObject');
    checkEq(seenSize, { width: Math.round(pres.width), height: Math.round(pres.height) }, 'Node 路径尺寸透传正确');

    // 与 slideToPng 联调（纯 Node 无 DOM）
    const blob = await slideToPng(pres, slide, 1, { rasterize: adapter.toSlideRasterizer() });
    check(blob instanceof Blob, 'slideToPng + toSlideRasterizer 在无 DOM 环境返回 Blob');
    checkEq(blob.type, 'image/png', 'slideToPng 返回 image/png Blob');
    checkEq(new Uint8Array(await blob.arrayBuffer()), PNG_MAGIC, 'slideToPng 返回字节与适配器一致');

    // 与矢量 PDF 端口联调（默认纯 PNG 字节自动补边界）
    const boxDefault = await adapter.toVectorPdfRasterizer()({ svg: '<svg/>', width: 120, height: 80 });
    checkEq(boxDefault, { bytes: PNG_MAGIC, x: 0, y: 0, width: 120, height: 80 }, '矢量 PDF 端口自动补齐默认边界');

    // 预取消信号
    const preAbort = new AbortController();
    preAbort.abort();
    checkEq(
      await rejectReason(() => adapter.render({ svg: '<svg/>', width: 10, height: 10, signal: preAbort.signal })),
      'resvg-aborted',
      '预取消直接返回 resvg-aborted',
    );

    // 幂等 dispose 及销毁后调用
    adapter.dispose();
    adapter.dispose();
    checkEq(disposedCount, 1, 'dispose 幂等，后端 dispose 仅调用一次');
    checkEq(adapter.disposed, true, 'disposed 状态为 true');
    checkEq(adapter.ready, false, '销毁后 ready 为 false');
    checkEq(
      await rejectReason(() => adapter.render({ svg: '<svg/>', width: 10, height: 10 })),
      'rasterizer-disposed',
      '销毁后 render 返回 rasterizer-disposed',
    );
    checkEq(
      await rejectReason(() => adapter.toNodeRasterizer()('<svg/>', { width: 10, height: 10 })),
      'rasterizer-disposed',
      '销毁后 Node 端口返回 rasterizer-disposed',
    );
    checkEq(
      await rejectReason(() => adapter.toVectorPdfRasterizer()({ svg: '<svg/>', width: 10, height: 10 })),
      'rasterizer-disposed',
      '销毁后矢量 PDF 端口返回 rasterizer-disposed',
    );
  }

  // ── 2. resvg 失败重试、二进制 loader、矢量紧边界与 null 透传、渲染错误与在途销毁 ──
  {
    let attempts = 0;
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d]);
    let seenWasm = null;
    let seenInitFonts = null;
    const fontA = new Uint8Array([1, 2, 3]);
    let nextMode = 'box';

    const adapter = createResvgRasterizer(
      {
        wasm: async () => {
          attempts++;
          if (attempts === 1) throw new Error('模拟网络抖动');
          return wasmBytes;
        },
        init(bytes, opts) {
          seenWasm = bytes;
          seenInitFonts = opts?.fonts ?? null;
          return {
            render() {
              if (nextMode === 'box') return { bytes: PNG_MAGIC, x: 4, y: 6, width: 32, height: 18 };
              if (nextMode === 'null') return null;
              if (nextMode === 'empty') return new Uint8Array(0);
              throw new Error('模拟后端渲染崩溃');
            },
          };
        },
      },
      { fonts: [fontA] },
    );

    checkEq(
      await rejectReason(() => adapter.render({ svg: '<svg/>', width: 40, height: 20 })),
      'resvg-init-failed',
      '首次初始化失败返回 resvg-init-failed',
    );
    const box = await adapter.toVectorPdfRasterizer()({ svg: '<svg/>', width: 40, height: 20 });
    checkEq(attempts, 2, '失败后清除缓存允许重试');
    checkEq(seenWasm, wasmBytes, '二进制 loader 字节传入 init');
    checkEq(seenInitFonts?.length, 1, 'options.fonts 传入 init');
    checkEq(box, { bytes: PNG_MAGIC, x: 4, y: 6, width: 32, height: 18 }, '矢量 PDF 紧边界对象原样透传');

    nextMode = 'null';
    checkEq(await adapter.toVectorPdfRasterizer()({ svg: '<svg/>', width: 40, height: 20 }), null, '全透明 null 原样透传');

    nextMode = 'empty';
    checkEq(
      await rejectReason(() => adapter.render({ svg: '<svg/>', width: 40, height: 20 })),
      'resvg-render-failed',
      '空 PNG 字节返回 resvg-render-failed',
    );

    nextMode = 'throw';
    checkEq(
      await rejectReason(() => adapter.render({ svg: '<svg/>', width: 40, height: 20 })),
      'resvg-render-failed',
      '后端抛错返回 resvg-render-failed',
    );

    checkEq(
      await rejectReason(() => adapter.render({ svg: '<svg/>', width: 0, height: 20 })),
      'resvg-render-failed',
      '非法尺寸返回 resvg-render-failed',
    );
    adapter.dispose();

    // 在途初始化时调用 dispose()：迟到实例必须被补调 dispose()
    const initGate = deferred();
    let lateDisposed = 0;
    const inflight = createResvgRasterizer(() => initGate.promise);
    const pending = inflight.render({ svg: '<svg/>', width: 10, height: 10 });
    await Promise.resolve();
    inflight.dispose();
    initGate.resolve({
      render: () => PNG_MAGIC,
      dispose: () => {
        lateDisposed++;
      },
    });
    checkEq(await rejectReason(() => pending), 'rasterizer-disposed', '在途初始化期间销毁返回 rasterizer-disposed');
    checkEq(lateDisposed, 1, '迟到实例自动补调 dispose');
  }

  // ── 3. createAsyncImageDecoder：懒加载、去重、重试、矢量 PDF 端口、AbortSignal、dispose ──
  {
    let attempts = 0;
    let disposed = 0;
    const gate = deferred();
    const decoder = createAsyncImageDecoder({
      wasm: async () => {
        attempts++;
        if (attempts === 1) throw new Error('模拟解码模块加载失败');
        return gate.promise;
      },
      init() {
        return {
          decode({ bytes, mimeType }) {
            if (mimeType === 'image/x-bad') throw new Error('不支持的压缩方式');
            if (mimeType === 'image/x-mismatch') return { width: 2, height: 2, rgba: new Uint8Array(4) };
            // 返回 2x1 非预乘 RGBA，验证高阶 TIFF / HEIC 路径
            const rgba = new Uint8Array([bytes[0], 100, 150, 255, 20, 40, 60, 128]);
            return { ok: true, width: 2, height: 1, rgba };
          },
          dispose() {
            disposed++;
          },
        };
      },
    });

    checkEq(attempts, 0, '构造解码器时不触发加载');
    const fail1 = await decoder.decode({ bytes: new Uint8Array([1, 2]), mimeType: 'image/tiff' });
    checkEq(fail1.ok, false, '解码器首次初始化失败');
    checkEq(fail1.reason, 'image-decoder-init-failed', '初始化失败稳定 reason');

    // 并发两次触发重试 + 第三次单方取消
    const ac = new AbortController();
    const d1 = decoder.decode({ bytes: new Uint8Array([9]), mimeType: 'image/tiff' });
    const d2 = decoder.decode({ bytes: new Uint8Array([7]), mimeType: 'image/heic' });
    const d3 = decoder.decode({ bytes: new Uint8Array([5]), mimeType: 'image/tiff', signal: ac.signal });
    await Promise.resolve();
    checkEq(attempts, 2, '重试并发只再加载一次');
    ac.abort();
    const r3 = await d3;
    checkEq(r3.ok, false, '取消解码返回失败');
    checkEq(r3.reason, 'image-decode-aborted', '取消解码稳定 reason');

    gate.resolve(new Uint8Array([0x00, 0x61, 0x73, 0x6d]));
    const [r1, r2] = await Promise.all([d1, d2]);
    checkEq(r1.ok, true, '高阶 TIFF 解码成功');
    checkEq(r1.width, 2, '解码宽度正确');
    checkEq(r1.rgba.length, 8, '解码 RGBA 长度正确');
    checkEq(r2.ok, true, 'HEIC 解码成功');
    checkEq(r2.rgba[0], 7, '并发输入未串扰');

    // toVectorPdfImageNormalizer 联调
    const normalizer = decoder.toVectorPdfImageNormalizer();
    const norm = await normalizer({ bytes: new Uint8Array([42]), mimeType: 'image/tiff' });
    checkEq(norm.width, 2, 'normalizer 宽度正确');
    checkEq(norm.height, 1, 'normalizer 高度正确');
    checkEq(norm.rgba[0], 42, 'normalizer RGBA 正确');

    // 失败校验
    const badThrow = await decoder.decode({ bytes: new Uint8Array([1]), mimeType: 'image/x-bad' });
    checkEq(badThrow.reason, 'image-decode-failed', '后端抛错映射为 image-decode-failed');
    const badLen = await decoder.decode({ bytes: new Uint8Array([1]), mimeType: 'image/x-mismatch' });
    checkEq(badLen.reason, 'image-decode-failed', 'RGBA 长度不匹配返回 image-decode-failed');
    const badEmpty = await decoder.decode({ bytes: new Uint8Array(0), mimeType: 'image/tiff' });
    checkEq(badEmpty.reason, 'image-decode-failed', '空字节返回 image-decode-failed');
    checkEq(
      await rejectReason(() => normalizer({ bytes: new Uint8Array([1]), mimeType: 'image/x-bad' })),
      'image-decode-failed',
      'normalizer 失败抛带稳定 reason 的 ImageAdapterError',
    );

    decoder.dispose();
    decoder.dispose();
    checkEq(disposed, 1, '解码器 dispose 幂等');
    const afterDispose = await decoder.decode({ bytes: new Uint8Array([1]), mimeType: 'image/tiff' });
    checkEq(afterDispose.reason, 'image-decoder-disposed', '销毁后返回 image-decoder-disposed');
  }

  // ── 4. createAsyncImageOptimizer：默认值覆盖、确定性、失败回退、AbortSignal、dispose ──
  {
    let attempts = 0;
    let disposed = 0;
    let lastParams = null;
    const gate = deferred();

    const optimizer = createAsyncImageOptimizer(
      () => {
        attempts++;
        if (attempts === 1) throw new Error('模拟优化器初始化失败');
        return gate.promise;
      },
      { maxWidth: 1600, maxHeight: 900, quality: 0.8, targetMime: 'image/webp' },
    );

    checkEq(attempts, 0, '构造优化器时不触发加载');
    const initFail = await optimizer.optimize({ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' });
    checkEq(initFail.reason, 'image-optimizer-init-failed', '初始化失败返回 image-optimizer-init-failed');

    const ac = new AbortController();
    const o1 = optimizer.optimize({ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' });
    const o2 = optimizer.optimize({ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png', quality: 0.6, maxWidth: 800 });
    const o3 = optimizer.optimize({ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png', signal: ac.signal });
    await Promise.resolve();
    checkEq(attempts, 2, '优化器重试并发去重');
    ac.abort();
    const ro3 = await o3;
    checkEq(ro3.reason, 'image-optimize-aborted', '优化器取消稳定 reason');

    gate.resolve({
      optimize(input) {
        lastParams = { maxWidth: input.maxWidth, maxHeight: input.maxHeight, quality: input.quality, targetMime: input.targetMime };
        if (input.mimeType === 'image/x-fail') return { ok: false, detail: '编码失败' };
        if (input.mimeType === 'image/x-empty') return { bytes: new Uint8Array(0), mimeType: 'image/webp' };
        // 确定性合成输出：仅由输入字节和参数决定
        const q = Math.round((input.quality ?? 1) * 100);
        const outBytes = new Uint8Array([...input.bytes, q, (input.maxWidth ?? 0) & 0xff]);
        return { ok: true, bytes: outBytes, mimeType: input.targetMime ?? input.mimeType, width: input.maxWidth, height: input.maxHeight };
      },
      dispose() {
        disposed++;
      },
    });

    const [ro1, ro2] = await Promise.all([o1, o2]);
    checkEq(ro1.ok, true, '默认参数优化成功');
    checkEq(ro1.mimeType, 'image/webp', '目标格式默认继承 defaults.targetMime');
    checkEq(ro2.ok, true, '覆盖参数优化成功');
    checkEq(lastParams, { maxWidth: 800, maxHeight: 900, quality: 0.6, targetMime: 'image/webp' }, '单次覆盖与默认合并正确');

    // 确定性验证：同参两次字节一致
    const dA = await optimizer.optimize({ bytes: new Uint8Array([5, 6, 7]), mimeType: 'image/png', maxWidth: 640, quality: 0.75 });
    const dB = await optimizer.optimize({ bytes: new Uint8Array([5, 6, 7]), mimeType: 'image/png', maxWidth: 640, quality: 0.75 });
    checkEq(dA.bytes, dB.bytes, '同输入同参数输出字节完全一致');

    // 失败与参数校验
    checkEq(
      (await optimizer.optimize({ bytes: new Uint8Array([1]), mimeType: 'image/x-fail' })).reason,
      'image-optimize-failed',
      '返回失败映射为 image-optimize-failed',
    );
    checkEq(
      (await optimizer.optimize({ bytes: new Uint8Array([1]), mimeType: 'image/x-empty' })).reason,
      'image-optimize-failed',
      '空字节返回 image-optimize-failed',
    );
    checkEq(
      (await optimizer.optimize({ bytes: new Uint8Array([1]), mimeType: 'image/png', quality: 1.5 })).reason,
      'image-optimize-failed',
      '非法 quality 返回 image-optimize-failed',
    );
    checkEq(
      (await optimizer.optimize({ bytes: new Uint8Array([1]), mimeType: 'image/png', maxWidth: 0 })).reason,
      'image-optimize-failed',
      '非法 maxWidth 返回 image-optimize-failed',
    );

    optimizer.dispose();
    optimizer.dispose();
    checkEq(disposed, 1, '优化器 dispose 幂等');
    checkEq(
      (await optimizer.optimize({ bytes: new Uint8Array([1]), mimeType: 'image/png' })).reason,
      'image-optimizer-disposed',
      '销毁后返回 image-optimizer-disposed',
    );
  }
} finally {
  pres.dispose?.();
}

console.log(`  wasm-adapters · ${assertions} 项断言通过（${dist ? 'dist' : '源码'}模式）`);
