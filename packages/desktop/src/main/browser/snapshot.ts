/**
 * @fileoverview 快照文本的截断与编号表，纯函数，不依赖 Electron。
 *
 * AI 快照是缩进的 YAML 式文本，可操作元素带 [ref=e12] 这样的编号，iframe 里的是 [ref=f1e3]。
 */

import { snapshotRefsOf } from '@persona/shared';

/** 快照文本的字符上限 */
export const SNAPSHOT_MAX_CHARS = 20_000;

/**
 * 按行截断快照文本，不切断一行。
 * 截断后末尾加一行说明省略了多少行，模型据此改用 read 通读。
 * @param snapshot - 引擎取回的完整快照
 * @param maxChars - 字符上限
 * @returns 交给模型的文本与是否发生了截断
 */
export function truncateSnapshot(
  snapshot: string,
  maxChars = SNAPSHOT_MAX_CHARS
): { text: string; truncated: boolean } {
  if (snapshot.length <= maxChars) return { text: snapshot, truncated: false };

  const lines = snapshot.split('\n');
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    // 每行前面还有一个换行符，开销一并算进去
    const length = line.length + (kept.length > 0 ? 1 : 0);
    if (used + length > maxChars) break;
    kept.push(line);
    used += length;
  }
  // 一行都放不下时硬切首行，模型至少看得到开头
  if (kept.length === 0) kept.push(lines[0]!.slice(0, maxChars));

  const omitted = lines.length - kept.length;
  return {
    text: `${kept.join('\n')}\n[已截断：省略了 ${omitted} 行，正文通读请用 read]`,
    truncated: true,
  };
}

/**
 * 从快照文本里提取编号表，键是编号，值是编号所在的那一行。
 * 页面跳转后编号失效，调用带来的编号不在这张表里就是失效编号。
 */
export function extractRefs(snapshot: string): Map<string, string> {
  const refs = new Map<string, string>();
  for (const line of snapshot.split('\n')) {
    for (const ref of snapshotRefsOf(line)) {
      refs.set(ref, line.trim());
    }
  }
  return refs;
}

/**
 * 一个标签最近一次快照的编号表。
 * 页面跳转后 Playwright 的编号从头数起，旧编号可能恰好落在别的元素上，
 * 所以主框架跳转时必须清空，这之后的旧编号一律按失效处理。
 */
export class RefRegistry {
  private lines: Map<string, string> = new Map();

  /** 换成最近一次快照的编号表 */
  update(snapshot: string): void {
    this.lines = extractRefs(snapshot);
  }

  /** 主框架跳转后清空 */
  clear(): void {
    this.lines.clear();
  }

  has(ref: string): boolean {
    return this.lines.has(ref);
  }

  /** 编号所在的那一行，没有这个编号时为 undefined */
  lineOf(ref: string): string | undefined {
    return this.lines.get(ref);
  }
}
