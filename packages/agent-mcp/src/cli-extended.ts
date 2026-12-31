import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { Command } from '@web-ppt/edit-core';
import { openAgentSession } from '@web-ppt/edit-core/agent';
import { describePresentation } from '@web-ppt/edit-core/describe';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import type { AnimationPlan, FlowRecipe } from './animations/recipes';
import type { IconCategory } from './assets/icon-library';
import type { AssetSource } from './assets/replace-in-place';
import type { TeachingDeckOutline } from './assets/storyboard';
import type { ExportFormat } from './live/export-formats';
import { atomicWrite, localPath } from './files';
import {
  assertPositionalCount,
  boolFlag,
  CliUsageError,
  exitCodeForError,
  formatErrorJson,
  formatJson,
  loadRuntimeConfig,
  parseCellArg,
  parseFlags,
  parseNonNegativeInt,
  parsePositiveInt,
  parsePositiveNumber,
  parseSlideCsv,
  readJsonSpec,
  readLocalBytes,
  requirePositional,
  stringFlag,
  type CliRunOutcome,
} from './cli-helpers';
import { AgentMcpError } from './types';

const BUILTIN_TEMPLATES = new Set<string>(['aurora', 'editorial', 'midnight']);
const ICON_CATEGORIES = new Set<string>(['flow', 'teaching', 'science', 'status', 'data', 'ui']);
const EXPORT_FORMATS = new Set<string>(['pptx', 'svg', 'png', 'standalone-html']);

async function saveSessionDoc(
  session: Awaited<ReturnType<typeof openAgentSession>>,
  outPath: string,
): Promise<{
  readonly path: string;
  readonly bytes: number;
  readonly saveMode: 'patch' | 'generated';
  readonly packageMode: string;
  readonly fallbackReason: string | null;
  readonly preservedEntries: number;
  readonly rewrittenEntries: number;
}> {
  const saveMode = session.doc.package && !session.doc.package.disposed ? 'patch' : 'generated';
  const serialized = await serializeEditDoc(session.doc);
  if (serialized.package !== session.doc.package) disposeOpcPackage(serialized.package);
  await atomicWrite(outPath, serialized.bytes);
  return {
    path: outPath,
    bytes: serialized.bytes.byteLength,
    saveMode,
    packageMode: serialized.mode,
    fallbackReason: serialized.fallbackReason,
    preservedEntries: serialized.preservedEntries,
    rewrittenEntries: serialized.rewrittenEntries,
  };
}

function parseSlideRefString(raw: string): number | string {
  if (/^\d+$/.test(raw.trim())) {
    return parsePositiveInt(raw.trim(), 'slide');
  }
  return raw.trim();
}

function defaultRoomIdFromFile(filePath: string): string {
  const stem = basename(filePath, extname(filePath))
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return stem || 'deck';
}

async function resolveSvgFlagSource(
  svgArg: string,
  style: { readonly color?: string; readonly strokeColor?: string; readonly strokeWidth?: number },
): Promise<AssetSource> {
  const trimmed = svgArg.trim();
  if (trimmed.startsWith('<')) {
    return { kind: 'svg', svg: svgArg, ...style };
  }
  if (trimmed.startsWith('@')) {
    const filePath = localPath(trimmed.slice(1));
    const text = await readFile(filePath, 'utf8');
    return { kind: 'svg', svg: text, ...style };
  }
  return { kind: 'file', path: localPath(svgArg), ...style };
}

/* ── 1. animate ──────────────────────────────────────────────────────── */

