import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { basename, delimiter, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { execSoffice, requireSoffice } from './lib/soffice.mjs';

const binary = requireSoffice();
console.log(execSoffice(binary, ['--version'], { encoding: 'utf8' }).trim());
const base = resolve('out/desktop-office');
mkdirSync(base, { recursive: true });
const out = mkdtempSync(join(base, 'run-'));
function convert(path) {
  const doc = unzipSync(readFileSync(path));
  const ids = [
    ...Buffer.from(doc['ppt/presentation.xml'])
      .toString()
      .matchAll(/<p:custShow\b[^>]*\bid="(\d+)"/g),
  ].map((m) => Number(m[1]));
  assert.deepEqual(
    ids,
    ids.map((_, i) => i),
    path,
  );
  if (path.includes('show')) {
    const ref = Buffer.from(doc['ppt/presProps.xml'])
      .toString()
      .match(/<p:custShow\b[^>]*\bid="(\d+)"/);
    assert.ok(ref && ids.includes(Number(ref[1])), path);
  }
  execSoffice(binary, ['--convert-to', 'pdf', '--outdir', out, resolve(path)], { timeout: 120000, stdio: 'inherit' });
  const pdf = join(out, basename(path, '.pptx') + '.pdf');
  assert.ok(statSync(pdf).size > 0);
  return pdf;
}
const fonts = ['all-slots', 'subset', 'pasted', 'generated-fonts'].map((name) => convert('out/font-embedding-flow/' + name + '.pptx'));
execFileSync('python3', ['tooling/check-embedded-glyphs.py', ...fonts], {
  stdio: 'inherit',
  env: { ...process.env, PYTHONPATH: [resolve('out/font-glyphs/python'), process.env.PYTHONPATH].filter(Boolean).join(delimiter) },
});
if (!process.argv.includes('--fonts-only')) {
  for (const path of [
    'fixtures/shows/browse.pptx',
    'out/presenting-tools/custom-show.pptx',
    'out/presenting-tools/generated-show.pptx',
    'out/site-editor-browser/site-custom-show.pptx',
  ])
    convert(path);
}
