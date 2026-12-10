/**
 * @fileoverview Type definitions for the MCP module, plus the plain-object guard for validating untrusted JSON.
 */

import type { JsonSchema } from '../tools/base.js';
import type { Tool } from '../tools/base.js';
import type { McpServerStatus, SupportedUI } from '@persona/shared';

export type ConnectionType = 'stdio' | 'streamable_http';

/** 判断一个来自 JSON 的值是不是普通对象，排除 null 与数组 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface McpCallToolResult {
  content?: unknown;
  isError?: boolean;
  is_error?: boolean;
}

interface McpListToolsResult {
  tools: McpToolDefinition[];
}

export interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: JsonSchema;
  input_schema?: JsonSchema;
}

export type McpClient = {
  connect: (transport: unknown) => Promise<void>;
  listTools: () => Promise<McpListToolsResult>;
  callTool: (params: {
    name: string;
    arguments?: Record<string, unknown>;
  }) => Promise<McpCallToolResult>;
  close?: () => Promise<void>;
  /** 读取 server 在 initialize 握手时声明的 instructions（server 级整体说明） */
  getInstructions?: () => string | undefined;
};

export interface McpServerConfig {
  description?: string;
  type?: string;
  command?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  disabled?: boolean;
  connect_timeout?: number;
  execute_timeout?: number;
  /** Agent App 标记：true 表示该 server 附带 Web UI，需要分配 HTTP 端口 */
  agentApp?: boolean;
  /** 支持的端，客户端筛选用；未声明时默认只支持 desktop */
  supportedUI?: SupportedUI[];
  /** 显示名：商城安装时取清单 name，手写配置可自行声明，缺省由投影回退机器键 */
  displayName?: string;
  /** 作者，商城安装时取清单 author */
  author?: string;
  /** 主页地址，商城安装时取清单 homepage */
  homepage?: string;
  /** 本地图标文件名，在安装目录内解析 */
  logoFile?: string;
  /** 远程图标网址，本地图标缺失时回退 */
  logoUrl?: string;
}

export interface McpConfigFile {
  mcpServers?: Record<string, McpServerConfig>;
}

export interface McpToolMeta {
  id: string;
  name: string;
  description: string;
}

export interface McpServerEntry {
  name: string;
  config: McpServerConfig;
  status: McpServerStatus;
  tools: McpToolMeta[];
  /** Agent App 标记，从 config 投影，方便内部逻辑直接判断 */
  agentApp?: boolean;
  /** 支持的端，从 config 投影，随 /api/mcp 透出给客户端筛选 */
  supportedUI?: SupportedUI[];
  /** 握手时服务端声明的使用文档，连接成功后写入 */
  instructions?: string;
  error?: string;
  oauthUrl?: string;
}

export interface McpConnection {
  tools: Tool[];
  disconnect: () => Promise<void>;
}