async function runAnimate(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set([
      'slide',
      'slides',
      'recipe',
      'plan',
      'out',
      'render-step',
      'format',
      'scale',
      'config',
      'id-prefix',
      'max-click-groups',
      'max-steps',
    ]),
    new Set(['read', 'lint', 'fail-on-issues', 'expand-steps', 'no-initial-step', 'skip-empty-initial', 'no-dim-style', 'pretty']),
  );
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');

  const isRead = boolFlag(parsed.flags, 'read');
  const recipeSpec = stringFlag(parsed.flags, 'recipe');
  const planSpec = stringFlag(parsed.flags, 'plan');
  const isLint = boolFlag(parsed.flags, 'lint');
  const renderStepRaw = stringFlag(parsed.flags, 'render-step');
  const isExpand = boolFlag(parsed.flags, 'expand-steps');

  const modeCount =
    Number(isRead)
    + Number(recipeSpec !== undefined)
    + Number(planSpec !== undefined)
    + Number(isLint)
    + Number(renderStepRaw !== undefined)
    + Number(isExpand);
  if (modeCount === 0) {
    throw new CliUsageError(
      'invalid-args',
      'animate 子命令必须指定动作之一：--read / --recipe / --plan / --lint / --render-step / --expand-steps',
    );
  }
  if (modeCount > 1) {
    throw new CliUsageError('invalid-args', 'animate 每次只能执行一个动作模式，请勿同时指定多个互斥动作');
  }

  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const configPath = stringFlag(parsed.flags, 'config');
  const runtime = configPath ? await loadRuntimeConfig(configPath) : {};
  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { ...runtime, idPrefix });

  try {
    const anim = await import('./animations/index');

    if (isRead) {
      const slideRaw = stringFlag(parsed.flags, 'slide');
      const slidesRaw = stringFlag(parsed.flags, 'slides');
      const value =
        slideRaw !== undefined
          ? anim.readSlideAnimations(session.doc, parseSlideRefString(slideRaw))
          : anim.readPresentationAnimations(session.doc, slidesRaw ? parseSlideCsv(slidesRaw) : undefined);
      return { exitCode: 0, stdout: formatJson({ ok: true, value }, usePretty) };
    }

    if (recipeSpec !== undefined) {
      const outArg = stringFlag(parsed.flags, 'out');
      if (!outArg) throw new CliUsageError('invalid-args', 'animate --recipe 必须提供 --out <dest.pptx>');
      const outPath = localPath(outArg);
      const rawPayload = await readJsonSpec(recipeSpec, 'recipe');
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new CliUsageError('invalid-input', 'recipe 必须是 FlowRecipe JSON 对象');
      }
      const payloadObj = rawPayload as Record<string, unknown>;
      const slideRaw = stringFlag(parsed.flags, 'slide');
      let slideRef: number | string;
      let recipe: FlowRecipe;
      if (payloadObj.recipe && typeof payloadObj.recipe === 'object') {
        const inlineSlide =
          typeof payloadObj.slideId === 'string'
            ? payloadObj.slideId
            : typeof payloadObj.slideNumber === 'number'
              ? payloadObj.slideNumber
              : undefined;
        slideRef = slideRaw !== undefined ? parseSlideRefString(slideRaw) : (inlineSlide as number | string);
        recipe = payloadObj.recipe as FlowRecipe;
      } else {
        if (slideRaw === undefined) {
          throw new CliUsageError('invalid-args', 'animate --recipe 必须提供 --slide <m> 或在 JSON 中包含 slideNumber/slideId');
        }
        slideRef = parseSlideRefString(slideRaw);
        recipe = rawPayload as FlowRecipe;
      }
      if (slideRef === undefined) {
        throw new CliUsageError('invalid-args', 'animate --recipe 缺少目标页码或 slideId');
      }
      const applied = anim.applyFlowRecipe(session.editor, slideRef, recipe);
      const animationLint = anim.lintAnimations(session.doc);
      const saved = await saveSessionDoc(session, outPath);
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { applied, animationLint, saved } }, usePretty) };
    }

    if (planSpec !== undefined) {
      const outArg = stringFlag(parsed.flags, 'out');
      if (!outArg) throw new CliUsageError('invalid-args', 'animate --plan 必须提供 --out <dest.pptx>');
      const outPath = localPath(outArg);
      const rawPlan = await readJsonSpec(planSpec, 'plan');
      if (!rawPlan || typeof rawPlan !== 'object' || Array.isArray(rawPlan) || !Array.isArray((rawPlan as { items?: unknown }).items)) {
        throw new CliUsageError('invalid-input', 'plan 必须是包含 version 与 items 数组的 AnimationPlan JSON 对象');
      }
      const plan = anim.applyAnimationPlan(session.editor, rawPlan as AnimationPlan);
      const animationLint = anim.lintAnimations(session.doc);
      const saved = await saveSessionDoc(session, outPath);
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { plan, animationLint, saved } }, usePretty) };
    }

    if (isLint) {
      const slideRaw = stringFlag(parsed.flags, 'slide');
      const slidesRaw = stringFlag(parsed.flags, 'slides');
      const slideNumbers = slidesRaw ? parseSlideCsv(slidesRaw) : slideRaw ? [parsePositiveInt(slideRaw, 'slide')] : undefined;
      const maxClickGroupsRaw = stringFlag(parsed.flags, 'max-click-groups');
      const maxStepsRaw = stringFlag(parsed.flags, 'max-steps');
      const report = anim.lintAnimations(session.doc, {
        ...(slideNumbers ? { slideNumbers } : {}),
        ...(maxClickGroupsRaw !== undefined ? { maxClickGroups: parsePositiveInt(maxClickGroupsRaw, 'max-click-groups') } : {}),
        ...(maxStepsRaw !== undefined ? { maxSteps: parsePositiveInt(maxStepsRaw, 'max-steps') } : {}),
      });
      const failOnIssues = boolFlag(parsed.flags, 'fail-on-issues');
      const hasIssues = failOnIssues && report.issueCount > 0;
      return {
        exitCode: hasIssues ? 1 : 0,
        stdout: formatJson({ ok: true, value: report }, usePretty),
        ...(hasIssues ? { stderr: `animation lint 检出 ${report.issueCount} 项动画问题\n` } : {}),
      };
    }

    if (renderStepRaw !== undefined) {
      const stepIndex = parseNonNegativeInt(renderStepRaw, 'render-step');
      const slideRaw = stringFlag(parsed.flags, 'slide');
      if (!slideRaw) throw new CliUsageError('invalid-args', 'animate --render-step 必须提供 --slide <m>');
      const slideNumber = parsePositiveInt(slideRaw, 'slide');
      const format = stringFlag(parsed.flags, 'format') ?? 'svg';
      if (format !== 'svg' && format !== 'png') throw new CliUsageError('invalid-input', 'animate --format 必须是 svg 或 png');
      const scaleRaw = stringFlag(parsed.flags, 'scale');
      const scale = scaleRaw !== undefined ? parsePositiveNumber(scaleRaw, 'scale') : undefined;
      const outArg = stringFlag(parsed.flags, 'out');
      const outPath = outArg !== undefined ? localPath(outArg) : undefined;
      const measureText = runtime.measureText ?? runtime.lint?.measureText;
      if (typeof measureText !== 'function') {
        throw new AgentMcpError('node-measure-required', '分步渲染需要通过 --config 注入 measureModule');
      }
      const rendered = await anim.renderSlideAtStep(session.doc, slideNumber, stepIndex, {
        format,
        measureText,
        rasterize: runtime.rasterize,
        ...(scale !== undefined ? { scale } : {}),
      });
      if (outPath) {
        const fileBytes = format === 'svg' ? new TextEncoder().encode(rendered.data) : Buffer.from(rendered.data, 'base64');
        await atomicWrite(outPath, fileBytes);
        const { data: _data, ...meta } = rendered;
        return { exitCode: 0, stdout: formatJson({ ok: true, value: { ...meta, path: outPath, bytes: fileBytes.byteLength } }, usePretty) };
      }
      return { exitCode: 0, stdout: formatJson({ ok: true, value: rendered }, usePretty) };
    }

    // --expand-steps
    const outArg = stringFlag(parsed.flags, 'out');
    if (!outArg) throw new CliUsageError('invalid-args', 'animate --expand-steps 必须提供 --out <dest.pptx>');
    const outPath = localPath(outArg);
    const slidesRaw = stringFlag(parsed.flags, 'slides');
    const slideNumbers = slidesRaw ? parseSlideCsv(slidesRaw) : undefined;
    const expanded = await anim.expandSlideAnimationSteps(session.doc, slideNumbers, {
      ...(boolFlag(parsed.flags, 'no-initial-step') ? { includeInitialStep: false } : {}),
      ...(boolFlag(parsed.flags, 'skip-empty-initial') ? { skipEmptyInitialStep: true } : {}),
      ...(boolFlag(parsed.flags, 'no-dim-style') ? { applyDimStyle: false } : {}),
    });
    await atomicWrite(outPath, expanded.bytes);
    return {
      exitCode: 0,
      stdout: formatJson(
        {
          ok: true,
          value: {
            path: outPath,
            bytes: expanded.bytes.byteLength,
            sourceSlideCount: expanded.sourceSlideCount,
            outputSlideCount: expanded.outputSlideCount,
            expandedSlides: expanded.expandedSlides,
          },
        },
        usePretty,
      ),
    };
  } finally {
    session.dispose();
  }
}

/* ── 2. replace ──────────────────────────────────────────────────────── */

