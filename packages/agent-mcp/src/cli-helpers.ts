import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TextMeasure } from '@web-ppt/core';
import type { NodeRasterizer } from '@web-ppt/core/node';
import type { TableCellAddress } from '@web-ppt/edit-core';
import { localPath } from './files';
import { AgentMcpError, type AgentMcpOptions } from './types';

interface CliConfigFile {
  readonly measureModule?: string;
  readonly rasterizerModule?: string;
  readonly fonts?: { readonly available?: readonly string[]; readonly embedded?: readonly string[] };
}

export interface ParsedArgs {
  readonly positionals: string[];
  readonly flags: Map<string, string | boolean>;
}

export class CliUsageError extends AgentMcpError {
  constructor(reason: string, message: string) {
    super(reason, message);
    this.name = 'CliUsageError';
  }
}

export interface CliRunOutcome {
  readonly exitCode: 0 | 1 | 2;
  readonly stdout?: string;
  readonly stderr?: string;
}

export function packageVersion(): string {
  const version: unknown = createRequire(import.meta.url)('@web-ppt/agent-mcp/package.json').version;
  if (typeof version !== 'string' || !version) {
    throw new Error(`@web-ppt/agent-mcp/package.json version 必须为非空字符串，实际：${JSON.stringify(version)}`);
  }
  return version;
}

async function injectModule(base: string, value: unknown, exportName: 'measureText' | 'rasterize') {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value) throw new CliUsageError('invalid-input', `${exportName} 模块路径必须是非空字符串`);
  const path = localPath(resolve(base, value));
  const module = (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  if (typeof module[exportName] !== 'function') throw new CliUsageError('invalid-input', `${path} 未导出 ${exportName} 函数`);
  return module[exportName];
}

export async function loadRuntimeConfig(configPathInput: string): Promise<AgentMcpOptions> {
  const path = localPath(configPathInput);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    throw new AgentMcpError('open-failed', `读取配置 ${path} 失败：${error instanceof Error ? error.message : String(error)}`);
  }
  let config: CliConfigFile;
  try {
    config = JSON.parse(raw) as CliConfigFile;
  } catch (error) {
    throw new CliUsageError('invalid-input', `CLI 配置 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new CliUsageError('invalid-input', 'CLI 配置必须是 JSON 对象');
  }
  const base = dirname(path);
  const measureText = (await injectModule(base, config.measureModule, 'measureText')) as TextMeasure | undefined;
  const rasterize = (await injectModule(base, config.rasterizerModule, 'rasterize')) as NodeRasterizer | undefined;
  let fonts: { readonly available: readonly string[]; readonly embedded: readonly string[] } | undefined;
  if (config.fonts !== undefined) {
    if (
      !config.fonts
      || typeof config.fonts !== 'object'
      || Array.isArray(config.fonts)
      || !Array.isArray(config.fonts.available)
      || !Array.isArray(config.fonts.embedded)
    ) {
      throw new CliUsageError('invalid-input', 'CLI 配置 fonts 必须包含 available 与 embedded 字符串数组');
    }
    fonts = { available: [...config.fonts.available], embedded: [...config.fonts.embedded] };
  }
  return {
    ...(measureText ? { measureText } : {}),
    ...(rasterize ? { rasterize } : {}),
    ...(fonts ? { lint: { fonts } } : {}),
  };
}

export function parseFlags(args: readonly string[], valueFlags: ReadonlySet<string>, booleanFlags: ReadonlySet<string>): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!token.startsWith('--') || token.length === 2) {
      if (token.startsWith('-') && token !== '-') {
        throw new CliUsageError('invalid-args', `不支持的短选项：${token}`);
      }
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    const name = eq < 0 ? token.slice(2) : token.slice(2, eq);
    if (booleanFlags.has(name)) {
      if (eq >= 0) throw new CliUsageError('invalid-args', `开关选项 --${name} 不接受值`);
      flags.set(name, true);
      continue;
    }
    if (!valueFlags.has(name)) {
      throw new CliUsageError('invalid-args', `未知选项：--${name}`);
    }
    if (eq >= 0) {
      flags.set(name, token.slice(eq + 1));
      continue;
    }
    if (i + 1 >= args.length) {
      throw new CliUsageError('invalid-args', `选项 --${name} 缺少参数值`);
    }
    flags.set(name, args[++i]);
  }
  return { positionals, flags };
}

export function stringFlag(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name);
  return typeof value === 'string' ? value : undefined;
}

export function boolFlag(flags: Map<string, string | boolean>, name: string): boolean {
  return flags.get(name) === true;
}

export function requirePositional(positionals: readonly string[], index: number, label: string): string {
  const value = positionals[index];
  if (!value) throw new CliUsageError('invalid-args', `缺少必需参数：<${label}>`);
  return value;
}

export function assertPositionalCount(positionals: readonly string[], expected: number): void {
  if (positionals.length > expected) {
    throw new CliUsageError('invalid-args', `多余的位置参数：${positionals.slice(expected).join(' ')}`);
  }
}

export function parseNonNegativeInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) throw new CliUsageError('invalid-input', `${label} 必须是非负整数：${raw}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw new CliUsageError('invalid-input', `${label} 超出安全整数范围：${raw}`);
  return value;
}

export function parsePositiveInt(raw: string, label: string): number {
  const value = parseNonNegativeInt(raw, label);
  if (value < 1) throw new CliUsageError('invalid-input', `${label} 必须是正整数（从 1 开始）：${raw}`);
  return value;
}

export function parsePositiveNumber(raw: string, label: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new CliUsageError('invalid-input', `${label} 必须是正数：${raw}`);
  return value;
}

export function parseNonNegativeNumber(raw: string, label: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new CliUsageError('invalid-input', `${label} 必须是非负数：${raw}`);
  return value;
}

export function parseSlideCsv(raw: string): number[] {
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!items.length) throw new CliUsageError('invalid-input', 'slides 不能为空');
  const unique: number[] = [];
  for (const item of items) {
    const num = parsePositiveInt(item, 'slides');
    if (!unique.includes(num)) unique.push(num);
  }
  return unique;
}

