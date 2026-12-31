/**
 * 导出字体 WOFF2 压缩适配器（@web-ppt/fonts/woff2）与 HarfBuzz 懒加载子集化测试。
 *
 *   node tooling/test-font-woff2.mjs [--dist]
 *
 * 使用纯字节数组编码的最小真实 WebAssembly 二进制模块（不依赖外部 npm 包），
 * 验证真实线性内存读写、memory.grow 后视图重取、懒加载单次实例化、并发去重、
 * 失败可重试、非 sfnt 回退 woff2-compress-failed、自定义导出映射/绑定、
 * AbortSignal、dispose、确定性字节一致，以及 createHarfBuzzSubsetter 懒加载模式。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bundleBrowser } from './lib/bundle-browser.mjs';
import { fontSample } from './lib/font-glyph-samples.mjs';

const root = resolve('.');
const out = join(root, 'out/font-woff2');
mkdirSync(out, { recursive: true });

const useDist = process.argv.includes('--dist');

async function loadWoff2Api() {
  if (useDist) return import('@web-ppt/fonts/woff2');
  const entry = join(out, 'woff2-entry.mjs');
  writeFileSync(entry, "export * from '@web-ppt/fonts/woff2';");
  return bundleBrowser({
    root,
    entry,
    output: join(out, 'woff2-contract.mjs'),
    aliases: [['@web-ppt/fonts/woff2', join(root, 'packages/fonts/src/woff2/index.ts')]],
  });
}

async function loadSubsetApi() {
  if (useDist) return import('@web-ppt/fonts/subset');
  const entry = join(out, 'subset-entry.mjs');
  writeFileSync(entry, "export * from '@web-ppt/fonts/subset';");
  return bundleBrowser({
    root,
    entry,
    output: join(out, 'subset-contract.mjs'),
    aliases: [['@web-ppt/fonts/subset', join(root, 'packages/fonts/src/subset/index.ts')]],
  });
}

/* ── 纯字节编码最小合法 WebAssembly 二进制模块 ── */
const encodeUleb = (value) => {
  const bytes = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return bytes;
};

const encodeSleb = (value) => {
  const bytes = [];
  let v = value | 0;
  while (true) {
    const b = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (b & 0x40) === 0) || (v === -1 && (b & 0x40) !== 0)) {
      bytes.push(b);
      return bytes;
    }
    bytes.push(b | 0x80);
  }
};

const encodeStr = (text) => {
  const bytes = [...Buffer.from(text, 'utf8')];
  return [...encodeUleb(bytes.length), ...bytes];
};

const encodeVec = (items) => [...encodeUleb(items.length), ...items.flat()];

const encodeSection = (id, payload) => [id, ...encodeUleb(payload.length), ...payload];

const encodeFuncBody = (locals, code) => {
  const body = [...encodeVec(locals), ...code, 0x0b];
  return [...encodeUleb(body.length), ...body];
};

const I32 = 0x7f;
const VOID = 0x40;

/**
 * 构建一个真实的最小 WOFF2 C ABI 测试模块：
 * - memory: 1 页初始，可自动扩容
 * - global 0 (heap): 起始 16，避免 malloc 返回 0
 * - global 1 (liveAllocs): 追踪未释放次数
 * - global 2 (initCount): 追踪 _initialize 调用次数
 * - _initialize(): initCount++, heap = 16
 * - malloc(size): 4 字节对齐分配，必要时 memory.grow(1)，liveAllocs++
 * - free(ptr): ptr != 0 时 liveAllocs--
 * - live_allocs(): 返回 liveAllocs
 * - init_count(): 返回 initCount
 * - woff2_max_compressed_size(n): 返回 n + 4
 * - woff2_compress(srcPtr, srcLen, outPtr, outLenPtr):
 *   - 首字节为 0xff => 返回 0（模拟压缩失败）
 *   - 首字节为 0xfe => 先执行 memory.grow(1)（验证调用方重取缓冲区视图），再正常写出
 *   - 成功 => 写入 "wOF2" 魔数 + 原始字节，将 srcLen + 4 写入 outLenPtr，返回 1
 */