async function runReplace(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set([
      'id',
      'image',
      'icon',
      'svg',
      'text',
      'paragraphs',
      'color',
      'stroke',
      'stroke-width',
      'fit',
      'auto-fit-mode',
      'paragraph',
      'cell',
      'name',
      'out',
      'id-prefix',
    ]),
    new Set(['auto-fit', 'no-preserve-style', 'dry-run', 'pretty']),
  );
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');

  const elementId = stringFlag(parsed.flags, 'id');
  if (!elementId) throw new CliUsageError('invalid-args', 'replace 子命令必须提供 --id <elementId>');

  const imageArg = stringFlag(parsed.flags, 'image');
  const iconArg = stringFlag(parsed.flags, 'icon');
  const svgArg = stringFlag(parsed.flags, 'svg');
  const textArg = stringFlag(parsed.flags, 'text');
  const paragraphsSpec = stringFlag(parsed.flags, 'paragraphs');

  const isAsset = imageArg !== undefined || iconArg !== undefined || svgArg !== undefined;
  const isText = textArg !== undefined || paragraphsSpec !== undefined;
  const sourceCount = Number(imageArg !== undefined) + Number(iconArg !== undefined) + Number(svgArg !== undefined) + Number(isText);
  if (sourceCount !== 1) {
    throw new CliUsageError('invalid-args', 'replace 必须且只能提供 --image / --icon / --svg / --text(--paragraphs) 之一');
  }

  const dryRun = boolFlag(parsed.flags, 'dry-run');
  const outArg = stringFlag(parsed.flags, 'out');
  if (!dryRun && !outArg) throw new CliUsageError('invalid-args', 'replace 必须提供 --out <dest.pptx> 或开启 --dry-run');
  const outPath = outArg !== undefined ? localPath(outArg) : undefined;
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';

  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { idPrefix });
  try {
    const assets = await import('./assets/replace-in-place');
    let replacement: unknown;
    if (isAsset) {
      const color = stringFlag(parsed.flags, 'color');
      const strokeColor = stringFlag(parsed.flags, 'stroke');
      const strokeWidthRaw = stringFlag(parsed.flags, 'stroke-width');
      const strokeWidth = strokeWidthRaw !== undefined ? parsePositiveNumber(strokeWidthRaw, 'stroke-width') : undefined;
      const fitRaw = stringFlag(parsed.flags, 'fit');
      if (fitRaw !== undefined && fitRaw !== 'contain' && fitRaw !== 'cover') {
        throw new CliUsageError('invalid-input', `fit 必须是 contain 或 cover，收到：${fitRaw}`);
      }
      const style = {
        ...(color !== undefined ? { color } : {}),
        ...(strokeColor !== undefined ? { strokeColor } : {}),
        ...(strokeWidth !== undefined ? { strokeWidth } : {}),
      };
      const source: AssetSource =
        imageArg !== undefined
          ? { kind: 'file', path: localPath(imageArg), ...style }
          : iconArg !== undefined
            ? { kind: 'icon', name: iconArg, ...style }
            : await resolveSvgFlagSource(svgArg!, style);
      const name = stringFlag(parsed.flags, 'name');
      replacement = await assets.replaceAssetInPlace(session.editor, {
        elementId,
        source,
        ...(fitRaw ? { fit: fitRaw } : {}),
        ...(name !== undefined ? { name } : {}),
      });
    } else {
      const paragraphRaw = stringFlag(parsed.flags, 'paragraph');
      const paragraphIndex = paragraphRaw !== undefined ? parseNonNegativeInt(paragraphRaw, 'paragraph') : undefined;
      const cellRaw = stringFlag(parsed.flags, 'cell');
      const cell = cellRaw !== undefined ? parseCellArg(cellRaw) : undefined;
      const autoFitMode = stringFlag(parsed.flags, 'auto-fit-mode');
      let autoFit: boolean | 'normal' | 'shape' | undefined;
      if (autoFitMode !== undefined) {
        if (autoFitMode !== 'normal' && autoFitMode !== 'shape') {
          throw new CliUsageError('invalid-input', `auto-fit-mode 必须是 normal 或 shape，收到：${autoFitMode}`);
        }
        autoFit = autoFitMode;
      } else if (boolFlag(parsed.flags, 'auto-fit')) {
        autoFit = true;
      }
      let paragraphs: string[] | undefined;
      if (paragraphsSpec !== undefined) {
        const parsedParas = await readJsonSpec(paragraphsSpec, 'paragraphs');
        if (!Array.isArray(parsedParas)) throw new CliUsageError('invalid-input', 'paragraphs 必须是字符串数组 JSON');
        paragraphs = parsedParas.map(String);
      }
      replacement = assets.replaceTextInPlace(session.editor, {
        elementId,
        ...(textArg !== undefined ? { text: textArg } : {}),
        ...(paragraphs !== undefined ? { paragraphs } : {}),
        ...(paragraphIndex !== undefined ? { paragraphIndex } : {}),
        ...(cell ? { cell } : {}),
        preserveStyle: !boolFlag(parsed.flags, 'no-preserve-style'),
        ...(autoFit !== undefined ? { autoFit } : {}),
      });
    }

    if (dryRun) {
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { replacement, dryRun: true } }, usePretty) };
    }
    const saved = await saveSessionDoc(session, outPath!);
    return { exitCode: 0, stdout: formatJson({ ok: true, value: { replacement, saved } }, usePretty) };
  } finally {
    session.dispose();
  }
}

/* ── 3. icons ────────────────────────────────────────────────────────── */

async function runIcons(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(args, new Set(['query', 'category', 'limit']), new Set(['pretty']));
  assertPositionalCount(parsed.positionals, 0);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
  const query = stringFlag(parsed.flags, 'query');
  const category = stringFlag(parsed.flags, 'category');
  if (category !== undefined && !ICON_CATEGORIES.has(category)) {
    throw new CliUsageError('invalid-input', `未知图标分类：${category}（可选：flow | teaching | science | status | data | ui）`);
  }
  const limitRaw = stringFlag(parsed.flags, 'limit');
  const limit = limitRaw !== undefined ? parsePositiveInt(limitRaw, 'limit') : undefined;
  const { listBuiltinIcons, searchBuiltinIcons } = await import('./assets/icon-library');
  const icons = query
    ? searchBuiltinIcons(query, { ...(category ? { category: category as IconCategory } : {}), ...(limit ? { limit } : {}) })
    : listBuiltinIcons(category as IconCategory | undefined).slice(0, limit);
  return {
    exitCode: 0,
    stdout: formatJson(
      {
        ok: true,
        value: {
          total: icons.length,
          categories: ['flow', 'teaching', 'science', 'status', 'data', 'ui'],
          icons,
        },
      },
      usePretty,
    ),
  };
}

/* ── 4. storyboard ───────────────────────────────────────────────────── */

