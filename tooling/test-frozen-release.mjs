import assert from 'node:assert/strict';
import {
  assertBackwardCompatibleBaseline,
  consistentReleaseVersion,
  frozenReleaseLine,
  frozenSnapshotMatches,
} from './lib/frozen-release.mjs';

// 冻结线版本规则的正反例：同 major.minor 且 patch >= releasePatch 的补丁正式版与 rc.N 候选版通过；
// 其他预发布、非法后缀、构建元数据、不同版本线、低于冻结线基线的补丁号，
// 以及混用不同版本或候选号一律拒绝；公开面、声明、命令或协议漂移使快照不再等于冻结清单。
const release = '1.2.0';
const names = ['agent-mcp', 'collab', 'core', 'edit-core', 'editor', 'fonts', 'react', 'viewer-core', 'vue'];
const nine = (version) => Object.fromEntries(names.map((name) => [`@web-ppt/${name}`, version]));
let passed = 0;
const accept = (version, line = release) => {
  assert.equal(frozenReleaseLine(version, line), line);
  passed++;
};
const reject = (version, pattern, line = release) => {
  assert.throws(() => frozenReleaseLine(version, line), pattern);
  passed++;
};

for (const version of ['1.2.0', '1.2.1', '1.2.2', '1.2.10', '1.2.0-rc.1', '1.2.0-rc.2', '1.2.0-rc.10', '1.2.1-rc.1', '1.2.2-rc.3'])
  accept(version);
for (const version of ['1.0.0', '1.0.1', '1.0.0-rc.1', '1.0.1-rc.1']) accept(version, '1.0.0');
for (const version of ['1.1.0', '1.1.1', '1.1.0-rc.1', '1.1.1-rc.1']) accept(version, '1.1.0');
accept('1.2.1', '1.2.1');
accept('1.2.2-rc.1', '1.2.1');
reject('1.2.0', /不属于冻结线/, '1.2.1');
reject('1.2.0-rc.1', /不属于冻结线/, '1.2.1');
for (const [version, pattern] of [
  ['1.2.0-beta.1', /只接受正式版或 rc\.N 候选版/],
  ['1.2.1-beta.1', /只接受正式版或 rc\.N 候选版/],
  ['1.2.0-alpha', /只接受正式版或 rc\.N 候选版/],
  ['1.2.0-pre', /只接受正式版或 rc\.N 候选版/],
  ['1.2.0-rc', /只接受正式版或 rc\.N 候选版/],
  ['1.2.1-rc', /只接受正式版或 rc\.N 候选版/],
  ['1.2.0-RC.1', /只接受正式版或 rc\.N 候选版/],
  ['1.2.0-rc.1.2', /只接受正式版或 rc\.N 候选版/],
  ['1.2.0-rc.x', /只接受正式版或 rc\.N 候选版/],
  ['1.2.0-rc.01', /规范的 semver/],
  ['1.2.0-rc.1+build', /规范的 semver/],
  ['1.2.0+build', /规范的 semver/],
  ['1.2.1+build', /规范的 semver/],
  ['1.2.1-rc.1+build', /规范的 semver/],
  ['v1.2.0', /规范的 semver/],
  ['v1.2.1', /规范的 semver/],
  ['=1.2.0', /规范的 semver/],
  ['1.2.00', /规范的 semver/],
  ['1.2.0 ', /规范的 semver/],
  ['', /规范的 semver/],
  ['latest', /规范的 semver/],
  [undefined, /规范的 semver/],
  [null, /规范的 semver/],
  [1, /规范的 semver/],
  ['1.0.0', /不属于冻结线/],
  ['1.0.1', /不属于冻结线/],
  ['1.0.1-rc.1', /不属于冻结线/],
  ['1.1.0', /不属于冻结线/],
  ['1.1.1', /不属于冻结线/],
  ['1.1.0-rc.1', /不属于冻结线/],
  ['1.3.0', /不属于冻结线/],
  ['1.3.0-rc.1', /不属于冻结线/],
  ['2.0.0', /不属于冻结线/],
  ['0.9.0', /不属于冻结线/],
  ['0.9.0-rc.1', /不属于冻结线/],
])
  reject(version, pattern);

