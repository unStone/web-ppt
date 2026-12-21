import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundleBrowser } from './lib/bundle-browser.mjs';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'out/smartart-definition');
mkdirSync(out, { recursive: true });
const { SMART_ART_LAYOUTS, smartArtDefinition } = await bundleBrowser({
  root,
  entry: resolve(root, 'packages/edit-core/src/smartart/catalog.ts'),
  output: resolve(out, 'catalog.mjs'),
});
const definitions = Object.fromEntries(SMART_ART_LAYOUTS.map((kind) => [kind, smartArtDefinition(kind)]));
const fixture = {
  source: 'WebPPT — packages/edit-core/src/smartart/catalog.ts',
  specification: 'ECMA-376 Part 1 §21.4',
  license: 'MIT',
  definitions,
};
writeFileSync(resolve(root, 'fixtures/smartart-authoring.json'), JSON.stringify(fixture, null, 2) + '\n');
console.log('SmartArt 自编布局、颜色和样式定义', Object.keys(definitions).length);
