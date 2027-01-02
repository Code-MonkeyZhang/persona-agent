/**
 * @fileoverview 定时任务 HTTP 接口的测试。
 *
 * Mock 策略：paths 指向临时目录，库与 Agent 配置落在临时目录，processChat 换成立即成功的假函数，
 * 路由挂在随机端口的 express 上用 fetch 打。
 * 覆盖：新建与列表、三类 400 各带错误码、越权的 404、开关、立即执行的 202 与 409、上限的 409、
 * 删除、快照带任务、Agent 不存在、编号与开关参数的形状。
 * 运行：`bun test ./tests/task-router.test.ts`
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
import express from 'express';
import { createServer, type Server } from 'http';
import * as net from 'node:net';
import * as fs from 'node:fs';
import { addDays, format } from 'date-fns';
import { rmTempDir } from './temp-cleanup.js';
import * as path from 'node:path';
import * as os from 'node:os';
import type { SessionManager } from '../src/session/session-manager.js';
import type { TaskDraft, TaskItem } from '@persona/shared';

let tempDir: string;
let agentsDir: string;

mock.module('../src/util/paths.js', () => ({
  getDbPath: () => path.join(tempDir, 'persona.db'),
  getAgentsDir: () => agentsDir,
  getAgentDir: (id: string) => path.join(agentsDir, id),
  getAgentConfigPath: (id: string) => path.join(agentsDir, id, 'config.json'),
  getAgentSystemPromptPath: (id: string) =>
    path.join(agentsDir, id, 'systemPrompt.md'),
}));

// 立即执行会在后台发起一轮，这里换成立即成功的假函数，用例不用等真实的 Agent 回合
mock.module('../src/server/services/chat-service.js', () => ({
  processChat: async () => ({ success: true }),
}));

import { getDb, closeDb } from '../src/db/index.js';
import { createTaskRouter } from '../src/server/routers/task.js';
import { createTask } from '../src/task/task-store.js';
import { buildSnapshot } from '../src/sync/sync-service.js';

const GLM = { provider: 'zhipu', model: 'glm-4.6' };
const FUTURE = '2099-06-30';
const CHAT_ID = 'chat-a1';
/** a1 名下存在的会话 */
let sessions: Record<string, boolean> = {};

/** 只有路由用到的两个方法的 manager 替身 */
const manager = {
  chatSessionId: () => CHAT_ID,
  getSession: (id: string) => (sessions[id] ? { id } : null),
} as unknown as SessionManager;
const sessionManagers = new Map([['a1', manager]]);

/** 写一份 Agent 配置 */
function writeAgentConfig(id: string): void {
  const dir = path.join(agentsDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({
      id,
      name: id,
      systemPrompt: 'p',
      defaultModel: GLM,
      maxSteps: 5,
      skillNames: [],
      createdAt: 1,
      updatedAt: 1,
    })
  );
}

let httpServer: Server;
let PORT = 0;

