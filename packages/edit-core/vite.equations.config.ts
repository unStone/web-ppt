import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    copyPublicDir: false,
    emptyOutDir: false,
    lib: { entry: 'src/equations/index.ts', fileName: 'equations', formats: ['es'] },
    rolldownOptions: {
      external: [
        '@web-ppt/core',
        '@web-ppt/core/geometry',
        '@web-ppt/edit-core',
        '@web-ppt/edit-core/opc',
        '@web-ppt/edit-core/xml',
        'fflate',
      ],
    },
  },
});
