import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { defineConfig } from 'vite';

const fixtures = resolve(import.meta.dirname, '../../fixtures');
const coiWorkerFile = resolve(import.meta.dirname, '../site/public/coi-serviceworker.js');

/** 默认关闭 COI 响应头；仅当 VITE_COI 显式开启时按策略注入 COOP/COEP/CORP。 */
function resolveCoiHeaders(raw = process.env.VITE_COI): Record<string, string> | undefined {
  const mode = raw?.trim().toLowerCase();
  if (!mode || mode === '0' || mode === 'false' || mode === 'off') return undefined;
  if (mode !== '1' && mode !== 'true' && mode !== 'credentialless' && mode !== 'require-corp') return undefined;
  const coep = mode === 'require-corp' ? 'require-corp' : 'credentialless';
  return {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': coep,
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

const coiHeaders = resolveCoiHeaders();

export default defineConfig({
  server: { port: 5173, ...(coiHeaders ? { headers: coiHeaders } : {}) },
  ...(coiHeaders ? { preview: { headers: coiHeaders } } : {}),
  // 测试用的 pptx 样本放在仓库根的 fixtures/，dev server 直接当静态资源服务
  publicDir: '../../fixtures',
  plugins: [
    {
      // viewer 的 publicDir 指向 fixtures，开发态透传站点统一的 coi-serviceworker.js 以支持 ?coi=1。
      name: 'serve-coi-serviceworker',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const path = decodeURIComponent((req.url ?? '').split('?')[0]);
          if (path !== '/coi-serviceworker.js' || !existsSync(coiWorkerFile)) {
            next();
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(readFileSync(coiWorkerFile));
        });
      },
    },
    {
      // 必须在 SPA 回退之前拦截：静态文件没有的 .ppt / .pptx 不能变成首页 HTML。
      name: 'presentation-404',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const path = decodeURIComponent((req.url ?? '').split('?')[0]);
          if (!/\.(pptx|ppt)$/i.test(path)) {
            next();
            return;
          }
          const file = resolve(fixtures, path.replace(/^\/+/, ''));
          if ((file === fixtures || file.startsWith(fixtures + sep)) && existsSync(file)) {
            next();
            return;
          }
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Not Found');
        });
      },
    },
  ],
});
