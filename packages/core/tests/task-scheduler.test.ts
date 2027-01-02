/**
 * @fileoverview 定时任务调度器的测试。
 *
 * Mock 策略：mock chat-service.js 的 processChat 换成可控的假函数，paths 指向临时库，
 * sessionManagers 用只有 get 的假 Map，manager 只有 chatSessionId 与 getSession 两个方法。
 * 覆盖：启动巡检的三种遗留行、认领后交给 processChat 的参数、迟到说明、成功与失败的收尾、
 * 目标会话消失时的暂停、立即执行的拒绝与补做、计时器不挂住测试进程。
 * 运行：`bun test ./tests/task-scheduler.test.ts`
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
import { addDays, format } from 'date-fns';
import * as fs from 'node:fs';
import { rmTempDir } from './temp-cleanup.js';
import * as path from 'node:path';
import * as os from 'node:os';
import type { SessionManager } from '../src/session/session-manager.js';
import type { MessageOrigin } from '../src/agent/inject.js';
import type {
  ModelConfig,
  TaskItem,
  TaskSchedule,
  TaskTarget,
} from '@persona/shared';

let tempDir: string;
let dbPath: string;

/** 假 processChat 收到的请求 */
interface FakeRequest {
  agentId: string;
  sessionId: string;
  content: string;
  origin?: MessageOrigin;
  modelOverride?: ModelConfig;
  voiceEnabled?: boolean;
}
type FakeResponse = { success: boolean; error?: string };

/** 假 processChat 收到的全部请求 */
const calls: FakeRequest[] = [];
/** 假 processChat 的应答，用例按需改写 */
let respond: (request: FakeRequest) => Promise<FakeResponse> = async () => ({
  success: true,
});

mock.module('../src/util/paths.js', () => ({
  getDbPath: () => dbPath,
}));

mock.module('../src/server/services/chat-service.js', () => ({
  processChat: (request: FakeRequest) => {
    calls.push(request);
    return respond(request);
  },
}));

import { getDb, closeDb } from '../src/db/index.js';
import { createTask, getTask } from '../src/task/task-store.js';
import {
  runTaskNow,
  runTick,
  startTaskScheduler,
  stopTaskScheduler,
} from '../src/task/task-scheduler.js';

const HOUR = 3_600_000;
const CHAT_ID = 'chat-a1';
const GLM = { provider: 'zhipu', model: 'glm-4.6' };
const FUTURE = '2099-06-30';
const DAILY: TaskSchedule = { kind: 'daily', time: '08:00', expiresOn: FUTURE };
/** 明天九点的一次性任务 */
const ONCE: TaskSchedule = {
  kind: 'once',
  date: format(addDays(new Date(), 1), 'yyyy-MM-dd'),
  time: '09:00',
};

/** 会话存在的 manager 替身，sessions 里为 true 的视为存在 */
function fakeManager(sessions: Record<string, boolean>): SessionManager {
  return {
    chatSessionId: () => CHAT_ID,
    getSession: (id: string) => (sessions[id] ? { id } : null),
  } as unknown as SessionManager;
}

const managers = new Map<string, SessionManager>();

/** 让出一次事件循环，等投递链路上的 Promise 都落地 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** 经 store 建一个任务 */
function seed(
  schedule: TaskSchedule,
  target: TaskTarget = { kind: 'resident' }
): TaskItem {
  const result = createTask(
    'a1',
    { name: '喝水提醒', prompt: '提醒我喝水', schedule, target, model: GLM },
    new Date()
  );
  if (!result.ok) throw new Error('seed rejected');
  return result.task;
}

/** 把下一次时间直接改到某个时刻，造到点或者迟到的行 */
function setDue(taskId: number, ts: number): void {
  getDb()
    .query('UPDATE scheduled_tasks SET next_run_at = ? WHERE id = ?')
    .run(ts, taskId);
}

