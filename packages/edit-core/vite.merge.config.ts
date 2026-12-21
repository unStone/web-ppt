import { defineConfig } from 'vite';
import { pathKitModule, pathKitLicense } from '../../tooling/lib/pathkit-loader.mjs';

export default defineConfig({
  plugins: [
    {
      name: 'pathkit-runtime',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'pathkit-wasm') return '\0pathkit-runtime';
      },
      load(id) {
        if (id === '\0pathkit-runtime') return pathKitModule();
      },
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'pathkit-LICENSE.txt', source: pathKitLicense() });
      },
    },
  ],
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/merge/index.ts', fileName: 'merge', formats: ['es'] },
    rolldownOptions: {
      external: [
        '@web-ppt/core',
        '@web-ppt/core/geometry',
        '@web-ppt/edit-core',
        '@web-ppt/edit-core/xml',
        '@web-ppt/edit-core/opc',
        'fflate',
      ],
    },
  },
});