function buildMockWoff2Binary(exportNames = {}) {
  const names = {
    memory: exportNames.memory ?? 'memory',
    initialize: exportNames.initialize ?? '_initialize',
    malloc: exportNames.malloc ?? 'malloc',
    free: exportNames.free ?? 'free',
    maxCompressedSize: exportNames.maxCompressedSize ?? 'woff2_max_compressed_size',
    compress: exportNames.compress ?? 'woff2_compress',
  };

  // Type section (id=1)
  const types = [
    [0x60, 0x00, 0x00], // 0: () -> ()
    [0x60, 0x01, I32, 0x01, I32], // 1: (i32) -> (i32)
    [0x60, 0x01, I32, 0x00], // 2: (i32) -> ()
    [0x60, 0x00, 0x01, I32], // 3: () -> (i32)
    [0x60, 0x04, I32, I32, I32, I32, 0x01, I32], // 4: (i32, i32, i32, i32) -> (i32)
  ];

  // Function section (id=3)
  // func 0: _initialize, 1: malloc, 2: free, 3: live_allocs, 4: max_size, 5: compress, 6: init_count
  const funcs = [0, 1, 2, 3, 1, 4, 3];

  // Memory section (id=5): min=1 page
  const memories = [[0x00, ...encodeUleb(1)]];

  // Global section (id=6)
  const globals = [
    [I32, 0x01, 0x41, ...encodeSleb(16), 0x0b], // 0: heap = 16
    [I32, 0x01, 0x41, ...encodeSleb(0), 0x0b], // 1: liveAllocs = 0
    [I32, 0x01, 0x41, ...encodeSleb(0), 0x0b], // 2: initCount = 0
  ];

  // Export section (id=7)
  const exports = [
    [...encodeStr(names.memory), 0x02, 0x00],
    [...encodeStr(names.initialize), 0x00, 0x00],
    [...encodeStr(names.malloc), 0x00, 0x01],
    [...encodeStr(names.free), 0x00, 0x02],
    [...encodeStr('live_allocs'), 0x00, 0x03],
    [...encodeStr(names.maxCompressedSize), 0x00, 0x04],
    [...encodeStr(names.compress), 0x00, 0x05],
    [...encodeStr('init_count'), 0x00, 0x06],
  ];

  // func 0: _initialize()
  const initBody = encodeFuncBody(
    [],
    [
      0x41,
      ...encodeSleb(16),
      0x24,
      0x00, // global.set 0 (heap = 16)
      0x23,
      0x02,
      0x41,
      ...encodeSleb(1),
      0x6a,
      0x24,
      0x02, // initCount += 1
    ],
  );

  // func 1: malloc(size: local 0) -> i32; locals: ptr=local 1, aligned=local 2
  const mallocBody = encodeFuncBody(
    [[2, I32]],
    [
      // ptr = heap
      0x23,
      0x00,
      0x21,
      0x01,
      // aligned = (size + 3) & -4
      0x20,
      0x00,
      0x41,
      ...encodeSleb(3),
      0x6a,
      0x41,
      ...encodeSleb(-4),
      0x71,
      0x21,
      0x02,
      // if (ptr + aligned > memory.size() * 65536) memory.grow(1)
      0x20,
      0x01,
      0x20,
      0x02,
      0x6a,
      0x3f,
      0x00,
      0x41,
      ...encodeSleb(16),
      0x74,
      0x4b, // i32.gt_u
      0x04,
      VOID,
      0x41,
      ...encodeSleb(1),
      0x40,
      0x00,
      0x1a, // memory.grow(1); drop
      0x0b,
      // heap = ptr + aligned
      0x20,
      0x01,
      0x20,
      0x02,
      0x6a,
      0x24,
      0x00,
      // liveAllocs += 1
      0x23,
      0x01,
      0x41,
      ...encodeSleb(1),
      0x6a,
      0x24,
      0x01,
      // return ptr
      0x20,
      0x01,
    ],
  );

  // func 2: free(ptr: local 0)
  const freeBody = encodeFuncBody(
    [],
    [
      0x20,
      0x00,
      0x45, // i32.eqz
      0x04,
      VOID,
      0x0f,
      0x0b, // if (ptr == 0) return
      0x23,
      0x01,
      0x41,
      ...encodeSleb(1),
      0x6b,
      0x24,
      0x01, // liveAllocs -= 1
    ],
  );

  // func 3: live_allocs() -> i32
  const liveAllocsBody = encodeFuncBody([], [0x23, 0x01]);

  // func 4: woff2_max_compressed_size(n: local 0) -> i32
  const maxSizeBody = encodeFuncBody([], [0x20, 0x00, 0x41, ...encodeSleb(4), 0x6a]);

  // func 5: woff2_compress(srcPtr=0, srcLen=1, outPtr=2, outLenPtr=3) -> i32; local 4 = i, local 5 = first
  const compressBody = encodeFuncBody(
    [[2, I32]],
    [
      // if (srcLen == 0) return 0
      0x20,
      0x01,
      0x45,
      0x04,
      VOID,
      0x41,
      ...encodeSleb(0),
      0x0f,
      0x0b,
      // first = load8_u(srcPtr)
      0x20,
      0x00,
      0x2d,
      0x00,
      0x00,
      0x21,
      0x05,
      // if (first == 0xff) return 0
      0x20,
      0x05,
      0x41,
      ...encodeSleb(0xff),
      0x46,
      0x04,
      VOID,
      0x41,
      ...encodeSleb(0),
      0x0f,
      0x0b,
      // if (first == 0xfe) memory.grow(1); drop
      0x20,
      0x05,
      0x41,
      ...encodeSleb(0xfe),
      0x46,
      0x04,
      VOID,
      0x41,
      ...encodeSleb(1),
      0x40,
      0x00,
      0x1a,
      0x0b,
      // store 'wOF2' LE (0x32464f77) at outPtr
      0x20,
      0x02,
      0x41,
      ...encodeSleb(0x32464f77),
      0x36,
      0x02,
      0x00,
      // i = 0
      0x41,
      ...encodeSleb(0),
      0x21,
      0x04,
      // loop copy: while (i < srcLen) { outPtr[4 + i] = srcPtr[i]; i++; }
      0x02,
      VOID, // block
      0x03,
      VOID, // loop
      0x20,
      0x04,
      0x20,
      0x01,
      0x4f,
      0x0d,
      0x01, // if (i >= srcLen) br_if block
      0x20,
      0x02,
      0x41,
      ...encodeSleb(4),
      0x6a,
      0x20,
      0x04,
      0x6a, // outPtr + 4 + i
      0x20,
      0x00,
      0x20,
      0x04,
      0x6a,
      0x2d,
      0x00,
      0x00, // srcPtr[i]
      0x3a,
      0x00,
      0x00, // i32.store8
      0x20,
      0x04,
      0x41,
      ...encodeSleb(1),
      0x6a,
      0x21,
      0x04, // i++
      0x0c,
      0x00, // br loop
      0x0b,
      0x0b,
      // store (srcLen + 4) at outLenPtr
      0x20,
      0x03,
      0x20,
      0x01,
      0x41,
      ...encodeSleb(4),
      0x6a,
      0x36,
      0x02,
      0x00,
      // return 1
      0x41,
      ...encodeSleb(1),
    ],
  );

  // func 6: init_count() -> i32
  const initCountBody = encodeFuncBody([], [0x23, 0x02]);

  const bytes = [
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...encodeSection(1, encodeVec(types)),
    ...encodeSection(3, encodeVec(funcs)),
    ...encodeSection(5, encodeVec(memories)),
    ...encodeSection(6, encodeVec(globals)),
    ...encodeSection(7, encodeVec(exports)),
    ...encodeSection(10, encodeVec([initBody, mallocBody, freeBody, liveAllocsBody, maxSizeBody, compressBody, initCountBody])),
  ];
  return new Uint8Array(bytes);
}

