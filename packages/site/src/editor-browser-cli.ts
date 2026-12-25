import type { EditorSession } from '@web-ppt/editor';
import type { EditorFileActions } from './editor-file-actions';
import type { EditorAgentSnapshot, EditorWebMcpToolName } from './editor-webmcp-plugin';

export interface BrowserCliHost {
  readonly files: Pick<EditorFileActions, 'busy' | 'withDocumentTask'>;
  readonly recovery: { flush(session: EditorSession): Promise<void> };
  snapshot(): EditorAgentSnapshot | undefined;
}

export interface BrowserCliCoiStatus {
  readonly isolated: boolean;
  readonly sharedArrayBuffer: boolean;
  readonly atomics: boolean;
  readonly secureContext: boolean;
  readonly serviceWorkerSupported: boolean;
}

export interface BrowserCliCommandHelp {
  readonly method: string;
  readonly mcpTool: string | null;
  readonly summary: string;
  readonly example: string;
}

export interface BrowserCli {
  readonly version: 1;
  help(): readonly BrowserCliCommandHelp[];
  coiStatus(): BrowserCliCoiStatus;
  info(): Promise<unknown>;
  describe(input?: Record<string, unknown>): Promise<unknown>;
  element(input: Record<string, unknown>): Promise<unknown>;
  lint(input?: Record<string, unknown>): Promise<unknown>;
  a11y(input?: Record<string, unknown>): Promise<unknown>;
  edit(input: Record<string, unknown>): Promise<unknown>;
  undo(): Promise<unknown>;
  redo(): Promise<unknown>;
  render(input: Record<string, unknown>): Promise<unknown>;
  fill(input: Record<string, unknown>): Promise<unknown>;
  export(input: Record<string, unknown>): Promise<unknown>;
  save(): Promise<unknown>;
  dispose(): void;
}

export interface BrowserCliHandle {
  readonly cli: BrowserCli;
  dispose(): void;
}

declare global {
  interface Window {
    webPptCli?: BrowserCli;
  }
}

const COMMAND_HELP: readonly BrowserCliCommandHelp[] = [
  { method: 'help()', mcpTool: null, summary: '列出全部浏览器 CLI 命令与示例', example: 'webPptCli.help()' },
  { method: 'coiStatus()', mcpTool: null, summary: '读取浏览器跨源隔离（COI）与 SharedArrayBuffer 能力', example: 'webPptCli.coiStatus()' },
  { method: 'info()', mcpTool: 'ppt_info', summary: '读取当前文稿摘要、对象/字体统计及 COI 状态', example: 'await webPptCli.info()' },
  {
    method: 'describe(opts?)',
    mcpTool: 'ppt_describe',
    summary: '结构化读出全部页面与稳定元素 ID',
    example: 'await webPptCli.describe({ maxChars: 12000 })',
  },
  {
    method: 'element(input)',
    mcpTool: 'ppt_element',
    summary: '读取单元素样式或文字属性',
    example: "await webPptCli.element({ id, query: 'fill' })",
  },
  {
    method: 'lint(opts?)',
    mcpTool: 'ppt_lint',
    summary: '执行浏览器真实测字与布局检查',
    example: "await webPptCli.lint({ checks: ['text-overflow', 'off-canvas'] })",
  },
  { method: 'a11y(opts?)', mcpTool: 'ppt_a11y', summary: '执行确定性无障碍检查', example: 'await webPptCli.a11y()' },
  {
    method: 'edit(input)',
    mcpTool: 'ppt_edit',
    summary: '原子提交一条或多条编辑命令',
    example: "await webPptCli.edit({ commands: [{ type: 'SetName', id, name: '新标题' }] })",
  },
  { method: 'undo()', mcpTool: 'ppt_undo', summary: '撤销最近一次编辑事务', example: 'await webPptCli.undo()' },
  { method: 'redo()', mcpTool: 'ppt_redo', summary: '重做最近一次撤销事务', example: 'await webPptCli.redo()' },
  {
    method: 'render(input)',
    mcpTool: 'ppt_render',
    summary: '将单页渲染为原生文字 SVG 或 Base64 PNG',
    example: "await webPptCli.render({ slideNumber: 1, format: 'svg' })",
  },
  {
    method: 'fill(input)',
    mcpTool: 'ppt_fill',
    summary: '按内置模板与大纲生成原生 PPTX 并下载',
    example: "await webPptCli.fill({ template: 'editorial', outline })",
  },
  {
    method: 'export(input)',
    mcpTool: 'ppt_export',
    summary: '按页或整稿导出 SVG/PNG/JPEG/PDF/HTML/ZIP',
    example: "await webPptCli.export({ format: 'pdf' })",
  },
  { method: 'save()', mcpTool: 'ppt_save', summary: '通过产品保存流程下载当前文稿副本', example: 'await webPptCli.save()' },
];

