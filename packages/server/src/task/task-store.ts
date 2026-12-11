/**
 * @fileoverview 定时任务表的读写。
 *
 * - 所有写入都走 writeTasks，事务内写表并登记该 Agent 的整份列表，事务外分发变更
 * - 任务在 active、paused、finished 之间的流转只在本文件决定
 * - 任务不记执行记录也不记失败，一轮跑成什么样不写回任务行
 * - model、target、schedule 三个 JSON 文本列只整体读写，别处不碰文本形态
 */

import type { Database } from 'bun:sqlite';
import {
  MAX_TASKS_PER_AGENT,
  type ModelConfig,
  type SessionChange,
  type TaskDraft,
  type TaskItem,
  type TaskSchedule,
  type TaskStatus,
  type TaskTarget,
} from '@persona/shared';
import { getDb } from '../db/index.js';
import { insertChangeRow, emitSessionChange } from '../session/changes.js';
import { Logger } from '../util/logger.js';
import { firstRunAt } from './task-schedule.js';

interface TaskRow {
  id: number;
  agent_id: string;
  name: string;
  prompt: string;
  model: string;
  target: string;
  schedule: string;
  status: TaskStatus;
  next_run_at: number | null;
  created_at: number;
  updated_at: number;
}

interface TaskState {
  status: TaskStatus;
  nextRunAt: number | null;
}