/** 构造仅包含 memory 导出、缺少其余必需符号的非法模块 */
function buildIncompleteBinary() {
  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...encodeSection(5, encodeVec([[0x00, ...encodeUleb(1)]])),
    ...encodeSection(7, encodeVec([[...encodeStr('memory'), 0x02, 0x00]])),
  ]);
}

const woff2Api = await loadWoff2Api();
const subsetApi = await loadSubsetApi();

const mockBinary = buildMockWoff2Binary();

// 1. 懒加载、非 sfnt 不触发加载、并发单次实例化、线性内存读写与确定性
{
  let loadCalls = 0;
  let capturedInstance = null;
  const origInstantiate = WebAssembly.instantiate;
  WebAssembly.instantiate = async (bytes, imports) => {
    const res = await origInstantiate.call(WebAssembly, bytes, imports);
    capturedInstance = res.instance;
    return res;
  };
  try {
    const compressor = woff2Api.createWoff2Compressor(async () => {
      loadCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return mockBinary;
    });

    assert.equal(loadCalls, 0, '创建适配器时不应触发懒加载');

    // 不支持的 MIME 直接返回稳定 reason，不触发加载
    assert.deepEqual(
      await compressor.compress({ bytes: new Uint8Array([1, 2, 3]), mime: 'font/woff' }),
      { ok: false, reason: 'woff2-compress-failed' },
      'font/woff 应返回 woff2-compress-failed',
    );
    assert.deepEqual(
      await compressor.compress({ bytes: new Uint8Array([1, 2, 3]), mime: 'font/woff2' }),
      { ok: false, reason: 'woff2-compress-failed' },
      'font/woff2 应返回 woff2-compress-failed',
    );
    assert.equal(loadCalls, 0, '不支持的 MIME 不应触发懒加载');

    // 并发调用共享同一初始化 Promise
    const sample = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef]);
    const sampleSnapshot = sample.slice();
    const [r1, r2, r3] = await Promise.all([
      compressor.compress({ bytes: sample, mime: 'font/ttf' }),
      compressor.compress({ bytes: sample, mime: 'font/otf' }),
      compressor.compress({ bytes: sample, mime: 'font/ttf' }),
    ]);

    assert.equal(loadCalls, 1, '并发调用应只触发一次加载与实例化');
    assert.equal(capturedInstance.exports.init_count(), 1, '_initialize 应仅调用一次');
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.equal(r1.mime, 'font/woff2');
    assert.deepEqual(r1.bytes, new Uint8Array([0x77, 0x4f, 0x46, 0x32, ...sample]), '应正确写出 wOF2 头与载荷');
    assert.deepEqual(r1.bytes, r2.bytes, '同输入压缩字节应确定性一致');
    assert.deepEqual(r1.bytes, r3.bytes, '多次并发压缩字节应一致');
    assert.deepEqual(sample, sampleSnapshot, '压缩不应修改输入缓冲');
    assert.equal(capturedInstance.exports.live_allocs(), 0, '成功后线性内存应零泄漏');

    // 返回值应已从线性内存拷贝解耦
    r1.bytes[4] ^= 0xff;
    const r4 = await compressor.compress({ bytes: sample, mime: 'font/ttf' });
    assert.equal(r4.ok, true);
    assert.deepEqual(r4.bytes, new Uint8Array([0x77, 0x4f, 0x46, 0x32, ...sample]), '修改上次输出不影响后续调用');

    // memory.grow 触发后仍应正确重取视图
    const growSample = new Uint8Array([0xfe, 0x11, 0x22, 0x33, 0x44]);
    const pagesBefore = capturedInstance.exports.memory.buffer.byteLength;
    const rGrow = await compressor.compress({ bytes: growSample, mime: 'font/ttf' });
    assert.equal(rGrow.ok, true, '压缩过程触发 memory.grow 仍应成功');
    assert.ok(capturedInstance.exports.memory.buffer.byteLength > pagesBefore, '应确实发生线性内存扩容');
    assert.deepEqual(rGrow.bytes, new Uint8Array([0x77, 0x4f, 0x46, 0x32, ...growSample]));
    assert.equal(capturedInstance.exports.live_allocs(), 0, 'memory.grow 后应零泄漏');

    // 模拟模块返回失败状态码（0xff 哨兵）
    const rFail = await compressor.compress({ bytes: new Uint8Array([0xff, 0x01, 0x02]), mime: 'font/ttf' });
    assert.deepEqual(rFail, { ok: false, reason: 'woff2-compress-failed' }, '底层返回失败码应回退 woff2-compress-failed');
    assert.equal(capturedInstance.exports.live_allocs(), 0, '失败路径线性内存也应零泄漏');

    // 空字节输入回退
    assert.deepEqual(
      await compressor.compress({ bytes: new Uint8Array(0), mime: 'font/ttf' }),
      { ok: false, reason: 'woff2-compress-failed' },
      '空字节应返回 woff2-compress-failed',
    );

    // 幂等 dispose
    compressor.dispose();
    compressor.dispose();
    await assert.rejects(() => compressor.compress({ bytes: sample, mime: 'font/ttf' }), /已释放/, 'dispose 后调用 compress 应立即抛错');
  } finally {
    WebAssembly.instantiate = origInstantiate;
  }
}

