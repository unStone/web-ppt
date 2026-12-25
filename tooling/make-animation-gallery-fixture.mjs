import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { bundleBrowser } from './lib/bundle-browser.mjs';
const root = resolve(import.meta.dirname, '..'),
  out = resolve(root, 'out/animation-gallery');
mkdirSync(out, { recursive: true });
const { animationPresets } = await bundleBrowser({
  root,
  entry: resolve(root, 'packages/edit-core/src/animations/catalog.ts'),
  output: resolve(out, 'templates.mjs'),
});
writeFileSync(
  resolve(root, 'fixtures/animation-gallery.json'),
  JSON.stringify({ source: 'office-kit/pptx@18b7e75', license: 'MIT', animationPresets }, null, 2) + '\n',
);
