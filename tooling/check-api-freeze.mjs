import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { EDITOR_RECOVERY_VERSION } from '@web-ppt/edit-core';
import { assertBackwardCompatibleBaseline, consistentReleaseVersion, frozenSnapshotMatches } from './lib/frozen-release.mjs';

const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const digest = (file) => createHash('sha256').update(read(file)).digest('hex');
const release = '1.2.0';
const contract = read('docs/api/api-stability.md');
const inventory = 'docs/api/frozen-1.2.json';
const baseline10 = JSON.parse(read('docs/api/frozen-1.0.json'));
const baseline11 = JSON.parse(read('docs/api/frozen-1.1.json'));
const paths = {};
const reports = new Set();
const schemas = {};
// 快照只记录冻结线；各包的实际版本另行收集，核对通过后才映射到冻结线。
const versions = {};
const actualVersions = {};
const manifests = [];
for (const dir of readdirSync('packages').sort()) {
  const root = join('packages', dir);
  if (!existsSync(join(root, 'package.json'))) continue;
  const pkg = JSON.parse(read(join(root, 'package.json')));
  if (pkg.private) continue;
  actualVersions[pkg.name] = pkg.version;
  manifests.push(pkg);
  for (const [key, target] of Object.entries(pkg.exports).sort()) {
    const name = pkg.name + key.slice(1);
    assert(!Object.hasOwn(paths, name), name);
    if (typeof target === 'string') {
      assert(existsSync(join(root, target)), name);
      if (key !== './package.json') {
        const file = join(root, target),
          schema = JSON.parse(read(file));
        assert.equal(schema.$schema, 'http://json-schema.org/draft-07/schema#');
        const type = schema.$ref.split('/').at(-1);
        const definition = schema.definitions[type];
        assert.ok(definition, name);
        if (type !== 'AgentToolInputMap') assert.equal(definition.properties.version.const, 1, name);
        schemas[name] = { type, sha256: digest(file) };
      }
      paths[name] = { target };
    } else {
      const report = (key === '.' ? 'index' : key.slice(2).replaceAll('/', '-')) + '.api.md';
      const reportPath = join(root, 'api', report);
      assert(existsSync(join(root, target.types)), name);
      assert(existsSync(join(root, target.import)), name);
      assert(!reports.has(reportPath), reportPath);
      reports.add(reportPath);
      paths[name] = { target, report, sha256: digest(reportPath) };
    }
  }
  for (const file of readdirSync(join(root, 'api')))
    if (file.endsWith('.api.md')) assert.ok(reports.has(join(root, 'api', file)), file + ' 不再对应导出');
}
// 九包实际版本必须完全一致，且只能是同冻结线的补丁正式版或其 rc.N 候选版（规则与正反例见 lib/frozen-release.mjs）；
// 内部依赖与 peer 精确等于实际版本。通过后统一映射到冻结线，整条 1.2.x 补丁线共用同一份清单。
const actual = consistentReleaseVersion(actualVersions, release);
const ownNames = new Set(Object.keys(actualVersions));
for (const pkg of manifests) {
  for (const field of ['dependencies', 'peerDependencies']) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (ownNames.has(name)) assert.equal(spec, actual, `${pkg.name} 的 ${field}.${name} 必须精确等于实际版本 ${actual}`);
    }
  }
}
for (const name of ownNames) versions[name] = release;
const documented = [...contract.matchAll(/^\| `(@web-ppt\/[^\x60]+)` \| (稳定|排除) \| ([^|]+) \|$/gm)].map((m) => m[1]);
assert.deepEqual(documented.sort(), Object.keys(paths).sort(), '文档必须逐项覆盖 exports 且无重复');
assert.equal(Object.keys(versions).length, 9);
assert.equal(Object.keys(schemas).length, 4);
assert.equal(EDITOR_RECOVERY_VERSION, 1);
const commands = [...read('packages/edit-core/src/commands/dispatch.ts').matchAll(/^  (\w+): register[<(]/gm)].map((m) => m[1]).sort();
assert.ok(commands.length);
const publicUnion = /^export type Command = (.*);$/m.exec(read('packages/edit-core/api/index.api.md'))[1];
assert.deepEqual(
  publicUnion
    .split(' | ')
    .map((value) => value.replace(/Command$/, ''))
    .sort(),
  commands,
);
const markdownCommands = contract.split('<!-- commands -->')[1].split('<!-- /commands -->')[0];
assert.deepEqual([...markdownCommands.matchAll(/`([A-Z]\w+)`/g)].map((m) => m[1]).sort(), commands);
const protocols = {};
for (const [name, file] of [
  ['RecoveryFrame', 'edit-core'],
  ['CollabMessage', 'collab'],
  ['CollaborationCheckpoint', 'collab'],
  ['ExtensionMigrationReceipt', 'edit-core'],
]) {
  const body = read('packages/' + file + '/api/index.api.md')
    .split('export interface ' + name + ' {')[1]
    ?.split('\n}')[0];
  assert.match(body ?? '', /readonly version: 1;/, name);
  assert.ok(contract.includes('`' + name + '` | `1`'), name + ' 版本未登记');
  protocols[name] = 1;
}
const snapshot = { release, versions, paths, commands, schemas, protocols };
assert.equal(baseline10.release, '1.0.0', '1.0 历史基线文件冻结线必须保持 1.0.0');
assert.equal(baseline11.release, '1.1.0', '1.1 历史基线文件冻结线必须保持 1.1.0');
assertBackwardCompatibleBaseline(snapshot, baseline10);
assertBackwardCompatibleBaseline(snapshot, baseline11);
if (process.argv.includes('--write')) writeFileSync(inventory, JSON.stringify(snapshot, null, 2) + '\n');
frozenSnapshotMatches(snapshot, JSON.parse(read(inventory)));
console.log(
  'API 冻结核对通过',
  reports.size,
  '份报告，',
  Object.keys(paths).length,
  '个导出，',
  commands.length,
  `条命令，4 份 Schema，4 个版本契约（实际版本 ${actual}，冻结线 ${release}，已核对向后兼容 ${baseline11.release} / ${baseline10.release} 基线）`,
);
