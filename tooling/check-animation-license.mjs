import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'out/animation-license');
mkdirSync(out, { recursive: true });
const destination = mkdtempSync(join(out, 'pack-'));
const [pkg] = JSON.parse(
  execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', destination, '-w', '@web-ppt/edit-core'], {
    cwd: root,
    encoding: 'utf8',
  }),
);
const name = 'dist/office-kit-LICENSE.txt';
for (const path of ['dist/animations.js', name])
  assert.ok(
    pkg.files.some((entry) => entry.path === path),
    path,
  );
const notice = execFileSync('tar', ['-xzOf', '-', 'package/' + name], {
  input: readFileSync(join(destination, pkg.filename)),
  encoding: 'utf8',
});
assert.match(notice, /Copyright \(c\) 2026 Yuichiro Yamashita/);
const source = readFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
const license = source.slice(source.indexOf('> Permission is hereby granted')).replace(/^> ?/gm, '').trim();
assert.ok(license.endsWith('DEALINGS IN THE SOFTWARE.') && notice.includes(license));
console.log(pkg.id, pkg.shasum, name, '版权和 MIT 全文通过');
