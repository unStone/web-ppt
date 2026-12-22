import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as office from './lib/soffice.mjs';

const root = import.meta.dirname;
for (const path of readdirSync(root, { recursive: true }).filter((path) => path.endsWith('.mjs'))) {
  if (path === join('lib', 'soffice.mjs') || path === 'test-office-isolation.mjs') continue;
  assert.doesNotMatch(
    readFileSync(join(root, path), 'utf8'),
    /(?:execFile|spawn)(?:Sync)?\(\s*(?:requireSoffice\(|['"]?soffice\b)|-env:UserInstallation=/i,
    path,
  );
}
const homes = new Set();
for (const args of [['--version'], ['--convert-to', 'pdf']]) {
  const invocation = office.officeInvocation(args);
  const home = invocation.env.CFFIXED_USER_HOME;
  assert.ok(home && !homes.has(home) && home !== process.env.HOME);
  homes.add(home);
  assert.equal(invocation.env.HOME, home);
  assert.equal(invocation.env.SAL_USE_VCLPLUGIN, 'svp');
  assert.ok(invocation.args.includes('--headless') && invocation.args.includes('--norestore'));
  assert.ok(invocation.args.includes(`-env:UserInstallation=${pathToFileURL(join(home, 'profile')).href}`));
}
assert.throws(() => office.officeInvocation(['-env:UserInstallation=file:///existing']), /UserInstallation/);
console.log('LibreOffice 转换和版本探测使用独立无头配置');
