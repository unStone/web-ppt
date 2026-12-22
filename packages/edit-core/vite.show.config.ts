import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/show/index.ts', fileName: 'show', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/edit-core', '@web-ppt/core', '@web-ppt/core/geometry', '@web-ppt/edit-core/opc', 'fflate'] },
  },
});
