import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/print/index.ts', fileName: 'print', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/core'] },
  },
});
