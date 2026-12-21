import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/video.ts', fileName: 'video', formats: ['es'] },
    rolldownOptions: { external: ['@web-ppt/core', '@web-ppt/viewer-core/present'] },
  },
});
