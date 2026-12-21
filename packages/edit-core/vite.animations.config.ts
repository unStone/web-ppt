import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [
    {
      name: 'office-kit-notice',
      generateBundle() {
        const notices = readFileSync(new URL('../../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8');
        const section = notices.split('## office-kit/pptx\n')[1]?.split('\n## ')[0];
        if (!section?.includes('Copyright (c) 2026 Yuichiro Yamashita')) throw new Error('缺少 office-kit 许可');
        this.emitFile({ type: 'asset', fileName: 'office-kit-LICENSE.txt', source: 'office-kit/pptx\n' + section.replace(/^> ?/gm, '') });
      },
    },
  ],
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
