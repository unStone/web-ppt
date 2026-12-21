import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/present/index.ts', fileName: 'present', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/core', '@web-ppt/viewer-core'] },
  },
});
