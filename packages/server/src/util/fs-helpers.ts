/**
 * @fileoverview File system helpers.
 */

import * as fs from 'node:fs';

/**
 * 安全读取并解析 JSON 文件。
 *
 * 文件不存在、内容为空或 JSON 解析失败时返回 fallback，不抛出异常。
 *
 * @param filePath - JSON 文件路径
 * @param fallback - 读取失败时的默认返回值
 * @returns 解析后的对象，类型与 fallback 一致
 */
export function readJsonFile<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  const content = fs.readFileSync(filePath, 'utf8');
  if (!content.trim()) return fallback;
  try {
    return JSON.parse(content) as T;
  } catch {
    return fallback;
  }
}

/**
 * 先写同目录的临时文件再改名覆盖，写到一半失败时目标文件仍是旧的完整内容。
 *
 * @param filePath - 目标文件路径
 * @param content - 要写入的完整内容
 */
export function writeFileAtomic(filePath: string, content: string): void {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, content);
  fs.renameSync(tmpPath, filePath);
}

/** writeJsonFile 的可选项 */
export interface WriteJsonOptions {
  /** 先写临时文件再改名覆盖，默认直接覆盖目标文件 */
  atomic?: boolean;
  /** 末尾追加一个换行，给人直接阅读的配置文件用 */
  trailingNewline?: boolean;
}

/**
 * 把数据以两空格缩进的 JSON 写到文件。
 *
 * @param filePath - 目标文件路径
 * @param data - 任何可序列化的数据
 * @param options - 是否原子写、是否追加末尾换行
 */
export function writeJsonFile(
  filePath: string,
  data: unknown,
  options: WriteJsonOptions = {}
): void {
  const json =
    JSON.stringify(data, null, 2) + (options.trailingNewline ? '\n' : '');
  if (options.atomic) {
    writeFileAtomic(filePath, json);
    return;
  }
  fs.writeFileSync(filePath, json);
}
