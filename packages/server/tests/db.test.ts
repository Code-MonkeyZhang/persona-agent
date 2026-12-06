/**
 * @fileoverview DB 建库骨架测试。
 */

import { describe, it, expect, beforeAll, afterAll, mock } from 'bun:test';
import { Database } from 'bun:sqlite';
import * as fs from 'node:fs';
import { rmTempDir } from './temp-cleanup.js';
import * as path from 'node:path';
import * as os from 'node:os';

/** 临时测试目录 */
let tempDir: string;
/** 测试库文件路径 */
let dbPath: string;

mock.module('../src/util/paths.js', () => ({
  getDbPath: () => dbPath,
}));

import { getDb, closeDb } from '../src/db/index.js';
import { SCHEMA_VERSION } from '../src/db/schema.js';

/** 首批建库应出现的全部表 */
const EXPECTED_TABLES = [
  'agents',
  'apps',
  'attachments',
  'devices',
  'kv',
  'launcher_prefs',
  'messages',
  'read_state',
  'scheduled_tasks',
  'sessions',
];

describe('db bootstrap', () => {
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-test-'));
    dbPath = path.join(tempDir, 'persona.db');
  });

  afterAll(() => {
    closeDb();
    rmTempDir(tempDir);
  });

  /** 测试十张表全部建齐 */
  it('should create all ten tables', () => {
    const names = getDb()
      .query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
      )
      .all()
      .map((row) => row.name);
    for (const table of EXPECTED_TABLES) {
      expect(names).toContain(table);
    }
  });

  /** 测试 user_version 等于 SCHEMA_VERSION */
  it('should write SCHEMA_VERSION into user_version', () => {
    const row = getDb()
      .query<{ user_version: number }>('PRAGMA user_version')
      .get();
    expect(row?.user_version).toBe(SCHEMA_VERSION);
  });

  /** 测试 sessions 表带上未读列,新库建表与旧库迁移两条路径共用此断言 */
  it('should include has_unread column in sessions', () => {
    const cols = getDb()
      .query<{ name: string }>('PRAGMA table_info(sessions)')
      .all()
      .map((row) => row.name);
    expect(cols).toContain('has_unread');
  });

  /** 测试 journal_mode 为 wal */
  it('should enable WAL journal mode', () => {
    const row = getDb()
      .query<{ journal_mode: string }>('PRAGMA journal_mode')
      .get();
    expect(row?.journal_mode).toBe('wal');
  });

  /** 测试重复 getDb 幂等且不破坏已有数据 */
  it('should be idempotent across repeated getDb calls', () => {
    getDb().run('INSERT INTO kv (key, value) VALUES (?, ?)', 'k', 'v');

    const first = getDb();
    const second = getDb();
    expect(second).toBe(first);

    const row = getDb()
      .query<{ value: string }>('SELECT value FROM kv WHERE key = ?')
      .get('k');
    expect(row?.value).toBe('v');
  });

  /** 测试 closeDb 后重开数据仍在 */
  it('should keep data after closeDb and reopen', () => {
    getDb().run('INSERT INTO kv (key, value) VALUES (?, ?)', 'persist', '1');
    closeDb();

    const row = getDb()
      .query<{ value: string }>('SELECT value FROM kv WHERE key = ?')
      .get('persist');
    expect(row?.value).toBe('1');
  });

  /** 测试 v6 的老库打开之后 jobs 表被删掉，scheduled_tasks 建出来，版本升到 7。放在最后，它会换掉测试库 */
  it('should migrate a v6 database by dropping jobs and creating scheduled_tasks', () => {
    closeDb();
    const legacyPath = path.join(tempDir, 'legacy.db');
    const legacy = new Database(legacyPath);
    legacy.run(
      `CREATE TABLE jobs (
         id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, schedule TEXT NOT NULL,
         next_run_at INTEGER, status TEXT NOT NULL, output_session_id TEXT
       )`
    );
    legacy.run(
      'INSERT INTO jobs (id, agent_id, schedule, status) VALUES (?, ?, ?, ?)',
      'j1',
      'a1',
      '{}',
      'active'
    );
    legacy.run('PRAGMA user_version = 6');
    legacy.close();

    dbPath = legacyPath;
    const db = getDb();
    const names = db
      .query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
      )
      .all()
      .map((row) => row.name);
    expect(names).not.toContain('jobs');
    expect(names).toContain('scheduled_tasks');
    expect(
      db.query<{ user_version: number }>('PRAGMA user_version').get()
        ?.user_version
    ).toBe(7);
  });
});
