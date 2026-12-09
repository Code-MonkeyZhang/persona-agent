import * as fs from 'node:fs';
import * as path from 'node:path';
import { Logger } from '../../util/logger.js';
import { readJsonFile, writeJsonFile } from '../../util/fs-helpers.js';
import type { OAuthStorageEntry } from './types.js';

/**
 * In-memory cache keyed by server name.
 * Entries are loaded from file on first access and kept in sync on writes.
 * A `null` value indicates the entry has been deleted.
 */
const cache = new Map<string, OAuthStorageEntry | null>();

/** Read the entire OAuth tokens file from disk. Returns empty object if missing. */
function loadAll(filePath: string): Record<string, OAuthStorageEntry> {
  return readJsonFile<Record<string, OAuthStorageEntry>>(filePath, {});
}

/** Write the entire data map to disk, creating parent directories if needed. */
function saveAll(
  filePath: string,
  data: Record<string, OAuthStorageEntry>
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  writeJsonFile(filePath, data);
}

/**
 * Get a single server's OAuth entry.
 * Returns from cache if available, otherwise reads from file.
 * Returns an empty object (all fields undefined) for non-existent entries.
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

/** Update a server's entry in both cache and file. */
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

/** Remove all OAuth data for a server from both cache and file. */
export function clearOAuthData(filePath: string, name: string): void {
  cache.set(name, null);
  const all = loadAll(filePath);
  delete all[name];
  saveAll(filePath, all);
  Logger.log('MCP-OAuth', `Cleared OAuth data for '${name}'`);
}