const INSERT_TASK = `INSERT INTO scheduled_tasks
  (agent_id, status, next_run_at, name, prompt, model, target, schedule, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const UPDATE_CONTENT = `UPDATE scheduled_tasks
  SET name = ?, prompt = ?, model = ?, target = ?, schedule = ?,
      status = ?, next_run_at = ?, updated_at = ?
  WHERE id = ?`;

const UPDATE_STATE =
  'UPDATE scheduled_tasks SET status = ?, next_run_at = ?, updated_at = ? WHERE id = ?';

function toTask(row: TaskRow): TaskItem {
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    prompt: row.prompt,
    model: JSON.parse(row.model) as ModelConfig,
    target: JSON.parse(row.target) as TaskTarget,
    schedule: JSON.parse(row.schedule) as TaskSchedule,
    status: row.status,
    nextRunAt: row.next_run_at,
  };
}

function readAgentTasks(db: Database, agentId: string): TaskItem[] {
  return db
    .query<
      TaskRow,
      [string]
    >('SELECT * FROM scheduled_tasks WHERE agent_id = ? ORDER BY id')
    .all(agentId)
    .map(toTask);
}

function readTask(db: Database, id: number): TaskItem | null {
  const row = db
    .query<TaskRow, [number]>('SELECT * FROM scheduled_tasks WHERE id = ?')
    .get(id);
  return row ? toTask(row) : null;
}

function registerTasks(db: Database, agentId: string): SessionChange {
  const tasks = readAgentTasks(db, agentId);
  return insertChangeRow(db, 'tasks_updated', null, { agentId, tasks });
}

/**
 * write 在事务内写表并返回改动后的那一行，返回 null 表示这次没有改动任何行，不登记也不打日志。
 * 到点认领的条件不成立时就是这种情况。
 */
function writeTasks(
  message: string,
  write: (db: Database) => TaskItem | null
): TaskItem | null {
  const db = getDb();
  const result = db.transaction(() => {
    const task = write(db);
    return task ? { task, event: registerTasks(db, task.agentId) } : null;
  })();
  if (!result) return null;
  emitSessionChange(result.event);
  const { task } = result;
  Logger.log('TASK', message, {
    agentId: task.agentId,
    taskId: task.id,
    status: task.status,
    nextRunAt: task.nextRunAt,
  });
  return task;
}

function advance(current: TaskStatus, next: number | null): TaskState {
  if (next === null) return { status: 'finished', nextRunAt: null };
  return current === 'paused'
    ? { status: 'paused', nextRunAt: null }
    : { status: 'active', nextRunAt: next };
}

export function listTasks(agentId: string): TaskItem[] {
  return readAgentTasks(getDb(), agentId);
}

/** 全部 Agent 的任务，同步快照用。 */
export function listAllTasks(): TaskItem[] {
  return getDb()
    .query<TaskRow, []>('SELECT * FROM scheduled_tasks ORDER BY agent_id, id')
    .all()
    .map(toTask);
}

export function getTask(id: number): TaskItem | null {
  return readTask(getDb(), id);
}

export function listDueTasks(now: number): TaskItem[] {
  return getDb()
    .query<
      TaskRow,
      [number]
    >("SELECT * FROM scheduled_tasks WHERE status = 'active' AND next_run_at <= ? ORDER BY id")
    .all(now)
    .map(toTask);
}

type TaskCreateResult =
  | { ok: true; task: TaskItem }
  | { ok: false; kind: 'limit' };

/** 新建的任务一律启用，到上限拒绝 */
export function createTask(
  agentId: string,
  draft: TaskDraft,
  now: Date
): TaskCreateResult {
  const count = getDb()
    .query<
      { n: number },
      [string]
    >('SELECT COUNT(*) AS n FROM scheduled_tasks WHERE agent_id = ?')
    .get(agentId)?.n;
  if ((count ?? 0) >= MAX_TASKS_PER_AGENT) {
    Logger.log('TASK', 'Task limit reached', { agentId });
    return { ok: false, kind: 'limit' };
  }
  const ts = now.getTime();
  const state = advance('active', firstRunAt(draft.schedule, now));
  const task = writeTasks('Task created', (db) => {
    const result = db
      .query(INSERT_TASK)
      .run(
        agentId,
        state.status,
        state.nextRunAt,
        draft.name,
        draft.prompt,
        JSON.stringify(draft.model),
        JSON.stringify(draft.target),
        JSON.stringify(draft.schedule),
        ts,
        ts
      );
    return readTask(db, Number(result.lastInsertRowid));
  });
  return { ok: true, task: task! };
}

/**
 * 暂停的保持暂停，改到没有下一次就结束，已结束的任务改成未来的时间会重新启用。
 */
export function updateTask(
  id: number,
  draft: TaskDraft,
  now: Date
): TaskItem | null {
  return writeTasks('Task updated', (db) => {
    const current = readTask(db, id);
    if (!current) return null;
    const state = advance(current.status, firstRunAt(draft.schedule, now));
    db.query(UPDATE_CONTENT).run(
      draft.name,
      draft.prompt,
      JSON.stringify(draft.model),
      JSON.stringify(draft.target),
      JSON.stringify(draft.schedule),
      state.status,
      state.nextRunAt,
      now.getTime(),
      id
    );
    return readTask(db, id);
  });
}

/** 关掉是手动暂停，打开时从现在重算下一次，算不出来就直接结束 */
export function setTaskEnabled(
  id: number,
  enabled: boolean,
  now: Date
): TaskItem | null {
  return writeTasks(enabled ? 'Task enabled' : 'Task disabled', (db) => {
    const current = readTask(db, id);
    if (!current) return null;
    const state: TaskState = enabled
      ? advance('active', firstRunAt(current.schedule, now))
      : { status: 'paused', nextRunAt: null };
    db.query(UPDATE_STATE).run(
      state.status,
      state.nextRunAt,
      now.getTime(),
      id
    );
    return readTask(db, id);
  });
}

/**
 * 带旧值的条件更新保证同一个时刻只被认领一次，条件不成立返回 null，调用方据此知道这一次不归自己。
 * 重复的任务推进到下一次，算不出来就结束。
 * 一次性的任务只把下一次置空，状态留给 recordRun 收尾，中间进程崩了由启动巡检置为暂停。
 */
export function markFired(
  id: number,
  expectedNextRunAt: number,
  now: Date
): TaskItem | null {
  return writeTasks('Task claimed', (db) => {
    const current = readTask(db, id);
    if (!current) return null;
    const state: TaskState =
      current.schedule.kind === 'once'
        ? { status: 'active', nextRunAt: null }
        : advance('active', firstRunAt(current.schedule, now));
    const result = db
      .query(`${UPDATE_STATE} AND next_run_at = ? AND status = 'active'`)
      .run(state.status, state.nextRunAt, now.getTime(), id, expectedNextRunAt);
    return result.changes === 0 ? null : readTask(db, id);
  });
}

/**
 * 一轮结束的收尾。
 * 一次性任务不管进来时是 active 还是 paused，跑过一次就结束。
 * 重复的任务什么都不动，它的下一次在认领时已经推进。
 */
export function recordRun(id: number): TaskItem | null {
  return writeTasks('Task run recorded', (db) => {
    const current = readTask(db, id);
    if (
      !current ||
      current.schedule.kind !== 'once' ||
      current.status === 'finished'
    ) {
      return null;
    }
    db.query(UPDATE_STATE).run('finished', null, Date.now(), id);
    return readTask(db, id);
  });
}

export function deleteTask(id: number): TaskItem | null {
  return writeTasks('Task deleted', (db) => {
    const current = readTask(db, id);
    if (!current) return null;
    db.query('DELETE FROM scheduled_tasks WHERE id = ?').run(id);
    return current;
  });
}

/**
 * Agent 被删时调用。只有真删掉了行才登记一次变更，没有任务的 Agent 不给变更流塞空事件。
 */
export function deleteAgentTasks(agentId: string): void {
  const db = getDb();
  const { event, count } = db.transaction(() => {
    const result = db
      .query('DELETE FROM scheduled_tasks WHERE agent_id = ?')
      .run(agentId);
    const count = Number(result.changes);
    return {
      event: count > 0 ? registerTasks(db, agentId) : null,
      count,
    };
  })();
  if (!event) return;
  emitSessionChange(event);
  Logger.log('TASK', 'Tasks deleted with agent', { agentId, count });
}

/**
 * 启动时收尾上一进程留下的行。
 * - 已到点的重复任务跳到下一次，算不出来就结束
 * - 已到点的一次性任务置为暂停，用户可以在桌面端补做
 * - active 但没有下一次的行是投递中途崩了留下的，一并置为暂停
 * 返回各类处理的条数。
 */
export function sweepMissedTasks(now: Date): {
  skipped: number;
  paused: number;
  finished: number;
} {
  const counts = { skipped: 0, paused: 0, finished: 0 };
  const ts = now.getTime();
  const stale = getDb()
    .query<
      TaskRow,
      [number]
    >("SELECT * FROM scheduled_tasks WHERE status = 'active' AND (next_run_at IS NULL OR next_run_at <= ?) ORDER BY id")
    .all(ts)
    .map(toTask);
  for (const task of stale) {
    const once = task.schedule.kind === 'once';
    const state: TaskState = once
      ? { status: 'paused', nextRunAt: null }
      : advance('active', firstRunAt(task.schedule, now));
    writeTasks(
      once ? 'Startup sweep paused' : 'Startup sweep advanced',
      (db) => {
        db.query(UPDATE_STATE).run(state.status, state.nextRunAt, ts, task.id);
        return readTask(db, task.id);
      }
    );
    if (once) counts.paused++;
    else if (state.status === 'finished') counts.finished++;
    else counts.skipped++;
  }
  Logger.log('TASK', 'Startup sweep done', counts);
  return counts;
}
