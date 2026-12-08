/**
 * @file src/renderer/lib/api/tasks.ts
 * @description 定时任务接口 - 任务增删改查、启停与立即执行
 */

import type { TaskDraft, TaskItem } from '@persona/shared';
import { request, requestJson } from './client';

/** 单条任务接口的响应体 */
interface TaskResponse {
  task: TaskItem;
}

/** 任务接口的路径前缀，六个任务函数共用 */
function tasksPath(agentId: string, suffix = ''): string {
  return `/api/agents/${agentId}/tasks${suffix}`;
}

/**
 * 列出某个 Agent 的全部定时任务。
 * @param agentId - Agent ID
 * @returns 任务数组，编号升序，含暂停与结束的
 */
export async function listTasks(agentId: string): Promise<TaskItem[]> {
  const data = await requestJson<{ tasks: TaskItem[] }>(tasksPath(agentId), {
    fallback: 'Failed to list tasks',
  });
  return data.tasks;
}

/**
 * 新建一个定时任务。
 * @param agentId - Agent ID
 * @param draft - 任务内容
 * @returns 建好的任务
 */
export async function createTask(
  agentId: string,
  draft: TaskDraft
): Promise<TaskItem> {
  const data = await requestJson<TaskResponse>(tasksPath(agentId), {
    method: 'POST',
    body: draft,
    fallback: 'Failed to create task',
  });
  return data.task;
}

/**
 * 修改一个定时任务的内容与排程。
 * @param agentId - Agent ID
 * @param id - 任务编号
 * @param draft - 任务内容
 * @returns 改后的任务
 */
export async function updateTask(
  agentId: string,
  id: number,
  draft: TaskDraft
): Promise<TaskItem> {
  const data = await requestJson<TaskResponse>(tasksPath(agentId, `/${id}`), {
    method: 'PUT',
    body: draft,
    fallback: 'Failed to update task',
  });
  return data.task;
}

/**
 * 打开或者关掉一个定时任务。
 * @param agentId - Agent ID
 * @param id - 任务编号
 * @param enabled - true 打开，false 关掉
 * @returns 改后的任务
 */
export async function setTaskEnabled(
  agentId: string,
  id: number,
  enabled: boolean
): Promise<TaskItem> {
  const data = await requestJson<TaskResponse>(
    tasksPath(agentId, `/${id}/enabled`),
    { method: 'PUT', body: { enabled }, fallback: 'Failed to toggle task' }
  );
  return data.task;
}

/**
 * 让一个定时任务立刻执行一次，不改它自己的排程。
 * @param agentId - Agent ID
 * @param id - 任务编号
 */
export async function runTaskNow(agentId: string, id: number): Promise<void> {
  await request(tasksPath(agentId, `/${id}/run`), {
    method: 'POST',
    fallback: 'Failed to run task',
  });
}

/**
 * 删除一个定时任务。
 * @param agentId - Agent ID
 * @param id - 任务编号
 */
export async function deleteTask(agentId: string, id: number): Promise<void> {
  await request(tasksPath(agentId, `/${id}`), {
    method: 'DELETE',
    fallback: 'Failed to delete task',
  });
}
