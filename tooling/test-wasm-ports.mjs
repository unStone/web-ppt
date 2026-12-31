/**
 * 核心异步可选 WASM 端口与导出管线测试。
 *
 *   node tooling/test-wasm-ports.mjs [--dist]
 *
 * 覆盖：
 * 1. createLazyWasmPort 五态语义（懒加载、并发去重、失败重试、AbortSignal 取消、幂等 dispose 与在途回收）
 * 2. resolveWasmBytes 字节解析与取消语义
 * 3. ExportFontOptions.compressor 管线（成功转 woff2、非 sfnt 跳过、失败/空字节/抛错稳定 reason 回退、默认关闭逐字节不变）
 * 4. slideToPng 自定义异步 rasterize（纯 Node 无 DOM 路径、原生 <text>、Uint8Array/Blob 返回、空字节拒绝、AbortSignal、默认路径不变）
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { countedAssert } from './lib/counted-assert.mjs';
import { bundleBrowser } from './lib/bundle-browser.mjs';

const { assert, record } = countedAssert('wasmPorts');
const root = resolve('.');
const out = join(root, 'out/wasm-ports');
mkdirSync(out, { recursive: true });
const entry = join(out, 'entry.mjs');
writeFileSync(entry, "export * from '@web-ppt/core';");

const core = process.argv.includes('--dist')
  ? await import('@web-ppt/core')
  : await bundleBrowser({
      root,
      entry,
      output: join(out, 'contract.mjs'),
      aliases: [['@web-ppt/core', join(root, 'packages/core/src/index.ts')]],
    });

const delay = (ms) => new Promise((resolveFn) => setTimeout(resolveFn, ms));

function deferred() {
  let resolveFn;
  let rejectFn;
  const promise = new Promise((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

function makePres(embeddedFonts) {
  return {
    width: 320,
    height: 180,
    source: 'pptx',
    embeddedFonts,
    slides: [
      {
        background: { type: 'solid', color: '#ffffff' },
        elements: [
          {
            kind: 'shape',
            x: 10,
            y: 10,
            w: 200,
            h: 60,
            rot: 0,
            flipH: false,
            flipV: false,
            path: null,
            fill: null,
            stroke: null,
            text: {
              anchor: 'top',
              insets: [0, 0, 0, 0],
              wrap: true,
              fontScale: 1,
              paragraphs: [
                {
                  align: 'left',
                  lvl: 0,
                  marL: 0,
                  indent: 0,
                  bullet: null,
                  lineHeight: null,
                  spaceBefore: 0,
                  spaceAfter: 0,
                  runs: [
                    {
                      text: 'Hello WASM',
                      b: false,
                      i: false,
                      u: false,
                      strike: false,
                      size: 20,
                      color: '#111111',
                      fonts: ['TestWasmFont'],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

/** 仅在测试局部作用域安装最小 fetch + FileReader，确保跑完即恢复全局状态 */
async function withMockBrowserIo(fontMap, fn) {
  const prevFetch = globalThis.fetch;
  const prevFileReader = globalThis.FileReader;
  globalThis.fetch = async (url) => {
    const bytes = fontMap.get(String(url));
    if (!bytes) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0), blob: async () => new Blob([]) };
    const buf = bytes.slice().buffer;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => buf,
      blob: async () => new Blob([buf], { type: 'font/ttf' }),
    };
  };
  globalThis.FileReader = class MockFileReader {
    onload = null;
    onerror = null;
    result = null;
    readAsDataURL(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          const base64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${base64}`;
          this.onload?.({});
        })
        .catch((err) => {
          this.error = err;
          this.onerror?.(err);
        });
    }
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevFileReader === undefined) delete globalThis.FileReader;
    else globalThis.FileReader = prevFileReader;
  }
}

/* ── 1. createLazyWasmPort：懒加载与并发去重 ──────────────────── */
{
  let loads = 0;
  let disposed = 0;
  const gate = deferred();
  const port = core.createLazyWasmPort(
    async () => {
      loads++;
      await gate.promise;
      return { id: 'engine-1' };
    },
    { name: '测试引擎', onDispose: () => disposed++ },
  );

  assert.equal(loads, 0, '构造端口时不提前触发 loader');
  assert.equal(port.ready, false, '初始 ready 为 false');
  assert.equal(port.disposed, false, '初始 disposed 为 false');

  const concurrent = [port.acquire(), port.acquire(), port.acquire(), port.load(), port.load()];
  assert.equal(loads, 1, '5 个并发调用共享同一个初始化 Promise');

  gate.resolve();
  const [r1, r2, r3, l1, l2] = await Promise.all(concurrent);
  assert.equal(r1.ok, true, 'acquire 返回 ok:true');
  assert.equal(r1.ok && r1.value, r2.ok && r2.value, '并发 acquire 拿到同一实例');
  assert.equal(r2.ok && r2.value, r3.ok && r3.value, '并发 acquire 第三个调用拿到同一实例');
  assert.equal(l1, r1.ok && r1.value, '并发 load 拿到同一实例');
  assert.equal(l2, l1, '并发 load 第二个调用拿到同一实例');
  assert.equal(port.ready, true, '初始化完成后 ready 为 true');

  const cached = await port.load();
  assert.equal(cached, l1, '后续调用命中缓存');
  assert.equal(loads, 1, '缓存命中后不重复初始化');

  port.dispose();
  port.dispose();
  assert.equal(disposed, 1, 'dispose 幂等，onDispose 只调用一次');
  assert.equal(port.ready, false, 'dispose 后 ready 为 false');
  assert.equal(port.disposed, true, 'dispose 后 disposed 为 true');

  const afterDispose = await port.acquire();
  assert.equal(afterDispose.ok, false, 'dispose 后 acquire 返回失败');
  assert.equal(!afterDispose.ok && afterDispose.reason, 'wasm-disposed', 'dispose 后 reason 为 wasm-disposed');
  await assert.rejects(
    () => port.load(),
    (err) => err instanceof core.WasmPortError && err.reason === 'wasm-disposed',
    'dispose 后 load 抛出 WasmPortError(wasm-disposed)',
  );
}

/* ── 2. createLazyWasmPort：初始化失败后允许重试 ──────────────── */
{
  let attempt = 0;
  const port = core.createLazyWasmPort(
    async () => {
      attempt++;
      if (attempt === 1) throw new Error('模拟网络闪断');
      return { attempt };
    },
    { name: '重试引擎' },
  );

  const first = await port.acquire();
  assert.equal(first.ok, false, '首次失败返回 ok:false');
  assert.equal(!first.ok && first.reason, 'wasm-init-failed', '首次失败 reason 为 wasm-init-failed');
  assert.ok(!first.ok && first.detail?.includes('模拟网络闪断'), '失败 detail 保留原始原因');
  assert.equal(port.ready, false, '失败后 ready 保持 false');

  const second = await port.load();
  assert.equal(second.attempt, 2, '清除失败缓存后第二次调用重新初始化并成功');
  assert.equal(port.ready, true, '重试成功后 ready 为 true');
}

/* ── 3. createLazyWasmPort：AbortSignal 取消不污染并发方 ───────── */
{
  let loads = 0;
  const gate = deferred();
  const port = core.createLazyWasmPort(async () => {
    loads++;
    await gate.promise;
    return { ok: 1 };
  });

  const preAborted = new AbortController();
  preAborted.abort(new Error('已提前取消'));
  const rPre = await port.acquire(preAborted.signal);
  assert.equal(rPre.ok, false, '预取消 signal 返回失败');
  assert.equal(!rPre.ok && rPre.reason, 'wasm-aborted', '预取消 reason 为 wasm-aborted');
  assert.equal(loads, 0, '预取消不触发 loader');

  const acA = new AbortController();
  const acB = new AbortController();
  const waitA = port.acquire(acA.signal);
  const waitB = port.load(acB.signal);
  acA.abort('用户取消 A');
  const resA = await waitA;
  assert.equal(resA.ok, false, 'A 被取消返回失败');
  assert.equal(!resA.ok && resA.reason, 'wasm-aborted', 'A 的 reason 为 wasm-aborted');
  assert.equal(loads, 1, '只启动了一次共享初始化');

  gate.resolve();
  const resB = await waitB;
  assert.deepEqual(resB, { ok: 1 }, 'A 取消不影响共享初始化的 B 成功完成');
  assert.equal(port.ready, true, 'B 成功后端口就绪');
}

/* ── 4. createLazyWasmPort：初始化在途 dispose 自动回收 ────────── */
{
  let disposedValue = null;
  let disposeCount = 0;
  const gate = deferred();
  const port = core.createLazyWasmPort(
    async () => {
      await gate.promise;
      return { token: 'late-instance' };
    },
    {
      onDispose: (v) => {
        disposedValue = v;
        disposeCount++;
      },
    },
  );

  const pending = port.acquire();
  port.dispose();
  gate.resolve();
  const res = await pending;
  assert.equal(res.ok, false, '在途期间 dispose 后等待方收到失败');
  assert.equal(!res.ok && res.reason, 'wasm-disposed', '在途期间 dispose reason 为 wasm-disposed');
  assert.equal(disposeCount, 1, '在途初始化完成后自动执行一次 onDispose');
  assert.deepEqual(disposedValue, { token: 'late-instance' }, '回收的是晚到的那个实例');
  assert.equal(port.ready, false, '晚到实例不被缓存');
}

/* ── 5. createLazyWasmPort：未初始化直接 dispose 不触发 loader ─── */
{
  let loads = 0;
  const port = core.createLazyWasmPort(async () => {
    loads++;
    return 1;
  });
  port.dispose();
  const res = await port.acquire();
  assert.equal(!res.ok && res.reason, 'wasm-disposed', '未初始化即 dispose 后返回 wasm-disposed');
  assert.equal(loads, 0, '未初始化即 dispose 后不触发 loader');
}

/* ── 6. resolveWasmBytes ──────────────────────────────────────── */
{
  const raw = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  assert.equal(await core.resolveWasmBytes(raw), raw, '直接传入 Uint8Array 原样返回');
  const fromBuf = await core.resolveWasmBytes(raw.buffer);
  assert.deepEqual([...fromBuf], [...raw], 'ArrayBuffer 正确包装为 Uint8Array');
  const fromView = await core.resolveWasmBytes(new DataView(raw.buffer, 1, 4));
  assert.deepEqual([...fromView], [97, 115, 109, 1], 'DataView 子视图保留 byteOffset/byteLength');
  const fromAsync = await core.resolveWasmBytes(async () => {
    await delay(1);
    return raw;
  });
  assert.deepEqual([...fromAsync], [...raw], '异步 loader 正确解析');
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => core.resolveWasmBytes(() => raw, ac.signal),
    (err) => err instanceof core.WasmPortError && err.reason === 'wasm-aborted',
    'resolveWasmBytes 预取消抛 WasmPortError(wasm-aborted)',
  );
}

/* ── 7. ExportFontOptions.compressor 管线 ─────────────────────── */
{
  // 最小 TrueType 魔数（0x00010000）+ payload
  const sfntBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef]);
  // 最小 WOFF2 魔数（'wOF2'）+ payload
  const woff2Bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x01, 0x02, 0x03, 0x04]);
  const fontUrl = 'blob:mock/test-font.ttf';
  const pres = makePres([{ family: 'TestWasmFont', src: fontUrl, bold: false, italic: false }]);
  const makeSubsetter = (mime = 'font/ttf', bytes = sfntBytes) => ({
    subset: async () => ({ ok: true, bytes, mime }),
    dispose: () => {},
  });

  await withMockBrowserIo(new Map([[fontUrl, sfntBytes]]), async () => {
    const baseA = await core.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: { subsetter: makeSubsetter() },
    });
    const baseB = await core.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: { subsetter: makeSubsetter() },
    });
    assert.equal(baseA, baseB, '未传 compressor 时产物逐字节一致');
    assert.ok(baseA.includes(`data:font/ttf;base64,${Buffer.from(sfntBytes).toString('base64')}`), '默认内联未压缩 font/ttf');

    // 压缩成功
    const okFallbacks = [];
    let seenMime = '';
    const compressedSvg = await core.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: {
        subsetter: makeSubsetter('font/ttf', sfntBytes),
        compressor: {
          compress: async (input) => {
            seenMime = input.mime;
            return { ok: true, bytes: woff2Bytes, mime: 'font/woff2' };
          },
          dispose: () => {},
        },
        onFontFallback: (family, reason) => okFallbacks.push([family, reason]),
      },
    });
    assert.equal(seenMime, 'font/ttf', 'compressor 收到正确的 sfnt mime');
    assert.equal(okFallbacks.length, 0, '压缩成功不触发 onFontFallback');
    assert.ok(compressedSvg.includes(`data:font/woff2;base64,${Buffer.from(woff2Bytes).toString('base64')}`), '压缩成功后内联 font/woff2');

    // 已经不是 sfnt（如 font/woff2）时不调用 compressor
    let skippedCalls = 0;
    const woff2DirectSvg = await core.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: {
        subsetter: makeSubsetter('font/woff2', woff2Bytes),
        compressor: {
          compress: async () => {
            skippedCalls++;
            return { ok: true, bytes: woff2Bytes, mime: 'font/woff2' };
          },
          dispose: () => {},
        },
      },
    });
    assert.equal(skippedCalls, 0, 'subsetter 已产出 font/woff2 时跳过 compressor');
    assert.ok(woff2DirectSvg.includes('data:font/woff2;base64,'), '非 sfnt 产物保持 woff2');

    // 压缩失败（ok: false）回退未压缩 sfnt 并上报稳定 reason
    const failReasons = [];
    const failSvg = await core.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: {
        subsetter: makeSubsetter('font/ttf', sfntBytes),
        compressor: {
          compress: async () => ({ ok: false, reason: 'encoder-internal-detail' }),
          dispose: () => {},
        },
        onFontFallback: (family, reason) => failReasons.push([family, reason]),
      },
    });
    assert.deepEqual(failReasons, [['TestWasmFont', 'woff2-compress-failed']], '压缩失败上报稳定 reason woff2-compress-failed');
    assert.equal(failSvg, baseA, '压缩失败回退未压缩 sfnt，与关闭态逐字节一致');

    // 压缩返回空字节同样按 woff2-compress-failed 回退
    const emptyReasons = [];
    const emptySvg = await core.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: {
        subsetter: makeSubsetter('font/ttf', sfntBytes),
        compressor: {
          compress: async () => ({ ok: true, bytes: new Uint8Array(0), mime: 'font/woff2' }),
          dispose: () => {},
        },
        onFontFallback: (family, reason) => emptyReasons.push([family, reason]),
      },
    });
    assert.deepEqual(emptyReasons, [['TestWasmFont', 'woff2-compress-failed']], '空压缩字节按 woff2-compress-failed 回退');
    assert.equal(emptySvg, baseA, '空压缩字节回退后与关闭态逐字节一致');

    // 压缩抛错回退未压缩 sfnt 并上报 compressor-error
    const errReasons = [];
    const errSvg = await core.slideToSvgFile(pres, pres.slides[0], undefined, {
      fonts: {
        subsetter: makeSubsetter('font/ttf', sfntBytes),
        compressor: {
          compress: async () => {
            throw new Error('wasm trap');
          },
          dispose: () => {},
        },
        onFontFallback: (family, reason) => errReasons.push([family, reason]),
      },
    });
    assert.deepEqual(errReasons, [['TestWasmFont', 'compressor-error']], '压缩抛错上报稳定 reason compressor-error');
    assert.equal(errSvg, baseA, '压缩抛错回退未压缩 sfnt，与关闭态逐字节一致');
  });
}

/* ── 8. slideToPng 自定义异步 rasterize（无 DOM 路径） ─────────── */
{
  const pres = makePres();
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(typeof globalThis.document, 'undefined', '确认在无 DOM 环境验证');

  let captured = null;
  const ac = new AbortController();
  const blob = await core.slideToPng(pres, pres.slides[0], 1.5, {
    signal: ac.signal,
    rasterize: async (req) => {
      captured = req;
      return fakePng;
    },
  });
  assert.ok(blob instanceof Blob, 'slideToPng + rasterize 返回 Blob');
  assert.equal(blob.type, 'image/png', 'Uint8Array 被包装为 image/png Blob');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [...fakePng], 'PNG 字节原样保留');
  assert.equal(captured.width, Math.round(pres.width * 1.5), '光栅化收到按 scale 计算的宽度');
  assert.equal(captured.height, Math.round(pres.height * 1.5), '光栅化收到按 scale 计算的高度');
  assert.equal(captured.signal, ac.signal, 'AbortSignal 透传给 rasterize');
  assert.ok(captured.svg.includes('<text'), '自定义 rasterize 路径使用原生 <text> SVG');
  assert.ok(!captured.svg.includes('<foreignObject'), '自定义 rasterize 路径不含 <foreignObject>');

  // 直接返回 Blob 原样透传
  const directBlob = new Blob([fakePng], { type: 'image/png' });
  const returnedBlob = await core.slideToPng(pres, pres.slides[0], 1, {
    rasterize: async () => directBlob,
  });
  assert.equal(returnedBlob, directBlob, 'rasterize 返回 Blob 时原样透传');

  // 空字节拒绝
  await assert.rejects(
    () =>
      core.slideToPng(pres, pres.slides[0], 1, {
        rasterize: async () => new Uint8Array(0),
      }),
    /非空/,
    'rasterize 返回空 Uint8Array 时显式拒绝',
  );

  // 预取消不调用 rasterize
  let calledAfterAbort = 0;
  const aborted = new AbortController();
  aborted.abort(new Error('导出已取消'));
  await assert.rejects(
    () =>
      core.slideToPng(pres, pres.slides[0], 1, {
        signal: aborted.signal,
        rasterize: async () => {
          calledAfterAbort++;
          return fakePng;
        },
      }),
    /导出已取消/,
    '预取消 signal 直接拒绝',
  );
  assert.equal(calledAfterAbort, 0, '预取消后不调用 rasterize');

  // 默认路径不变：无 rasterize 且无 DOM 时继续报浏览器环境要求
  await assert.rejects(() => core.slideToPng(pres, pres.slides[0], 1), /DOM|canvas|浏览器/, '未传 rasterize 时保留默认浏览器环境校验');
}

record();
const counts = JSON.parse(readFileSync(join(root, 'out/verify/counts.json'), 'utf8'));
console.log(`✓ wasm-ports 测试通过（${counts.wasmPorts} 项断言）`);