async function runStoryboard(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set(['outline', 'out', 'template', 'config', 'id-prefix']),
    new Set(['no-animations', 'allow-issues', 'pretty']),
  );
  assertPositionalCount(parsed.positionals, 0);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');
  const outlineSpec = stringFlag(parsed.flags, 'outline');
  const outArg = stringFlag(parsed.flags, 'out');
  if (!outlineSpec) throw new CliUsageError('invalid-args', 'storyboard 子命令必须提供 --outline <json|@file|->');
  if (!outArg) throw new CliUsageError('invalid-args', 'storyboard 子命令必须提供 --out <dest.pptx>');
  const outPath = localPath(outArg);
  const outline = await readJsonSpec(outlineSpec, 'outline');
  if (!outline || typeof outline !== 'object' || Array.isArray(outline)) {
    throw new CliUsageError('invalid-input', 'outline 必须是 TeachingDeckOutline JSON 对象');
  }
  const templateArg = stringFlag(parsed.flags, 'template') ?? 'editorial';
  const template: 'aurora' | 'editorial' | 'midnight' | Uint8Array = BUILTIN_TEMPLATES.has(templateArg)
    ? (templateArg as 'aurora' | 'editorial' | 'midnight')
    : (await readLocalBytes(templateArg)).bytes;
  const configPath = stringFlag(parsed.flags, 'config');
  const runtime = configPath ? await loadRuntimeConfig(configPath) : {};
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'story-';
  const noAnimations = boolFlag(parsed.flags, 'no-animations');
  const allowIssues = boolFlag(parsed.flags, 'allow-issues');

  const { generateTeachingDeck } = await import('./assets/storyboard');
  const deck = await generateTeachingDeck(outline as TeachingDeckOutline, {
    template,
    idPrefix,
    measureText: runtime.lint?.measureText ?? runtime.measureText,
    fonts: runtime.lint?.fonts,
    requireClean: !allowIssues,
  });

  let finalBytes = deck.bytes;
  let animationResult: unknown = null;
  let animationLint: unknown = null;
  const animationsApplied = !noAnimations && deck.animationPlan.items.length > 0;
  if (animationsApplied) {
    const { applyAnimationPlan, lintAnimations } = await import('./animations/index');
    const session = await openAgentSession(deck.bytes, { ...runtime, idPrefix });
    try {
      animationResult = applyAnimationPlan(session.editor, deck.animationPlan as unknown as AnimationPlan);
      animationLint = lintAnimations(session.doc);
      const serialized = await serializeEditDoc(session.doc);
      if (serialized.package !== session.doc.package) disposeOpcPackage(serialized.package);
      finalBytes = serialized.bytes;
    } finally {
      session.dispose();
    }
  }

  await atomicWrite(outPath, finalBytes);
  return {
    exitCode: 0,
    stdout: formatJson(
      {
        ok: true,
        value: {
          path: outPath,
          bytes: finalBytes.byteLength,
          bindings: deck.bindings,
          animationPlan: deck.animationPlan,
          animationsApplied,
          animationResult,
          lint: deck.lint,
          animationLint,
          description: deck.description,
        },
      },
      usePretty,
    ),
  };
}

/* ── 5. comments ─────────────────────────────────────────────────────── */

async function runComments(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  // --resolve 可选附带 --reply <str>，而独立 --reply 是布尔动作开关；据此动态决定 reply 的选项形态。
  const hasResolveOrReopen = args.includes('--resolve') || args.includes('--reopen');
  const valueFlags = new Set(['status', 'slide', 'element', 'step', 'author', 'initials', 'text', 'id', 'x', 'y', 'out', 'id-prefix']);
  const booleanFlags = new Set(['list', 'add', 'resolve', 'reopen', 'pins-only', 'pretty']);
  if (hasResolveOrReopen) valueFlags.add('reply');
  else booleanFlags.add('reply');

  const parsed = parseFlags(args, valueFlags, booleanFlags);
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');

  const isList = boolFlag(parsed.flags, 'list');
  const isAdd = boolFlag(parsed.flags, 'add');
  const isReplyAction = !hasResolveOrReopen && boolFlag(parsed.flags, 'reply');
  const isResolve = boolFlag(parsed.flags, 'resolve');
  const isReopen = boolFlag(parsed.flags, 'reopen');

  const actionCount = Number(isList) + Number(isAdd) + Number(isReplyAction) + Number(isResolve) + Number(isReopen);
  if (actionCount > 1) {
    throw new CliUsageError('invalid-args', 'comments 每次只能指定一个动作：--list / --add / --reply / --resolve / --reopen');
  }

  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { idPrefix });
  try {
    const commentsMod = await import('./live/review-comments');

    if (actionCount === 0 || isList) {
      const statusRaw = stringFlag(parsed.flags, 'status');
      if (statusRaw !== undefined && statusRaw !== 'open' && statusRaw !== 'resolved' && statusRaw !== 'all') {
        throw new CliUsageError('invalid-input', `status 必须是 open | resolved | all，收到：${statusRaw}`);
      }
      const slideRaw = stringFlag(parsed.flags, 'slide');
      const slideNumber = slideRaw !== undefined ? parsePositiveInt(slideRaw, 'slide') : undefined;
      const stepRaw = stringFlag(parsed.flags, 'step');
      const animationStep = stepRaw !== undefined ? parseNonNegativeInt(stepRaw, 'step') : undefined;
      const elementId = stringFlag(parsed.flags, 'element');
      const items = commentsMod.listReviewComments(session.doc, {
        ...(statusRaw ? { status: statusRaw } : {}),
        ...(slideNumber !== undefined ? { slideNumber } : {}),
        ...(elementId !== undefined ? { elementId } : {}),
        ...(animationStep !== undefined ? { animationStep } : {}),
        ...(boolFlag(parsed.flags, 'pins-only') ? { pinsOnly: true } : {}),
      });
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { total: items.length, comments: items } }, usePretty) };
    }

    const outArg = stringFlag(parsed.flags, 'out');
    if (!outArg) throw new CliUsageError('invalid-args', 'comments 写操作必须提供 --out <dest.pptx>');
    const outPath = localPath(outArg);
    const slideRaw = stringFlag(parsed.flags, 'slide');
    if (!slideRaw) throw new CliUsageError('invalid-args', 'comments 写操作必须提供 --slide <n>');
    const slideNumber = parsePositiveInt(slideRaw, 'slide');

    if (isAdd) {
      const author = stringFlag(parsed.flags, 'author');
      const text = stringFlag(parsed.flags, 'text');
      if (!author) throw new CliUsageError('invalid-args', 'comments --add 必须提供 --author <name>');
      if (!text) throw new CliUsageError('invalid-args', 'comments --add 必须提供 --text <str>');
      const stepRaw = stringFlag(parsed.flags, 'step');
      const xRaw = stringFlag(parsed.flags, 'x');
      const yRaw = stringFlag(parsed.flags, 'y');
      const comment = commentsMod.addPinComment(session.editor, {
        slideNumber,
        author,
        text,
        ...(stringFlag(parsed.flags, 'initials') ? { initials: stringFlag(parsed.flags, 'initials') } : {}),
        ...(stringFlag(parsed.flags, 'element') !== undefined ? { elementId: stringFlag(parsed.flags, 'element') } : {}),
        ...(stepRaw !== undefined ? { animationStep: parseNonNegativeInt(stepRaw, 'step') } : {}),
        ...(xRaw !== undefined ? { x: Number(xRaw) } : {}),
        ...(yRaw !== undefined ? { y: Number(yRaw) } : {}),
      });
      const saved = await saveSessionDoc(session, outPath);
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { comment, saved } }, usePretty) };
    }

    const commentId = stringFlag(parsed.flags, 'id');
    if (!commentId) throw new CliUsageError('invalid-args', 'comments --reply / --resolve 必须提供 --id <cid>');

    if (isReplyAction) {
      const author = stringFlag(parsed.flags, 'author');
      const text = stringFlag(parsed.flags, 'text');
      if (!author) throw new CliUsageError('invalid-args', 'comments --reply 必须提供 --author <name>');
      if (!text) throw new CliUsageError('invalid-args', 'comments --reply 必须提供 --text <str>');
      const reply = commentsMod.replyReviewComment(session.editor, {
        slideNumber,
        commentId,
        author,
        text,
        ...(stringFlag(parsed.flags, 'initials') ? { initials: stringFlag(parsed.flags, 'initials') } : {}),
      });
      const saved = await saveSessionDoc(session, outPath);
      return { exitCode: 0, stdout: formatJson({ ok: true, value: { reply, saved } }, usePretty) };
    }

    // --resolve 或 --reopen
    const replyText = stringFlag(parsed.flags, 'reply');
    const author = stringFlag(parsed.flags, 'author');
    if (replyText !== undefined && !author) {
      throw new CliUsageError('invalid-args', 'comments --resolve 附带 --reply 时必须提供 --author <name>');
    }
    const resolved = commentsMod.resolveReviewComment(session.editor, {
      slideNumber,
      commentId,
      status: isReopen ? 'open' : 'resolved',
      ...(replyText !== undefined
        ? {
            reply: {
              author: author!,
              ...(stringFlag(parsed.flags, 'initials') ? { initials: stringFlag(parsed.flags, 'initials') } : {}),
              text: replyText,
            },
          }
        : {}),
    });
    const saved = await saveSessionDoc(session, outPath);
    return { exitCode: 0, stdout: formatJson({ ok: true, value: { ...resolved, saved } }, usePretty) };
  } finally {
    session.dispose();
  }
}