// 2. 初始化失败与缺少必需导出后允许重试
{
  let attempt = 0;
  const compressor = woff2Api.createWoff2Compressor(async () => {
    attempt += 1;
    if (attempt === 1) throw new Error('模拟加载失败');
    if (attempt === 2) return buildIncompleteBinary();
    return mockBinary;
  });

  await assert.rejects(
    () => compressor.compress({ bytes: new Uint8Array([1, 2, 3]), mime: 'font/ttf' }),
    /模拟加载失败/,
    '首次加载失败应向外报错',
  );
  await assert.rejects(
    () => compressor.compress({ bytes: new Uint8Array([1, 2, 3]), mime: 'font/ttf' }),
    /缺少 malloc \/ free \/ woff2_max_compressed_size \/ woff2_compress/,
    '缺少必需导出应列出缺失符号',
  );
  const okRes = await compressor.compress({ bytes: new Uint8Array([1, 2, 3]), mime: 'font/ttf' });
  assert.equal(attempt, 3, '失败后应清除缓存并允许重试');
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.bytes, new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1, 2, 3]));
  compressor.dispose();
}

// 3. 自定义导出映射与自定义 bind
{
  const renamedBinary = buildMockWoff2Binary({
    memory: 'mem',
    initialize: 'boot',
    malloc: 'alloc',
    free: 'dealloc',
    maxCompressedSize: 'max_out',
    compress: 'encode',
  });
  const mapped = woff2Api.createWoff2Compressor(renamedBinary, {
    exports: {
      memory: 'mem',
      initialize: 'boot',
      malloc: 'alloc',
      free: 'dealloc',
      maxCompressedSize: 'max_out',
      compress: 'encode',
    },
  });
  const mappedRes = await mapped.compress({ bytes: new Uint8Array([9, 8, 7]), mime: 'font/ttf' });
  assert.equal(mappedRes.ok, true);
  assert.deepEqual(mappedRes.bytes, new Uint8Array([0x77, 0x4f, 0x46, 0x32, 9, 8, 7]));
  mapped.dispose();

  const customBound = woff2Api.createWoff2Compressor(mockBinary, {
    bind: () => (bytes, mime) => {
      if (bytes[0] === 0xee) throw new Error('boom');
      if (bytes[0] === 0xed) return null;
      return new Uint8Array([mime === 'font/otf' ? 1 : 0, ...bytes]);
    },
  });
  const b1 = await customBound.compress({ bytes: new Uint8Array([4, 5]), mime: 'font/otf' });
  assert.deepEqual(b1, { ok: true, bytes: new Uint8Array([1, 4, 5]), mime: 'font/woff2' });
  assert.deepEqual(await customBound.compress({ bytes: new Uint8Array([0xed]), mime: 'font/ttf' }), {
    ok: false,
    reason: 'woff2-compress-failed',
  });
  assert.deepEqual(await customBound.compress({ bytes: new Uint8Array([0xee]), mime: 'font/ttf' }), {
    ok: false,
    reason: 'woff2-compress-failed',
  });
  customBound.dispose();
}

