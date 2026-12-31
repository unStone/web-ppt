import { readFile } from 'node:fs/promises';
import { openAgentSession } from '@web-ppt/edit-core/agent';
import type { TableCellAddress } from '@web-ppt/edit-core';
import { disposeOpcPackage } from '@web-ppt/edit-core/opc';
import { serializeEditDoc } from '@web-ppt/edit-core/save';
import type { AnimationPlan, FlowRecipe } from './animations/recipes';
import type { AnimationLintOptions } from './animations/lint';
import type { IconCategory } from './assets/icon-library';
import type { AssetSource } from './assets/replace-in-place';
import type { TeachingDeckOutline } from './assets/storyboard';
import type { LiveAgentPeer } from './live/agent-peer';
import type { ExportFormat } from './live/export-formats';
import type { PinStatus } from './live/protocol';
import { atomicWrite, localPath } from './files';
import { onManagedSessionCleanup, onManagedSessionMutation, runInManagedSession, type AgentMcpSessionManager } from './session';
import { AgentMcpError, type AgentMcpOptions } from './types';

type JsonObject = Record<string, unknown>;
type BuiltinTemplate = 'aurora' | 'editorial' | 'midnight';

const BUILTIN_TEMPLATES = new Set<string>(['aurora', 'editorial', 'midnight']);
const ICON_CATEGORIES = new Set<string>(['flow', 'teaching', 'science', 'status', 'data', 'ui']);
const EXPORT_FORMATS = new Set<string>(['pptx', 'svg', 'png', 'standalone-html']);

export interface ExtendedToolContext {
  readonly manager: AgentMcpSessionManager;
  readonly options: AgentMcpOptions;
}

interface LiveSessionBinding {
  readonly peer: LiveAgentPeer;
  readonly wsUrl: string;
  readonly roomId: string;
  readonly autoSync: boolean;
}

interface ManagerLiveRegistry {
  readonly bindings: Map<string, LiveSessionBinding>;
}

const MANAGER_LIVE = new WeakMap<AgentMcpSessionManager, ManagerLiveRegistry>();

function ensureLiveRegistry(manager: AgentMcpSessionManager): ManagerLiveRegistry {
  let registry = MANAGER_LIVE.get(manager);
  if (registry) return registry;
  const bindings = new Map<string, LiveSessionBinding>();
  registry = { bindings };
  MANAGER_LIVE.set(manager, registry);

  onManagedSessionCleanup(manager, async (sessionId) => {
    if (sessionId === null) {
      const list = [...bindings.values()];
      bindings.clear();
      await Promise.allSettled(list.map((entry) => entry.peer.close()));
      return;
    }
    const existing = bindings.get(sessionId);
    if (!existing) return;
    bindings.delete(sessionId);
    await existing.peer.close().catch(() => undefined);
  });

  onManagedSessionMutation(manager, async (sessionId, summary) => {
    const binding = bindings.get(sessionId);
    if (!binding || !binding.autoSync || !binding.peer.isOpen) return;
    await pushSessionToLiveBinding(manager, sessionId, binding, { summary });
  });

  return registry;
}

async function pushSessionToLiveBinding(
  manager: AgentMcpSessionManager,
  sessionId: string,
  binding: LiveSessionBinding,
  meta: {
    readonly summary?: string;
    readonly affectedSlides?: readonly string[];
    readonly affectedElements?: readonly string[];
    readonly animationStep?: number;
  } = {},
): Promise<{ readonly bytes: number; readonly revision: number }> {
  const bytes = await runInManagedSession(manager, sessionId, async (session) => {
    const serialized = await serializeEditDoc(session.doc);
    if (serialized.package !== session.doc.package) disposeOpcPackage(serialized.package);
    return serialized.bytes;
  });
  await binding.peer.pushSnapshot(bytes, meta.summary);
  if (meta.summary && (meta.affectedSlides?.length || meta.affectedElements?.length)) {
    binding.peer.broadcastAiActivity({
      summary: meta.summary,
      affectedSlides: meta.affectedSlides ?? [],
      affectedElements: meta.affectedElements ?? [],
      ...(meta.animationStep !== undefined ? { animationStep: meta.animationStep } : {}),
    });
  }
  await binding.peer.flush();
  return { bytes: bytes.byteLength, revision: binding.peer.revision };
}

function sessionIdOf(args: JsonObject): string {
  if (typeof args.sessionId !== 'string' || !args.sessionId) {
    throw new AgentMcpError('invalid-input', 'sessionId 必须是非空字符串');
  }
  return args.sessionId;
}

function optionalPositiveInt(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new AgentMcpError('invalid-input', `${label} 必须是正整数`);
  }
  return value;
}

function optionalNonNegativeInt(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new AgentMcpError('invalid-input', `${label} 必须是非负整数`);
  }
  return value;
}

function optionalSlideNumbers(value: unknown, label = 'slideNumbers'): number[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new AgentMcpError('invalid-input', `${label} 必须是正整数数组`);
  return value.map((item) => {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 1) {
      throw new AgentMcpError('invalid-input', `${label} 中的页码必须是正整数`);
    }
    return item;
  });
}

