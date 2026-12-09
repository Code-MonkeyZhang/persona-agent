/**
 * @fileoverview 带 TTL 的内存缓存，用于 WebFetch 结果缓存。
 *
 * 默认 TTL 15 分钟，最大 100 条，满时 FIFO 淘汰最早插入的条目。
 */

export type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

const DEFAULT_CACHE_MAX_ENTRIES = 100;

/** 命中返回条目的值，过期或不存在返回 null，过期的条目顺手删掉 */
export function readCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string
): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

export function writeCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number
): void {
  if (ttlMs <= 0) return;
  if (cache.size >= DEFAULT_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}