// 4. AbortSignal 取消不污染其他并发调用方，且在途 dispose 拒绝等待方
{
  let loadCalls = 0;
  let releaseLoad;
  const gate = new Promise((r) => {
    releaseLoad = r;
  });
  const compressor = woff2Api.createWoff2Compressor(async () => {
    loadCalls += 1;
    await gate;
    return mockBinary;
  });

  // 预取消信号不触发加载
  const preAborted = new AbortController();
  preAborted.abort(new Error('预先取消'));
  await assert.rejects(
    () => compressor.compress({ bytes: new Uint8Array([1]), mime: 'font/ttf', signal: preAborted.signal }),
    (err) => err?.name === 'AbortError',
  );
  assert.equal(loadCalls, 0, '预取消信号不应触发懒加载');

  // 两个并发调用，只取消其中一个
  const ac1 = new AbortController();
  const p1 = compressor.compress({ bytes: new Uint8Array([1, 2]), mime: 'font/ttf', signal: ac1.signal });
  const p2 = compressor.compress({ bytes: new Uint8Array([3, 4]), mime: 'font/ttf' });
  ac1.abort(new Error('取消单方'));

  await assert.rejects(p1, (err) => err?.name === 'AbortError');
  releaseLoad();
  const r2 = await p2;
  assert.equal(loadCalls, 1, '取消一方不应破坏共享初始化');
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.bytes, new Uint8Array([0x77, 0x4f, 0x46, 0x32, 3, 4]));
  compressor.dispose();

  // 在途初始化期间调用 dispose
  let releaseDisposeGate;
  const disposeGate = new Promise((r) => {
    releaseDisposeGate = r;
  });
  const c2 = woff2Api.createWoff2Compressor(async () => {
    await disposeGate;
    return mockBinary;
  });
  const pendingCall = c2.compress({ bytes: new Uint8Array([5]), mime: 'font/ttf' });
  c2.dispose();
  releaseDisposeGate();
  await assert.rejects(pendingCall, /已释放/, '初始化期间 dispose 应拒绝等待中的压缩调用');
}

