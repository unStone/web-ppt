import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseFrontmatter, readProperties, toPrompt, validate, validateMetadata } from 'skills-ref';

const root = resolve(import.meta.dirname, '..');
const skillsRoot = join(root, 'packages/agent-mcp/skills');
const EXPECTED_SKILLS = ['web-ppt', 'web-ppt-audit', 'web-ppt-cli', 'web-ppt-flow-authoring', 'web-ppt-template-fill', 'web-ppt-webmcp'];
// 现有评测记录对 web-ppt/SKILL.md 绑定了 SHA-256，防止误改破坏历史基线对比。
const PINNED_WEB_PPT_SKILL_SHA256 = 'b00bfe762457040e3d8181d6d4555e155a465f28a5ff7261bfa15ac26c931348';
const ALLOWED_FIELDS = new Set(['name', 'description', 'license', 'allowed-tools', 'metadata', 'compatibility']);

let checks = 0;
const expect = (condition, message) => {
  assert(condition, message);
  checks++;
};
const expectEqual = (actual, expected, message) => {
  assert.equal(actual, expected, message);
  checks++;
};
const expectDeepEqual = (actual, expected, message) => {
  assert.deepEqual(actual, expected, message);
  checks++;
};

const entries = (await readdir(skillsRoot)).filter((name) => !name.startsWith('.')).sort();
const skillDirs = [];
for (const name of entries) {
  const fullPath = join(skillsRoot, name);
  const info = await stat(fullPath);
  expect(info.isDirectory(), `packages/agent-mcp/skills/${name} 必须是目录`);
  skillDirs.push({ name, path: fullPath });
}

expectDeepEqual(
  skillDirs.map((entry) => entry.name),
  EXPECTED_SKILLS,
  '内置 Agent Skills 目录清单必须与预期 6 份一致',
);

