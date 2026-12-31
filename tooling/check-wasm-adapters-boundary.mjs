import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const coreManifestPath = join(root, 'packages/core/package.json');
const coreDist = join(root, 'packages/core/dist/core.js');
const adapterDist = join(root, 'packages/core/dist/wasm-adapters.js');
const sourceRoot = join(root, 'packages/core/src');
const adapterSrcDir = join(sourceRoot, 'wasm-adapters');

function resolveModule(importer, specifier) {
  if (!specifier.startsWith('.')) return null;
  const candidate = resolve(dirname(importer), specifier);
  const paths = extname(candidate) ? [candidate] : [`${candidate}.ts`, join(candidate, 'index.ts')];
  return paths.find((path) => existsSync(path)) ?? null;
}

function sourceGraph(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\()\s*['"]([^'"]+)['"]/g)) {
      const dependency = resolveModule(file, match[1]);
      if (dependency) visit(dependency);
    }
  };
  visit(entry);
  return seen;
}

function* walkTs(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walkTs(path);
    else if (name.endsWith('.ts')) yield path;
  }
}

assert.ok(existsSync(coreDist), '缺少默认 core 构建产物');
assert.ok(existsSync(adapterDist), '缺少 wasm-adapters 按需构建产物');
assert.ok(existsSync(adapterSrcDir), '缺少 packages/core/src/wasm-adapters 源码目录');

// ① 运行时依赖不增长：core 只允许保留 fflate
const manifest = JSON.parse(readFileSync(coreManifestPath, 'utf8'));
assert.deepEqual(
  Object.keys(manifest.dependencies ?? {}).sort(),
  ['fflate'],
  '@web-ppt/core dependencies 不得因 wasm-adapters 新增运行时依赖',
);

// ② 默认 core 源码依赖图不得触达 wasm-adapters
const defaultGraph = sourceGraph(join(sourceRoot, 'index.ts'));
for (const file of walkTs(adapterSrcDir)) {
  assert.ok(!defaultGraph.has(file), `默认 core 源码依赖图意外触达 ${file}`);
}

// ③ 默认 core 产物不得包含适配器符号或稳定 reason
const coreSource = readFileSync(coreDist, 'utf8');
const adapterSymbols = [
  'createResvgRasterizer',
  'createAsyncImageDecoder',
  'createAsyncImageOptimizer',
  'resvg-init-failed',
  'resvg-render-failed',
  'image-decoder-init-failed',
  'image-decode-failed',
  'image-decoder-disposed',
  'image-optimizer-init-failed',
  'image-optimize-failed',
  'image-optimizer-disposed',
];
for (const symbol of adapterSymbols) {
  assert.ok(!coreSource.includes(symbol), `默认 core 入口意外包含 wasm-adapters 符号或 reason：${symbol}`);
}

// ④ 按需产物必须包含公开工厂与全部稳定 reason
const adapterSource = readFileSync(adapterDist, 'utf8');
for (const symbol of [
  'createResvgRasterizer',
  'createAsyncImageDecoder',
  'createAsyncImageOptimizer',
  'resvg-init-failed',
  'resvg-render-failed',
  'rasterizer-disposed',
  'image-decoder-init-failed',
  'image-decode-failed',
  'image-decoder-disposed',
  'image-optimizer-init-failed',
  'image-optimize-failed',
  'image-optimizer-disposed',
]) {
  assert.ok(adapterSource.includes(symbol), `wasm-adapters 产物缺少 ${symbol}`);
}

// ⑤ 零 DOM 与不打包 wasm 二进制审计（源码与构建产物双检）
const DOM_PATTERN =
  /document\.(createElement|implementation|body|getElementById|querySelector|createTextNode)|window\.|new Image\b|requestAnimationFrame|new DOMParser|new XMLSerializer|navigator\.|HTMLCanvasElement|OffscreenCanvas|createImageBitmap/;
const BINARY_PATTERN = /data:application\/wasm|application\/wasm|['"][^'"]*\.wasm(?:[?#][^'"]*)?['"]/;

for (const file of walkTs(adapterSrcDir)) {
  const text = readFileSync(file, 'utf8');
  assert.ok(!DOM_PATTERN.test(text), `wasm-adapters 源码出现浏览器 DOM API：${file}`);
  assert.ok(!BINARY_PATTERN.test(text), `wasm-adapters 源码不得携带或硬编码 wasm 二进制路径：${file}`);
}
assert.ok(!DOM_PATTERN.test(adapterSource), 'wasm-adapters 构建产物出现浏览器 DOM API');
assert.ok(!BINARY_PATTERN.test(adapterSource), 'wasm-adapters 构建产物不得包含 wasm 二进制或字面量路径');

// ⑥ 不得反向依赖其他包
for (const file of walkTs(adapterSrcDir)) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\()\s*['"]([^'"]+)['"]/g)) {
    const spec = match[1];
    assert.ok(spec.startsWith('.'), `wasm-adapters 不得引入外部依赖：${file} -> ${spec}`);
  }
}

console.log('  wasm-adapters · 默认入口零污染、零新依赖、零 DOM 与稳定 reason 边界通过');
