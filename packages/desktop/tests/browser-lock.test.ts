/**
 * @file 空闲锁的纯逻辑测试，用假定时器。
 * 钉住有请求进来就锁上并重新计时，五秒没有新请求自动解开，
 * 收到运行结束与标签被关立刻解开，换去锁别的标签时先解开原来那个。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCK_IDLE_MS, IdleLock } from '../src/main/browser/turn-state';
import type { LockRelease } from '../src/main/browser/turn-state';

const released: Array<[string, LockRelease]> = [];

/** 建一把锁，解开的事件都记进 released */
function lock(): IdleLock<string> {
  return new IdleLock<string>((target, reason) =>
    released.push([target, reason])
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  released.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('IdleLock', () => {
  it('有请求进来就锁到那个标签上，没锁时为空', () => {
    const sut = lock();

    expect(sut.current).toBeNull();
    sut.touch('t1');
    expect(sut.current).toBe('t1');
  });

  it('五秒没有新请求就自动解开，带上 idle 的原因', () => {
    const sut = lock();
    sut.touch('t1');

    vi.advanceTimersByTime(LOCK_IDLE_MS - 1);
    expect(sut.current).toBe('t1');
    vi.advanceTimersByTime(1);
    expect(sut.current).toBeNull();
    expect(released).toEqual([['t1', 'idle']]);
  });

  it('五秒内又有请求就重新计时', () => {
    const sut = lock();
    sut.touch('t1');
    vi.advanceTimersByTime(4_000);
    sut.touch('t1');
    vi.advanceTimersByTime(4_000);

    expect(sut.current).toBe('t1');
    expect(released).toEqual([]);
  });

  it('运行结束时立刻解开', () => {
    const sut = lock();
    sut.touch('t1');

    sut.unlock('turn_end');
    expect(sut.current).toBeNull();
    expect(released).toEqual([['t1', 'turn_end']]);
    // 解开之后计时器不再起作用，不会再解一次
    vi.advanceTimersByTime(LOCK_IDLE_MS * 2);
    expect(released).toHaveLength(1);
  });

  it('标签被关时只解那个标签上的锁，锁在别的标签上时不动', () => {
    const sut = lock();
    sut.touch('t1');

    sut.unlock('tab_closed', 't2');
    expect(sut.current).toBe('t1');
    sut.unlock('tab_closed', 't1');
    expect(sut.current).toBeNull();
    expect(released).toEqual([['t1', 'tab_closed']]);
  });

  it('换去锁别的标签时先解开原来那个，再锁上新的', () => {
    const sut = lock();
    sut.touch('t1');
    sut.touch('t2');

    expect(sut.current).toBe('t2');
    expect(released).toEqual([['t1', 'switched']]);
    vi.advanceTimersByTime(LOCK_IDLE_MS);
    expect(released).toEqual([
      ['t1', 'switched'],
      ['t2', 'idle'],
    ]);
  });

  it('没锁的时候解开什么都不做', () => {
    const sut = lock();

    sut.unlock('disconnect');
    expect(sut.current).toBeNull();
    expect(released).toEqual([]);
  });
});
