/**
 * @fileoverview 定时任务表的读写与状态流转测试。
 *
 * Mock 策略：mock paths.js 到临时库，走真实的 SQLite 与变更表。
 * 覆盖：新建与上限、变更登记、修改的三种起点、开关、到点认领的条件更新、
 * 一轮收尾的三条规则、启动巡检的三种遗留行、随 Agent 删除。
 * 运行：`bun test ./tests/task-store.test.ts`
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  mock,
} from 'bun:test';
import * as fs from 'node:fs';
import { rmTempDir } from './temp-cleanup.js';
import * as path from 'node:path';
import * as os from 'node:os';
import type { TaskDraft, TaskItem, TaskSchedule } from '@persona/shared';

let tempDir: string;
let dbPath: string;

mock.module('../src/util/paths.js', () => ({
  getDbPath: () => dbPath,
}));

import { getDb, closeDb } from '../src/db/index.js';
import {
  createTask,
  deleteAgentTasks,
  deleteTask,
  getTask,
  listTasks,
  markFired,
  recordRun,
  setTaskEnabled,
  sweepMissedTasks,
  updateTask,
} from '../src/task/task-store.js';

/** 固定的现在，2026-12-01 14:00 */
const now = new Date(2026, 11, 1, 14, 0);
/** 同一天的八点，九点的任务还没到点 */
const morning = new Date(2026, 11, 1, 8, 0);
/** 每天九点，2027 年六月底过期 */
const DAILY: TaskSchedule = {
  kind: 'daily',
  time: '09:00',
  expiresOn: '2027-06-30',
};
/** 每天九点，今天过期，下午起就算不出下一次 */
const DAILY_EXPIRING: TaskSchedule = {
  kind: 'daily',
  time: '09:00',
  expiresOn: '2026-12-01',
};

/** 造一份草稿，会话是常驻聊天 */
function draft(schedule: TaskSchedule, name = '喝水提醒'): TaskDraft {
  return {
    name,
    prompt: '早上八点提醒我喝水',
    schedule,
    target: { kind: 'resident' },
    model: { provider: 'zhipu', model: 'glm-4.6' },
  };
}

/** 建一个任务并断言成功，返回它 */
function created(schedule: TaskSchedule, at = now, name?: string): TaskItem {
  const result = createTask('a1', draft(schedule, name), at);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('create rejected');
  return result.task;
}

/** 变更表里 tasks_updated 的行 */
function taskChanges(): Array<{ data: string }> {
  return getDb()
    .query<
      { data: string },
      []
    >("SELECT data FROM changes WHERE kind = 'tasks_updated' ORDER BY seq")
    .all();
}