describe('task scheduler', () => {
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-scheduler-test-'));
    dbPath = path.join(tempDir, 'persona.db');
  });

  afterAll(() => {
    stopTaskScheduler();
    closeDb();
    rmTempDir(tempDir);
  });

  beforeEach(() => {
    getDb().run('DELETE FROM scheduled_tasks');
    calls.length = 0;
    respond = async () => ({ success: true });
    managers.clear();
    managers.set('a1', fakeManager({ [CHAT_ID]: true, s1: true }));
  });

  describe('startTaskScheduler', () => {
    it('启动巡检把错过的重复任务推进到下一次，把错过的一次性任务和中途崩的行置为暂停', () => {
      const now = new Date();
      const daily = seed(DAILY);
      const once = seed(ONCE);
      const crashed = seed(ONCE);
      setDue(daily.id, now.getTime() - 2 * HOUR);
      setDue(once.id, now.getTime() - 2 * HOUR);
      getDb()
        .query(
          "UPDATE scheduled_tasks SET next_run_at = NULL WHERE id = ? AND status = 'active'"
        )
        .run(crashed.id);

      startTaskScheduler(managers, now);
      expect(getTask(daily.id)).toMatchObject({ status: 'active' });
      expect(getTask(daily.id)!.nextRunAt).toBeGreaterThan(now.getTime());
      expect(getTask(once.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
      expect(getTask(crashed.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
      expect(calls).toHaveLength(0);
      stopTaskScheduler();
    });

    it('重复启动是空操作', () => {
      startTaskScheduler(managers, new Date());
      startTaskScheduler(managers, new Date());
      stopTaskScheduler();
    });
  });

  describe('runTick', () => {
    it('到点的任务被认领后交给 processChat，参数带着来源、任务模型、需求说明和关掉的语音', async () => {
      const task = seed(DAILY);
      setDue(task.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        agentId: 'a1',
        sessionId: CHAT_ID,
        content: '提醒我喝水',
        origin: { kind: 'task', name: '喝水提醒' },
        modelOverride: GLM,
        voiceEnabled: false,
      });
      expect('late' in (calls[0]!.origin ?? {})).toBe(false);
    });

    it('绑定的会话作为投递目标', async () => {
      const task = seed(DAILY, { kind: 'session', sessionId: 's1' });
      setDue(task.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(calls[0]!.sessionId).toBe('s1');
    });

    it('迟到超过一小时的到点，来源里多一句原定时间和迟到时长，准时的没有', async () => {
      const late = seed(DAILY);
      const onTime = seed(DAILY);
      setDue(late.id, Date.now() - 2 * HOUR);
      setDue(onTime.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(calls).toHaveLength(2);
      const lateOrigin = calls.find((c) => c.origin?.late)?.origin;
      expect(lateOrigin?.late).toMatch(/^原定 \d{2}:\d{2}，迟到了 2 小时$/);
      expect(calls.filter((c) => c.origin?.late)).toHaveLength(1);
    });

    it('假 processChat 回成功，重复的任务仍是 active 且下一次已推进，一次性的变 finished', async () => {
      const daily = seed(DAILY);
      const once = seed(ONCE);
      setDue(daily.id, Date.now() - 10_000);
      setDue(once.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(getTask(daily.id)).toMatchObject({ status: 'active' });
      expect(getTask(daily.id)!.nextRunAt).toBeGreaterThan(Date.now());
      expect(getTask(once.id)).toMatchObject({
        status: 'finished',
        nextRunAt: null,
      });
    });

    it('假 processChat 回失败，收尾和成功一样，任务不记失败', async () => {
      respond = async () => ({ success: false, error: 'boom' });
      const daily = seed(DAILY);
      const once = seed(ONCE);
      setDue(daily.id, Date.now() - 10_000);
      setDue(once.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(getTask(daily.id)).toMatchObject({ status: 'active' });
      expect(getTask(once.id)).toMatchObject({ status: 'finished' });
    });

    it('假 processChat 抛异常，收尾和成功一样', async () => {
      respond = async () => {
        throw new Error('network down');
      };
      const once = seed(ONCE);
      setDue(once.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(getTask(once.id)).toMatchObject({ status: 'finished' });
    });

    it('目标会话不存在，任务置为暂停，processChat 没被调用', async () => {
      managers.set('a1', fakeManager({ [CHAT_ID]: true }));
      const task = seed(DAILY, { kind: 'session', sessionId: 'gone' });
      setDue(task.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(getTask(task.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
      expect(calls).toHaveLength(0);
    });

    it('Agent 没有管理器，同样暂停', async () => {
      managers.clear();
      const task = seed(DAILY);
      setDue(task.id, Date.now() - 10_000);
      runTick(new Date());
      await settle();
      expect(getTask(task.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
      expect(calls).toHaveLength(0);
    });

    it('等待期间会话被删掉，这一轮没跑，一次性任务暂停而不是结束', async () => {
      const task = seed(ONCE, { kind: 'session', sessionId: 's1' });
      setDue(task.id, Date.now() - 10_000);
      respond = async () => {
        managers.set('a1', fakeManager({ [CHAT_ID]: true }));
        return { success: false, error: 'Session lost: s1' };
      };
      runTick(new Date());
      await settle();
      expect(getTask(task.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
    });
  });

  describe('runTaskNow', () => {
    it('已经结束的任务回 false，什么也不发', () => {
      const task = seed(ONCE);
      getDb()
        .query("UPDATE scheduled_tasks SET status = 'finished' WHERE id = ?")
        .run(task.id);
      expect(runTaskNow(task.id)).toBe(false);
      expect(calls).toHaveLength(0);
      expect(runTaskNow(999)).toBe(false);
    });

    it('暂停的重复任务立即执行，跑完仍是暂停，不带迟到说明', async () => {
      const task = seed(DAILY);
      getDb()
        .query(
          "UPDATE scheduled_tasks SET status = 'paused', next_run_at = NULL WHERE id = ?"
        )
        .run(task.id);
      expect(runTaskNow(task.id)).toBe(true);
      await settle();
      expect(calls).toHaveLength(1);
      expect(calls[0]!.origin?.late).toBeUndefined();
      expect(getTask(task.id)).toMatchObject({
        status: 'paused',
        nextRunAt: null,
      });
    });

    it('暂停的一次性任务补做之后变 finished，来源里带迟到说明', async () => {
      const past: TaskSchedule = {
        kind: 'once',
        date: format(addDays(new Date(), -2), 'yyyy-MM-dd'),
        time: '09:00',
      };
      // 直接写一行 paused 的一次性任务，它的原定时间在两天前
      const result = createTask(
        'a1',
        {
          name: '补做',
          prompt: 'p',
          schedule: past,
          target: { kind: 'resident' },
          model: GLM,
        },
        addDays(new Date(), -3)
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      getDb()
        .query(
          "UPDATE scheduled_tasks SET status = 'paused', next_run_at = NULL WHERE id = ?"
        )
        .run(result.task.id);
      expect(runTaskNow(result.task.id)).toBe(true);
      await settle();
      expect(calls[0]!.origin?.late).toMatch(
        /^原定 09:00，迟到了 [12] 天( \d+ 小时)?$/
      );
      expect(getTask(result.task.id)).toMatchObject({ status: 'finished' });
    });

    it('排队中或者执行中的任务再点立即执行回 false', async () => {
      let release: () => void = () => {};
      respond = () =>
        new Promise((resolve) => {
          release = () => resolve({ success: true });
        });
      const task = seed(DAILY);
      expect(runTaskNow(task.id)).toBe(true);
      expect(runTaskNow(task.id)).toBe(false);
      release();
      await settle();
      expect(runTaskNow(task.id)).toBe(true);
    });
  });
});
