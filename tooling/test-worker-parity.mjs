// Worker 解析入口回归的源码入口：登记源码模式的计数键并运行共用套件（worker-parity-suite.mjs）。
// CI 合并计数前按入口文件静态读取计数键，键必须是字面量；发布产物模式的断言数不同，由 test-worker-parity-dist.mjs 另行登记。
import { countedAssert } from './lib/counted-assert.mjs';
import { runWorkerParity } from './lib/worker-parity-suite.mjs';

const { assert, record } = countedAssert('workerParity');
await runWorkerParity({ dist: false, assert });
record();