for (const { name, path: skillDir } of skillDirs) {
  const skillMdPath = join(skillDir, 'SKILL.md');
  expect(existsSync(skillMdPath), `${name} 缺少大写 SKILL.md`);

  const raw = await readFile(skillMdPath, 'utf8');
  expect(!raw.includes('\r'), `${name}/SKILL.md 必须使用 LF 换行`);
  expect(raw.startsWith('---\n'), `${name}/SKILL.md 必须以 YAML frontmatter 开头`);

  const errors = await validate(skillDir);
  expectDeepEqual(errors, [], `${name}/SKILL.md 未通过 skills-ref validate：${errors.join('; ')}`);

  const [metadata, body] = parseFrontmatter(raw);
  const extraFields = Object.keys(metadata).filter((key) => !ALLOWED_FIELDS.has(key));
  expectDeepEqual(extraFields, [], `${name}/SKILL.md 包含规范外字段：${extraFields.join(', ')}`);

  const props = await readProperties(skillDir);
  expectEqual(props.name, name, `${name}/SKILL.md 的 name 必须与目录名一致`);
  expect(props.name.length <= 64, `${name}/SKILL.md 的 name 长度不能超过 64`);
  expect(
    typeof props.description === 'string' && props.description.length >= 40 && props.description.length <= 1024,
    `${name}/SKILL.md 的 description 长度需在 40–1024 字符之间`,
  );
  expect(/\buse when\b/i.test(props.description), `${name}/SKILL.md 的 description 必须包含明确触发语境（Use when ...）`);
  expectEqual(props.license, 'MIT', `${name}/SKILL.md 的 license 必须为 MIT`);
  expect(
    typeof props.compatibility === 'string' && props.compatibility.trim().length > 0 && props.compatibility.length <= 500,
    `${name}/SKILL.md 必须提供非空且不超过 500 字符的 compatibility`,
  );

  expect(body.length > 0, `${name}/SKILL.md 正文不能为空`);
  expect(/^#\s+\S/.test(body), `${name}/SKILL.md 正文必须以一级标题开头`);

  const bodyLines = body.split('\n');
  expect(bodyLines.length <= 250, `${name}/SKILL.md 正文需保持精炼（当前 ${bodyLines.length} 行）`);

  const fenceLines = bodyLines.filter((line) => /^```/.test(line.trim()));
  expectEqual(fenceLines.length % 2, 0, `${name}/SKILL.md 存在未闭合的代码围栏`);

  for (const match of body.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const targetPath = target.replace(/[#:].*$/, '');
    if (!targetPath) continue;
    expect(existsSync(resolve(dirname(skillMdPath), targetPath)), `${name}/SKILL.md 存在失效相对链接：${target}`);
  }
}

const promptXml = await toPrompt(skillDirs.map((entry) => entry.path));
expect(promptXml.includes('<available_skills>'), 'skills-ref toPrompt 必须生成 available_skills XML');
for (const name of EXPECTED_SKILLS) {
  expect(new RegExp(`<name>\\s*${name}\\s*</name>`).test(promptXml), `toPrompt 输出缺少 ${name}`);
}

// 负例：确认 skills-ref 校验器本身会对违规 frontmatter 报错，避免空校验假绿。
expect(validateMetadata({ name: 'wrong-dir', description: 'Valid description' }, '/tmp/other-dir').length > 0, '目录名不匹配必须报错');
expect(validateMetadata({ name: 'BadName', description: 'Valid description' }, '/tmp/BadName').length > 0, '大写名称必须报错');
expect(validateMetadata({ name: 'ok-name' }, '/tmp/ok-name').length > 0, '缺少 description 必须报错');
expect(validateMetadata({ name: 'ok-name', description: 'x'.repeat(1025) }, '/tmp/ok-name').length > 0, '超长 description 必须报错');
expect(
  validateMetadata({ name: 'ok-name', description: 'ok', compatibility: 'x'.repeat(501) }, '/tmp/ok-name').length > 0,
  '超长 compatibility 必须报错',
);
expect(
  validateMetadata({ name: 'ok-name', description: 'ok', unknownField: true }, '/tmp/ok-name').length > 0,
  '未允许的 frontmatter 字段必须报错',
);

// 校验 web-ppt/SKILL.md 未被篡改，并与评测清单中的哈希完全一致。
const webPptBytes = await readFile(join(skillsRoot, 'web-ppt/SKILL.md'));
const webPptHash = createHash('sha256').update(webPptBytes).digest('hex');
expectEqual(webPptHash, PINNED_WEB_PPT_SKILL_SHA256, 'packages/agent-mcp/skills/web-ppt/SKILL.md 哈希与评测基线不一致');
const evalManifestPath = join(root, 'tooling/agent-eval/records/codex-2026-11-04/manifest.json');
if (existsSync(evalManifestPath)) {
  const evalManifest = JSON.parse(await readFile(evalManifestPath, 'utf8'));
  const recordedHash = evalManifest.implementation?.files?.['packages/agent-mcp/skills/web-ppt/SKILL.md'];
  if (typeof recordedHash === 'string') {
    expectEqual(webPptHash, recordedHash, 'web-ppt/SKILL.md 哈希与评测 manifest 记录不一致');
  }
}

// 校验包清单包含 skills 目录，确保全部 5 份 Skill 随 npm 包发布。
const pkg = JSON.parse(await readFile(join(root, 'packages/agent-mcp/package.json'), 'utf8'));
expect(Array.isArray(pkg.files) && pkg.files.includes('skills'), 'packages/agent-mcp/package.json#files 必须包含 skills');

// 校验 README 列出全部 5 份 Skill 且保留 MIT 许可证声明。
const readme = await readFile(join(root, 'packages/agent-mcp/README.md'), 'utf8');
for (const name of EXPECTED_SKILLS) {
  expect(readme.includes(`skills/${name}/SKILL.md`), `packages/agent-mcp/README.md 缺少 skills/${name}/SKILL.md 说明`);
}
expect(/^MIT\.?$/m.test(readme), 'packages/agent-mcp/README.md 必须保留 MIT 许可证声明');

console.log(`Agent Skills 校验通过：${EXPECTED_SKILLS.length} 份 Skill，${checks} 项断言`);