// 5. createHarfBuzzSubsetter 懒加载模式兼容测试
const hbModulePath = join(root, 'node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm');
if (existsSync(hbModulePath)) {
  const hbBytes = readFileSync(hbModulePath);
  const chinese = fontSample('chinese.ttf');
  const requested = '你好世界';

  const eager = await subsetApi.createHarfBuzzSubsetter(hbBytes);
  const eagerRes = await eager.subset({ bytes: chinese, mime: 'font/ttf', chars: requested, family: '测试', bold: false, italic: false });
  assert.equal(eagerRes.ok, true);
  eager.dispose();

  let hbLoads = 0;
  const lazy = await subsetApi.createHarfBuzzSubsetter(async () => {
    hbLoads += 1;
    if (hbLoads === 1) throw new Error('暂不可用');
    await new Promise((r) => setTimeout(r, 10));
    return hbBytes;
  });
  assert.equal(hbLoads, 0, 'createHarfBuzzSubsetter 懒加载模式创建时不应调用 loader');

  // 非 sfnt 不触发加载
  assert.deepEqual(
    await lazy.subset({
      bytes: new Uint8Array([0x77, 0x4f, 0x46, 0x46]),
      mime: 'font/woff',
      chars: 'A',
      family: '测试',
      bold: false,
      italic: false,
    }),
    { ok: false, reason: 'subset-failed' },
  );
  assert.equal(hbLoads, 0, '非 sfnt 不应触发子集化器懒加载');

  // 首次失败可重试
  await assert.rejects(
    () => lazy.subset({ bytes: chinese, mime: 'font/ttf', chars: requested, family: '测试', bold: false, italic: false }),
    /暂不可用/,
  );

  // 重试并发去重且字节与 eager 一致
  const [s1, s2] = await Promise.all([
    lazy.subset({ bytes: chinese, mime: 'font/ttf', chars: requested, family: '测试', bold: false, italic: false }),
    lazy.subset({ bytes: chinese, mime: 'font/ttf', chars: requested, family: '测试', bold: false, italic: false }),
  ]);
  assert.equal(hbLoads, 2, '重试并发调用应只再加载一次');
  assert.equal(s1.ok, true);
  assert.equal(s2.ok, true);
  assert.deepEqual(s1.bytes, eagerRes.bytes, '懒加载子集化输出应与 eager 模式逐字节一致');
  assert.deepEqual(s2.bytes, eagerRes.bytes);

  lazy.dispose();
  await assert.rejects(
    () => lazy.subset({ bytes: chinese, mime: 'font/ttf', chars: requested, family: '测试', bold: false, italic: false }),
    /已释放/,
  );
} else {
  console.log('  未检测到 harfbuzzjs 模块，跳过 createHarfBuzzSubsetter 真实语料联调');
}

// 6. 源码卫生检查：woff2 目录禁止出现 .wasm 字面量与 DOM 符号
for (const file of ['adapter.ts', 'index.ts']) {
  const src = readFileSync(join(root, 'packages/fonts/src/woff2', file), 'utf8');
  assert.equal(/\.wasm|\bharfbuzzjs\b|font-glyph-samples|\bcordis\b/.test(src), false, `woff2/${file} 不得包含禁用字面量`);
  assert.equal(/\b(document|DOMParser|FontFace|HTMLCanvasElement)\b/.test(src), false, `woff2/${file} 不得包含 DOM 符号`);
}

console.log('字体 WOFF2 压缩适配器与 HarfBuzz 懒加载测试全部通过');