assert.equal(consistentReleaseVersion(nine('1.2.0'), release), '1.2.0');
passed++;
assert.equal(consistentReleaseVersion(nine('1.2.1'), release), '1.2.1');
passed++;
assert.equal(consistentReleaseVersion(nine('1.2.0-rc.1'), release), '1.2.0-rc.1');
passed++;
assert.equal(consistentReleaseVersion(nine('1.2.1-rc.1'), release), '1.2.1-rc.1');
passed++;
const withOne = (versions, name, version) => ({ ...versions, [`@web-ppt/${name}`]: version });
assert.throws(() => consistentReleaseVersion(withOne(nine('1.2.0'), 'core', '1.2.0-rc.1'), release), /实际版本不一致/);
passed++;
assert.throws(() => consistentReleaseVersion(withOne(nine('1.2.0'), 'core', '1.2.1'), release), /实际版本不一致/);
passed++;
assert.throws(() => consistentReleaseVersion(withOne(nine('1.2.0-rc.1'), 'editor', '1.2.0'), release), /实际版本不一致/);
passed++;
assert.throws(() => consistentReleaseVersion(withOne(nine('1.2.0-rc.1'), 'core', '1.2.0-rc.2'), release), /实际版本不一致/);
passed++;
assert.throws(() => consistentReleaseVersion(nine('1.2.0-beta.1'), release), /只接受正式版或 rc\.N 候选版/);
passed++;
assert.throws(() => consistentReleaseVersion(nine('1.2.1-beta.1'), release), /只接受正式版或 rc\.N 候选版/);
passed++;
assert.throws(() => consistentReleaseVersion(nine('1.1.0'), release), /不属于冻结线/);
passed++;
assert.throws(() => consistentReleaseVersion(nine('1.3.0-rc.1'), release), /不属于冻结线/);
passed++;
assert.throws(() => consistentReleaseVersion({}, release), /没有可核对的发布包/);
passed++;

const snapshot = {
  release,
  versions: nine(release),
  paths: {
    '@web-ppt/core': { target: { types: './dist/index.d.ts', import: './dist/core.js' }, report: 'index.api.md', sha256: 'a'.repeat(64) },
  },
  commands: ['AddSlide', 'SetFill'],
  schemas: { '@web-ppt/edit-core/fill': { type: 'TemplateFillOutline', sha256: 'b'.repeat(64) } },
  protocols: { RecoveryFrame: 1 },
};
frozenSnapshotMatches(snapshot, structuredClone(snapshot));
passed++;
const drifts = [
  ['新增导出', (value) => void (value.paths['@web-ppt/core/zip'] = { target: './dist/zip.js' })],
  ['删除导出', (value) => void delete value.paths['@web-ppt/core']],
  ['导出目标变化', (value) => void (value.paths['@web-ppt/core'].target.import = './dist/other.js')],
  ['声明报告摘要变化', (value) => void (value.paths['@web-ppt/core'].sha256 = 'c'.repeat(64))],
  ['命令变化', (value) => void value.commands.push('SetEmbeddedFont')],
  ['Schema 摘要变化', (value) => void (value.schemas['@web-ppt/edit-core/fill'].sha256 = 'd'.repeat(64))],
  ['协议版本变化', (value) => void (value.protocols.RecoveryFrame = 2)],
  ['冻结线变化', (value) => void (value.release = '1.2.1')],
  ['实际版本混入清单', (value) => void (value.versions['@web-ppt/core'] = '1.2.0-rc.1')],
];
for (const [label, drift] of drifts) {
  const drifted = structuredClone(snapshot);
  drift(drifted);
  assert.throws(() => frozenSnapshotMatches(snapshot, drifted), /需要重新审查兼容性/, label);
  passed++;
}

// 1.0 / 1.1 → 1.2 向后兼容超集守卫：允许增量导出、增量命令与声明/Schema 摘要刷新，拒绝任何删减或破坏
const baseline10 = {
  ...structuredClone(snapshot),
  release: '1.0.0',
  versions: nine('1.0.0'),
};
const baseline11 = {
  ...structuredClone(snapshot),
  release: '1.1.0',
  versions: nine('1.1.0'),
};
const additive12 = structuredClone(snapshot);
additive12.paths['@web-ppt/core'].sha256 = 'e'.repeat(64);
additive12.paths['@web-ppt/core/extra'] = { target: './dist/extra.js' };
additive12.commands.push('SetTabStops');
additive12.schemas['@web-ppt/edit-core/fill'].sha256 = 'f'.repeat(64);
assertBackwardCompatibleBaseline(additive12, baseline10);
assertBackwardCompatibleBaseline(additive12, baseline11);
passed += 2;
const breaking12 = [
  ['删除发布包', (value) => void delete value.versions['@web-ppt/collab'], /缺少发布包/],
  ['删除公开导出', (value) => void delete value.paths['@web-ppt/core'], /删除公开导出/],
  ['改变公开导出 target', (value) => void (value.paths['@web-ppt/core'].target.import = './dist/other.js'), /target 发生变化/],
  ['删除基础命令', (value) => void value.commands.pop(), /删除基础命令/],
  ['删除 Schema', (value) => void delete value.schemas['@web-ppt/edit-core/fill'], /删除 Schema/],
  ['改变 Schema 根类型', (value) => void (value.schemas['@web-ppt/edit-core/fill'].type = 'OtherRoot'), /根类型变化/],
  ['升级协议版本', (value) => void (value.protocols.RecoveryFrame = 2), /版本不再兼容/],
];
for (const [label, mutate, pattern] of breaking12) {
  const broken = structuredClone(snapshot);
  mutate(broken);
  assert.throws(() => assertBackwardCompatibleBaseline(broken, baseline10), pattern, label);
  assert.throws(() => assertBackwardCompatibleBaseline(broken, baseline11), pattern, label);
  passed += 2;
}
console.log(`冻结线版本规则：${passed} 项正反例通过（正式版与 rc.N 候选版、九包同版、冻结清单漂移、1.0/1.1→1.2 向后兼容守卫）`);
