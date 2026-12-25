import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const read = (file, encoding) => readFileSync(require.resolve('pathkit-wasm/' + file), encoding);
export const pathKitLicense = () => read('LICENSE', 'utf8');

// 给 Emscripten 提供内存中的 WASM，浏览器和 Node 均不从外部地址再次获取。
// 屏蔽加载器的 Node 环境探测，避免 ESM 产物再执行 require('fs')。
export function pathKitModule() {
  const glue = read('bin/pathkit.js', 'utf8');
  const wasm = read('bin/pathkit.wasm', 'base64');
  return `const init=(function(process,require,module,exports,define){${glue}
 return PathKitInit;
 })();
 export default function loadPathKit(){
 return init({wasmBinary:Uint8Array.from(atob('${wasm}'),c=>c.charCodeAt(0))});
 }`;
}
export function pathKitAlias(directory) {
  const path = join(directory, 'pathkit-runtime.mjs');
  writeFileSync(path, pathKitModule());
  return ['pathkit-wasm', path];
}
