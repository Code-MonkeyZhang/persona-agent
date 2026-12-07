/**
 * @file 任务 store 的状态测试
 * 变更流覆盖列表、拉取成功落地、拉取失败写 error、变更流落地后让在路上的旧响应作废
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskItem } from '@persona/shared';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/api', () => ({
  listTasks: vi.fn(),
}));

import { listTasks } from '@/lib/api';
import { useTaskStore } from '@/stores/taskStore';

/** 造一个每天八点的启用中任务 */
function task(id: number, name: string): TaskItem {
  return {
    id,
    agentId: 'a1',
    name,
    prompt: 'p',
    schedule: { kind: 'daily', time: '08:00', expiresOn: '2099-06-30' },
    target: { kind: 'resident' },
    model: { provider: 'zhipu', model: 'glm-4.6' },
    status: 'active',
    nextRunAt: 1,
  };
}

describe('taskStore', () => {
  beforeEach(() => {
    useTaskStore.setState({ tasksByAgent: {}, loading: {}, error: {} });
    vi.mocked(listTasks).mockReset();
  });

  it('applyChange 直接覆盖该 Agent 的列表，别的 Agent 不受影响', () => {
    const store = useTaskStore.getState();
    store.applyChange('a1', [task(1, '一')]);
    store.applyChange('a2', [task(2, '二')]);
    store.applyChange('a1', [task(3, '三'), task(4, '四')]);
    expect(useTaskStore.getState().tasksByAgent).toEqual({
      a1: [task(3, '三'), task(4, '四')],
      a2: [task(2, '二')],
    });
  });

  it('load 成功后列表落地，loading 回落，error 清空', async () => {
    vi.mocked(listTasks).mockResolvedValue([task(1, '一')]);
    await useTaskStore.getState().load('a1');
    const state = useTaskStore.getState();
    expect(state.tasksByAgent.a1).toEqual([task(1, '一')]);
    expect(state.loading.a1).toBe(false);
    expect(state.error.a1).toBeNull();
  });

  it('load 失败写 error，列表保持原样', async () => {
    useTaskStore.getState().applyChange('a1', [task(1, '一')]);
    vi.mocked(listTasks).mockRejectedValue(new Error('boom'));
    await useTaskStore.getState().load('a1');
    const state = useTaskStore.getState();
    expect(state.error.a1).toBe('boom');
    expect(state.tasksByAgent.a1).toEqual([task(1, '一')]);
    expect(state.loading.a1).toBe(false);
  });

  it('变更流落地后，仍在路上的旧拉取响应作废', async () => {
    let resolve: (tasks: TaskItem[]) => void = () => {};
    vi.mocked(listTasks).mockReturnValue(
      new Promise<TaskItem[]>((r) => {
        resolve = r;
      })
    );
    const pending = useTaskStore.getState().load('a1');
    useTaskStore.getState().applyChange('a1', [task(9, '新')]);
    resolve([task(1, '旧')]);
    await pending;
    expect(useTaskStore.getState().tasksByAgent.a1).toEqual([task(9, '新')]);
  });
});
