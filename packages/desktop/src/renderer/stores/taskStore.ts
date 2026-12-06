/**
 * @file src/renderer/stores/taskStore.ts
 * @description 定时任务的列表状态，按 Agent 分组。
 * 任务会被另一端、Agent 和调度器改动，变更流带来整份列表时直接覆盖，
 * 所以要进 store，不像记忆页那样只在页面里用 useState 持有。
 */

import { create } from 'zustand';
import type { TaskItem } from '@persona/shared';
import { listTasks } from '../lib/api';
import { logger } from '../lib/logger';
import { LoadGuard } from '../lib/loadGuard';

/** 每个 Agent 一张载入次序护栏，过期响应整段丢弃 */
const guards = new Map<string, LoadGuard>();

function guardOf(agentId: string): LoadGuard {
  let guard = guards.get(agentId);
  if (!guard) {
    guard = new LoadGuard();
    guards.set(agentId, guard);
  }
  return guard;
}

interface TaskStore {
  tasksByAgent: Record<string, TaskItem[]>;
  loading: Record<string, boolean>;
  error: Record<string, string | null>;
  /** 从服务端拉一次，拉完覆盖该 Agent 的列表 */
  load: (agentId: string) => Promise<void>;
  /** 变更流带来整份列表，直接覆盖，同时在路上的旧拉取响应随之作废 */
  applyChange: (agentId: string, tasks: TaskItem[]) => void;
}

export const useTaskStore = create<TaskStore>((set) => ({
  tasksByAgent: {},
  loading: {},
  error: {},

  load: async (agentId) => {
    const ticket = guardOf(agentId).begin();
    set((s) => ({
      loading: { ...s.loading, [agentId]: true },
      error: { ...s.error, [agentId]: null },
    }));
    try {
      const tasks = await listTasks(agentId);
      if (!guardOf(agentId).isCurrent(ticket)) return;
      set((s) => ({
        tasksByAgent: { ...s.tasksByAgent, [agentId]: tasks },
        loading: { ...s.loading, [agentId]: false },
      }));
    } catch (error) {
      if (!guardOf(agentId).isCurrent(ticket)) return;
      logger.error(`[TaskStore] load failed for ${agentId}:`, error);
      set((s) => ({
        error: {
          ...s.error,
          [agentId]: error instanceof Error ? error.message : String(error),
        },
        loading: { ...s.loading, [agentId]: false },
      }));
    }
  },

  applyChange: (agentId, tasks) => {
    // 变更流比在路上的拉取响应新，让它作废
    guardOf(agentId).begin();
    set((s) => ({
      tasksByAgent: { ...s.tasksByAgent, [agentId]: tasks },
      loading: { ...s.loading, [agentId]: false },
    }));
  },
}));