function parseCellInput(value: unknown): TableCellAddress | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AgentMcpError('invalid-input', 'cell 必须是 { r, c } 对象');
  }
  const { r, c } = value as { r?: unknown; c?: unknown };
  if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || typeof c !== 'number' || !Number.isInteger(c) || c < 0) {
    throw new AgentMcpError('invalid-input', 'cell.r 与 cell.c 必须是非负整数');
  }
  return { r, c };
}

function parseAssetSourceInput(raw: unknown): AssetSource {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AgentMcpError('invalid-input', 'source 必须是对象（kind: file | icon | svg）');
  }
  const obj = raw as JsonObject;
  const color = typeof obj.color === 'string' ? obj.color : undefined;
  const strokeColor = typeof obj.strokeColor === 'string' ? obj.strokeColor : undefined;
  const strokeWidth = typeof obj.strokeWidth === 'number' ? obj.strokeWidth : undefined;
  if (obj.kind === 'file') {
    const path = localPath(obj.path);
    return {
      kind: 'file',
      path,
      ...(color !== undefined ? { color } : {}),
      ...(strokeColor !== undefined ? { strokeColor } : {}),
      ...(strokeWidth !== undefined ? { strokeWidth } : {}),
    };
  }
  if (obj.kind === 'icon') {
    if (typeof obj.name !== 'string' || !obj.name.trim()) {
      throw new AgentMcpError('invalid-input', 'source.name 必须是非空图标名或别名');
    }
    return {
      kind: 'icon',
      name: obj.name,
      ...(color !== undefined ? { color } : {}),
      ...(strokeColor !== undefined ? { strokeColor } : {}),
      ...(strokeWidth !== undefined ? { strokeWidth } : {}),
    };
  }
  if (obj.kind === 'svg') {
    if (typeof obj.svg !== 'string' || !obj.svg.trim()) {
      throw new AgentMcpError('invalid-input', 'source.svg 必须是非空 SVG 字符串');
    }
    return {
      kind: 'svg',
      svg: obj.svg,
      ...(color !== undefined ? { color } : {}),
      ...(strokeColor !== undefined ? { strokeColor } : {}),
      ...(strokeWidth !== undefined ? { strokeWidth } : {}),
    };
  }
  throw new AgentMcpError('invalid-input', `不支持的 source.kind：${String(obj.kind)}`);
}

