import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectFonts, parse } from '@web-ppt/core';
import type { Presentation, SlideElement, TableElement, TextBody, TextMeasure } from '@web-ppt/core';
import type { NodeRasterizer } from '@web-ppt/core/node';
import { validateZipArchive } from '@web-ppt/core/zip';
import type { EditDoc, TableCellAddress, TextPosition, TextRange } from '@web-ppt/edit-core';
import { openAgentSession } from '@web-ppt/edit-core/agent';
import type { AgentCommand, AgentElementQuery, AgentLintInput, AgentRenderInput } from '@web-ppt/edit-core/agent';
import type { DescriptionElement, DescriptionSlide, PresentationDescription } from '@web-ppt/edit-core/describe';
import type { TemplateFillOutline } from '@web-ppt/edit-core/fill';
import { LAYOUT_CHECKS } from '@web-ppt/edit-core/lint';
import type { LayoutCheck } from '@web-ppt/edit-core/lint';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import { atomicWrite, localPath } from './files';
import { AgentMcpError } from './types';
import type { AgentMcpOptions } from './types';

const BUILTIN_TEMPLATES = new Set<string>(['aurora', 'editorial', 'midnight']);
const ELEMENT_QUERIES = new Set<string>(['describe', 'fill', 'stroke', 'effects', 'crop', 'link', 'run', 'paragraph', 'body']);
const VALID_CHECKS = new Set<string>(LAYOUT_CHECKS);
const FILL_DEFAULT_CHECKS: readonly LayoutCheck[] = [
  'text-overflow',
  'element-overlap',
  'off-canvas',
  'low-contrast',
  'placeholder-prompt-left',
  'image-distorted',
];

interface CliConfigFile {
  readonly measureModule?: string;
  readonly rasterizerModule?: string;
  readonly fonts?: { readonly available?: readonly string[]; readonly embedded?: readonly string[] };
}