/* ── 6. export ───────────────────────────────────────────────────────── */

async function runExport(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set(['format', 'out', 'slides', 'scale', 'title', 'config', 'id-prefix']),
    new Set(['expand-steps', 'show-notes', 'no-notes', 'show-comments', 'skip-hidden', 'no-interactive', 'pretty']),
  );
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');

  const format = stringFlag(parsed.flags, 'format');
  const outArg = stringFlag(parsed.flags, 'out');
  if (!format || !EXPORT_FORMATS.has(format)) {
    throw new CliUsageError('invalid-input', 'export --format 必须是 pptx | svg | png | standalone-html');
  }
  if (!outArg) throw new CliUsageError('invalid-args', 'export 子命令必须提供 --out <path|dir>');
  const outPath = localPath(outArg);

  const slidesRaw = stringFlag(parsed.flags, 'slides');
  const slides: 'all' | number[] = !slidesRaw || slidesRaw === 'all' ? 'all' : parseSlideCsv(slidesRaw);
  const expandSteps = boolFlag(parsed.flags, 'expand-steps');
  const scaleRaw = stringFlag(parsed.flags, 'scale');
  const scale = scaleRaw !== undefined ? parsePositiveNumber(scaleRaw, 'scale') : undefined;
  const configPath = stringFlag(parsed.flags, 'config');
  const runtime = configPath ? await loadRuntimeConfig(configPath) : {};
  const idPrefix = stringFlag(parsed.flags, 'id-prefix') ?? 'cli-';
  const showComments = boolFlag(parsed.flags, 'show-comments');
  const includeNotes = boolFlag(parsed.flags, 'no-notes') ? false : boolFlag(parsed.flags, 'show-notes') ? true : undefined;

  const { bytes } = await readLocalBytes(fileArg);
  const session = await openAgentSession(bytes, { ...runtime, idPrefix });
  try {
    if (format === 'pptx' && expandSteps) {
      const { expandSlideAnimationSteps } = await import('./animations/step-render');
      const expanded = await expandSlideAnimationSteps(session.doc, slides === 'all' ? undefined : slides);
      await atomicWrite(outPath, expanded.bytes);
      return {
        exitCode: 0,
        stdout: formatJson(
          {
            ok: true,
            value: {
              format: 'pptx',
              path: outPath,
              bytes: expanded.bytes.byteLength,
              slideCount: expanded.outputSlideCount,
              expandedSlides: expanded.expandedSlides,
            },
          },
          usePretty,
        ),
      };
    }

    const { exportDeckFormats } = await import('./live/export-formats');
    const singleTarget =
      (format === 'svg' || format === 'png')
      && !expandSteps
      && outPath.toLowerCase().endsWith(`.${format}`)
      && Array.isArray(slides)
      && slides.length === 1;
    const exported = await exportDeckFormats(session.doc, {
      format: format as ExportFormat,
      slides,
      expandSteps,
      measureText: runtime.measureText ?? runtime.lint?.measureText,
      rasterize: runtime.rasterize,
      ...(scale !== undefined ? { scale } : {}),
      ...(showComments ? { showComments: true } : {}),
      ...(includeNotes !== undefined ? { includeNotes } : {}),
      ...(boolFlag(parsed.flags, 'skip-hidden') ? { skipHidden: true } : {}),
      ...(boolFlag(parsed.flags, 'no-interactive') ? { interactive: false } : {}),
      ...(stringFlag(parsed.flags, 'title') ? { title: stringFlag(parsed.flags, 'title') } : {}),
      ...(format === 'pptx' || format === 'standalone-html' || singleTarget ? { outPath } : { outDir: outPath }),
    });

    if (exported.format === 'pptx') {
      return {
        exitCode: 0,
        stdout: formatJson(
          { ok: true, value: { format: 'pptx', path: exported.path, bytes: exported.bytes.byteLength, slideCount: exported.slideCount } },
          usePretty,
        ),
      };
    }
    if (exported.format === 'standalone-html') {
      return {
        exitCode: 0,
        stdout: formatJson(
          {
            ok: true,
            value: {
              format: 'standalone-html',
              path: exported.path,
              bytes: exported.bytes.byteLength,
              slideCount: exported.slideCount,
              pageCount: exported.pageCount,
            },
          },
          usePretty,
        ),
      };
    }
    if (exported.format === 'svg') {
      return {
        exitCode: 0,
        stdout: formatJson(
          {
            ok: true,
            value: {
              format: 'svg',
              out: outPath,
              pages: exported.pages.map((p) => ({
                slideNumber: p.slideNumber,
                slideId: p.slideId,
                ...(p.stepIndex !== undefined ? { stepIndex: p.stepIndex } : {}),
                path: p.path,
                bytes: Buffer.byteLength(p.svg, 'utf8'),
              })),
            },
          },
          usePretty,
        ),
      };
    }
    return {
      exitCode: 0,
      stdout: formatJson(
        {
          ok: true,
          value: {
            format: 'png',
            out: outPath,
            pages: exported.pages.map((p) => ({
              slideNumber: p.slideNumber,
              slideId: p.slideId,
              ...(p.stepIndex !== undefined ? { stepIndex: p.stepIndex } : {}),
              path: p.path,
              bytes: p.bytes.byteLength,
            })),
          },
        },
        usePretty,
      ),
    };
  } finally {
    session.dispose();
  }
}

