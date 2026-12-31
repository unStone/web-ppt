import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { listAgentTools } from '@web-ppt/edit-core/agent';
import type { AgentRenderInput, AgentToolName } from '@web-ppt/edit-core/agent';
import type { PresentationDescription } from '@web-ppt/edit-core/describe';
import type { TemplateFillOutline } from '@web-ppt/edit-core/fill';
import type { LayoutCheck } from '@web-ppt/edit-core/lint';
import { atomicWrite, localPath } from './files';
import { AgentMcpSessionManager, notifyManagedSessionMutation } from './session';
import { AgentMcpError } from './types';
import type { AgentMcpOptions } from './types';

type JsonObject = Record<string, unknown>;
type BuiltinTemplate = 'aurora' | 'editorial' | 'midnight';

const BUILTIN_TEMPLATES = new Set<string>(['aurora', 'editorial', 'midnight']);
const FILL_DEFAULT_CHECKS: readonly LayoutCheck[] = [
  'text-overflow',
  'element-overlap',
  'off-canvas',
  'low-contrast',
  'placeholder-prompt-left',
  'image-distorted',
];

function summarizeDescription(description: PresentationDescription) {
  const hiddenSlides: number[] = [];
  const elementKinds: Record<string, number> = { shape: 0, image: 0, table: 0, group: 0, unsupported: 0 };
  const layouts = new Map<string, string>();
  const masters = new Map<string, string>();
  const sections = new Map<string, string>();
  let notesSlides = 0;
  for (const slide of description.slides) {
    if (slide.hidden) hiddenSlides.push(slide.number);
    if (slide.notes.trim()) notesSlides++;
    if (slide.layout) layouts.set(slide.layout.id, slide.layout.name);
    if (slide.master) masters.set(slide.master.id, slide.master.name);
    if (slide.section) sections.set(slide.section.id, slide.section.name);
    for (const element of slide.elements) elementKinds[element.kind] = (elementKinds[element.kind] ?? 0) + 1;
  }
  return {
    source: description.source,
    width: description.width,
    height: description.height,
    totalSlides: description.totalSlides,
    totalElements: description.totalElements,
    hiddenSlides,
    notesSlides,
    sections: [...sections].map(([id, name]) => ({ id, name })),
    masters: [...masters].map(([id, name]) => ({ id, name })),
    layouts: [...layouts].map(([id, name]) => ({ id, name })),
    elementKinds,
  };
}

