import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/animations/index.ts', fileName: 'animations', formats: ['es'] },
    rolldownOptions: {
      external: [
        '@web-ppt/core',
        '@web-ppt/core/geometry',
        '@web-ppt/core/animation-timing',
        '@web-ppt/edit-core',
        '@web-ppt/edit-core/opc',
        'fflate',
      ],
    },
  },
});