/* ── 7. serve ────────────────────────────────────────────────────────── */

async function runServe(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set(['room', 'port', 'host', 'token', 'static-dir', 'persist-dir', 'persist-interval', 'site-url']),
    new Set(['persist', 'pretty']),
  );
  const fileArg = requirePositional(parsed.positionals, 0, 'file');
  assertPositionalCount(parsed.positionals, 1);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');

  const { path: sourcePath, bytes } = await readLocalBytes(fileArg);
  const roomId = stringFlag(parsed.flags, 'room') ?? defaultRoomIdFromFile(sourcePath);
  const host = stringFlag(parsed.flags, 'host') ?? '127.0.0.1';
  const portRaw = stringFlag(parsed.flags, 'port');
  const port = portRaw !== undefined ? parseNonNegativeInt(portRaw, 'port') : 0;
  const token = stringFlag(parsed.flags, 'token');
  const staticDir = stringFlag(parsed.flags, 'static-dir');
  const persistDir = stringFlag(parsed.flags, 'persist-dir');
  const persistSource = boolFlag(parsed.flags, 'persist');
  const persistIntervalRaw = stringFlag(parsed.flags, 'persist-interval');
  const persistIntervalMs = persistIntervalRaw !== undefined ? parsePositiveInt(persistIntervalRaw, 'persist-interval') : 30_000;
  const siteUrl = stringFlag(parsed.flags, 'site-url');

  const { createLiveRoomServer } = await import('./live/room-server');
  const server = createLiveRoomServer({
    host,
    port,
    ...(token ? { token } : {}),
    ...(staticDir ? { staticDir: localPath(staticDir) } : {}),
    ...(persistDir ? { persistDir: localPath(persistDir) } : {}),
    persistIntervalMs,
    flushOnClose: true,
    initialRooms: { [roomId]: bytes },
  });

  const addr = await server.start();
  const basePreview = (siteUrl ?? addr.httpUrl).replace(/\/+$/, '');
  const query = new URLSearchParams({ room: roomId, ws: addr.wsUrl });
  if (token) query.set('token', token);
  const previewUrl = `${basePreview}/editor.html?${query.toString()}`;
  const state = server.getRoomState(roomId, false);

  const readyPayload = {
    ok: true,
    value: {
      roomId,
      file: sourcePath,
      host: addr.host,
      port: addr.port,
      httpUrl: addr.httpUrl,
      wsUrl: addr.wsUrl,
      previewUrl,
      persist: persistSource || Boolean(persistDir),
      tokenProtected: Boolean(token),
      state,
    },
  };
  process.stdout.write(formatJson(readyPayload, usePretty));
  process.stderr.write(`LiveRoom 已启动：room=${roomId} ws=${addr.wsUrl} 预览=${previewUrl}（按 Ctrl+C 优雅落盘退出）\n`);

  let lastSavedRevision = state?.revision ?? 0;
  let periodicTimer: ReturnType<typeof setInterval> | null = null;
  const flushToSourceIfDirty = async () => {
    if (!persistSource) return;
    const current = server.getRoomState(roomId, false);
    if (!current || current.revision <= lastSavedRevision) return;
    const exported = await server.exportRoomSnapshot(roomId, sourcePath);
    lastSavedRevision = exported.revision;
  };

  if (persistSource && persistIntervalMs > 0) {
    periodicTimer = setInterval(() => {
      void flushToSourceIfDirty().catch((error) => {
        process.stderr.write(`定时落盘失败：${error instanceof Error ? error.message : String(error)}\n`);
      });
    }, persistIntervalMs);
    periodicTimer.unref();
  }

  await new Promise<void>((resolveStop) => {
    let shuttingDown = false;
    const shutdown = (signal: NodeJS.Signals) => {
      if (shuttingDown) return;
      shuttingDown = true;
      if (periodicTimer) {
        clearInterval(periodicTimer);
        periodicTimer = null;
      }
      process.off('SIGINT', onSigInt);
      process.off('SIGTERM', onSigTerm);
      process.stderr.write(`收到 ${signal}，正在落盘并关闭 LiveRoom...\n`);
      void (async () => {
        try {
          await flushToSourceIfDirty();
        } catch (error) {
          process.stderr.write(`退出落盘失败：${error instanceof Error ? error.message : String(error)}\n`);
        }
        await server.close();
        resolveStop();
      })();
    };
    const onSigInt = () => shutdown('SIGINT');
    const onSigTerm = () => shutdown('SIGTERM');
    process.once('SIGINT', onSigInt);
    process.once('SIGTERM', onSigTerm);
  });

  return { exitCode: 0 };
}

/* ── 8. live ─────────────────────────────────────────────────────────── */

async function closePeerCleanly(peer: {
  onClose: (cb: () => void) => () => void;
  close: () => Promise<void>;
  isOpen: boolean;
}): Promise<void> {
  if (!peer.isOpen) {
    await peer.close();
    return;
  }
  await new Promise<void>((resolveWait) => {
    const timer = setTimeout(() => {
      off();
      resolveWait();
    }, 150);
    timer.unref();
    const off = peer.onClose(() => {
      clearTimeout(timer);
      off();
      resolveWait();
    });
    void peer.close();
  });
}

