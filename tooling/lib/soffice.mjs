/**
 * LibreOffice 可执行文件发现：唯一入口，替代各套件各自维护的候选数组。
 *
 * SOFFICE 环境变量优先（CI 与自定安装用），其次常见安装路径，最后裸命令名走 PATH。
 * 门禁类套件用 requireSoffice()（缺失即抛），可降级的生成脚本用 findSoffice()。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CANDIDATES = [
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  '/opt/homebrew/bin/soffice',
  '/usr/bin/soffice',
  '/usr/local/bin/soffice',
  ...(process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, process.platform === 'win32' ? 'soffice.exe' : 'soffice')),
];

export function findSoffice() {
  const override = process.env.SOFFICE;
  if (override) return override;
  return CANDIDATES.find((p) => existsSync(p)) ?? null;
}

export function requireSoffice() {
  const soffice = findSoffice();
  if (!soffice) {
    throw new Error(
      '未找到 LibreOffice（soffice）。macOS: brew install --cask libreoffice；'
        + 'CI: apt-get install libreoffice-impress；自定安装用 SOFFICE 环境变量指定可执行文件路径。',
    );
  }
  return soffice;
}

// macOS 的窗口恢复由 CFPreferences 管理，单独设置 UserInstallation 仍可能访问真实用户的状态。
export function officeInvocation(args) {
  if (args.some((arg) => /^-env:UserInstallation=/i.test(arg))) throw new Error('UserInstallation 由隔离入口分配');
  const base = resolve(import.meta.dirname, '../../out/office-profiles');
  mkdirSync(base, { recursive: true });
  const home = mkdtempSync(join(base, 'run-'));
  return {
    args: [
      `-env:UserInstallation=${pathToFileURL(join(home, 'profile')).href}`,
      '--headless',
      '--invisible',
      '--norestore',
      '--nodefault',
      '--nologo',
      '--nofirststartwizard',
      ...args,
    ],
    env: {
      ...process.env,
      HOME: home,
      CFFIXED_USER_HOME: home,
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_CACHE_HOME: join(home, 'cache'),
      XDG_DATA_HOME: join(home, 'data'),
      SAL_USE_VCLPLUGIN: 'svp',
    },
  };
}

export function spawnSoffice(binary, args, options) {
  const invocation = officeInvocation(args);
  return spawnSync(binary, invocation.args, { ...options, env: invocation.env });
}

export function execSoffice(binary, args, options) {
  const invocation = officeInvocation(args);
  return execFileSync(binary, invocation.args, { ...options, env: invocation.env });
}
