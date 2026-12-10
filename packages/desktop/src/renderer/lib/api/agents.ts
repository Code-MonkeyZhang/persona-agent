/**
 * @file src/renderer/lib/api/agents.ts
 * @description Agent 接口 - 增删改查、引导建角色、从商城安装角色
 */

import type {
  AgentConfig,
  AgentConfigInput,
  AgentConfigUpdate,
} from '../../types/agent';
import type {
  AgentSeedStatus,
  InitialAgentTemplate,
  LandingCommit,
  LandingCommitResult,
  LandingTemplateProfile,
  AgentMarketplaceEntry,
} from '@persona/shared';
import { requestJson } from './client';

interface ListAgentsResponse {
  agents: AgentConfig[];
}

interface AgentResponse {
  agent: AgentConfig;
}

/**
 * 获取所有 agent 列表。
 * @returns agent 数组
 */
export async function listAgents(): Promise<AgentConfig[]> {
  const data = await requestJson<ListAgentsResponse>('/api/agents', {
    fallback: 'Failed to list agents',
  });
  return data.agents;
}

/**
 * 读取初始角色记录文件，它回答引导走完没有与哪两个是初始角色。
 * 文件缺失或旧格式由 server 回默认值，向导触发判定据此跳过。
 * @returns 记录文件内容
 */
export async function getSeedStatus(): Promise<AgentSeedStatus> {
  return requestJson<AgentSeedStatus>('/api/landing/status', {
    fallback: 'Failed to get seed status',
  });
}

/**
 * 按语言读随包的两份模板档案，供引导为还没建的角色预填。
 * @param lang - 档案语言，与界面语言一致
 * @returns 固定顺序的模板名与档案
 */
export async function getLandingTemplates(
  lang: 'zh-CN' | 'en'
): Promise<
  Array<{ name: InitialAgentTemplate; profile: LandingTemplateProfile }>
> {
  const data = await requestJson<{
    templates: Array<{
      name: InitialAgentTemplate;
      profile: LandingTemplateProfile;
    }>;
  }>(`/api/landing/templates?lang=${lang}`, {
    fallback: 'Failed to get landing templates',
  });
  return data.templates;
}

/**
 * 引导提交，唯一一个往电脑上写角色的时刻。
 * server 永远回 200 加 errors 数组，部分失败不抛错，调用方按数组是否为空分支。
 * @param input - 档案语言与每个角色的模板名、编号、改过的档案字段与可选的默认模型
 * @returns 新的记录文件与失败清单
 */
export async function commitLanding(
  input: LandingCommit
): Promise<LandingCommitResult> {
  return requestJson<LandingCommitResult>('/api/landing/commit', {
    method: 'POST',
    body: input,
    fallback: 'Failed to commit landing',
  });
}

/**
 * 根据 ID 获取单个 agent 的详细信息。
 * @param id - Agent ID
 * @returns agent 对象
 */
export async function getAgent(id: string): Promise<AgentConfig> {
  const data = await requestJson<AgentResponse>(`/api/agents/${id}`, {
    fallback: 'Failed to get agent',
  });
  return data.agent;
}

/**
 * 创建一个新的 agent。
 * @param input - 创建参数
 * @returns 创建的 agent 对象
 */
export async function createAgent(
  input: AgentConfigInput
): Promise<AgentConfig> {
  const data = await requestJson<AgentResponse>('/api/agents', {
    method: 'POST',
    body: input,
    fallback: 'Failed to create agent',
  });
  return data.agent;
}

/**
 * 更新指定 agent 的配置。
 * @param id - Agent ID
 * @param input - 更新参数
 * @returns 更新后的 agent 对象
 */
export async function updateAgent(
  id: string,
  input: AgentConfigUpdate
): Promise<AgentConfig> {
  const data = await requestJson<AgentResponse>(`/api/agents/${id}`, {
    method: 'PUT',
    body: input,
    fallback: 'Failed to update agent',
  });
  return data.agent;
}

/**
 * 删除指定 agent。
 * @param id - Agent ID
 * @returns 是否删除成功
 */
export async function deleteAgent(id: string): Promise<boolean> {
  const data = await requestJson<{ success: boolean }>(`/api/agents/${id}`, {
    method: 'DELETE',
    fallback: 'Failed to delete agent',
  });
  return data.success;
}

/** GET /agents 每条多了 logoUrl 和 source, logoUrl 是后端拼的 raw URL, source 是商城来源标识 */
export interface AgentMarketplaceItem extends AgentMarketplaceEntry {
  logoUrl?: string;
  source: string;
}

interface ListMarketplaceAgentsResponse {
  agents: AgentMarketplaceItem[];
}

/**
 * 拉取 Agent 商城清单。
 * @returns 商城条目数组, 每条含 logoUrl
 */
export async function listMarketplaceAgents(): Promise<AgentMarketplaceItem[]> {
  const data = await requestJson<ListMarketplaceAgentsResponse>(
    '/api/marketplace/agents',
    { fallback: 'Failed to list marketplace agents' }
  );
  return data.agents;
}

/**
 * 从商城安装一个 Agent。
 * 后端会下载商品包、创建新 Agent、复制资产、注册 SessionManager。
 * @param name Agent 文件夹名
 * @returns 新创建的 AgentConfig, 含新 ID
 */
export async function installMarketplaceAgent(
  name: string
): Promise<AgentConfig> {
  const data = await requestJson<AgentResponse>(
    `/api/marketplace/agents/${encodeURIComponent(name)}/install`,
    { method: 'POST', fallback: 'Failed to install agent' }
  );
  return data.agent;
}
