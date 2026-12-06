// @vitest-environment jsdom
/**
 * @file 陪伴舞台素材清单的刷新测试
 * 清单只在舞台挂载时拉取，同一 Agent 重新挂载必须重新请求，不能沿用上一次的缓存
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/api', () => ({
  listPoses: vi.fn(async () => ({ poses: [], backgroundHash: '' })),
  getPoseImageUrl: vi.fn(),
  getBackgroundImageUrl: vi.fn(),
}));

import { listPoses } from '@/lib/api';
import { usePerformanceStore } from '@/stores/performanceStore';

/** 让挂起的 Promise 链全部落地 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('陪伴舞台素材清单', () => {
  it('同一 Agent 重新挂载时重新拉取清单', async () => {
    const agentId = 'catalog-remount-agent';
    const { bindAgent } = usePerformanceStore.getState();

    bindAgent(agentId);
    await settle();
    bindAgent(agentId);
    await settle();

    expect(vi.mocked(listPoses).mock.calls.length).toBe(2);
  });
});