export function extendedToolDefinitions(): JsonObject[] {
  return [
    {
      name: 'ppt_animations_read',
      description: '读取当前会话的页面切换、主动画序列与交互触发序列摘要（映射为稳定 ElementId）',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          slideNumber: { type: 'integer', minimum: 1 },
          slideId: { type: 'string' },
          slideNumbers: { type: 'array', items: { type: 'integer', minimum: 1 } },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_animate',
      description: '按 FlowRecipe（单页）或 AnimationPlan（多页）编排原生多流程动画并自动附带动画 Lint 摘要',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          slideNumber: { type: 'integer', minimum: 1 },
          slideId: { type: 'string' },
          recipe: { type: 'object' },
          plan: { type: 'object' },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_animation_lint',
      description: '运行确定性动画静态检查（孤立退场、同位重叠、连线顺序、悬空触发器、步数超限、回退预设）',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          slideNumbers: { type: 'array', items: { type: 'integer', minimum: 1 } },
          maxClickGroups: { type: 'integer', minimum: 1 },
          maxSteps: { type: 'integer', minimum: 1 },
          overlapRatio: { type: 'number', minimum: 0 },
          connectorTolerancePx: { type: 'number', minimum: 0 },
          connectors: { type: 'array', items: { type: 'object' } },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_render_step',
      description: '按动画点击步 k=0..total 渲染单页静态 SVG 或 PNG 并返回可见/隐藏/变暗元素清单',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          slideNumber: { type: 'integer', minimum: 1 },
          stepIndex: { type: 'integer', minimum: 0 },
          format: { type: 'string', enum: ['svg', 'png'] },
          scale: { type: 'number', exclusiveMinimum: 0 },
          path: { type: 'string' },
          includeNotes: { type: 'boolean' },
          showComments: { type: 'boolean' },
        },
        required: ['sessionId', 'slideNumber', 'stepIndex'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_expand_steps',
      description: '将文稿各动画点击步确定性展开为独立静帧页并原子写入新 PPTX 文件',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          path: { type: 'string' },
          slideNumbers: { type: 'array', items: { type: 'integer', minimum: 1 } },
          includeInitialStep: { type: 'boolean' },
          skipEmptyInitialStep: { type: 'boolean' },
          applyDimStyle: { type: 'boolean' },
          annotateStepNotes: { oneOf: [{ type: 'boolean' }, { type: 'string', enum: ['auto'] }] },
        },
        required: ['sessionId', 'path'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_icons',
      description: '列出或按中英文关键词与分类检索内置 36 个离线教学矢量图标',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          category: { type: 'string', enum: ['flow', 'teaching', 'science', 'status', 'data', 'ui'] },
          limit: { type: 'integer', minimum: 1 },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_replace_asset',
      description: '原位替换图片、矢量图标或自定义 SVG，保留原位置、层级与动画绑定（跨类型自动重映射）',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          elementId: { type: 'string' },
          source: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['file', 'icon', 'svg'] },
              path: { type: 'string' },
              name: { type: 'string' },
              svg: { type: 'string' },
              color: { type: 'string' },
              strokeColor: { type: 'string' },
              strokeWidth: { type: 'number' },
            },
            required: ['kind'],
          },
          fit: { type: 'string', enum: ['contain', 'cover'] },
          name: { type: 'string' },
        },
        required: ['sessionId', 'elementId', 'source'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_replace_text',
      description: '原位替换形状或表格单元格文字，保留原有样式并可选开启自适应防溢出',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          elementId: { type: 'string' },
          text: { type: 'string' },
          paragraphs: { type: 'array', items: { type: 'string' } },
          paragraphIndex: { type: 'integer', minimum: 0 },
          cell: {
            type: 'object',
            properties: { r: { type: 'integer', minimum: 0 }, c: { type: 'integer', minimum: 0 } },
            required: ['r', 'c'],
            additionalProperties: false,
          },
          preserveStyle: { type: 'boolean' },
          autoFit: { oneOf: [{ type: 'boolean' }, { type: 'string', enum: ['normal', 'shape'] }] },
        },
        required: ['sessionId', 'elementId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_storyboard',
      description: '按教学 Storyboard 大纲生成多流程教学 PPTX，默认自动写入原生流程动画并返回绑定与 Lint 摘要',
      inputSchema: {
        type: 'object',
        properties: {
          outline: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              slides: { type: 'array', minItems: 1 },
            },
            required: ['slides'],
          },
          path: { type: 'string' },
          template: { type: 'string' },
          applyAnimations: { type: 'boolean' },
          requireClean: { type: 'boolean' },
          idPrefix: { type: 'string' },
        },
        required: ['outline', 'path'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_comments_list',
      description: '列出当前会话的原生与图钉锚点批注，支持按状态、页码、元素与动画步过滤',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          slideId: { type: 'string' },
          slideNumber: { type: 'integer', minimum: 1 },
          elementId: { type: 'string' },
          animationStep: { type: 'integer', minimum: 0 },
          status: { type: 'string', enum: ['open', 'resolved', 'all'] },
          pinsOnly: { type: 'boolean' },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_comments_add',
      description: '在指定页添加锚定元素或动画步的结构化图钉批注',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          slideId: { type: 'string' },
          slideNumber: { type: 'integer', minimum: 1 },
          elementId: { type: 'string' },
          animationStep: { type: 'integer', minimum: 0 },
          status: { type: 'string', enum: ['open', 'resolved'] },
          author: { type: 'string' },
          initials: { type: 'string' },
          text: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
        },
        required: ['sessionId', 'author', 'text'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_comments_resolve',
      description: '标记批注已解决或重新打开，可选附带回复',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          slideId: { type: 'string' },
          slideNumber: { type: 'integer', minimum: 1 },
          commentId: { type: 'string' },
          status: { type: 'string', enum: ['open', 'resolved'] },
          reply: {
            type: 'object',
            properties: {
              author: { type: 'string' },
              initials: { type: 'string' },
              text: { type: 'string' },
            },
            required: ['author', 'text'],
            additionalProperties: false,
          },
        },
        required: ['sessionId', 'commentId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_export',
      description: '将当前会话导出为 pptx / svg / png / standalone-html，支持选页、按动画步展开与批注/备注选项',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          format: { type: 'string', enum: ['pptx', 'svg', 'png', 'standalone-html'] },
          path: { type: 'string' },
          slides: {
            oneOf: [
              { type: 'string', enum: ['all'] },
              { type: 'integer', minimum: 1 },
              { type: 'array', items: { type: 'integer', minimum: 1 } },
            ],
          },
          expandSteps: { type: 'boolean' },
          scale: { type: 'number', exclusiveMinimum: 0 },
          showComments: { type: 'boolean' },
          includeNotes: { type: 'boolean' },
          skipHidden: { type: 'boolean' },
          title: { type: 'string' },
          interactive: { type: 'boolean' },
        },
        required: ['sessionId', 'format', 'path'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_live_connect',
      description: '将当前打开的 MCP 会话绑定到正在运行的本机 LiveRoom，实时向在线多人推送修改',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          wsUrl: { type: 'string' },
          roomId: { type: 'string' },
          token: { type: 'string' },
          name: { type: 'string' },
          peerId: { type: 'string' },
          pushCurrent: { type: 'boolean' },
          autoSync: { type: 'boolean' },
        },
        required: ['sessionId', 'wsUrl', 'roomId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_live_status',
      description: '查看当前会话绑定的实时房间状态、在线成员与未解决批注列表',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_live_sync',
      description: '将当前 MCP 会话最新文稿推送到已绑定的 LiveRoom（并广播 ai-activity 高亮），或拉取房间最新批注状态',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          direction: { type: 'string', enum: ['push', 'pull'] },
          summary: { type: 'string' },
          affectedSlides: { type: 'array', items: { type: 'string' } },
          affectedElements: { type: 'array', items: { type: 'string' } },
          animationStep: { type: 'integer', minimum: 0 },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_live_disconnect',
      description: '断开当前会话与 LiveRoom 的实时协同连接',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
    },
  ];
}