async function runLive(args: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  const parsed = parseFlags(
    args,
    new Set([
      'ws',
      'room',
      'token',
      'name',
      'peer',
      'summary',
      'max-chars',
      'status',
      'slide',
      'element',
      'step',
      'commands',
      'recipe',
      'plan',
      'id',
      'image',
      'icon',
      'svg',
      'text',
      'paragraphs',
      'color',
      'stroke',
      'stroke-width',
      'fit',
      'auto-fit-mode',
      'paragraph',
      'cell',
      'author',
      'reply',
      'file',
    ]),
    new Set(['pins-only', 'auto-fit', 'no-preserve-style', 'reopen', 'pretty']),
  );
  const action = requirePositional(parsed.positionals, 0, 'action');
  assertPositionalCount(parsed.positionals, 1);
  const usePretty = pretty || boolFlag(parsed.flags, 'pretty');

  const wsUrl = stringFlag(parsed.flags, 'ws');
  const roomId = stringFlag(parsed.flags, 'room');
  if (!wsUrl) throw new CliUsageError('invalid-args', 'live 子命令必须提供 --ws <url>');
  if (!roomId) throw new CliUsageError('invalid-args', 'live 子命令必须提供 --room <id>');

  const token = stringFlag(parsed.flags, 'token');
  const name = stringFlag(parsed.flags, 'name') ?? 'CLI Agent';
  const peerId = stringFlag(parsed.flags, 'peer');
  const summary = stringFlag(parsed.flags, 'summary');

  const { connectLiveAgentPeer } = await import('./live/agent-peer');
  const peer = await connectLiveAgentPeer({
    serverUrl: wsUrl,
    roomId,
    name,
    ...(token ? { token } : {}),
    ...(peerId ? { peerId } : {}),
  });

  try {
    switch (action) {
      case 'status': {
        await peer.flush();
        return {
          exitCode: 0,
          stdout: formatJson(
            {
              ok: true,
              value: {
                roomId: peer.roomId,
                peerId: peer.peerId,
                docIdPrefix: peer.docIdPrefix,
                replicaSlot: peer.replicaSlot,
                revision: peer.revision,
                hasDocument: Boolean(peer.doc),
                slideCount: peer.doc?.slideOrder.length ?? 0,
                peers: peer.peers,
              },
            },
            usePretty,
          ),
        };
      }

      case 'describe': {
        const maxCharsRaw = stringFlag(parsed.flags, 'max-chars');
        const maxChars = maxCharsRaw !== undefined ? parseNonNegativeInt(maxCharsRaw, 'max-chars') : undefined;
        const description = describePresentation(peer.requireDoc(), maxChars !== undefined ? { maxChars } : {});
        return { exitCode: 0, stdout: formatJson({ ok: true, value: description }, usePretty) };
      }

      case 'comments': {
        const statusRaw = stringFlag(parsed.flags, 'status');
        if (statusRaw !== undefined && statusRaw !== 'open' && statusRaw !== 'resolved' && statusRaw !== 'all') {
          throw new CliUsageError('invalid-input', `status 必须是 open | resolved | all，收到：${statusRaw}`);
        }
        const slideRaw = stringFlag(parsed.flags, 'slide');
        const stepRaw = stringFlag(parsed.flags, 'step');
        const comments = peer.listReviewComments({
          ...(statusRaw ? { status: statusRaw } : {}),
          ...(slideRaw !== undefined ? { slideNumber: parsePositiveInt(slideRaw, 'slide') } : {}),
          ...(stringFlag(parsed.flags, 'element') !== undefined ? { elementId: stringFlag(parsed.flags, 'element') } : {}),
          ...(stepRaw !== undefined ? { animationStep: parseNonNegativeInt(stepRaw, 'step') } : {}),
          ...(boolFlag(parsed.flags, 'pins-only') ? { pinsOnly: true } : {}),
        });
        return { exitCode: 0, stdout: formatJson({ ok: true, value: { total: comments.length, comments } }, usePretty) };
      }

      case 'edit': {
        const commandsSpec = stringFlag(parsed.flags, 'commands');
        if (!commandsSpec) throw new CliUsageError('invalid-args', 'live edit 必须提供 --commands <json|@file|->');
        const payload = await readJsonSpec(commandsSpec, 'commands');
        const commands = Array.isArray(payload)
          ? (payload as Command[])
          : payload && typeof payload === 'object' && Array.isArray((payload as { commands?: unknown }).commands)
            ? (payload as { commands: Command[] }).commands
            : null;
        if (!commands || !commands.length) throw new CliUsageError('invalid-input', 'commands 必须是非空命令数组');
        const stepRaw = stringFlag(parsed.flags, 'step');
        const executed = peer.exec(commands, {
          summary: summary ?? `AI 执行了 ${commands.length} 条编辑命令`,
          ...(stepRaw !== undefined ? { animationStep: parseNonNegativeInt(stepRaw, 'step') } : {}),
        });
        return {
          exitCode: 0,
          stdout: formatJson(
            {
              ok: true,
              value: {
                roomId: peer.roomId,
                affectedSlides: executed.affectedSlides,
                affectedElements: executed.affectedElements,
                commandCount: commands.length,
              },
            },
            usePretty,
          ),
        };
      }

      case 'animate': {
        const recipeSpec = stringFlag(parsed.flags, 'recipe');
        const planSpec = stringFlag(parsed.flags, 'plan');
        if ((recipeSpec === undefined) === (planSpec === undefined)) {
          throw new CliUsageError('invalid-args', 'live animate 必须且只能提供 --recipe 或 --plan 之一');
        }
        const anim = await import('./animations/index');
        const editor = peer.requireEditor();
        if (recipeSpec !== undefined) {
          const slideRaw = stringFlag(parsed.flags, 'slide');
          if (!slideRaw) throw new CliUsageError('invalid-args', 'live animate --recipe 必须提供 --slide <n>');
          const recipe = (await readJsonSpec(recipeSpec, 'recipe')) as FlowRecipe;
          const applied = anim.applyFlowRecipe(editor, parseSlideRefString(slideRaw), recipe);
          const affectedSlides = applied.kind === 'morph-evolve' ? [applied.sourceSlideId, applied.slideId] : [applied.slideId];
          peer.broadcastAiActivity({
            summary: summary ?? `AI 编排了第 ${slideRaw} 页流程动画`,
            affectedSlides,
            affectedElements: [],
          });
          return { exitCode: 0, stdout: formatJson({ ok: true, value: { applied } }, usePretty) };
        }
        const plan = (await readJsonSpec(planSpec!, 'plan')) as AnimationPlan;
        const applied = anim.applyAnimationPlan(editor, plan);
        const affectedSlides = applied.results.flatMap((item) =>
          item.kind === 'morph-evolve' ? [item.sourceSlideId, item.slideId] : [item.slideId],
        );
        peer.broadcastAiActivity({
          summary: summary ?? `AI 应用了 ${applied.applied} 项动画编排计划`,
          affectedSlides,
          affectedElements: [],
        });
        return { exitCode: 0, stdout: formatJson({ ok: true, value: { plan: applied } }, usePretty) };
      }

      case 'replace': {
        const elementId = stringFlag(parsed.flags, 'id');
        if (!elementId) throw new CliUsageError('invalid-args', 'live replace 必须提供 --id <elementId>');
        const imageArg = stringFlag(parsed.flags, 'image');
        const iconArg = stringFlag(parsed.flags, 'icon');
        const svgArg = stringFlag(parsed.flags, 'svg');
        const textArg = stringFlag(parsed.flags, 'text');
        const paragraphsSpec = stringFlag(parsed.flags, 'paragraphs');
        const isAsset = imageArg !== undefined || iconArg !== undefined || svgArg !== undefined;
        const isText = textArg !== undefined || paragraphsSpec !== undefined;
        const count = Number(imageArg !== undefined) + Number(iconArg !== undefined) + Number(svgArg !== undefined) + Number(isText);
        if (count !== 1) {
          throw new CliUsageError('invalid-args', 'live replace 必须且只能提供 --image / --icon / --svg / --text(--paragraphs) 之一');
        }
        const assets = await import('./assets/replace-in-place');
        const editor = peer.requireEditor();
        const stepRaw = stringFlag(parsed.flags, 'step');
        const animationStep = stepRaw !== undefined ? parseNonNegativeInt(stepRaw, 'step') : undefined;
        if (isAsset) {
          const color = stringFlag(parsed.flags, 'color');
          const strokeColor = stringFlag(parsed.flags, 'stroke');
          const strokeWidthRaw = stringFlag(parsed.flags, 'stroke-width');
          const strokeWidth = strokeWidthRaw !== undefined ? parsePositiveNumber(strokeWidthRaw, 'stroke-width') : undefined;
          const fitRaw = stringFlag(parsed.flags, 'fit');
          if (fitRaw !== undefined && fitRaw !== 'contain' && fitRaw !== 'cover') {
            throw new CliUsageError('invalid-input', `fit 必须是 contain 或 cover，收到：${fitRaw}`);
          }
          const style = {
            ...(color !== undefined ? { color } : {}),
            ...(strokeColor !== undefined ? { strokeColor } : {}),
            ...(strokeWidth !== undefined ? { strokeWidth } : {}),
          };
          const source: AssetSource =
            imageArg !== undefined
              ? { kind: 'file', path: localPath(imageArg), ...style }
              : iconArg !== undefined
                ? { kind: 'icon', name: iconArg, ...style }
                : await resolveSvgFlagSource(svgArg!, style);
          const replaced = await assets.replaceAssetInPlace(editor, {
            elementId,
            source,
            ...(fitRaw ? { fit: fitRaw } : {}),
          });
          peer.broadcastAiActivity({
            summary: summary ?? `AI 原位替换了元素 ${replaced.elementId}`,
            affectedSlides: [replaced.slideId],
            affectedElements: [replaced.elementId],
            ...(animationStep !== undefined ? { animationStep } : {}),
          });
          return { exitCode: 0, stdout: formatJson({ ok: true, value: { replacement: replaced } }, usePretty) };
        }
        const paragraphRaw = stringFlag(parsed.flags, 'paragraph');
        const cellRaw = stringFlag(parsed.flags, 'cell');
        const autoFitMode = stringFlag(parsed.flags, 'auto-fit-mode');
        let autoFit: boolean | 'normal' | 'shape' | undefined;
        if (autoFitMode === 'normal' || autoFitMode === 'shape') autoFit = autoFitMode;
        else if (autoFitMode !== undefined) throw new CliUsageError('invalid-input', `auto-fit-mode 必须是 normal 或 shape`);
        else if (boolFlag(parsed.flags, 'auto-fit')) autoFit = true;
        let paragraphs: string[] | undefined;
        if (paragraphsSpec !== undefined) {
          const parsedParas = await readJsonSpec(paragraphsSpec, 'paragraphs');
          if (!Array.isArray(parsedParas)) throw new CliUsageError('invalid-input', 'paragraphs 必须是字符串数组 JSON');
          paragraphs = parsedParas.map(String);
        }
        const replaced = assets.replaceTextInPlace(editor, {
          elementId,
          ...(textArg !== undefined ? { text: textArg } : {}),
          ...(paragraphs !== undefined ? { paragraphs } : {}),
          ...(paragraphRaw !== undefined ? { paragraphIndex: parseNonNegativeInt(paragraphRaw, 'paragraph') } : {}),
          ...(cellRaw !== undefined ? { cell: parseCellArg(cellRaw) } : {}),
          preserveStyle: !boolFlag(parsed.flags, 'no-preserve-style'),
          ...(autoFit !== undefined ? { autoFit } : {}),
        });
        peer.broadcastAiActivity({
          summary: summary ?? `AI 原位更新了文字 ${replaced.elementId}`,
          affectedSlides: [replaced.slideId],
          affectedElements: [replaced.elementId],
          ...(animationStep !== undefined ? { animationStep } : {}),
        });
        return { exitCode: 0, stdout: formatJson({ ok: true, value: { replacement: replaced } }, usePretty) };
      }

      case 'resolve-comment': {
        const slideRaw = stringFlag(parsed.flags, 'slide');
        const commentId = stringFlag(parsed.flags, 'id');
        if (!slideRaw) throw new CliUsageError('invalid-args', 'live resolve-comment 必须提供 --slide <n>');
        if (!commentId) throw new CliUsageError('invalid-args', 'live resolve-comment 必须提供 --id <cid>');
        const replyText = stringFlag(parsed.flags, 'reply');
        const author = stringFlag(parsed.flags, 'author') ?? name;
        const resolved = peer.resolveReviewComment(
          {
            slideNumber: parsePositiveInt(slideRaw, 'slide'),
            commentId,
            status: boolFlag(parsed.flags, 'reopen') ? 'open' : 'resolved',
            ...(replyText !== undefined ? { reply: { author, text: replyText } } : {}),
          },
          { summary: summary ?? `AI 处理了批注 ${commentId}` },
        );
        return { exitCode: 0, stdout: formatJson({ ok: true, value: resolved }, usePretty) };
      }

      case 'push': {
        const fileArg = stringFlag(parsed.flags, 'file');
        if (!fileArg) throw new CliUsageError('invalid-args', 'live push 必须提供 --file <path>');
        const { path: resolvedPath, bytes } = await readLocalBytes(fileArg);
        await peer.pushSnapshot(bytes, summary ?? `AI 推送了新文稿 ${basename(resolvedPath)}`);
        return {
          exitCode: 0,
          stdout: formatJson(
            {
              ok: true,
              value: { roomId: peer.roomId, path: resolvedPath, bytes: bytes.byteLength, revision: peer.revision },
            },
            usePretty,
          ),
        };
      }

      default:
        throw new CliUsageError(
          'invalid-args',
          `未知 live 动作：${action}（支持：status | describe | comments | edit | animate | replace | resolve-comment | push）`,
        );
    }
  } finally {
    await closePeerCleanly(peer);
  }
}

export async function runExtendedCliSubcommand(command: string, rest: readonly string[], pretty: boolean): Promise<CliRunOutcome> {
  try {
    switch (command) {
      case 'animate':
        return await runAnimate(rest, pretty);
      case 'replace':
        return await runReplace(rest, pretty);
      case 'icons':
        return await runIcons(rest, pretty);
      case 'storyboard':
        return await runStoryboard(rest, pretty);
      case 'comments':
        return await runComments(rest, pretty);
      case 'export':
        return await runExport(rest, pretty);
      case 'serve':
        return await runServe(rest, pretty);
      case 'live':
        return await runLive(rest, pretty);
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
