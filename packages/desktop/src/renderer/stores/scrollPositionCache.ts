/** @fileoverview 滚动位置缓存，使用 LRU 策略管理会话切换时的滚动状态 */
import type { StateSnapshot } from 'react-virtuoso';

const MAX_CACHE_SIZE = 100;
const cache = new Map<string, StateSnapshot>();

export function setScrollPosition(
  sessionId: string,
  state: StateSnapshot
): void {
  cache.delete(sessionId);
  cache.set(sessionId, state);

  if (cache.size > MAX_CACHE_SIZE) {
    const firstKey = cache.keys().next().value;
    if (firstKey) {
      cache.delete(firstKey);
    }
  }
}

export function getScrollPosition(
  sessionId: string
): StateSnapshot | undefined {
  return cache.get(sessionId);
}

export function hasScrollPosition(sessionId: string): boolean {
  return cache.has(sessionId);
}

export function deleteScrollPosition(sessionId: string): void {
  cache.delete(sessionId);
}