interface ParsedArgs {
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

function parseFlags(args: readonly string[], valueFlags: ReadonlySet<string>, booleanFlags: ReadonlySet<string>): ParsedArgs {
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

function stringFlag(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name);
  return typeof value === 'string' ? value : undefined;
}

function boolFlag(flags: Map<string, string | boolean>, name: string): boolean {
  return flags.get(name) === true;
}

function requirePositional(positionals: readonly string[], index: number, label: string): string {
  const value = positionals[index];
  if (!value) throw new CliUsageError('invalid-args', `缺少必需参数：<${label}>`);
  return value;
}

function assertPositionalCount(positionals: readonly string[], expected: number): void {
  if (positionals.length > expected) {
    throw new CliUsageError('invalid-args', `多余的位置参数：${positionals.slice(expected).join(' ')}`);
  }
}

function parseNonNegativeInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) throw new CliUsageError('invalid-input', `${label} 必须是非负整数：${raw}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw new CliUsageError('invalid-input', `${label} 超出安全整数范围：${raw}`);
  return value;
}

function parsePositiveNumber(raw: string, label: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new CliUsageError('invalid-input', `${label} 必须是正数：${raw}`);
  return value;
}

function parseNonNegativeNumber(raw: string, label: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new CliUsageError('invalid-input', `${label} 必须是非负数：${raw}`);
  return value;
}

function parseChecksCsv(raw: string): LayoutCheck[] {
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!items.length) throw new CliUsageError('invalid-input', 'checks 不能为空');
  if (items.length === 1 && items[0] === 'all') return [...LAYOUT_CHECKS];
  const unique: LayoutCheck[] = [];
  for (const item of items) {
    if (!VALID_CHECKS.has(item)) throw new CliUsageError('invalid-input', `未知布局检查项：${item}`);
    if (!unique.includes(item as LayoutCheck)) unique.push(item as LayoutCheck);
  }
  return unique;
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJsonSpec(spec: string, label: string): Promise<unknown> {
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

async function readLocalBytes(input: string): Promise<{ path: string; bytes: Uint8Array }> {
  const path = localPath(input);
  try {
    return { path, bytes: await readFile(path) };
  } catch (error) {
    throw new AgentMcpError('open-failed', `读取 ${path} 失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function detectMagicFormat(bytes: Uint8Array): 'pptx' | 'ppt' | null {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'pptx';
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'ppt';
  return null;
}

function parseCellArg(raw: string): TableCellAddress {
  const match = /^(\d+),(\d+)$/.exec(raw.trim());
  if (!match) throw new CliUsageError('invalid-input', `cell 格式必须为 r,c（如 0,1），收到：${raw}`);
  return { r: Number(match[1]), c: Number(match[2]) };
}

function textPositionAtFlatOffset(body: TextBody | null | undefined, index: number): TextPosition {
  if (!body || !body.paragraphs.length) return { p: 0, r: 0, off: Math.max(0, index) };
  let remaining = Math.max(0, index);
  for (let p = 0; p < body.paragraphs.length; p++) {
    const runs = body.paragraphs[p].runs;
    const paragraphLength = runs.reduce((sum, run) => sum + (run.math?.length ? 1 : run.text.length), 0);
    if (remaining <= paragraphLength || p === body.paragraphs.length - 1) {
      let offset = Math.min(remaining, paragraphLength);
      if (!runs.length) return { p, r: 0, off: 0 };
      for (let r = 0; r < runs.length; r++) {
        const length = runs[r].math?.length ? 1 : runs[r].text.length;
        if (offset <= length || r === runs.length - 1) return { p, r, off: Math.min(offset, length) };
        offset -= length;
      }
    }
    remaining -= paragraphLength + 1;
  }
  return { p: 0, r: 0, off: 0 };
}

function parseRangeArg(raw: string, body: TextBody | null | undefined): TextRange {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new CliUsageError('invalid-input', `range JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
    }
    return parsed as TextRange;
  }
  const triple = /^(\d+):(\d+):(\d+),(\d+):(\d+):(\d+)$/.exec(trimmed);
  if (triple) {
    return {
      from: { p: Number(triple[1]), r: Number(triple[2]), off: Number(triple[3]) },
      to: { p: Number(triple[4]), r: Number(triple[5]), off: Number(triple[6]) },
    };
  }
  const pair = /^(\d+),(\d+)$/.exec(trimmed);
  if (pair) {
    const start = Number(pair[1]);
    const end = Number(pair[2]);
    if (end < start) throw new CliUsageError('invalid-input', `range 结束位置不能小于起始位置：${raw}`);
    return {
      from: textPositionAtFlatOffset(body, start),
      to: textPositionAtFlatOffset(body, end),
    };
  }
  throw new CliUsageError('invalid-input', `range 必须为 s,e、p:r:off,p:r:off 或 TextRange JSON，收到：${raw}`);
}

function extractTextBody(element: SlideElement | undefined, cell?: TableCellAddress): TextBody | null {
  if (!element) return null;
  if (element.kind === 'shape') return element.text;
  if (element.kind === 'table' && cell) return element.rows[cell.r]?.cells[cell.c]?.text ?? null;
  return null;
}

function formatJson(payload: unknown, pretty: boolean): string {
  return `${pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload)}\n`;
}

function formatErrorJson(error: unknown, pretty: boolean): string {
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

function exitCodeForError(error: unknown): 1 | 2 {
  if (error instanceof CliUsageError) return 2;
  const reason = (error as { reason?: unknown })?.reason;
  if (reason === 'invalid-path' || reason === 'invalid-input' || reason === 'invalid-args') return 2;
  return 1;
}

function countElements(presentation: Presentation) {
  const counts = {
    elements: 0,
    shapes: 0,
    images: 0,
    tables: 0,
    groups: 0,
    unsupported: 0,
    media: 0,
    audio: 0,
    video: 0,
    charts: 0,
    smartArt: 0,
    comments: 0,
    notesSlides: 0,
  };
  const walk = (list: readonly SlideElement[]) => {
    for (const element of list) {
      counts.elements++;
      if (element.kind === 'shape') counts.shapes++;
      else if (element.kind === 'image') {
        counts.images++;
        if (element.media) {
          counts.media++;
          if (element.media.kind === 'audio') counts.audio++;
          else counts.video++;
        }
      } else if (element.kind === 'table') counts.tables++;
      else if (element.kind === 'group') {
        counts.groups++;
        walk(element.children);
      } else {
        counts.unsupported++;
      }
    }
  };
  for (const slide of presentation.slides) {
    walk(slide.elements);
    counts.comments += slide.comments?.length ?? 0;
    if (slide.notes?.trim()) counts.notesSlides++;
  }
  const partNames = Object.keys(presentation.package?.parts ?? {});
  counts.charts = partNames.filter((name) => /^ppt\/charts\/chart(?:Ex)?\d+\.xml$/i.test(name)).length;
  counts.smartArt = partNames.filter((name) => /^ppt\/diagrams\/data\d+\.xml$/i.test(name)).length;
  return counts;
}

async function runInfo(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(), new Set(['pretty']));
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const { path, bytes } = await readLocalBytes(fileArg);
  const presentation = await parse(bytes, { edit: true, keepPackage: true, lazy: false });
  try {
    const hiddenSlides: number[] = [];
    presentation.slides.forEach((slide, index) => {
      if (slide.hidden) hiddenSlides.push(index + 1);
    });
    const declared = collectFonts(presentation.slides).map((usage) => ({
      family: usage.family,
      styles: usage.styles,
      charCount: [...usage.chars].length,
    }));
    const embedded = [
      ...new Set([...(presentation.embeddedFonts ?? []), ...(presentation.embeddedFontSources ?? [])].map((f) => f.family)),
    ].sort();
    const value = {
      path,
      source: presentation.source,
      bytes: bytes.byteLength,
      width: presentation.width,
      height: presentation.height,
      slideCount: presentation.slides.length,
      hiddenSlides,
      sections: (presentation.sections ?? []).map((section) => ({
        id: section.id ?? null,
        name: section.name,
        slideCount: section.slideIndexes?.length ?? section.slideIds.length,
      })),
      masters: (presentation.editInfo?.masters ?? []).map((master) => ({
        id: master.id,
        name: master.name,
        layoutCount: master.layoutIds.length,
      })),
      layouts: (presentation.editInfo?.layouts ?? []).map((layout) => ({
        id: layout.id,
        name: layout.name,
        masterId: layout.origin.masterPart,
      })),
      fonts: { declared, embedded },
      counts: countElements(presentation),
    };
    return { exitCode: 0, stdout: formatJson({ ok: true, value }, pretty || boolFlag(parsed.flags, 'pretty')) };
  } finally {
    presentation.dispose?.();
  }
}

async function runDescribe(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['max-chars', 'id-prefix']), new Set(['pretty']));
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const maxCharsRaw = stringFlag(parsed.flags, 'max-chars');
  const maxChars = maxCharsRaw !== undefined ? parseNonNegativeInt(maxCharsRaw, 'max-chars') : undefined;
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { idPrefix });
  try {
    const result = await session.call('describe', maxChars !== undefined ? { maxChars } : {});
    if (!result.ok) return { exitCode: exitCodeForError(result.error), stderr: formatErrorJson(result.error, pretty) };
    return { exitCode: 0, stdout: formatJson(result, pretty || boolFlag(parsed.flags, 'pretty')) };
  } finally {
    session.dispose();
  }
}

async function runElement(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['id', 'query', 'cell', 'range', 'id-prefix']), new Set(['pretty']));
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const id = stringFlag(parsed.flags, 'id');
  const query = stringFlag(parsed.flags, 'query');
  if (!id) throw new CliUsageError('invalid-args', 'element 子命令必须提供 --id <id>');
  if (!query || !ELEMENT_QUERIES.has(query)) {
    throw new CliUsageError('invalid-input', `query 必须是 ${[...ELEMENT_QUERIES].join(' | ')} 之一`);
  }
  const cellRaw = stringFlag(parsed.flags, 'cell');
  const rangeRaw = stringFlag(parsed.flags, 'range');
  const cell = cellRaw !== undefined ? parseCellArg(cellRaw) : undefined;
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { idPrefix });
  try {
    const projected = session.doc.elements[id] ? session.editor.effectiveElement(id) : undefined;
    const range = rangeRaw !== undefined ? parseRangeArg(rangeRaw, extractTextBody(projected, cell)) : undefined;
    const result = await session.call('element', {
      id,
      query: query as AgentElementQuery,
      ...(cell ? { cell } : {}),
      ...(range ? { range } : {}),
    });
    if (!result.ok) return { exitCode: exitCodeForError(result.error), stderr: formatErrorJson(result.error, pretty) };
    return { exitCode: 0, stdout: formatJson(result, pretty || boolFlag(parsed.flags, 'pretty')) };
  } finally {
    session.dispose();
  }
}

async function runLint(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set(['checks', 'config', 'canvas-color', 'overlap-ratio', 'image-deviation', 'tolerance-px', 'max-issues', 'id-prefix']),
    new Set(['pretty', 'fail-on-issues']),
  );
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const configPath = stringFlag(parsed.flags, 'config');
  const runtime = configPath ? await loadRuntimeConfig(configPath) : {};
  const checksRaw = stringFlag(parsed.flags, 'checks');
  const checks = checksRaw !== undefined ? parseChecksCsv(checksRaw) : undefined;
  const canvasColor = stringFlag(parsed.flags, 'canvas-color');
  const overlapRatioRaw = stringFlag(parsed.flags, 'overlap-ratio');
  const imageDeviationRaw = stringFlag(parsed.flags, 'image-deviation');
  const tolerancePxRaw = stringFlag(parsed.flags, 'tolerance-px');
  const maxIssuesRaw = stringFlag(parsed.flags, 'max-issues');
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const failOnIssues = boolFlag(parsed.flags, 'fail-on-issues');
  const input: AgentLintInput = {
    ...(checks ? { checks } : {}),
    ...(canvasColor ? { canvasColor } : {}),
    ...(overlapRatioRaw !== undefined ? { overlapRatio: parseNonNegativeNumber(overlapRatioRaw, 'overlap-ratio') } : {}),
    ...(imageDeviationRaw !== undefined ? { imageDeviation: parseNonNegativeNumber(imageDeviationRaw, 'image-deviation') } : {}),
    ...(tolerancePxRaw !== undefined ? { tolerancePx: parseNonNegativeNumber(tolerancePxRaw, 'tolerance-px') } : {}),
    ...(maxIssuesRaw !== undefined ? { maxIssues: parseNonNegativeInt(maxIssuesRaw, 'max-issues') } : {}),
  };
  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { ...runtime, idPrefix });
  try {
    const result = await session.call('lint', input);
    if (!result.ok) return { exitCode: exitCodeForError(result.error), stderr: formatErrorJson(result.error, pretty) };
    const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
    const hasIssues = failOnIssues && result.value.issues.length > 0;
    return {
      exitCode: hasIssues ? 1 : 0,
      stdout: formatJson(result, usePretty),
      ...(hasIssues ? { stderr: `lint 检出 ${result.value.issues.length} 项布局问题\n` } : {}),
    };
  } finally {
    session.dispose();
  }
}

async function runRender(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['slide', 'format', 'out', 'scale', 'config', 'id-prefix']), new Set(['pretty']));
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const slideRaw = stringFlag(parsed.flags, 'slide');
  const format = stringFlag(parsed.flags, 'format');
  const outArg = stringFlag(parsed.flags, 'out');
  const scaleRaw = stringFlag(parsed.flags, 'scale');
  const configPath = stringFlag(parsed.flags, 'config');
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  if (!slideRaw) throw new CliUsageError('invalid-args', 'render 子命令必须提供 --slide <n|all>');
  if (format !== 'svg' && format !== 'png') throw new CliUsageError('invalid-input', 'render --format 必须是 svg 或 png');
  const scale = scaleRaw !== undefined ? parsePositiveNumber(scaleRaw, 'scale') : undefined;
  const isAll = slideRaw === 'all';
  if (isAll && !outArg) throw new CliUsageError('invalid-args', 'render --slide all 必须提供输出目录 --out <dir>');
  const slideNumber = isAll ? 0 : parseNonNegativeInt(slideRaw, 'slide');
  if (!isAll && slideNumber < 1) throw new CliUsageError('invalid-input', 'slide 页码必须从 1 开始');
  const outPath = outArg !== undefined ? localPath(outArg) : undefined;
  const runtime = configPath ? await loadRuntimeConfig(configPath) : {};
  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { ...runtime, idPrefix });
  try {
    const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
    if (isAll) {
      const total = session.doc.slideOrder.length;
      await mkdir(outPath!, { recursive: true });
      const slides: { readonly slideNumber: number; readonly path: string; readonly bytes: number }[] = [];
      for (let page = 1; page <= total; page++) {
        const input: AgentRenderInput = { slideNumber: page, format, ...(scale !== undefined ? { scale } : {}) };
        const rendered = await session.call('render', input);
        if (!rendered.ok) return { exitCode: exitCodeForError(rendered.error), stderr: formatErrorJson(rendered.error, usePretty) };
        const fileBytes = format === 'svg' ? new TextEncoder().encode(rendered.value.data) : Buffer.from(rendered.value.data, 'base64');
        const target = join(outPath!, `slide-${page}.${format}`);
        await atomicWrite(target, fileBytes);
        slides.push({ slideNumber: page, path: target, bytes: fileBytes.byteLength });
      }
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { format, outDir: outPath, slides } }, usePretty) };
    }
    const input: AgentRenderInput = { slideNumber, format, ...(scale !== undefined ? { scale } : {}) };
    const rendered = await session.call('render', input);
    if (!rendered.ok) return { exitCode: exitCodeForError(rendered.error), stderr: formatErrorJson(rendered.error, usePretty) };
    if (outPath) {
      const fileBytes = format === 'svg' ? new TextEncoder().encode(rendered.value.data) : Buffer.from(rendered.value.data, 'base64');
      await atomicWrite(outPath, fileBytes);
      return {
        exitCode: 0,
        stdout: formatJson({ ok: true, value: { slideNumber, format, path: outPath, bytes: fileBytes.byteLength } }, usePretty),
      };
    }
    return { exitCode: 0, stdout: formatJson(rendered, usePretty) };
  } finally {
    session.dispose();
  }
}

async function runEdit(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['commands', 'out', 'lint', 'config', 'id-prefix']), new Set(['pretty', 'dry-run']));
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const commandsSpec = stringFlag(parsed.flags, 'commands');
  if (!commandsSpec) throw new CliUsageError('invalid-args', 'edit 子命令必须提供 --commands <json|@file|->');
  const dryRun = boolFlag(parsed.flags, 'dry-run');
  const outArg = stringFlag(parsed.flags, 'out');
  if (!dryRun && !outArg) throw new CliUsageError('invalid-args', 'edit 必须指定 --out <dest.pptx> 或开启 --dry-run');
  const outPath = outArg !== undefined ? localPath(outArg) : undefined;
  const lintRaw = stringFlag(parsed.flags, 'lint');
  const lintChecks = lintRaw !== undefined ? parseChecksCsv(lintRaw) : undefined;
  const configPath = stringFlag(parsed.flags, 'config');
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const runtime = configPath ? await loadRuntimeConfig(configPath) : {};
  const payload = await readJsonSpec(commandsSpec, 'commands');
  const commands = Array.isArray(payload)
    ? (payload as AgentCommand[])
    : payload && typeof payload === 'object' && Array.isArray((payload as { commands?: unknown }).commands)
      ? (payload as { commands: AgentCommand[] }).commands
      : null;
  if (!commands) throw new CliUsageError('invalid-input', 'commands 必须是命令数组或包含 commands 数组的对象');
  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { ...runtime, idPrefix });
  try {
    const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
    const result = await session.call('edit', {
      commands,
      ...(lintChecks ? { lint: { checks: lintChecks } } : {}),
    });
    if (!result.ok) return { exitCode: exitCodeForError(result.error), stderr: formatErrorJson(result.error, usePretty) };
    if (dryRun) {
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { ...result.value, dryRun: true } }, usePretty) };
    }
    const saveMode = session.doc.package && !session.doc.package.disposed ? 'patch' : 'generated';
    const serialized = await serializeEditDoc(session.doc);
    if (serialized.package !== session.doc.package) disposeOpcPackage(serialized.package);
    await atomicWrite(outPath!, serialized.bytes);
    return {
      exitCode: 0,
      stdout: formatJson(
        {
          ok: true,
          value: {
            ...result.value,
            saved: {
              path: outPath,
              bytes: serialized.bytes.byteLength,
              saveMode,
              packageMode: serialized.mode,
              fallbackReason: serialized.fallbackReason,
              preservedEntries: serialized.preservedEntries,
              rewrittenEntries: serialized.rewrittenEntries,
            },
          },
        },
        usePretty,
      ),
    };
  } finally {
    session.dispose();
  }
}

async function runFill(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set(['template', 'outline', 'out', 'checks', 'config', 'id-prefix']),
    new Set(['pretty', 'no-repair', 'allow-issues']),
  );
  assertPositionalCount(parsed.positionals, 0);
  const templateArg = stringFlag(parsed.flags, 'template');
  const outlineSpec = stringFlag(parsed.flags, 'outline');
  const outArg = stringFlag(parsed.flags, 'out');
  if (!templateArg) throw new CliUsageError('invalid-args', 'fill 子命令必须提供 --template <aurora|editorial|midnight|path>');
  if (!outlineSpec) throw new CliUsageError('invalid-args', 'fill 子命令必须提供 --outline <json|@file|->');
  if (!outArg) throw new CliUsageError('invalid-args', 'fill 子命令必须提供 --out <dest.pptx>');
  const outPath = localPath(outArg);
  const outline = await readJsonSpec(outlineSpec, 'outline');
  if (!outline || typeof outline !== 'object' || Array.isArray(outline)) {
    throw new CliUsageError('invalid-input', 'outline 必须是 TemplateFillOutline JSON 对象');
  }
  const configPath = stringFlag(parsed.flags, 'config');
  const runtime = configPath ? await loadRuntimeConfig(configPath) : {};
  const checksRaw = stringFlag(parsed.flags, 'checks');
  const checks = checksRaw !== undefined ? parseChecksCsv(checksRaw) : runtime.lint?.fonts ? undefined : FILL_DEFAULT_CHECKS;
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-fill-';
  const source: Uint8Array | 'aurora' | 'editorial' | 'midnight' = BUILTIN_TEMPLATES.has(templateArg)
    ? (templateArg as 'aurora' | 'editorial' | 'midnight')
    : (await readLocalBytes(templateArg)).bytes;
  const { fillTemplate } = await import('@web-ppt/edit-core/fill');
  const result = await fillTemplate(source, outline as TemplateFillOutline, {
    idPrefix,
    repair: !boolFlag(parsed.flags, 'no-repair'),
    requireClean: !boolFlag(parsed.flags, 'allow-issues'),
    lint: {
      ...runtime.lint,
      ...(checks ? { checks } : {}),
      measureText: (runtime.lint?.measureText ?? runtime.measureText)!,
    },
  });
  await atomicWrite(outPath, result.bytes);
  return {
    exitCode: 0,
    stdout: formatJson(
      {
        ok: true,
        value: {
          path: outPath,
          bytes: result.bytes.byteLength,
          bindings: result.bindings,
          repairs: result.repairs,
          lint: result.lint,
          description: result.description,
        },
      },
      pretty || boolFlag(parsed.flags, 'pretty'),
    ),
  };
}

interface A11yIssue {
  readonly code:
    | 'missing-alt-text'
    | 'missing-slide-title'
    | 'duplicate-slide-title'
    | 'reading-order-mismatch'
    | 'table-missing-header-row'
    | 'table-merged-cells';
  readonly severity: 'error' | 'warning';
  readonly slideNumber: number;
  readonly elementId: string | null;
  readonly message: string;
  readonly fixable: boolean;
}

function joinedText(element: DescriptionElement): string {
  return element.paragraphs
    .map((p) => p.text)
    .join('\n')
    .trim();
}

function slideTitleText(slide: DescriptionSlide): string | null {
  for (const element of slide.elements) {
    if (element.hidden) continue;
    const type = element.placeholder?.type;
    if (type === 'title' || type === 'ctrTitle') {
      const text = joinedText(element);
      if (text) return text;
    }
  }
  return null;
}

function isDecorativeFullCanvasImage(element: DescriptionElement, doc: EditDoc, slideWidth: number, slideHeight: number): boolean {
  if (element.kind !== 'image') return false;
  const record = doc.elements[element.id];
  if (record?.src.kind === 'image' && record.src.media) return false;
  const area = Math.max(0, element.bounds.width) * Math.max(0, element.bounds.height);
  const slideArea = Math.max(1, slideWidth * slideHeight);
  return area / slideArea >= 0.95;
}

function auditAccessibility(doc: EditDoc, description: PresentationDescription, path: string) {
  const issues: A11yIssue[] = [];
  const seenTitles = new Map<string, number>();

  for (const slide of description.slides) {
    if (slide.hidden) continue;

    // 1. 幻灯片标题与重复标题
    const title = slideTitleText(slide);
    if (!title) {
      issues.push({
        code: 'missing-slide-title',
        severity: 'error',
        slideNumber: slide.number,
        elementId: null,
        message: `第 ${slide.number} 页缺少非空标题占位符`,
        fixable: false,
      });
    } else {
      const key = title.replace(/\s+/g, ' ').toLowerCase();
      const firstSlide = seenTitles.get(key);
      if (firstSlide !== undefined) {
        issues.push({
          code: 'duplicate-slide-title',
          severity: 'warning',
          slideNumber: slide.number,
          elementId: null,
          message: `第 ${slide.number} 页标题“${title}”与第 ${firstSlide} 页重复`,
          fixable: false,
        });
      } else {
        seenTitles.set(key, slide.number);
      }
    }

    // 2. 替代文字与表格结构
    for (const element of slide.elements) {
      if (element.hidden || element.canvas.kind !== 'slide') continue;
      const hasAlt = Boolean(element.altText.title.trim() || element.altText.description.trim());
      const needsAlt =
        (element.kind === 'image' && !isDecorativeFullCanvasImage(element, doc, description.width, description.height))
        || (element.kind === 'group' && element.editable === 'frame');
      if (needsAlt && !hasAlt) {
        issues.push({
          code: 'missing-alt-text',
          severity: 'error',
          slideNumber: slide.number,
          elementId: element.id,
          message: `元素 ${element.name || element.id} 缺少替代文字（altText）`,
          fixable: true,
        });
      }
      if (element.kind === 'table') {
        const record = doc.elements[element.id];
        if (record && record.src.kind === 'table') {
          const tableStyle = record.ovr.tableStyle ?? record.src.editInfo?.tableStyle;
          if (tableStyle?.firstRow !== true) {
            issues.push({
              code: 'table-missing-header-row',
              severity: 'warning',
              slideNumber: slide.number,
              elementId: element.id,
              message: `表格 ${element.name || element.id} 未标记首行标题行（firstRow）`,
              fixable: false,
            });
          }
          const table = record.src as TableElement;
          const hasMerged = table.rows.some((row) => row.cells.some((cell) => cell.merged || cell.rowSpan > 1 || cell.colSpan > 1));
          if (hasMerged) {
            issues.push({
              code: 'table-merged-cells',
              severity: 'warning',
              slideNumber: slide.number,
              elementId: element.id,
              message: `表格 ${element.name || element.id} 包含合并单元格，可能影响读屏导航`,
              fixable: false,
            });
          }
        }
      }
    }

    // 3. 顶层内容元素的阅读顺序（DOM 顺序 vs 视觉自上而下、自左向右）
    const topContent = slide.elements.filter(
      (element) =>
        element.canvas.kind === 'slide'
        && element.path.length === 1
        && !element.hidden
        && (element.kind === 'image' || element.kind === 'table' || joinedText(element).length > 0),
    );
    const flaggedOrder = new Set<string>();
    for (let i = 1; i < topContent.length; i++) {
      const prev = topContent[i - 1];
      const curr = topContent[i];
      if (flaggedOrder.has(curr.id)) continue;
      const significantlyAbove = curr.bounds.y + 48 < prev.bounds.y;
      const sameRowLeft = Math.abs(curr.bounds.y - prev.bounds.y) <= 24 && curr.bounds.x + 48 < prev.bounds.x;
      if (significantlyAbove || sameRowLeft) {
        flaggedOrder.add(curr.id);
        issues.push({
          code: 'reading-order-mismatch',
          severity: 'warning',
          slideNumber: slide.number,
          elementId: curr.id,
          message: `元素 ${curr.name || curr.id} 在阅读顺序中晚于 ${prev.name || prev.id}，但视觉位置更靠前`,
          fixable: false,
        });
      }
    }
  }

  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.length - errorCount;
  return {
    version: 1 as const,
    path,
    slideCount: description.totalSlides,
    issueCount: issues.length,
    errorCount,
    warningCount,
    issues,
  };
}

async function runA11y(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['id-prefix']), new Set(['pretty', 'fail-on-issues']));
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const failOnIssues = boolFlag(parsed.flags, 'fail-on-issues');
  const { path, bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { idPrefix });
  try {
    const described = await session.call('describe', {});
    const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
    if (!described.ok) return { exitCode: exitCodeForError(described.error), stderr: formatErrorJson(described.error, usePretty) };
    const report = auditAccessibility(session.doc, described.value, path);
    const hasIssues = failOnIssues && report.issueCount > 0;
    return {
      exitCode: hasIssues ? 1 : 0,
      stdout: formatJson({ ok: true, value: report }, usePretty),
      ...(hasIssues ? { stderr: `a11y 检出 ${report.issueCount} 项无障碍问题\n` } : {}),
    };
  } finally {
    session.dispose();
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function sameBounds(a: DescriptionElement['bounds'], b: DescriptionElement['bounds']): boolean {
  return (
    Math.abs(a.x - b.x) <= 0.01
    && Math.abs(a.y - b.y) <= 0.01
    && Math.abs(a.width - b.width) <= 0.01
    && Math.abs(a.height - b.height) <= 0.01
  );
}

function pairSlideElements(baseElements: readonly DescriptionElement[], targetElements: readonly DescriptionElement[]) {
  const matchedBase = new Set<number>();
  const matchedTarget = new Set<number>();
  const pairs: { readonly base: DescriptionElement; readonly target: DescriptionElement }[] = [];

  const bindUniqueBy = (keyOf: (el: DescriptionElement) => string | null) => {
    const baseMap = new Map<string, number[]>();
    const targetMap = new Map<string, number[]>();
    baseElements.forEach((el, idx) => {
      if (matchedBase.has(idx)) return;
      const key = keyOf(el);
      if (key) baseMap.set(key, [...(baseMap.get(key) ?? []), idx]);
    });
    targetElements.forEach((el, idx) => {
      if (matchedTarget.has(idx)) return;
      const key = keyOf(el);
      if (key) targetMap.set(key, [...(targetMap.get(key) ?? []), idx]);
    });
    for (const [key, bList] of baseMap) {
      const tList = targetMap.get(key);
      if (bList.length === 1 && tList?.length === 1) {
        matchedBase.add(bList[0]);
        matchedTarget.add(tList[0]);
        pairs.push({ base: baseElements[bList[0]], target: targetElements[tList[0]] });
      }
    }
  };

  bindUniqueBy((el) => (el.placeholder ? `${el.canvas.kind}:ph:${el.placeholder.type}:${el.placeholder.index ?? ''}` : null));
  bindUniqueBy((el) => (el.name ? `${el.canvas.kind}:${el.kind}:name:${el.name}` : null));

  const remainingByKind = new Map<string, number[]>();
  targetElements.forEach((el, idx) => {
    if (matchedTarget.has(idx)) return;
    const key = `${el.canvas.kind}:${el.kind}`;
    remainingByKind.set(key, [...(remainingByKind.get(key) ?? []), idx]);
  });
  baseElements.forEach((el, idx) => {
    if (matchedBase.has(idx)) return;
    const key = `${el.canvas.kind}:${el.kind}`;
    const queue = remainingByKind.get(key);
    const matchIdx = queue?.shift();
    if (matchIdx !== undefined) {
      matchedBase.add(idx);
      matchedTarget.add(matchIdx);
      pairs.push({ base: el, target: targetElements[matchIdx] });
    }
  });

  const removed = baseElements.filter((_, idx) => !matchedBase.has(idx));
  const added = targetElements.filter((_, idx) => !matchedTarget.has(idx));
  return { pairs, added, removed };
}

function diffDescriptions(base: PresentationDescription, target: PresentationDescription, basePath: string, targetPath: string) {
  const maxSlides = Math.max(base.slides.length, target.slides.length);
  let addedSlides = 0;
  let removedSlides = 0;
  let modifiedSlides = 0;
  let unchangedSlides = 0;
  let addedElements = 0;
  let removedElements = 0;
  let modifiedElements = 0;

  const slides: unknown[] = [];
  for (let i = 0; i < maxSlides; i++) {
    const bSlide = base.slides[i];
    const tSlide = target.slides[i];
    if (!bSlide && tSlide) {
      addedSlides++;
      addedElements += tSlide.elements.length;
      slides.push({
        status: 'added',
        baseSlideNumber: null,
        targetSlideNumber: tSlide.number,
        title: slideTitleText(tSlide),
        elementCount: tSlide.elements.length,
      });
      continue;
    }
    if (bSlide && !tSlide) {
      removedSlides++;
      removedElements += bSlide.elements.length;
      slides.push({
        status: 'removed',
        baseSlideNumber: bSlide.number,
        targetSlideNumber: null,
        title: slideTitleText(bSlide),
        elementCount: bSlide.elements.length,
      });
      continue;
    }
    if (!bSlide || !tSlide) continue;
    const notesChange = bSlide.notes !== tSlide.notes ? { before: bSlide.notes, after: tSlide.notes } : null;
    const hiddenChange = bSlide.hidden !== tSlide.hidden ? { before: bSlide.hidden, after: tSlide.hidden } : null;
    const layoutChange =
      (bSlide.layout?.name ?? null) !== (tSlide.layout?.name ?? null)
        ? { before: bSlide.layout?.name ?? null, after: tSlide.layout?.name ?? null }
        : null;

    const { pairs, added, removed } = pairSlideElements(bSlide.elements, tSlide.elements);
    const modified: unknown[] = [];
    for (const { base: bEl, target: tEl } of pairs) {
      const changes: string[] = [];
      const textBefore = joinedText(bEl);
      const textAfter = joinedText(tEl);
      if (textBefore !== textAfter) changes.push('text');
      if (!sameBounds(bEl.bounds, tEl.bounds)) changes.push('bounds');
      if (bEl.altText.title !== tEl.altText.title || bEl.altText.description !== tEl.altText.description) changes.push('altText');
      if (bEl.name !== tEl.name) changes.push('name');
      if (bEl.hidden !== tEl.hidden) changes.push('hidden');
      if (bEl.locked !== tEl.locked) changes.push('locked');
      if (changes.length) {
        modified.push({
          baseElementId: bEl.id,
          targetElementId: tEl.id,
          kind: tEl.kind,
          name: tEl.name,
          changes,
          ...(changes.includes('text') ? { textBefore, textAfter } : {}),
          ...(changes.includes('bounds')
            ? {
                boundsBefore: {
                  x: round2(bEl.bounds.x),
                  y: round2(bEl.bounds.y),
                  width: round2(bEl.bounds.width),
                  height: round2(bEl.bounds.height),
                },
                boundsAfter: {
                  x: round2(tEl.bounds.x),
                  y: round2(tEl.bounds.y),
                  width: round2(tEl.bounds.width),
                  height: round2(tEl.bounds.height),
                },
              }
            : {}),
        });
      }
    }

    addedElements += added.length;
    removedElements += removed.length;
    modifiedElements += modified.length;
    const changed = Boolean(notesChange || hiddenChange || layoutChange || added.length || removed.length || modified.length);
    if (changed) modifiedSlides++;
    else unchangedSlides++;
    slides.push({
      status: changed ? 'modified' : 'unchanged',
      baseSlideNumber: bSlide.number,
      targetSlideNumber: tSlide.number,
      notesChange,
      hiddenChange,
      layoutChange,
      addedElements: added.map((el) => ({ elementId: el.id, kind: el.kind, name: el.name, text: joinedText(el) })),
      removedElements: removed.map((el) => ({ elementId: el.id, kind: el.kind, name: el.name, text: joinedText(el) })),
      modifiedElements: modified,
    });
  }

  return {
    version: 1 as const,
    basePath,
    targetPath,
    summary: {
      baseSlides: base.totalSlides,
      targetSlides: target.totalSlides,
      addedSlides,
      removedSlides,
      modifiedSlides,
      unchangedSlides,
      addedElements,
      removedElements,
      modifiedElements,
    },
    slides,
  };
}

async function runDiff(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['id-prefix']), new Set(['pretty']));
  const baseArg = requirePositional(parsed.positionals, 0, 'baseFile');
  const targetArg = requirePositional(parsed.positionals, 1, 'targetFile');
  assertPositionalCount(parsed.positionals, 2);
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-diff-';
  const [baseFile, targetFile] = await Promise.all([readLocalBytes(baseArg), readLocalBytes(targetArg)]);
  const baseSession = await openAgentSession(baseFile.bytes, { idPrefix });
  let targetSession: Awaited<ReturnType<typeof openAgentSession>> | undefined;
  try {
    targetSession = await openAgentSession(targetFile.bytes, { idPrefix });
    const [baseDesc, targetDesc] = await Promise.all([baseSession.call('describe', {}), targetSession.call('describe', {})]);
    const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
    if (!baseDesc.ok) return { exitCode: exitCodeForError(baseDesc.error), stderr: formatErrorJson(baseDesc.error, usePretty) };
    if (!targetDesc.ok) return { exitCode: exitCodeForError(targetDesc.error), stderr: formatErrorJson(targetDesc.error, usePretty) };
    const report = diffDescriptions(baseDesc.value, targetDesc.value, baseFile.path, targetFile.path);
    return { exitCode: 0, stdout: formatJson({ ok: true, value: report }, usePretty) };
  } finally {
    targetSession?.dispose();
    baseSession.dispose();
  }
}

async function runValidate(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['id-prefix']), new Set(['pretty']));
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
  const { path, bytes } = await readLocalBytes(fileArg);
  const errors: { readonly stage: string; readonly reason: string; readonly message: string }[] = [];
  const format = detectMagicFormat(bytes);
  const checks = {
    magic: format !== null,
    zip: format === 'ppt' ? ('skipped' as const) : false,
    parse: false,
    describe: false,
    geometryLint: false,
  };
  let slideCount = 0;
  let elementCount = 0;
  let geometryIssues: readonly unknown[] = [];

  if (!format) {
    errors.push({ stage: 'magic', reason: 'unknown-format', message: '文件魔数不是 PPTX (PK) 或 PPT (D0CF11E0)' });
  } else {
    if (format === 'pptx') {
      try {
        validateZipArchive(bytes);
        checks.zip = true;
      } catch (error) {
        const candidate = error as { reason?: unknown; message?: unknown };
        errors.push({
          stage: 'zip',
          reason: typeof candidate?.reason === 'string' ? candidate.reason : 'zip-invalid-structure',
          message: typeof candidate?.message === 'string' ? candidate.message : String(error),
        });
      }
    }
    if (!errors.length) {
      let session: Awaited<ReturnType<typeof openAgentSession>> | undefined;
      try {
        session = await openAgentSession(bytes, { idPrefix });
        checks.parse = true;
        const described = await session.call('describe', {});
        if (!described.ok) {
          errors.push({ stage: 'describe', reason: described.error.reason, message: described.error.message });
        } else {
          checks.describe = true;
          slideCount = described.value.totalSlides;
          elementCount = described.value.totalElements;
        }
        const linted = await session.call('lint', { checks: ['off-canvas', 'element-overlap'] });
        if (!linted.ok) {
          errors.push({ stage: 'geometryLint', reason: linted.error.reason, message: linted.error.message });
        } else {
          checks.geometryLint = true;
          geometryIssues = linted.value.issues;
        }
      } catch (error) {
        const candidate = error as { reason?: unknown; message?: unknown };
        errors.push({
          stage: 'parse',
          reason: typeof candidate?.reason === 'string' ? candidate.reason : 'parse-failed',
          message: typeof candidate?.message === 'string' ? candidate.message : String(error),
        });
      } finally {
        session?.dispose();
      }
    }
  }

  const valid = errors.length === 0;
  return {
    exitCode: valid ? 0 : 1,
    stdout: formatJson(
      {
        ok: true,
        value: {
          valid,
          path,
          format,
          bytes: bytes.byteLength,
          slideCount,
          elementCount,
          geometryIssueCount: geometryIssues.length,
          geometryIssues,
          checks,
          errors,
        },
      },
      usePretty,
    ),
    ...(valid ? {} : { stderr: `validate 未通过：${errors[0].stage} (${errors[0].reason})\n` }),
  };
}

export function helpText(): string {
  return [
    `web-ppt-agent v${packageVersion()} — 本机 PPTX / PPT CLI 与 stdio MCP Server`,
    '',
    '用法：',
    '  web-ppt-agent [--config <runtime.json>]                       启动 stdio MCP Server（默认兼容模式）',
    '  web-ppt-agent mcp [--config <runtime.json>]                   显式启动 stdio MCP Server',
    '  web-ppt-agent info <file> [--pretty]                          查看文稿结构、版式、母版、字体与对象统计',
    '  web-ppt-agent describe <file> [--max-chars <n>] [--id-prefix <p>] [--pretty]',
    '  web-ppt-agent element <file> --id <id> --query <q> [--cell r,c] [--range s,e] [--id-prefix <p>] [--pretty]',
    '  web-ppt-agent lint <file> [--checks <csv|all>] [--config <json>] [--fail-on-issues] [--pretty]',
    '  web-ppt-agent render <file> --slide <n|all> --format <svg|png> [--out <path|dir>] [--scale <n>] [--config <json>]',
    '  web-ppt-agent edit <file> --commands <json|@file|-> [--out <dest.pptx>] [--dry-run] [--lint <csv>] [--config <json>]',
    '  web-ppt-agent fill --template <aurora|editorial|midnight|path> --outline <json|@file|-> --out <dest.pptx> [--no-repair] [--allow-issues] [--checks <csv>] [--config <json>]',
    '  web-ppt-agent a11y <file> [--fail-on-issues] [--pretty]       结构化无障碍审计',
    '  web-ppt-agent diff <baseFile> <targetFile> [--pretty]         两份文稿的确定性结构对比',
    '  web-ppt-agent validate <file> [--pretty]                      魔数 + ZIP 安全预检 + 解析 + describe + 几何 lint',
    '  web-ppt-agent --help | help | --version                       显示帮助或版本号',
    '',
    '退出码：0 成功 · 1 运行/校验失败或 --fail-on-issues 检出问题 · 2 参数/路径/JSON 输入错误',
    '',
  ].join('\n');
}

export async function runCliSubcommand(argv: readonly string[]): Promise<CliRunOutcome> {
  const pretty = argv.includes('--pretty');
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'help':
      case '--help':
      case '-h':
        return { exitCode: 0, stdout: helpText() };
      case 'version':
      case '--version':
      case '-v':
        return { exitCode: 0, stdout: `${packageVersion()}\n` };
      case 'info':
        return await runInfo(rest, pretty);
      case 'describe':
        return await runDescribe(rest, pretty);
      case 'element':
        return await runElement(rest, pretty);
      case 'lint':
        return await runLint(rest, pretty);
      case 'render':
        return await runRender(rest, pretty);
      case 'edit':
        return await runEdit(rest, pretty);
      case 'fill':
        return await runFill(rest, pretty);
      case 'a11y':
        return await runA11y(rest, pretty);
      case 'diff':
        return await runDiff(rest, pretty);
      case 'validate':
        return await runValidate(rest, pretty);
      default:
        throw new CliUsageError('invalid-args', `未知子命令：${command}（使用 --help 查看用法）`);
    }
  } catch (error) {
    return {
      exitCode: exitCodeForError(error),
      stderr: formatErrorJson(error, pretty),
    };
  }
}
