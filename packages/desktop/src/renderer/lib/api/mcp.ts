/**
 * @file src/renderer/lib/api/mcp.ts
 * @description MCP 接口 - 服务器清单、重连与 OAuth 授权，以及商城 MCP 的安装与卸载
 */

import type {
  McpMarketplaceEntry,
  McpOAuthStatus,
  McpServerInfo,
} from '@persona/shared';
import {
  getBaseUrl,
  withAbsoluteLogoUrl,
  request,
  requestJson,
} from './client';

interface ListMcpsResponse {
  servers: McpServerInfo[];
}

/** GET /mcps 每条多了 logoUrl, 后端拼的 CDN 地址, 无 logo 时为 undefined */
export interface McpMarketplaceItem extends McpMarketplaceEntry {
  logoUrl?: string;
}

interface ListMarketplaceMcpsResponse {
  mcps: McpMarketplaceItem[];
}

/** install 端点的返回，多了连接状态 */
interface InstallMcpResponse {
  success: boolean;
  name: string;
  status: string;
  error?: string;
}

/**
 * 获取已连接的 MCP 服务器列表。
 * 图标地址经相对路径补全，已装商品走本机服务，断网也能显示。
 * @returns MCP 服务器数组
 */
export async function listMcpServers(): Promise<McpServerInfo[]> {
  const baseUrl = await getBaseUrl();
  const data = await requestJson<ListMcpsResponse>('/api/mcp', {
    fallback: 'Failed to list MCP servers',
  });
  return data.servers.map((server) => withAbsoluteLogoUrl(server, baseUrl));
}

/**
 * 重连一个连接失败的 MCP 服务器。
 * 服务端对同名服务的并发重连做了互斥，重复调用复用同一次连接。
 * @param name - MCP 服务器名称
 */
export async function reconnectMcp(name: string): Promise<void> {
  await request(`/api/mcp/${encodeURIComponent(name)}/reconnect`, {
    method: 'POST',
    fallback: 'Failed to reconnect',
  });
}

/**
 * 启动指定 MCP 服务器的 OAuth 授权流程。
 * 返回授权 URL，前端应使用 shell.openExternal 打开浏览器。
 * @param name - MCP 服务器名称
 * @returns 包含授权 URL 的对象
 */
export async function startMcpOAuth(
  name: string
): Promise<{ authorizationUrl: string }> {
  return requestJson<{ authorizationUrl: string }>(
    `/api/mcp/${encodeURIComponent(name)}/oauth/authorize`,
    { method: 'POST', fallback: 'Failed to start OAuth' }
  );
}

/**
 * 查询指定 MCP 服务器的 OAuth 授权状态，用于前端轮询。
 * @param name - MCP 服务器名称
 */
export async function getMcpOAuthStatus(name: string): Promise<McpOAuthStatus> {
  return requestJson<McpOAuthStatus>(
    `/api/mcp/${encodeURIComponent(name)}/oauth/status`,
    { fallback: 'Failed to get OAuth status' }
  );
}

/**
 * 拉取 MCP 商城清单。
 * @returns 商城条目数组，每条含 logoUrl
 */
export async function listMarketplaceMcps(): Promise<McpMarketplaceItem[]> {
  const data = await requestJson<ListMarketplaceMcpsResponse>(
    '/api/marketplace/mcps',
    { fallback: 'Failed to list marketplace MCPs' }
  );
  return data.mcps;
}

/**
 * 安装一个商城 MCP，一键安装无表单。
 * @param name MCP 文件夹名
 */
export async function installMarketplaceMcp(
  name: string
): Promise<InstallMcpResponse> {
  return requestJson<InstallMcpResponse>(
    `/api/marketplace/mcps/${encodeURIComponent(name)}/install`,
    { method: 'POST', fallback: 'Failed to install MCP' }
  );
}

/**
 * 卸载一个 MCP。
 * @param name MCP 文件夹名
 */
export async function uninstallMcp(name: string): Promise<void> {
  await request(`/api/marketplace/mcps/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    fallback: 'Failed to uninstall MCP',
  });
}