describe('task store', () => {
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-test-'));
    dbPath = path.join(tempDir, 'persona.db');
  });

  afterAll(() => {
    closeDb();
    rmTempDir(tempDir);
  });

  beforeEach(() => {
    getDb().run('DELETE FROM scheduled_tasks');
    getDb().run('DELETE FROM changes');
  });

  describe('createTask', () => {
    it('新建的任务是 active，下一次是算出来的那次，JSON 列原样读回', () => {
      const task = created(DAILY);
      expect(task.agentId).toBe('a1');
      expect(task.status).toBe('active');
      expect(task.nextRunAt).toBe(new Date(2026, 11, 2, 9).getTime());
      expect(getTask(task.id)).toEqual(task);
    });

    it('算不出下一次的新任务直接结束，不留 active 却没有下一次的行', () => {
      expect(created(DAILY_EXPIRING).status).toBe('finished');
    });

    it('建到第 41 个返回 limit，上限按 Agent 算', () => {
      for (let i = 0; i < 40; i++) created(DAILY);
      expect(createTask('a1', draft(DAILY), now)).toEqual({
        ok: false,
        kind: 'limit',
      });
      expect(listTasks('a1')).toHaveLength(40);
      expect(createTask('a2', draft(DAILY), now).ok).toBe(true);
    });
  });

  it('每写一次多一行 tasks_updated，data 带该 Agent 的整份列表', () => {
    created(DAILY, now, '第一个');
    created(DAILY, now, '第二个');
    createTask('a2', draft(DAILY, '别的 Agent'), now);
    const rows = taskChanges();
    expect(rows).toHaveLength(3);
    const last = JSON.parse(rows[2].data) as {
      agentId: string;
      tasks: TaskItem[];
    };
    expect(last.agentId).toBe('a2');
    expect(last.tasks.map((t) => t.name)).toEqual(['别的 Agent']);
    const second = JSON.parse(rows[1].data) as { tasks: TaskItem[] };
    expect(second.tasks.map((t) => t.name)).toEqual(['第一个', '第二个']);
  });

  describe('updateTask', () => {
    it('暂停的改到未来仍是暂停，内容换成新的', () => {
      const task = created(DAILY);
      setTaskEnabled(task.id, false, now);
      const updated = updateTask(task.id, draft(DAILY, '改了名字'), now);
      expect(updated?.status).toBe('paused');
      expect(updated?.nextRunAt).toBeNull();
      expect(updated?.name).toBe('改了名字');
    });

    it('结束的改到未来变 active', () => {
      const task = created(DAILY_EXPIRING);
      expect(task.status).toBe('finished');
      const updated = updateTask(task.id, draft(DAILY), now);
      expect(updated?.status).toBe('active');
      expect(updated?.nextRunAt).toBe(new Date(2026, 11, 2, 9).getTime());
    });

    it('active 的改到过期变 finished', () => {
      const task = created(DAILY);
      const updated = updateTask(task.id, draft(DAILY_EXPIRING), now);
      expect(updated?.status).toBe('finished');
      expect(updated?.nextRunAt).toBeNull();
    });

    it('任务不存在返回 null，不登记变更', () => {
      expect(updateTask(999, draft(DAILY), now)).toBeNull();
      expect(taskChanges()).toHaveLength(0);
    });
  });

  describe('setTaskEnabled', () => {
    it('关掉是暂停，不带下一次', () => {
      const task = created(DAILY);
      const disabled = setTaskEnabled(task.id, false, now);
      expect(disabled?.status).toBe('paused');
      expect(disabled?.nextRunAt).toBeNull();
    });

    it('打开时从现在重算下一次', () => {
      const task = created(DAILY);
      setTaskEnabled(task.id, false, now);
      const enabled = setTaskEnabled(task.id, true, now);
      expect(enabled?.status).toBe('active');
      expect(enabled?.nextRunAt).toBe(new Date(2026, 11, 2, 9).getTime());
    });

    it('打开时算不出下一次就直接结束', () => {
      const task = created(DAILY_EXPIRING, morning);
      setTaskEnabled(task.id, false, morning);
      const enabled = setTaskEnabled(task.id, true, now);
      expect(enabled?.status).toBe('finished');
      expect(enabled?.nextRunAt).toBeNull();
    });
  });

  describe('markFired', () => {
    it('重复的任务推进到下一次', () => {
      const task = created(DAILY);
      const later = new Date(2026, 11, 2, 9, 0, 15);
      const claimed = markFired(task.id, task.nextRunAt!, later);
      expect(claimed?.status).toBe('active');
      expect(claimed?.nextRunAt).toBe(new Date(2026, 11, 3, 9).getTime());
    });

    it('一次性的任务只把下一次置空，状态留给收尾', () => {
      const task = created({ kind: 'once', date: '2026-12-03', time: '09:00' });
      const at = new Date(2026, 11, 3, 9, 0, 15);
      const claimed = markFired(task.id, task.nextRunAt!, at);
      expect(claimed?.status).toBe('active');
      expect(claimed?.nextRunAt).toBeNull();
    });

    it('旧值不对返回 null，表没变也不登记变更', () => {
      const task = created(DAILY);
      const before = taskChanges().length;
      expect(markFired(task.id, task.nextRunAt! + 1, now)).toBeNull();
      expect(getTask(task.id)).toEqual(task);
      expect(taskChanges().length).toBe(before);
    });
  });

  describe('recordRun', () => {
    const once: TaskSchedule = {
      kind: 'once',
      date: '2026-12-03',
      time: '09:00',
    };

    it('active 的一次性任务跑完变 finished', () => {
      const task = created(once);
      const claimed = markFired(task.id, task.nextRunAt!, now);
      expect(claimed?.status).toBe('active');
      expect(recordRun(task.id)?.status).toBe('finished');
    });

    it('暂停的一次性任务补做之后变 finished', () => {
      const task = created(once);
      setTaskEnabled(task.id, false, now);
      expect(recordRun(task.id)?.status).toBe('finished');
    });

    it('重复的任务跑完状态和下一次都不变，不登记变更', () => {
      const task = created(DAILY);
      const claimed = markFired(task.id, task.nextRunAt!, now)!;
      const before = taskChanges().length;
      expect(recordRun(task.id)).toBeNull();
      expect(getTask(task.id)).toEqual(claimed);
      expect(taskChanges().length).toBe(before);
    });
  });

  describe('sweepMissedTasks', () => {
    it('到点的重复任务跳到下一次，到点的一次性任务和中途崩的行置为暂停，过期的结束', () => {
      // 昨天建的任务，下一次落在昨天，应用没开着错过了
      const yesterday = new Date(2026, 10, 30, 8, 0);
      const daily = created(DAILY, yesterday);
      const once = created(
        { kind: 'once', date: '2026-11-30', time: '09:00' },
        yesterday
      );
      const expired = created(DAILY_EXPIRING, yesterday);
      // 今早认领后进程崩了，留下 active 却没有下一次的行
      const crashed = created(
        { kind: 'once', date: '2026-12-01', time: '09:00' },
        morning
      );
      markFired(
        crashed.id,
        crashed.nextRunAt!,
        new Date(2026, 11, 1, 9, 0, 15)
      );
      // 下一次在很远的外来，巡检不碰它
      const untouched = created(
        { kind: 'once', date: '2026-12-25', time: '09:00' },
        now,
        '还没到点'
      );

      expect(sweepMissedTasks(new Date(2026, 11, 2, 14, 0))).toEqual({
        skipped: 1,
        paused: 2,
        finished: 1,
      });
      expect(getTask(daily.id)).toMatchObject({
        status: 'active',
        nextRunAt: new Date(2026, 11, 3, 9).getTime(),
      });
      expect(getTask(once.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
      expect(getTask(crashed.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
      expect(getTask(expired.id)).toMatchObject({
        status: 'finished',
        nextRunAt: null,
      });
      expect(getTask(untouched.id)).toEqual(untouched);
    });
  });

  describe('delete', () => {
    it('删一个任务返回删掉的那一行，之后查不到', () => {
      const task = created(DAILY);
      expect(deleteTask(task.id)).toEqual(task);
      expect(getTask(task.id)).toBeNull();
      expect(deleteTask(task.id)).toBeNull();
    });

    it('Agent 被删时清掉它的全部任务，只登记一行变更，别的 Agent 不受影响', () => {
      created(DAILY, now, '一');
      created(DAILY, now, '二');
      createTask('a2', draft(DAILY, '别的 Agent'), now);
      const before = taskChanges().length;
      deleteAgentTasks('a1');
      expect(listTasks('a1')).toEqual([]);
      expect(listTasks('a2')).toHaveLength(1);
      expect(taskChanges().length).toBe(before + 1);
      expect(JSON.parse(taskChanges().at(-1)!.data)).toEqual({
        agentId: 'a1',
        tasks: [],
      });
    });

    it('Agent 没有任务时删它不登记变更', () => {
      deleteAgentTasks('a9');
      expect(taskChanges()).toHaveLength(0);
    });
  });
});