export function parseCellArg(raw: string): TableCellAddress {
  const match = /^(\d+),(\d+)$/.exec(raw.trim());
  if (!match) throw new CliUsageError('invalid-input', `cell 格式必须为 r,c（如 0,1），收到：${raw}`);
  return { r: Number(match[1]), c: Number(match[2]) };
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readJsonSpec(spec: string, label: string): Promise<unknown> {
  let raw: string;
  if (spec === '-') {
    raw = await readStdinText();
  } else if (spec.startsWith('@')) {
    const filePath = localPath(spec.slice(1));
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (error) {
      throw new AgentMcpError(
        'open-failed',
        `读取 ${label} 文件 ${filePath} 失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    raw = spec;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new CliUsageError('invalid-input', `${label} JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function readLocalBytes(input: string): Promise<{ path: string; bytes: Uint8Array }> {
  const path = localPath(input);
  try {
    return { path, bytes: await readFile(path) };
  } catch (error) {
    throw new AgentMcpError('open-failed', `读取 ${path} 失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

export function formatJson(payload: unknown, pretty: boolean): string {
  return `${pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload)}\n`;
}

export function formatErrorJson(error: unknown, pretty: boolean): string {
  const candidate = error as { reason?: unknown; message?: unknown; commandIndex?: unknown; elementId?: unknown; slideNumber?: unknown };
  return formatJson(
    {
      ok: false,
      error: {
        reason: typeof candidate?.reason === 'string' ? candidate.reason : 'tool-failed',
        message: typeof candidate?.message === 'string' ? candidate.message : String(error),
        commandIndex: typeof candidate?.commandIndex === 'number' ? candidate.commandIndex : null,
        elementId: typeof candidate?.elementId === 'string' ? candidate.elementId : null,
        slideNumber: typeof candidate?.slideNumber === 'number' ? candidate.slideNumber : null,
      },
    },
    pretty,
  );
}

export function exitCodeForError(error: unknown): 1 | 2 {
  if (error instanceof CliUsageError) return 2;
  const reason = (error as { reason?: unknown })?.reason;
  if (reason === 'invalid-path' || reason === 'invalid-input' || reason === 'invalid-args') return 2;
  return 1;
}
