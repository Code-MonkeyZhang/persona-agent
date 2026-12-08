/**
 * @file src/renderer/lib/api/memory.ts
 * @description 记忆接口 - 某个 Agent 的记忆条目增删改查
 */

import type {
  MemoryEntry,
  MemoryWriteInput,
  MemoryUpdateInput,
} from '@persona/shared';
import { request, requestJson } from './client';

/** 记忆条目列表接口的返回形态 */
interface MemoryEntriesResponse {
  entries: MemoryEntry[];
}

/** 单条记忆条目接口的返回形态 */
interface MemoryEntryResponse {
  entry: MemoryEntry;
}

/**
 * 拉取指定 agent 的全部记忆条目。
 * @param agentId - Agent ID
 * @returns 条目数组，编号升序含停用
 */
export async function listAgentMemories(
  agentId: string
): Promise<MemoryEntry[]> {
  const data = await requestJson<MemoryEntriesResponse>(
    `/api/agents/${agentId}/memory`,
    { fallback: 'Failed to list memories' }
  );
  return data.entries;
}

/**
 * 新增一条记忆条目，用户通道不查重。
 * @param agentId - Agent ID
 * @param input - 新增参数
 * @returns 创建的条目
 */
export async function createAgentMemory(
  agentId: string,
  input: MemoryWriteInput
): Promise<MemoryEntry> {
  const data = await requestJson<MemoryEntryResponse>(
    `/api/agents/${agentId}/memory`,
    { method: 'POST', body: input, fallback: 'Failed to create memory' }
  );
  return data.entry;
}

/**
 * 更新一条记忆条目。
 * @param agentId - Agent ID
 * @param uid - 条目编号
 * @param patch - 只传需要修改的字段
 * @returns 更新后的条目
 */
export async function updateAgentMemory(
  agentId: string,
  uid: number,
  patch: MemoryUpdateInput
): Promise<MemoryEntry> {
  const data = await requestJson<MemoryEntryResponse>(
    `/api/agents/${agentId}/memory/${uid}`,
    { method: 'PUT', body: patch, fallback: 'Failed to update memory' }
  );
  return data.entry;
}

/**
 * 删除一条记忆条目，遗忘当场生效。
 * @param agentId - Agent ID
 * @param uid - 条目编号
 */
export async function deleteAgentMemory(
  agentId: string,
  uid: number
): Promise<void> {
  await request(`/api/agents/${agentId}/memory/${uid}`, {
    method: 'DELETE',
    fallback: 'Failed to delete memory',
  });
}