function readCoiStatus(): BrowserCliCoiStatus {
  return {
    isolated: globalThis.crossOriginIsolated === true,
    sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
    atomics: typeof Atomics === 'object' && Atomics !== null,
    secureContext: globalThis.isSecureContext === true,
    serviceWorkerSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  };
}

function formatFailure(error: unknown) {
  const source = error as { reason?: unknown; commandIndex?: unknown; elementId?: unknown; slideNumber?: unknown };
  return {
    ok: false as const,
    error: {
      reason: typeof source?.reason === 'string' ? source.reason : 'tool-failed',
      message: error instanceof Error ? error.message : String(error),
      commandIndex: typeof source?.commandIndex === 'number' ? source.commandIndex : null,
      elementId: typeof source?.elementId === 'string' ? source.elementId : null,
      slideNumber: typeof source?.slideNumber === 'number' ? source.slideNumber : null,
    },
  };
}

/**
 * 将与 WebMCP 同构的命令集挂载到 `window.webPptCli`，仅在显式调用或 `?cli=1` 时按需加载。
 * 底层工具执行器在首次调用命令时懒加载 `./editor-webmcp-plugin`，避免改变默认首屏与 WebMCP 分块边界。
 */
export function attachBrowserCli(host: BrowserCliHost, target: Window = window): BrowserCliHandle {
  const lifetime = new AbortController();
  let disposed = false;
  let pending: Promise<void> = Promise.resolve();
  let executorPromise: Promise<ReturnType<typeof import('./editor-webmcp-plugin').createEditorAgentExecutor>> | undefined;

  const getExecutor = () => {
    executorPromise ??= import('./editor-webmcp-plugin').then(({ createEditorAgentExecutor }) =>
      createEditorAgentExecutor({
        files: host.files,
        recovery: host.recovery,
        snapshot: () => host.snapshot(),
        isClosed: () => disposed,
      }),
    );
    return executorPromise;
  };

  const invoke = (name: EditorWebMcpToolName, input: unknown): Promise<unknown> => {
    const task = pending
      .then(async () => {
        if (disposed || lifetime.signal.aborted) {
          return formatFailure({ reason: 'aborted', message: '浏览器 CLI 已释放' });
        }
        const executor = await getExecutor();
        return executor.execute(name, input, lifetime.signal);
      })
      .catch(formatFailure);
    pending = task.then(() => {});
    return task;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    lifetime.abort();
    if (target.webPptCli === cli) delete target.webPptCli;
    void executorPromise?.then((executor) => executor.dispose()).catch(() => {});
  };

  const cli: BrowserCli = {
    version: 1,
    help: () => COMMAND_HELP.map((item) => ({ ...item })),
    coiStatus: readCoiStatus,
    info: () => invoke('info', {}),
    describe: (input = {}) => invoke('describe', input),
    element: (input) => invoke('element', input),
    lint: (input = {}) => invoke('lint', input),
    a11y: (input = {}) => invoke('a11y', input),
    edit: (input) => invoke('edit', input),
    undo: () => invoke('undo', {}),
    redo: () => invoke('redo', {}),
    render: (input) => invoke('render', input),
    fill: (input) => invoke('fill', input),
    export: (input) => invoke('export', input),
    save: () => invoke('save', {}),
    dispose,
  };

  target.webPptCli = cli;
  return { cli, dispose };
}

/** 仅当 URL 查询参数包含 `cli=1` 时挂载浏览器 CLI；默认零成本、不修改 `window`。 */
export function maybeAttachBrowserCli(
  host: BrowserCliHost,
  options: { readonly location?: Pick<Location, 'search'>; readonly target?: Window } = {},
): BrowserCliHandle | null {
  const search = options.location?.search ?? (typeof location !== 'undefined' ? location.search : '');
  const params = new URLSearchParams(search);
  const flag = params.get('cli');
  if (flag !== '1' && flag !== 'true') return null;
  return attachBrowserCli(host, options.target);
}
