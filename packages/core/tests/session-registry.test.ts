/**
 * @fileoverview 运行中会话注册表的单元测试，含空闲等待。
 *
 * 覆盖：空闲立即返回、运行中登记等待者、unregister 按登记顺序唤醒、
 * 多个等待者醒来后只有先查 has 的那个能登记。
 * 运行：`bun test ./tests/session-registry.test.ts`
 */
import { describe, it, expect } from 'bun:test';
import * as registry from '../src/server/services/session-registry.js';

/** 让出一次事件循环，等 Promise 回调排队 */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('session-registry', () => {
  it('空闲的会话 waitForIdle 立即返回', async () => {
    let done = false;
    await registry.waitForIdle('idle').then(() => {
      done = true;
    });
    expect(done).toBe(true);
  });

  it('运行中的会话等到 unregister 才返回', async () => {
    registry.register('s1', 'a1', new AbortController());
    let done = false;
    const waiting = registry.waitForIdle('s1').then(() => {
      done = true;
    });
    await tick();
    expect(done).toBe(false);
    registry.unregister('s1');
    await waiting;
    expect(done).toBe(true);
  });

  it('unregister 按登记顺序唤醒等待者', async () => {
    registry.register('s2', 'a1', new AbortController());
    const order: number[] = [];
    const waiters = [1, 2, 3].map((n) =>
      registry.waitForIdle('s2').then(() => order.push(n))
    );
    await tick();
    registry.unregister('s2');
    await Promise.all(waiters);
    expect(order).toEqual([1, 2, 3]);
  });

  it('多个等待者同时醒来，只有先查 has 的那个能登记', async () => {
    registry.register('s3', 'a1', new AbortController());
    const acquired: string[] = [];
    const contenders = ['x', 'y', 'z'].map((id) =>
      registry.waitForIdle('s3').then(() => {
        if (registry.has('s3')) return;
        registry.register('s3', id, new AbortController());
        acquired.push(id);
      })
    );
    await tick();
    registry.unregister('s3');
    await Promise.all(contenders);
    expect(acquired).toEqual(['x']);
    expect(registry.list()).toEqual([{ sessionId: 's3', agentId: 'x' }]);
    registry.unregister('s3');
  });
});
