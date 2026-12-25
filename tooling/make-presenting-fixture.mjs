import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundleBrowser } from './lib/bundle-browser.mjs';
const root = resolve(import.meta.dirname, '..');
mkdirSync(resolve(root, 'out'), { recursive: true });
const dir = mkdtempSync(resolve(root, 'out/presenting-fixture-'));
const entry = resolve(dir, 'make.mjs');
writeFileSync(
  entry,
  'export * as core from "@web-ppt/core";export * as edit from "@web-ppt/edit-core";export * as show from "@web-ppt/edit-core/show";',
);
const { core, edit, show } = await bundleBrowser({ root, entry, output: resolve(dir, 'make-bundle.mjs') });
const input = readFileSync('fixtures/sample-hidden.pptx');
const editor = new edit.Editor(
  edit.createDoc(await core.parse(input, { edit: true, keepPackage: true, lazy: false }), { idPrefix: 'show-' }),
);
const api = show.createShowEditor(editor);
api.set({ ...api.query(), mode: 'browse', range: { custom: 0 }, customShows: [{ id: 0, name: '演示', pages: [0, 3] }] });
mkdirSync('fixtures/shows', { recursive: true });
writeFileSync('fixtures/shows/browse.pptx', await editor.save());
