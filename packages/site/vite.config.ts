import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { defineConfig } from 'vite';
// 页面清单与 id 校验和 `npm run verify` 共用一份实现：构建期闸门只在构建站点时才拦，
// 而一致性检查要能不构建就给出同一结论，两处分叉迟早会有一边失效。
import { SITE_PAGES, duplicateIds } from '../../tooling/lib/unique-ids.mjs';
import { fetchSamples, type Sample } from './src/samples-index';
import { siteI18n } from './i18n-build';

// GitHub Pages 部署在 /web-ppt/ 子路径下；本地 dev 用根路径
const base = process.env.SITE_BASE ?? '/';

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

/** 构建期从样本库拉到的清单，供 samples.html 预渲染 */
let prerendered: Sample[] = [];
/** 已内联进 HTML 的样式表；是否可删除还取决于动态模块的引用。 */
const inlined = new Set<string>();

/** 外部数据一律转义后才拼进 HTML */
const esc = (v: string): string => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * 一张样本卡的静态形态，与 src/samples.ts 里 card() 生成的 DOM 保持一致。
 *
 * `data-file` / `data-url` 是给运行时认领用的：预览要的三样（file / url / title）
 * 两个在属性里，标题直接读 h3，不必为了接事件再拉一次清单。
 *
 * 出处链接指向不受控的第三方，加 nofollow——收录样本不等于给对方背书。
 */
function cardHtml(s: Sample): string {
  const bits = [s.author, s.license].filter(Boolean).map(esc);
  let credit = bits.join(' · ');
  if (s.source) {
    credit += `${credit ? ' · ' : ''}<a data-site-message href="${esc(s.source)}" target="_blank" rel="noopener noreferrer nofollow">出处</a>`;
  }
  return (
    `<article class="sample-card" data-file="${esc(s.file)}" data-url="${esc(s.url)}">`
    + `<h3>${esc(s.title)}</h3>`
    + (s.highlight ? `<p class="sample-highlight">${esc(s.highlight)}</p>` : '')
    + '<div class="sample-foot">'
    + '<button class="chip act" data-preview data-site-message>预览</button>'
    + `<a class="chip" data-site-message href="./?sample=${encodeURIComponent(s.file)}" title="带缩略图栏与演示的完整查看器">在首页打开</a>`
    + '</div>'
    + (credit ? `<p class="sample-credit">${credit}</p>` : '')
    + '</article>'
  );
}

