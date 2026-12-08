/**
 * @file src/renderer/lib/api/tools.ts
 * @description 工具接口 - 工具注册表的读取与分配
 */

import type { ToolEntryInfo } from '@persona/shared';
import {
  getBaseUrl,
  withAbsoluteLogoUrl,
  request,
  requestJson,
} from './client';

/** GET /api/tools 的响应体 */
interface ListToolsResponse {
  tools: ToolEntryInfo[];
}

/**
 * 拉取工具注册表条目，带 agentId 时每条附分配标记并做立绘可见性过滤。
 * lang 随请求携带，服务端按它挑中英文案，图标地址补全逻辑与 MCP 服务清单一致。
 * @param agentId - 当前 Agent 的 id，工具页必带
 * @param lang - 客户端界面语言，服务端按它现挑显示文案
 */
export async function listTools(
  agentId?: string,
  lang?: string
): Promise<ToolEntryInfo[]> {
  const baseUrl = await getBaseUrl();
  const params = new URLSearchParams();
  if (agentId) params.set('agentId', agentId);
  if (lang) params.set('lang', lang);
  const query = params.size > 0 ? `?${params.toString()}` : '';
  const data = await requestJson<ListToolsResponse>(`/api/tools${query}`, {
    fallback: 'Failed to list tools',
  });
  return data.tools.map((entry) => ({
    ...entry,
    logoUrl: entry.logoUrl
      ? withAbsoluteLogoUrl({ logoUrl: entry.logoUrl }, baseUrl).logoUrl
      : undefined,
  }));
}

/**
 * 写一条工具分配记录，开关与挂载解绑共用。
 * @param agentId - Agent 的 id
 * @param entryId - 注册表条目 id
 * @param assigned - true 加条目 false 去条目
 */
export async function assignTool(
  agentId: string,
  entryId: string,
  assigned: boolean
): Promise<void> {
  await request('/api/tools/assignment', {
    method: 'POST',
    body: { agentId, entryId, assigned },
    fallback: 'Failed to assign tool',
  });
}
