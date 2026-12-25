#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAgentMcpServer } from './server';
import { loadRuntimeConfig, runCliSubcommand } from './cli-commands';
import type { AgentMcpOptions } from './types';

function mcpConfigPath(args: readonly string[]): string | undefined {
  if (!args.length) return undefined;
  if (args.length === 2 && args[0] === '--config') return args[1];
  if (args.length === 1 && args[0].startsWith('--config=')) return args[0].slice('--config='.length);
  throw new Error('用法：web-ppt-agent [mcp] [--config <本地 JSON 文件>]');
}

function isMcpMode(args: readonly string[]): boolean {
  if (!args.length) return true;
  if (args[0] === 'mcp') return true;
  if (args[0] === '--config' || args[0].startsWith('--config=')) return true;
  return false;
}

async function runMcpServer(args: readonly string[]): Promise<void> {
  const mcpArgs = args[0] === 'mcp' ? args.slice(1) : args;
  const configPath = mcpConfigPath(mcpArgs);
  const options: AgentMcpOptions = configPath ? await loadRuntimeConfig(configPath) : {};
  const { server, manager } = createAgentMcpServer(options);
  const transport = new StdioServerTransport();
  transport.onclose = () => {
    void manager.dispose();
  };
  const close = () => {
    void transport.close().finally(() => manager.dispose());
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  await server.connect(transport);
  console.error('web-ppt-agent 已通过 stdio 就绪');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (isMcpMode(args)) {
    await runMcpServer(args);
    return;
  }
  const outcome = await runCliSubcommand(args);
  if (outcome.stdout) process.stdout.write(outcome.stdout);
  if (outcome.stderr) process.stderr.write(outcome.stderr);
  process.exitCode = outcome.exitCode;
}

function isDirectExecution(): boolean {
  const invoked = process.argv[1];
  if (!invoked) return false;
  const canonical = (target: string) => {
    try {
      return realpathSync(target);
    } catch {
      return resolve(target);
    }
  };
  return canonical(invoked) === canonical(fileURLToPath(import.meta.url));
}

// 源码测试通过 bundleNode 动态 import 打包产物时不应意外接管宿主 stdin。
if (isDirectExecution()) {
  main().catch((error) => {
    console.error(`web-ppt-agent 启动失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