async function handleStoryboardMcp(args: JsonObject, options: AgentMcpOptions) {
  if (!args.outline || typeof args.outline !== 'object' || Array.isArray(args.outline)) {
    throw new AgentMcpError('invalid-input', 'outline 必须是 TeachingDeckOutline 对象');
  }
  const dest = localPath(args.path);
  const templateArg = typeof args.template === 'string' && args.template.trim() ? args.template.trim() : 'editorial';
  let template: BuiltinTemplate | Uint8Array;
  if (BUILTIN_TEMPLATES.has(templateArg)) {
    template = templateArg as BuiltinTemplate;
  } else {
    const templatePath = localPath(templateArg);
    try {
      template = await readFile(templatePath);
    } catch (error) {
      throw new AgentMcpError('open-failed', `读取模板 ${templatePath} 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const idPrefix = typeof args.idPrefix === 'string' && args.idPrefix ? args.idPrefix : 'story-';
  const applyAnimations = args.applyAnimations !== false;
  const requireClean = typeof args.requireClean === 'boolean' ? args.requireClean : true;
  const { generateTeachingDeck } = await import('./assets/storyboard');
  const deck = await generateTeachingDeck(args.outline as TeachingDeckOutline, {
    template,
    idPrefix,
    measureText: options.lint?.measureText ?? options.measureText,
    fonts: options.lint?.fonts,
    requireClean,
  });

  let finalBytes = deck.bytes;
  let animationResult: unknown = null;
  let animationLint: unknown = null;
  const animationsApplied = applyAnimations && deck.animationPlan.items.length > 0;
  if (animationsApplied) {
    const { applyAnimationPlan, lintAnimations } = await import('./animations/index');
    const session = await openAgentSession(deck.bytes, { ...options, idPrefix });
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

  await atomicWrite(dest, finalBytes);
  return {
    path: dest,
    bytes: finalBytes.byteLength,
    bindings: deck.bindings,
    animationPlan: deck.animationPlan,
    animationsApplied,
    animationResult,
    lint: deck.lint,
    animationLint,
    description: deck.description,
  };
}

export async function callExtendedTool(name: string, args: JsonObject, ctx: ExtendedToolContext): Promise<unknown> {
  const { manager, options } = ctx;

  switch (name) {
    case 'ppt_icons': {
      const { listBuiltinIcons, searchBuiltinIcons } = await import('./assets/icon-library');
      const category = args.category !== undefined ? String(args.category) : undefined;
      if (category !== undefined && !ICON_CATEGORIES.has(category)) {
        throw new AgentMcpError('invalid-input', `未知图标分类：${category}`);
      }
      const limit = optionalPositiveInt(args.limit, 'limit');
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      const icons = query
        ? searchBuiltinIcons(query, { ...(category ? { category: category as IconCategory } : {}), ...(limit ? { limit } : {}) })
        : listBuiltinIcons(category as IconCategory | undefined).slice(0, limit);
      return { total: icons.length, icons };
    }

    case 'ppt_storyboard':
      return handleStoryboardMcp(args, options);

    case 'ppt_animations_read': {
      const sid = sessionIdOf(args);
      const slideNumber = optionalPositiveInt(args.slideNumber, 'slideNumber');
      const slideId = typeof args.slideId === 'string' && args.slideId ? args.slideId : undefined;
      const slideNumbers = optionalSlideNumbers(args.slideNumbers);
      const { readPresentationAnimations, readSlideAnimations } = await import('./animations/read');
      return runInManagedSession(manager, sid, async (session) => {
        if (slideId !== undefined || slideNumber !== undefined) {
          return readSlideAnimations(session.doc, slideId ?? slideNumber!);
        }
        return readPresentationAnimations(session.doc, slideNumbers);
      });
    }

    case 'ppt_animate': {
      const sid = sessionIdOf(args);
      const hasRecipe = args.recipe !== undefined;
      const hasPlan = args.plan !== undefined;
      if (hasRecipe === hasPlan) {
        throw new AgentMcpError('invalid-input', 'ppt_animate 必须且只能提供 recipe 或 plan 之一');
      }
      const slideNumber = optionalPositiveInt(args.slideNumber, 'slideNumber');
      const slideId = typeof args.slideId === 'string' && args.slideId ? args.slideId : undefined;
      const { applyAnimationPlan, applyFlowRecipe } = await import('./animations/recipes');
      const { lintAnimations } = await import('./animations/lint');
      const result = await runInManagedSession(manager, sid, async (session) => {
        if (hasRecipe) {
          const slideRef = slideId ?? slideNumber;
          if (slideRef === undefined) {
            throw new AgentMcpError('invalid-input', '应用 recipe 必须提供 slideNumber 或 slideId');
          }
          const applied = applyFlowRecipe(session.editor, slideRef, args.recipe as FlowRecipe);
          const animationLint = lintAnimations(session.doc);
          return { applied, animationLint };
        }
        const applied = applyAnimationPlan(session.editor, args.plan as AnimationPlan);
        const animationLint = lintAnimations(session.doc);
        return { plan: applied, animationLint };
      });
      const binding = MANAGER_LIVE.get(manager)?.bindings.get(sid);
      if (binding?.autoSync && binding.peer.isOpen) {
        await pushSessionToLiveBinding(manager, sid, binding, { summary: 'MCP 更新了页面流程动画' });
      }
      return result;
    }

    case 'ppt_animation_lint': {
      const sid = sessionIdOf(args);
      const slideNumbers = optionalSlideNumbers(args.slideNumbers);
      const maxClickGroups = optionalPositiveInt(args.maxClickGroups, 'maxClickGroups');
      const maxSteps = optionalPositiveInt(args.maxSteps, 'maxSteps');
      const { lintAnimations } = await import('./animations/lint');
      const lintOpts: AnimationLintOptions = {
        ...(slideNumbers ? { slideNumbers } : {}),
        ...(maxClickGroups !== undefined ? { maxClickGroups } : {}),
        ...(maxSteps !== undefined ? { maxSteps } : {}),
        ...(typeof args.overlapRatio === 'number' ? { overlapRatio: args.overlapRatio } : {}),
        ...(typeof args.connectorTolerancePx === 'number' ? { connectorTolerancePx: args.connectorTolerancePx } : {}),
        ...(Array.isArray(args.connectors) ? { connectors: args.connectors as AnimationLintOptions['connectors'] } : {}),
      };
      return runInManagedSession(manager, sid, async (session) => lintAnimations(session.doc, lintOpts));
    }

    case 'ppt_render_step': {
      const sid = sessionIdOf(args);
      const slideNumber = optionalPositiveInt(args.slideNumber, 'slideNumber');
      const stepIndex = optionalNonNegativeInt(args.stepIndex, 'stepIndex');
      if (slideNumber === undefined) throw new AgentMcpError('invalid-input', 'slideNumber 必须是正整数');
      if (stepIndex === undefined) throw new AgentMcpError('invalid-input', 'stepIndex 必须是非负整数');
      const format = args.format === undefined ? 'svg' : args.format;
      if (format !== 'svg' && format !== 'png') throw new AgentMcpError('invalid-input', 'format 必须是 svg 或 png');
      const outPath = args.path !== undefined ? localPath(args.path) : undefined;
      const measureText = options.measureText ?? options.lint?.measureText;
      if (typeof measureText !== 'function') {
        throw new AgentMcpError('node-measure-required', '分步渲染需要配置 measureText 函数');
      }
      const { renderSlideAtStep } = await import('./animations/step-render');
      return runInManagedSession(manager, sid, async (session) => {
        const rendered = await renderSlideAtStep(session.doc, slideNumber, stepIndex, {
          format,
          measureText,
          rasterize: options.rasterize,
          ...(typeof args.scale === 'number' ? { scale: args.scale } : {}),
          ...(typeof args.includeNotes === 'boolean' ? { includeNotes: args.includeNotes } : {}),
          ...(typeof args.showComments === 'boolean' ? { showComments: args.showComments } : {}),
        });
        if (outPath) {
          const bytes = format === 'svg' ? new TextEncoder().encode(rendered.data) : Buffer.from(rendered.data, 'base64');
          await atomicWrite(outPath, bytes);
          const { data: _data, ...meta } = rendered;
          return { ...meta, path: outPath, bytes: bytes.byteLength };
        }
        return rendered;
      });
    }

    case 'ppt_expand_steps': {
      const sid = sessionIdOf(args);
      const outPath = localPath(args.path);
      const slideNumbers = optionalSlideNumbers(args.slideNumbers);
      const { expandSlideAnimationSteps } = await import('./animations/step-render');
      return runInManagedSession(manager, sid, async (session) => {
        const expanded = await expandSlideAnimationSteps(session.doc, slideNumbers, {
          ...(typeof args.includeInitialStep === 'boolean' ? { includeInitialStep: args.includeInitialStep } : {}),
          ...(typeof args.skipEmptyInitialStep === 'boolean' ? { skipEmptyInitialStep: args.skipEmptyInitialStep } : {}),
          ...(typeof args.applyDimStyle === 'boolean' ? { applyDimStyle: args.applyDimStyle } : {}),
          ...(typeof args.annotateStepNotes === 'boolean' || args.annotateStepNotes === 'auto'
            ? { annotateStepNotes: args.annotateStepNotes }
            : {}),
        });
        await atomicWrite(outPath, expanded.bytes);
        return {
          path: outPath,
          bytes: expanded.bytes.byteLength,
          sourceSlideCount: expanded.sourceSlideCount,
          outputSlideCount: expanded.outputSlideCount,
          expandedSlides: expanded.expandedSlides,
        };
      });
    }

    case 'ppt_replace_asset': {
      const sid = sessionIdOf(args);
      if (typeof args.elementId !== 'string' || !args.elementId) {
        throw new AgentMcpError('invalid-input', 'elementId 必须是非空字符串');
      }
      const source = parseAssetSourceInput(args.source);
      const fit = args.fit === undefined ? undefined : args.fit === 'contain' || args.fit === 'cover' ? args.fit : null;
      if (fit === null) throw new AgentMcpError('invalid-input', 'fit 必须是 contain 或 cover');
      const { replaceAssetInPlace } = await import('./assets/replace-in-place');
      const replaced = await runInManagedSession(manager, sid, async (session) =>
        replaceAssetInPlace(session.editor, {
          elementId: args.elementId as string,
          source,
          ...(fit ? { fit } : {}),
          ...(typeof args.name === 'string' ? { name: args.name } : {}),
        }),
      );
      const binding = MANAGER_LIVE.get(manager)?.bindings.get(sid);
      if (binding?.autoSync && binding.peer.isOpen) {
        await pushSessionToLiveBinding(manager, sid, binding, {
          summary: `MCP 原位替换了元素 ${replaced.elementId}`,
          affectedSlides: [replaced.slideId],
          affectedElements: [replaced.elementId],
        });
      }
      return replaced;
    }

    case 'ppt_replace_text': {
      const sid = sessionIdOf(args);
      if (typeof args.elementId !== 'string' || !args.elementId) {
        throw new AgentMcpError('invalid-input', 'elementId 必须是非空字符串');
      }
      if (args.text === undefined && !Array.isArray(args.paragraphs)) {
        throw new AgentMcpError('invalid-input', 'ppt_replace_text 必须提供 text 或 paragraphs');
      }
      const cell = parseCellInput(args.cell);
      const paragraphIndex = optionalNonNegativeInt(args.paragraphIndex, 'paragraphIndex');
      const { replaceTextInPlace } = await import('./assets/replace-in-place');
      const replaced = await runInManagedSession(manager, sid, async (session) =>
        replaceTextInPlace(session.editor, {
          elementId: args.elementId as string,
          ...(typeof args.text === 'string' ? { text: args.text } : {}),
          ...(Array.isArray(args.paragraphs) ? { paragraphs: args.paragraphs.map(String) } : {}),
          ...(paragraphIndex !== undefined ? { paragraphIndex } : {}),
          ...(cell ? { cell } : {}),
          ...(typeof args.preserveStyle === 'boolean' ? { preserveStyle: args.preserveStyle } : {}),
          ...(typeof args.autoFit === 'boolean' || args.autoFit === 'normal' || args.autoFit === 'shape' ? { autoFit: args.autoFit } : {}),
        }),
      );
      const binding = MANAGER_LIVE.get(manager)?.bindings.get(sid);
      if (binding?.autoSync && binding.peer.isOpen) {
        await pushSessionToLiveBinding(manager, sid, binding, {
          summary: `MCP 原位替换了文字 ${replaced.elementId}`,
          affectedSlides: [replaced.slideId],
          affectedElements: [replaced.elementId],
        });
      }
      return replaced;
    }

    case 'ppt_comments_list': {
      const sid = sessionIdOf(args);
      const slideNumber = optionalPositiveInt(args.slideNumber, 'slideNumber');
      const animationStep = optionalNonNegativeInt(args.animationStep, 'animationStep');
      const { listReviewComments } = await import('./live/review-comments');
      return runInManagedSession(manager, sid, async (session) => {
        const comments = listReviewComments(session.doc, {
          ...(typeof args.slideId === 'string' ? { slideId: args.slideId } : {}),
          ...(slideNumber !== undefined ? { slideNumber } : {}),
          ...(typeof args.elementId === 'string' ? { elementId: args.elementId } : {}),
          ...(animationStep !== undefined ? { animationStep } : {}),
          ...(args.status === 'open' || args.status === 'resolved' || args.status === 'all' ? { status: args.status } : {}),
          ...(typeof args.pinsOnly === 'boolean' ? { pinsOnly: args.pinsOnly } : {}),
        });
        return { total: comments.length, comments };
      });
    }

    case 'ppt_comments_add': {
      const sid = sessionIdOf(args);
      if (typeof args.author !== 'string' || !args.author.trim()) {
        throw new AgentMcpError('invalid-input', 'author 必须是非空字符串');
      }
      if (typeof args.text !== 'string' || !args.text.trim()) {
        throw new AgentMcpError('invalid-input', 'text 必须是非空字符串');
      }
      const slideNumber = optionalPositiveInt(args.slideNumber, 'slideNumber');
      const animationStep = optionalNonNegativeInt(args.animationStep, 'animationStep');
      const { addPinComment } = await import('./live/review-comments');
      const comment = await runInManagedSession(manager, sid, async (session) =>
        addPinComment(session.editor, {
          ...(typeof args.slideId === 'string' ? { slideId: args.slideId } : {}),
          ...(slideNumber !== undefined ? { slideNumber } : {}),
          ...(typeof args.elementId === 'string' ? { elementId: args.elementId } : {}),
          ...(animationStep !== undefined ? { animationStep } : {}),
          ...(args.status === 'open' || args.status === 'resolved' ? { status: args.status as PinStatus } : {}),
          author: args.author as string,
          ...(typeof args.initials === 'string' ? { initials: args.initials } : {}),
          text: args.text as string,
          ...(typeof args.x === 'number' ? { x: args.x } : {}),
          ...(typeof args.y === 'number' ? { y: args.y } : {}),
        }),
      );
      const binding = MANAGER_LIVE.get(manager)?.bindings.get(sid);
      if (binding?.autoSync && binding.peer.isOpen) {
        await pushSessionToLiveBinding(manager, sid, binding, {
          summary: `MCP 添加了批注 ${comment.id}`,
          affectedSlides: [comment.slideId],
          affectedElements: comment.elementId ? [comment.elementId] : [],
        });
      }
      return comment;
    }

    case 'ppt_comments_resolve': {
      const sid = sessionIdOf(args);
      if (typeof args.commentId !== 'string' || !args.commentId) {
        throw new AgentMcpError('invalid-input', 'commentId 必须是非空字符串');
      }
      const slideNumber = optionalPositiveInt(args.slideNumber, 'slideNumber');
      const replyObj = args.reply && typeof args.reply === 'object' && !Array.isArray(args.reply) ? (args.reply as JsonObject) : undefined;
      if (replyObj && (typeof replyObj.author !== 'string' || !replyObj.author.trim() || typeof replyObj.text !== 'string')) {
        throw new AgentMcpError('invalid-input', 'reply 必须包含非空 author 与 text');
      }
      const { resolveReviewComment } = await import('./live/review-comments');
      const resolved = await runInManagedSession(manager, sid, async (session) =>
        resolveReviewComment(session.editor, {
          ...(typeof args.slideId === 'string' ? { slideId: args.slideId } : {}),
          ...(slideNumber !== undefined ? { slideNumber } : {}),
          commentId: args.commentId as string,
          ...(args.status === 'open' || args.status === 'resolved' ? { status: args.status as PinStatus } : {}),
          ...(replyObj
            ? {
                reply: {
                  author: replyObj.author as string,
                  ...(typeof replyObj.initials === 'string' ? { initials: replyObj.initials } : {}),
                  text: replyObj.text as string,
                },
              }
            : {}),
        }),
      );
      const binding = MANAGER_LIVE.get(manager)?.bindings.get(sid);
      if (binding?.autoSync && binding.peer.isOpen) {
        await pushSessionToLiveBinding(manager, sid, binding, {
          summary: `MCP 更新了批注状态 ${resolved.comment.id}`,
          affectedSlides: [resolved.comment.slideId],
          affectedElements: resolved.comment.elementId ? [resolved.comment.elementId] : [],
        });
      }
      return resolved;
    }

    case 'ppt_export': {
      const sid = sessionIdOf(args);
      const format = typeof args.format === 'string' ? args.format : '';
      if (!EXPORT_FORMATS.has(format)) {
        throw new AgentMcpError('invalid-input', `format 必须是 pptx | svg | png | standalone-html，收到：${format}`);
      }
      const outPath = localPath(args.path);
      const expandSteps = args.expandSteps === true;
      let slides: 'all' | number | readonly number[] | undefined;
      if (args.slides === undefined || args.slides === 'all') slides = 'all';
      else if (typeof args.slides === 'number' && Number.isInteger(args.slides) && args.slides >= 1) slides = args.slides;
      else if (Array.isArray(args.slides)) slides = optionalSlideNumbers(args.slides, 'slides');
      else throw new AgentMcpError('invalid-input', 'slides 必须是 all、正整数或正整数数组');

      return runInManagedSession(manager, sid, async (session) => {
        if (format === 'pptx' && expandSteps) {
          const { expandSlideAnimationSteps } = await import('./animations/step-render');
          const slideNums = slides === 'all' ? undefined : typeof slides === 'number' ? [slides] : [...slides!];
          const expanded = await expandSlideAnimationSteps(session.doc, slideNums);
          await atomicWrite(outPath, expanded.bytes);
          return {
            format: 'pptx',
            path: outPath,
            bytes: expanded.bytes.byteLength,
            slideCount: expanded.outputSlideCount,
            expandedSlides: expanded.expandedSlides,
          };
        }
        const { exportDeckFormats } = await import('./live/export-formats');
        const singleTarget =
          (format === 'svg' || format === 'png')
          && !expandSteps
          && outPath.toLowerCase().endsWith(`.${format}`)
          && (typeof slides === 'number' || (Array.isArray(slides) && slides.length === 1));
        const exported = await exportDeckFormats(session.doc, {
          format: format as ExportFormat,
          slides,
          expandSteps,
          measureText: options.measureText ?? options.lint?.measureText,
          rasterize: options.rasterize,
          ...(typeof args.scale === 'number' ? { scale: args.scale } : {}),
          ...(typeof args.showComments === 'boolean' ? { showComments: args.showComments } : {}),
          ...(typeof args.includeNotes === 'boolean' ? { includeNotes: args.includeNotes } : {}),
          ...(typeof args.skipHidden === 'boolean' ? { skipHidden: args.skipHidden } : {}),
          ...(typeof args.title === 'string' ? { title: args.title } : {}),
          ...(typeof args.interactive === 'boolean' ? { interactive: args.interactive } : {}),
          ...(format === 'pptx' || format === 'standalone-html' || singleTarget ? { outPath } : { outDir: outPath }),
        });
        if (exported.format === 'pptx') {
          return { format: 'pptx', path: exported.path, bytes: exported.bytes.byteLength, slideCount: exported.slideCount };
        }
        if (exported.format === 'standalone-html') {
          return {
            format: 'standalone-html',
            path: exported.path,
            bytes: exported.bytes.byteLength,
            slideCount: exported.slideCount,
            pageCount: exported.pageCount,
          };
        }
        if (exported.format === 'svg') {
          return {
            format: 'svg',
            out: outPath,
            pages: exported.pages.map((p) => ({
              slideNumber: p.slideNumber,
              slideId: p.slideId,
              ...(p.stepIndex !== undefined ? { stepIndex: p.stepIndex } : {}),
              path: p.path,
              bytes: Buffer.byteLength(p.svg, 'utf8'),
            })),
          };
        }
        return {
          format: 'png',
          out: outPath,
          pages: exported.pages.map((p) => ({
            slideNumber: p.slideNumber,
            slideId: p.slideId,
            ...(p.stepIndex !== undefined ? { stepIndex: p.stepIndex } : {}),
            path: p.path,
            bytes: p.bytes.byteLength,
          })),
        };
      });
    }

    case 'ppt_live_connect': {
      const sid = sessionIdOf(args);
      if (typeof args.wsUrl !== 'string' || !args.wsUrl.trim()) {
        throw new AgentMcpError('invalid-input', 'wsUrl 必须是非空 WebSocket 或 HTTP 地址');
      }
      if (typeof args.roomId !== 'string' || !args.roomId.trim()) {
        throw new AgentMcpError('invalid-input', 'roomId 必须是非空字符串');
      }
      // 先校验 sessionId 有效，避免建立孤立房间连接
      await runInManagedSession(manager, sid, async () => undefined);
      const registry = ensureLiveRegistry(manager);
      const previous = registry.bindings.get(sid);
      if (previous) {
        registry.bindings.delete(sid);
        await previous.peer.close().catch(() => undefined);
      }
      const { connectLiveAgentPeer } = await import('./live/agent-peer');
      const peer = await connectLiveAgentPeer({
        serverUrl: args.wsUrl.trim(),
        roomId: args.roomId.trim(),
        ...(typeof args.token === 'string' && args.token ? { token: args.token } : {}),
        ...(typeof args.name === 'string' && args.name ? { name: args.name } : { name: 'MCP Agent' }),
        ...(typeof args.peerId === 'string' && args.peerId ? { peerId: args.peerId } : {}),
      });
      const binding: LiveSessionBinding = {
        peer,
        wsUrl: args.wsUrl.trim(),
        roomId: peer.roomId,
        autoSync: args.autoSync !== false,
      };
      registry.bindings.set(sid, binding);
      let pushedBytes: number | null = null;
      if (args.pushCurrent === true || !peer.doc) {
        const pushed = await pushSessionToLiveBinding(manager, sid, binding, { summary: 'MCP 会话已同步到实时房间' });
        pushedBytes = pushed.bytes;
      }
      return {
        connected: true,
        sessionId: sid,
        roomId: peer.roomId,
        peerId: peer.peerId,
        docIdPrefix: peer.docIdPrefix,
        replicaSlot: peer.replicaSlot,
        revision: peer.revision,
        peers: peer.peers,
        autoSync: binding.autoSync,
        pushedBytes,
      };
    }

    case 'ppt_live_status': {
      const sid = sessionIdOf(args);
      await runInManagedSession(manager, sid, async () => undefined);
      const binding = MANAGER_LIVE.get(manager)?.bindings.get(sid);
      if (!binding || !binding.peer.isOpen) {
        return { connected: false, sessionId: sid };
      }
      await binding.peer.flush();
      const openComments = binding.peer.doc ? binding.peer.listOpenReviewComments() : [];
      return {
        connected: true,
        sessionId: sid,
        wsUrl: binding.wsUrl,
        roomId: binding.roomId,
        peerId: binding.peer.peerId,
        docIdPrefix: binding.peer.docIdPrefix,
        replicaSlot: binding.peer.replicaSlot,
        revision: binding.peer.revision,
        autoSync: binding.autoSync,
        peers: binding.peer.peers,
        openCommentCount: openComments.length,
        openComments,
      };
    }

    case 'ppt_live_sync': {
      const sid = sessionIdOf(args);
      const binding = MANAGER_LIVE.get(manager)?.bindings.get(sid);
      if (!binding || !binding.peer.isOpen) {
        throw new AgentMcpError('target-not-found', `会话 ${sid} 尚未连接到实时房间，请先调用 ppt_live_connect`);
      }
      const direction = args.direction === 'pull' ? 'pull' : 'push';
      if (direction === 'pull') {
        await binding.peer.flush();
        const openComments = binding.peer.doc ? binding.peer.listOpenReviewComments() : [];
        return {
          direction: 'pull',
          roomId: binding.roomId,
          revision: binding.peer.revision,
          peers: binding.peer.peers,
          openCommentCount: openComments.length,
          openComments,
        };
      }
      const pushed = await pushSessionToLiveBinding(manager, sid, binding, {
        summary: typeof args.summary === 'string' && args.summary.trim() ? args.summary.trim() : 'MCP 同步了最新文稿',
        ...(Array.isArray(args.affectedSlides) ? { affectedSlides: args.affectedSlides.map(String) } : {}),
        ...(Array.isArray(args.affectedElements) ? { affectedElements: args.affectedElements.map(String) } : {}),
        ...(typeof args.animationStep === 'number' ? { animationStep: args.animationStep } : {}),
      });
      return {
        direction: 'push',
        roomId: binding.roomId,
        bytes: pushed.bytes,
        revision: pushed.revision,
        peers: binding.peer.peers,
      };
    }

    case 'ppt_live_disconnect': {
      const sid = sessionIdOf(args);
      const registry = MANAGER_LIVE.get(manager);
      const binding = registry?.bindings.get(sid);
      if (!binding) {
        return { disconnected: true, wasConnected: false, sessionId: sid };
      }
      registry!.bindings.delete(sid);
      await binding.peer.close();
      return { disconnected: true, wasConnected: true, sessionId: sid, roomId: binding.roomId };
    }

    default:
      throw new AgentMcpError('target-not-found', `未知工具：${name}`);
  }
}
