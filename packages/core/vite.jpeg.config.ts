import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/jpeg.ts', fileName: 'jpeg', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/core'] },
  },
});