/** 发一次 JSON 请求，204 没有正文时 data 为空对象 */
async function call(
  method: string,
  urlPath: string,
  body?: unknown
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(`http://localhost:${PORT}${urlPath}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    data: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

/** 让出一次事件循环，等立即执行那一轮落地 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const BASE = '/api/agents/a1/tasks';
const DAILY: TaskDraft = {
  name: '喝水提醒',
  prompt: '提醒我喝水',
  schedule: { kind: 'daily', time: '08:00', expiresOn: FUTURE },
  target: { kind: 'resident' },
  model: GLM,
};

/** 新建一个任务并返回它 */
async function created(draft: TaskDraft = DAILY): Promise<TaskItem> {
  const { status, data } = await call('POST', BASE, draft);
  expect(status).toBe(201);
  return data['task'] as TaskItem;
}

describe('task router', () => {
  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-router-test-'));
    agentsDir = path.join(tempDir, 'agents');
    writeAgentConfig('a1');

    const app = express();
    app.use(express.json());
    app.use('/api/agents/:agentId/tasks', createTaskRouter(sessionManagers));

    PORT = await new Promise<number>((resolve, reject) => {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen(0, '0.0.0.0', () => {
        const { port } = probe.address() as net.AddressInfo;
        probe.close(() => resolve(port));
      });
    });
    httpServer = createServer(app);
    await new Promise<void>((resolve) =>
      httpServer.listen(PORT, '0.0.0.0', () => resolve())
    );
  });

  afterAll(async () => {
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    closeDb();
    rmTempDir(tempDir);
  });

  beforeEach(() => {
    getDb().run('DELETE FROM scheduled_tasks');
    getDb().run("DELETE FROM sqlite_sequence WHERE name = 'scheduled_tasks'");
    sessions = { [CHAT_ID]: true, s1: true };
  });

  it('新建回 201，再列出来有一条，字段原样', async () => {
    const task = await created();
    expect(task.id).toBe(1);
    expect(task.status).toBe('active');
    expect(task.nextRunAt).toBeGreaterThan(Date.now());
    const { status, data } = await call('GET', BASE);
    expect(status).toBe(200);
    expect(data).toEqual({ tasks: [task] });
  });

  it('绑定的会话存在就接受', async () => {
    const task = await created({
      ...DAILY,
      target: { kind: 'session', sessionId: 's1' },
    });
    expect(task.target).toEqual({ kind: 'session', sessionId: 's1' });
  });

  it('名称超过 50 回 400，code 是 task_invalid_draft', async () => {
    const { status, data } = await call('POST', BASE, {
      ...DAILY,
      name: 'x'.repeat(51),
    });
    expect(status).toBe(400);
    expect(data).toEqual({
      error: 'Invalid task: name',
      code: 'task_invalid_draft',
    });
  });

  it('不重复的时间在过去回 400，消息里带 Now is，code 是 task_time_in_past', async () => {
    const { status, data } = await call('POST', BASE, {
      ...DAILY,
      schedule: {
        kind: 'once',
        date: format(addDays(new Date(), -1), 'yyyy-MM-dd'),
        time: '08:00',
      },
    });
    expect(status).toBe(400);
    expect(data['code']).toBe('task_time_in_past');
    expect(data['error']).toContain('Now is');
  });

  it('绑定的会话不存在回 400，code 是 task_target_session_not_found', async () => {
    const { status, data } = await call('POST', BASE, {
      ...DAILY,
      target: { kind: 'session', sessionId: 'nope' },
    });
    expect(status).toBe(400);
    expect(data['code']).toBe('task_target_session_not_found');
  });

  it('修改内容回改后的任务', async () => {
    const task = await created();
    const { status, data } = await call('PUT', `${BASE}/${task.id}`, {
      ...DAILY,
      name: '改了名字',
      schedule: { ...DAILY.schedule, time: '10:00' },
    });
    expect(status).toBe(200);
    expect((data['task'] as TaskItem).name).toBe('改了名字');
    expect((data['task'] as TaskItem).schedule.time).toBe('10:00');
  });

  it('修改别的 Agent 的任务回 404，code 是 task_not_found', async () => {
    const other = createTask('a2', DAILY, new Date());
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    const { status, data } = await call(
      'PUT',
      `${BASE}/${other.task.id}`,
      DAILY
    );
    expect(status).toBe(404);
    expect(data).toEqual({ error: 'Task not found', code: 'task_not_found' });
  });

  it('关掉再打开，状态从 paused 回 active，nextRunAt 重新有值', async () => {
    const task = await created();
    const off = await call('PUT', `${BASE}/${task.id}/enabled`, {
      enabled: false,
    });
    expect(off.status).toBe(200);
    expect(off.data['task']).toMatchObject({
      status: 'paused',
      nextRunAt: null,
    });
    const on = await call('PUT', `${BASE}/${task.id}/enabled`, {
      enabled: true,
    });
    expect(on.data['task']).toMatchObject({ status: 'active' });
    expect((on.data['task'] as TaskItem).nextRunAt).toBeGreaterThan(Date.now());
  });

  it('立即执行回 202，任务结束之后再点回 409，code 是 task_running_or_finished', async () => {
    const task = await created();
    const run = await call('POST', `${BASE}/${task.id}/run`);
    expect(run).toEqual({ status: 202, data: {} });
    await settle();
    getDb()
      .query("UPDATE scheduled_tasks SET status = 'finished' WHERE id = ?")
      .run(task.id);
    const again = await call('POST', `${BASE}/${task.id}/run`);
    expect(again.status).toBe(409);
    expect(again.data).toEqual({
      error: 'Task is running or finished',
      code: 'task_running_or_finished',
    });
  });

  it('建到第 41 个回 409，code 是 task_limit_reached', async () => {
    for (let i = 0; i < 40; i++)
      expect(createTask('a1', DAILY, new Date()).ok).toBe(true);
    const { status, data } = await call('POST', BASE, DAILY);
    expect(status).toBe(409);
    expect(data).toEqual({
      error: 'Task limit reached',
      code: 'task_limit_reached',
    });
  });

  it('删除回 204 没有正文，再列出来为空，再删一次回 404', async () => {
    const task = await created();
    expect(await call('DELETE', `${BASE}/${task.id}`)).toEqual({
      status: 204,
      data: {},
    });
    expect((await call('GET', BASE)).data).toEqual({ tasks: [] });
    expect((await call('DELETE', `${BASE}/${task.id}`)).status).toBe(404);
  });

  it('同步快照带着刚建的任务', async () => {
    const task = await created();
    expect(buildSnapshot().tasks).toEqual([task]);
  });

  it('Agent 不存在回 404，不带 code', async () => {
    const { status, data } = await call('GET', '/api/agents/nobody/tasks');
    expect(status).toBe(404);
    expect(data).toEqual({ error: 'Agent not found' });
  });

  it('编号不是正整数回 400，开关参数不是布尔回 400', async () => {
    const task = await created();
    expect(await call('DELETE', `${BASE}/abc`)).toEqual({
      status: 400,
      data: { error: 'Invalid task id' },
    });
    expect(await call('DELETE', `${BASE}/0`)).toEqual({
      status: 400,
      data: { error: 'Invalid task id' },
    });
    const bad = await call('PUT', `${BASE}/${task.id}/enabled`, {
      enabled: 'yes',
    });
    expect(bad.status).toBe(400);
    expect(bad.data['code']).toBe('task_invalid_draft');
  });
});
