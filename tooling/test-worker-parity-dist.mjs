// Worker 解析入口回归的发布产物入口：登记发布产物模式的计数键并运行共用套件（worker-parity-suite.mjs）。
// 多出的断言来自 esbuild 与 Vite 生产构建的自写 Worker，所以与源码入口的计数键不同。
import { countedAssert } from './lib/counted-assert.mjs';
import { runWorkerParity } from './lib/worker-parity-suite.mjs';

const { assert, record } = countedAssert('workerParityDist');
await runWorkerParity({ dist: true, assert });
record();