async function runMcpFill(args: JsonObject, options: AgentMcpOptions) {
  if (typeof args.template !== 'string' || !args.template.trim()) {
    throw new AgentMcpError('invalid-input', 'template 必须是非空内置模板名或本地文件路径');
  }
  if (!args.outline || typeof args.outline !== 'object' || Array.isArray(args.outline)) {
    throw new AgentMcpError('invalid-input', 'outline 必须是 TemplateFillOutline 对象');
  }
  const dest = localPath(args.path);
  let source: Uint8Array | BuiltinTemplate;
  if (BUILTIN_TEMPLATES.has(args.template)) {
    source = args.template as BuiltinTemplate;
  } else {
    const templatePath = localPath(args.template);
    try {
      source = await readFile(templatePath);
    } catch (error) {
      throw new AgentMcpError('open-failed', `读取模板 ${templatePath} 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const { fillTemplate } = await import('@web-ppt/edit-core/fill');
  const checks = Array.isArray(args.checks)
    ? (args.checks as LayoutCheck[])
    : options.lint?.checks
      ? options.lint.checks
      : options.lint?.fonts
        ? undefined
        : FILL_DEFAULT_CHECKS;
  const filled = await fillTemplate(source, args.outline as TemplateFillOutline, {
    ...(typeof args.idPrefix === 'string' ? { idPrefix: args.idPrefix } : {}),
    ...(typeof args.repair === 'boolean' ? { repair: args.repair } : {}),
    ...(typeof args.requireClean === 'boolean' ? { requireClean: args.requireClean } : {}),
    lint: {
      ...options.lint,
      ...(checks ? { checks } : {}),
      measureText: (options.lint?.measureText ?? options.measureText)!,
    },
  });
  await atomicWrite(dest, filled.bytes);
  return {
    path: dest,
    bytes: filled.bytes.byteLength,
    bindings: filled.bindings,
    repairs: filled.repairs,
    lint: filled.lint,
    description: filled.description,
  };
}

function sessionSchema(base: JsonObject, extra: 'close' | 'save' | 'render' | 'call'): JsonObject {
  let resolved = base;
  while (typeof resolved.$ref === 'string') {
    const path = resolved.$ref.split('/');
    resolved = path.slice(1).reduce((current, key) => current[key] as JsonObject, base);
  }
  const properties: JsonObject = { ...(resolved.properties as JsonObject | undefined), sessionId: { type: 'string' } };
  if (extra === 'save' || extra === 'render') properties.path = { type: 'string' };
  const required = new Set([...((resolved.required as string[] | undefined) ?? []), 'sessionId']);
  if (extra === 'save') required.add('path');
  return {
    ...resolved,
    type: 'object',
    properties,
    required: [...required],
    ...(base.definitions ? { definitions: base.definitions } : {}),
  };
}

function toolDefinitions(): JsonObject[] {
  const tools: JsonObject[] = [
    {
      name: 'ppt_open',
      description: '打开本地 PPTX / PPT 并创建编辑会话',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_info',
      description: '读取当前会话文稿的结构、版式、母版与元素计数摘要',
      inputSchema: sessionSchema({ type: 'object', additionalProperties: false }, 'close'),
    },
  ];
  for (const tool of listAgentTools()) {
    const extra = tool.name === 'save' ? 'save' : tool.name === 'render' ? 'render' : 'call';
    tools.push({
      name: `ppt_${tool.name}`,
      description: tool.description,
      inputSchema: sessionSchema(tool.inputSchema, extra),
    });
  }
  tools.push(
    {
      name: 'ppt_fill',
      description: '按内置或本地模板与大纲生成原生可编辑 PPTX 并原子写入本地路径',
      inputSchema: {
        type: 'object',
        properties: {
          template: { type: 'string' },
          outline: {
            type: 'object',
            properties: { version: { type: 'number', const: 1 }, slides: { type: 'array', minItems: 1 } },
            required: ['version', 'slides'],
          },
          path: { type: 'string' },
          repair: { type: 'boolean' },
          requireClean: { type: 'boolean' },
          idPrefix: { type: 'string' },
          checks: { type: 'array', items: { type: 'string' } },
        },
        required: ['template', 'outline', 'path'],
        additionalProperties: false,
      },
    },
    {
      name: 'ppt_close',
      description: '关闭会话并释放文档资源',
      inputSchema: sessionSchema({ type: 'object', additionalProperties: false }, 'close'),
    },
  );
  return tools;
}

function failure(error: unknown) {
  const candidate = error as { reason?: unknown; message?: unknown; commandIndex?: unknown; elementId?: unknown; slideNumber?: unknown };
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          ok: false,
          error: {
            reason: typeof candidate?.reason === 'string' ? candidate.reason : 'tool-failed',
            message: typeof candidate?.message === 'string' ? candidate.message : String(error),
            commandIndex: typeof candidate?.commandIndex === 'number' ? candidate.commandIndex : null,
            elementId: typeof candidate?.elementId === 'string' ? candidate.elementId : null,
            slideNumber: typeof candidate?.slideNumber === 'number' ? candidate.slideNumber : null,
          },
        }),
      },
    ],
  };
}

function argumentsOf(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AgentMcpError('invalid-input', '工具参数必须是对象');
  return value as JsonObject;
}

function sessionIdOf(args: JsonObject): string {
  if (typeof args.sessionId !== 'string' || !args.sessionId) throw new AgentMcpError('invalid-input', 'sessionId 必须是非空字符串');
  return args.sessionId;
}

export function createAgentMcpServer(options: AgentMcpOptions = {}) {
  // 包名解析同时覆盖独立构建块和源码测试 bundle，避免版本随构建或手写常量漂移。
  const packageVersion: unknown = createRequire(import.meta.url)('@web-ppt/agent-mcp/package.json').version;
  if (typeof packageVersion !== 'string' || !packageVersion) {
    throw new Error(`@web-ppt/agent-mcp/package.json version 必须为非空字符串，实际：${JSON.stringify(packageVersion)}`);
  }
  const manager = new AgentMcpSessionManager(options);
  const server = new Server({ name: 'web-ppt-agent', version: packageVersion }, { capabilities: { tools: {} } });
  const tools = toolDefinitions();
  const coreAgentTools = new Set(listAgentTools().map((tool) => `ppt_${tool.name}`));
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { extendedToolDefinitions } = await import('./server-extended');
    return { tools: [...tools, ...extendedToolDefinitions()] };
  });
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const name = request.params.name;
      const args = argumentsOf(request.params.arguments ?? {});
      let value: unknown;
      if (name === 'ppt_open') value = await manager.open(args.path);
      else if (name === 'ppt_info') {
        const result = await manager.call(sessionIdOf(args), 'describe', {});
        if (!result.ok) return failure(result.error);
        value = summarizeDescription(result.value);
      } else if (name === 'ppt_fill') value = await runMcpFill(args, options);
      else if (name === 'ppt_close') value = await manager.close(sessionIdOf(args));
      else if (name === 'ppt_save') {
        const result = await manager.save(sessionIdOf(args), args.path);
        if (!result.ok) return failure(result.error);
        const { bytes: _bytes, ...saved } = result.value;
        value = saved;
      } else if (name === 'ppt_render') {
        const { sessionId, path, ...input } = args;
        const result = await manager.render(sessionIdOf(args), input as unknown as AgentRenderInput, path);
        if (!result.ok) return failure(result.error);
        value = result.value;
      } else if (coreAgentTools.has(name)) {
        const tool = name.slice(4) as AgentToolName;
        const { sessionId, ...input } = args;
        const sid = sessionIdOf(args);
        const result = await manager.call(sid, tool, input as never);
        if (!result.ok) return failure(result.error);
        value = result.value;
        if (tool === 'edit' || tool === 'undo' || tool === 'redo') {
          await notifyManagedSessionMutation(manager, sid, `MCP ${name}`);
        }
      } else {
        const { callExtendedTool } = await import('./server-extended');
        value = await callExtendedTool(name, args, { manager, options });
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, value }) }] };
    } catch (error) {
      return failure(error);
    }
  });
  return { server, manager };
}