export default defineConfig({
  base,
  server: { port: 5174, ...(coiHeaders ? { headers: coiHeaders } : {}) },
  ...(coiHeaders ? { preview: { headers: coiHeaders } } : {}),
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // HarfBuzz 的初始化含顶层 await，保留在按需 module Worker 中。Vite 默认的浏览器目标
    // 已支持顶层 await，而 Oxc 不能按特性单独放行，所以 build.target 不能调低到 ES2022 以下。
    rolldownOptions: {
      input: Object.fromEntries(SITE_PAGES.map((f) => [f.replace('.html', ''), resolve(__dirname, f)])),
      output: {
        /**
         * 共享 chunk 与样式表显式命名。
         *
         * 默认名取自打包器随手挑中的某个内部模块——整个引擎所在的 chunk 一会儿
         * 叫 `fetch-bytes-*.js`、一会儿叫 `samples-index-*.js`，连 vite 的 preload
         * 垫片都能叫成 `style-*.js`。名字与内容毫无关系，换个 import 顺序就会变，
         * 排查线上问题时纯属干扰。
         *
         * 所以按**内容**认，不按打包器给的名字认：认得出来的叫真名，认不出来的
         * 老实叫 chunk，别硬安一个听着像那么回事的名字。
         */
        chunkFileNames: (info) => {
          const has = (frag: string): boolean => info.moduleIds.some((m) => m.includes(frag));
          if (info.facadeModuleId?.endsWith('/src/main.ts')) return 'assets/demo-[hash].js';
          if (has(`${sep}packages${sep}core${sep}`)) return 'assets/engine-[hash].js';
          if (has('vite/modulepreload-polyfill')) return 'assets/preload-[hash].js';
          return 'assets/chunk-[hash].js';
        },
        assetFileNames: (info) => (info.name?.endsWith('.css') ? 'assets/style-[hash][extname]' : 'assets/[name]-[hash][extname]'),
      },
    },
  },
  plugins: [
    siteI18n(),
    {
      /**
       * 样本卡构建时预渲染进 samples.html。
       *
       * 这页原本整个卡片区都是 JS 从远程清单拉下来再建 DOM 的，爬虫（首轮不执行
       * JS）看到的正文只有 30 词——十几份样本的标题、看点、授权，搜索引擎一个字
       * 都读不到，而这恰恰是最容易被搜到的长尾。
       *
       * 预渲染只改「谁来生成第一份 DOM」，运行时行为不变：点了才下载、才渲染。
       * 清单拉不到就什么也不做，留着原来的占位符走 JS 那条路——官网构建不该
       * 因为另一个仓库不可达而失败。
       */
      name: 'prerender-samples',
      apply: 'build',
      async buildStart() {
        prerendered = await fetchSamples();
        if (!prerendered.length) this.warn('样本清单取不到，samples.html 退回运行时渲染');
      },
      transformIndexHtml: {
        order: 'pre',
        handler(html, ctx) {
          if (!ctx.path.endsWith('samples.html') || !prerendered.length) return html;
          return html.replace(
            /(<div class="sample-grid" id="sampleGrid">)[\s\S]*?(<\/div>)/,
            (_m, open: string, close: string) => open + prerendered.map(cardHtml).join('') + close,
          );
        },
      },
    },
    {
      /**
       * 把样式表内联进 HTML。
       *
       * 4KB 的样式表换一整个往返：HTML 到齐了浏览器才知道要它，拿到它才敢画第一帧。
       * 实测这一下让 LCP 多等 1.1s——首屏能不能画，卡在一个比图标还小的文件上。
       *
       * 共享样式可能仍在动态模块的预加载清单中；只删除真正无引用的产物，
       * 否则首屏正常、打开编辑器时却会因 CSS 404 而中断模块加载。
       */
      name: 'inline-css',
      apply: 'build',
      enforce: 'post',
      buildStart() {
        inlined.clear();
      },
      transformIndexHtml: {
        order: 'post',
        handler(html, ctx) {
          if (!ctx.bundle) return html;
          return html.replace(/<link[^>]+rel="stylesheet"[^>]*>/g, (tag) => {
            const href = /href="([^"]+)"/.exec(tag)?.[1];
            if (!href) return tag;
            const name = href.slice(base.length).replace(/^\//, '');
            const asset = ctx.bundle![name];
            if (!asset || asset.type !== 'asset') return tag;
            inlined.add(name);
            return `<style>${String(asset.source)}</style>`;
          });
        },
      },
      generateBundle: {
        // Vite 的预加载清单也在 generateBundle 中生成，必须等它写完再判断引用。
        order: 'post',
        handler(_options, bundle) {
          const chunks = Object.values(bundle).filter((artifact) => artifact.type === 'chunk');
          for (const name of inlined) {
            if (!chunks.some((chunk) => chunk.code.includes(name))) delete bundle[name];
          }
        },
      },
    },
    {
      // Demo 用的样本文件放在仓库根的 fixtures/，构建时挑几个带进产物
      name: 'copy-demo-fixtures',
      buildStart() {
        mkdirSync('public/demo', { recursive: true });
        for (const f of ['showcase.pptx', 'showcase.ppt', 'sample-chart.pptx', 'hardcases.pptx']) {
          copyFileSync(`../../fixtures/${f}`, `public/demo/${f}`);
        }
      },
    },
    {
      /**
       * 构建期闸门：HTML 里出现重复 id 直接失败。
       *
       * 这不是洁癖。`querySelector('#x')` 只返回第一个匹配，曾因此让 drawArch()
       * 把整个 <section id="arch"> 连同 <h2> 与三条说明一起 innerHTML 覆盖掉——
       * 静态 HTML 看着好好的，只有渲染后才暴露，人眼很难发现。
       */
      name: 'assert-unique-ids',
      buildStart() {
        for (const page of SITE_PAGES) {
          const dup = duplicateIds(readFileSync(page, 'utf8'));
          if (dup.length) this.error(`${page} 存在重复 id：${dup.join('、')}`);
        }
      },
    },
  ],
});
