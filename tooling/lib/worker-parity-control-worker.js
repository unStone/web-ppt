// 失败对照用的 Worker：加载真实的 Worker 入口后，按主线程的指令用公开的注入函数清除默认解析能力，
// 还原「入口没有注册默认图表解析器 / 图元解码器」时的运行状态。只用于证明回归测试能检出这两类缺失。
//
// 入口经 @worker-parity-entry-copy 引用，由测试的构建别名决定它是什么：
//   --dist  指向包里的 @web-ppt/core/worker；包清单的 sideEffects 登记了这个入口，静态导入才会被保留
//   源码    指向入口源码的逐字副本（放在 out/ 下）。包清单的 sideEffects 只描述发布文件，
//           源码别名下打包器会把包内的入口源码当作无副作用直接摇掉，副本放在包外才保留得下来
// 注入函数与入口属于同一次构建，作用在入口自己的 hook 上。
import { setChartParser, setMetafileDecoder } from '@web-ppt/core';

import '@worker-parity-entry-copy';

const entry = self.onmessage;

self.onmessage = (event) => {
  const control = event.data;
  if (!control || control.type !== 'test:clear-defaults') return;
  try {
    // 类型上两个注入函数只接受实现；对照需要的是「未注册」，运行时只能传 null
    if (control.decoder) setMetafileDecoder(null);
    if (control.parser) setChartParser(null);
    self.postMessage({ type: 'test:defaults-cleared', parser: Boolean(control.parser), decoder: Boolean(control.decoder) });
  } catch (error) {
    self.postMessage({ type: 'test:control-failed', error: String(error?.message ?? error) });
  }
  self.onmessage = entry;
};
