import assert from 'node:assert/strict';
import semver from 'semver';

/**
 * 冻结线的版本规则。`docs/api/frozen-<线>.json` 记录的是一条 API 冻结线（如 1.0.0）：
 * 同 `major.minor` 且 `patch >= releasePatch` 的补丁正式版及其规范的 `rc.N` 候选版共用同一份清单，
 * 因为补丁版与候选版的公开面、声明与 Schema 必须与冻结线完全一致（零公开 API 改动）。
 * 除同线补丁正式版与 `rc.N` 之外的任何写法一律拒绝，不做任意后缀剥离。
 */

/**
 * 版本属于冻结线时返回线号（`1.0.0-rc.1` / `1.0.1` / `1.0.1-rc.1` → `1.0.0`），否则断言失败。
 * 规范写法指 `semver.valid` 原样返回的字符串：不接受前导 `v`、前导零、构建元数据或其他预发布标识。
 */
export function frozenReleaseLine(version, release) {
  assert.ok(typeof version === 'string' && semver.valid(version) === version, `版本号必须是规范的 semver：${version}`);
  assert.ok(
    typeof release === 'string' && semver.valid(release) === release && semver.prerelease(release) === null,
    `冻结线必须是规范的正式版 semver：${release}`,
  );
  const parsed = new semver.SemVer(version);
  const base = new semver.SemVer(release);
  assert.ok(
    parsed.major === base.major && parsed.minor === base.minor && parsed.patch >= base.patch,
    `版本 ${version} 不属于冻结线 ${release}`,
  );
  const prerelease = semver.prerelease(version);
  if (prerelease === null) return release;
  assert.ok(
    prerelease.length === 2 && prerelease[0] === 'rc' && Number.isInteger(prerelease[1]),
    `冻结线 ${release} 只接受正式版或 rc.N 候选版：${version}`,
  );
  return release;
}

/** 全部发布包的实际版本必须完全一致并属于冻结线；返回这个唯一的实际版本。 */
export function consistentReleaseVersion(versionsByName, release) {
  const names = Object.keys(versionsByName).sort();
  assert.ok(names.length > 0, '没有可核对的发布包');
  const [first] = names;
  for (const name of names) {
    assert.equal(
      versionsByName[name],
      versionsByName[first],
      `发布包实际版本不一致：${name} 是 ${versionsByName[name]}，${first} 是 ${versionsByName[first]}`,
    );
  }
  frozenReleaseLine(versionsByName[first], release);
  return versionsByName[first];
}

/** 公开面、声明、Schema、命令或协议任一漂移时，快照不再等于冻结清单。 */
export function frozenSnapshotMatches(snapshot, inventory) {
  assert.deepEqual(inventory, snapshot, '公开面、声明或 Schema 变更需要重新审查兼容性');
}
