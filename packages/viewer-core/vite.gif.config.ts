import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [
    {
      name: 'gifenc-license',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'gifenc-LICENSE.md',
          source: readFileSync(new URL('../../node_modules/gifenc/LICENSE.md', import.meta.url)),
        });
      },
    },
  ],
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/gif.ts', fileName: 'gif', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/core', '@web-ppt/viewer-core/present'] },
  },
});
