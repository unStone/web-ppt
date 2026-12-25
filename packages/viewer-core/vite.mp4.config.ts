import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/mp4.ts', fileName: 'mp4', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/viewer-core/video'] },
  },
});
