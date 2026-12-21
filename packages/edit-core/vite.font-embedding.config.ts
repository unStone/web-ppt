import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/font-embedding/index.ts', fileName: 'font-embedding', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/edit-core', '@web-ppt/core', '@web-ppt/core/geometry', '@web-ppt/edit-core/opc', 'fflate'] },
  },
});
