import * as fs from 'node:fs';
import * as path from 'node:path';
import { Logger } from '../../util/logger.js';
import { readJsonFile, writeJsonFile } from '../../util/fs-helpers.js';
import type { OAuthStorageEntry } from './types.js';

/**
 * 按服务名索引的内存缓存。
 * 条目在首次访问时从文件读入，写入时保持同步。
 * 值为 null 表示条目已删除或本就不存在。
 */
const cache = new Map<string, OAuthStorageEntry | null>();

/** 读出整个 OAuth 令牌文件，文件不存在时返回空对象。 */
function loadAll(filePath: string): Record<string, OAuthStorageEntry> {
  return readJsonFile<Record<string, OAuthStorageEntry>>(filePath, {});
}

/** 把整份数据写回磁盘，父目录不存在时一并创建。 */
function saveAll(
  filePath: string,
  data: Record<string, OAuthStorageEntry>
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  writeJsonFile(filePath, data);
}

/**
 * 读单个服务的 OAuth 条目。
 * 缓存里有就直接返回，否则读文件。
 * 条目不存在时返回各字段都是 undefined 的空对象。
 */
export function loadEntry(filePath: string, name: string): OAuthStorageEntry {
  const cached = cache.get(name);
  if (cached !== undefined) {
    return cached ?? {};
  }
  const all = loadAll(filePath);
  const entry = all[name] ?? {};
  cache.set(name, Object.keys(entry).length > 0 ? entry : null);
  return entry;
}

function setEntry(
  filePath: string,
  name: string,
  entry: OAuthStorageEntry
): void {
  cache.set(name, entry);
  const all = loadAll(filePath);
  all[name] = entry;
  saveAll(filePath, all);
}

/**
 * 把部分字段并进一个服务的条目并写回，其余字段保持原值。
 * @param label - 写进日志说明本次写的是什么
 */
export function saveEntry(
  filePath: string,
  name: string,
  patch: Partial<OAuthStorageEntry>,
  label: string
): void {
  setEntry(filePath, name, { ...loadEntry(filePath, name), ...patch });
  Logger.log('MCP-OAuth', `Saved OAuth ${label} for '${name}'`);
}

/** 清掉一个服务在缓存和文件里的全部 OAuth 数据。 */
export function clearOAuthData(filePath: string, name: string): void {
  cache.set(name, null);
  const all = loadAll(filePath);
  delete all[name];
  saveAll(filePath, all);
  Logger.log('MCP-OAuth', `Cleared OAuth data for '${name}'`);
}
