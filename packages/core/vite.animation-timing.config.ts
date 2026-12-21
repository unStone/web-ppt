import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/animation-timing.ts', fileName: 'animation-timing', formats: ['es'] },
    rolldownOptions: { external: [] },
  },
});
