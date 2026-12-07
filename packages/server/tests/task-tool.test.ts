/**
 * @fileoverview built_in_task 四个工具的测试，直接实例化，走真实的 SQLite 与变更表。
 *
 * Mock 策略：mock paths.js 到临时目录，库与 Agent 配置都落在临时目录，会话管理器用一个假对象。
 * 覆盖：create 的成功四行、星期换算、忽略不匹配参数、几类拒绝、常驻聊天归一化、模型回落与必填、上限；
 * list 的两行格式；update 的只改一项、换重复方式缺字段、开关、越权；delete 的越权与成功。
 * 运行：`bun test ./tests/task-tool.test.ts`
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
import { addDays, format } from 'date-fns';
import { rmTempDir } from './temp-cleanup.js';
import * as path from 'node:path';
import * as os from 'node:os';
import type { SessionManager } from '../src/session/session-manager.js';
import type { BuiltinToolDeps } from '../src/tools/builtin-toolsets.js';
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

import { getDb, closeDb } from '../src/db/index.js';
import {
  TaskCreateTool,
  TaskDeleteTool,
  TaskListTool,
  TaskUpdateTool,
} from '../src/tools/task-tools.js';
import {
  createTask,
  getTask,
  listTasks,
  setTaskEnabled,
} from '../src/task/task-store.js';

const CHAT_ID = 'chat-a1';
const GLM = { provider: 'zhipu', model: 'glm-4.6' };
const FUTURE = '2099-06-30';
/** 明天和昨天的日期戳，不重复的任务用 */
const TOMORROW = format(addDays(new Date(), 1), 'yyyy-MM-dd');
const YESTERDAY = format(addDays(new Date(), -1), 'yyyy-MM-dd');

type Model = { provider: string; model: string };

/** 假会话管理器，只认 chatSessionId 与 getSession，sessions 里缺席的会话视为不存在 */
function fakeManager(sessions: Record<string, { model?: Model } | null>) {
  return {
    chatSessionId: () => CHAT_ID,
    getSession: (id: string) => sessions[id] ?? null,
  } as unknown as SessionManager;
}

/** 在 s1 会话里构造依赖，s1 带 GLM 模型，常驻聊天也带 */
function deps(
  manager = fakeManager({ s1: { model: GLM }, [CHAT_ID]: { model: GLM } }),
  sessionId = 's1'
): BuiltinToolDeps {
  return {
    workspaceDir: tempDir,
    agentId: 'a1',
    sessionId,
    sessionManager: manager,
  };
}

/** 写一份 Agent 配置，defaultModel 为 null 表示没有默认模型 */
function writeAgentConfig(defaultModel: Model | null): void {
  const dir = path.join(agentsDir, 'a1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({
      id: 'a1',
      name: 'A1',
      systemPrompt: 'p',
      defaultModel,
      maxSteps: 5,
      skillNames: [],
      createdAt: 1,
      updatedAt: 1,
    })
  );
}

/** 每天八点的建任务参数 */
const DAILY_PARAMS = {
  name: '每天早上喝水提醒',
  prompt: '早上八点提醒我喝水，一句话就好',
  repeat: 'daily',
  time: '08:00',
  expiresOn: FUTURE,
};

/** 直接经 store 建一个任务，造 list 和上限的数据 */
function seed(schedule: TaskDraft['schedule'], name: string): TaskItem {
  const result = createTask(
    'a1',
    {
      name,
      prompt: `prompt of ${name}`,
      schedule,
      target: { kind: 'resident' },
      model: GLM,
    },
    new Date()
  );
  if (!result.ok) throw new Error('seed rejected');
  return result.task;
}

/** 时间戳按工具的口径写成本机时区的年月日时分 */
function stamp(ts: number | null): string {
  return ts === null ? '-' : format(new Date(ts), 'yyyy-MM-dd HH:mm');
}

/** 给别的 Agent 建一个任务，越权用例用 */
function seedOther(name: string): TaskItem {
  const result = createTask(
    'a2',
    {
      name,
      prompt: 'p',
      schedule: { kind: 'daily', time: '08:00', expiresOn: FUTURE },
      target: { kind: 'resident' },
      model: GLM,
    },
    new Date()
  );
  if (!result.ok) throw new Error('seed rejected');
  return result.task;
}

/** 断言一次执行被拒绝，返回给 Agent 的句子 */
async function expectRejected(
  tool: {
    execute: (
      p: Record<string, unknown>
    ) => Promise<{ success: boolean; error?: string | null }>;
  },
  params: Record<string, unknown>
): Promise<string> {
  const result = await tool.execute(params);
  expect(result.success).toBe(false);
  expect(result.error).toBeTruthy();
  return result.error ?? '';
}

/** 成功结果的正文按行拆开 */
async function runLines(
  tool: {
    execute: (
      p: Record<string, unknown>
    ) => Promise<{ success: boolean; content: string }>;
  },
  params: Record<string, unknown>
): Promise<string[]> {
  const result = await tool.execute(params);
  expect(result.success).toBe(true);
  return result.content.split('\n');
}

describe('task tools', () => {
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-tool-test-'));
    agentsDir = path.join(tempDir, 'agents');
    writeAgentConfig(null);
  });

  afterAll(() => {
    closeDb();
    rmTempDir(tempDir);
  });

  beforeEach(() => {
    // 编号从 1 重新起，断言里的 #1 才稳定
    getDb().run('DELETE FROM scheduled_tasks');
    getDb().run("DELETE FROM sqlite_sequence WHERE name = 'scheduled_tasks'");
  });

  describe('create', () => {
    it('每天的任务建成功，返回四行，落库和交来的一致', async () => {
      const lines = await runLines(new TaskCreateTool(deps()), DAILY_PARAMS);
      const task = getTask(1)!;
      expect(lines[0]).toBe('Created #1 每天早上喝水提醒');
      expect(lines[1]).toBe(
        `Runs every day at 08:00, next ${stamp(task.nextRunAt)}`
      );
      expect(lines[2]).toBe(`Expires ${FUTURE}`);
      expect(lines[3]).toBe('In this conversation with glm-4.6');
      expect(task.status).toBe('active');
      expect(task.schedule).toEqual({
        kind: 'daily',
        time: '08:00',
        expiresOn: FUTURE,
      });
      expect(task.target).toEqual({ kind: 'session', sessionId: 's1' });
      expect(task.model).toEqual(GLM);
    });

    it('不重复的任务没有 Expires 那一行', async () => {
      const lines = await runLines(new TaskCreateTool(deps()), {
        name: '一次性',
        prompt: 'p',
        repeat: 'once',
        date: TOMORROW,
        time: '09:00',
      });
      expect(lines).toHaveLength(3);
      expect(lines[1]).toMatch(
        /^Runs once on \d{4}-\d{2}-\d{2} at 09:00, next /
      );
    });

    it('weekday 传 7 落库是 0，传 1 落库是 1', async () => {
      const tool = new TaskCreateTool(deps());
      await tool.execute({ ...DAILY_PARAMS, repeat: 'weekly', weekday: 7 });
      await tool.execute({ ...DAILY_PARAMS, repeat: 'weekly', weekday: 1 });
      expect(listTasks('a1').map((t) => t.schedule)).toEqual([
        { kind: 'weekly', weekday: 0, time: '08:00', expiresOn: FUTURE },
        { kind: 'weekly', weekday: 1, time: '08:00', expiresOn: FUTURE },
      ]);
    });

    it('选了每天同时交了 weekday，不报错且落库的排程里没有星期', async () => {
      const lines = await runLines(new TaskCreateTool(deps()), {
        ...DAILY_PARAMS,
        weekday: 3,
      });
      expect(lines[0]).toBe('Created #1 每天早上喝水提醒');
      expect('weekday' in getTask(1)!.schedule).toBe(false);
    });

    it('重复任务没交 expiresOn，回的那句说清什么时候必须交', async () => {
      const { expiresOn: _, ...noExpiry } = DAILY_PARAMS;
      const error = await expectRejected(new TaskCreateTool(deps()), noExpiry);
      expect(error).toBe(
        'expiresOn is required when repeat is daily, weekly or monthly.'
      );
      expect(listTasks('a1')).toEqual([]);
    });

    it('重复方式不对、时间形状不对、名称和需求说明为空，各回一句', async () => {
      const tool = new TaskCreateTool(deps());
      expect(
        await expectRejected(tool, { ...DAILY_PARAMS, repeat: 'hourly' })
      ).toBe('repeat must be daily, weekly, monthly or once.');
      expect(await expectRejected(tool, { ...DAILY_PARAMS, time: '8am' })).toBe(
        'time must be 24 hour HH:mm form.'
      );
      expect(await expectRejected(tool, { ...DAILY_PARAMS, name: '  ' })).toBe(
        'name is required, at most 50 characters.'
      );
      expect(await expectRejected(tool, { ...DAILY_PARAMS, prompt: '' })).toBe(
        'prompt is required.'
      );
    });

    it('不重复的时间已经过去，句子带真实时间', async () => {
      const error = await expectRejected(new TaskCreateTool(deps()), {
        name: 'x',
        prompt: 'p',
        repeat: 'once',
        date: YESTERDAY,
        time: '08:00',
      });
      expect(error).toContain(`${YESTERDAY} 08:00 is in the past. Now is `);
    });

    it('在常驻聊天里不交 target 建任务，落库是 resident', async () => {
      const lines = await runLines(
        new TaskCreateTool(deps(undefined, CHAT_ID)),
        DAILY_PARAMS
      );
      expect(getTask(1)!.target).toEqual({ kind: 'resident' });
      expect(lines[3]).toBe('In the resident chat with glm-4.6');
    });

    it('在别的会话里显式交 resident 也存成 resident', async () => {
      await runLines(new TaskCreateTool(deps()), {
        ...DAILY_PARAMS,
        target: 'resident',
      });
      expect(getTask(1)!.target).toEqual({ kind: 'resident' });
    });

    it('会话和 Agent 都没有模型，不交 model 回必填那句，交了就建成功', async () => {
      const tool = new TaskCreateTool(
        deps(fakeManager({ s1: {}, [CHAT_ID]: {} }))
      );
      const error = await expectRejected(tool, DAILY_PARAMS);
      expect(error).toBe(
        'model is required because this conversation and the agent have no default model.'
      );
      await runLines(tool, { ...DAILY_PARAMS, model: GLM });
      expect(getTask(1)!.model).toEqual(GLM);
    });

    it('会话没选模型时回落 Agent 的默认模型，会话选了以会话为准', async () => {
      writeAgentConfig({ provider: 'openai', model: 'gpt' });
      try {
        const tool = new TaskCreateTool(deps(fakeManager({ s1: {} })));
        await tool.execute(DAILY_PARAMS);
        expect(getTask(1)!.model).toEqual({ provider: 'openai', model: 'gpt' });
        await new TaskCreateTool(deps()).execute({
          ...DAILY_PARAMS,
          name: '第二个',
        });
        expect(getTask(2)!.model).toEqual(GLM);
      } finally {
        writeAgentConfig(null);
      }
    });

    it('建 40 个之后第 41 个回上限那句', async () => {
      for (let i = 0; i < 40; i++) {
        seed({ kind: 'daily', time: '08:00', expiresOn: FUTURE }, `t${i}`);
      }
      const error = await expectRejected(
        new TaskCreateTool(deps()),
        DAILY_PARAMS
      );
      expect(error).toBe(
        'Task limit reached (40). Run built_in_task__list and delete unused tasks first.'
      );
      expect(listTasks('a1')).toHaveLength(40);
    });
  });

  describe('list', () => {
    it('没有任务回一句', async () => {
      const lines = await runLines(new TaskListTool(deps()), {});
      expect(lines).toEqual(['No tasks yet.']);
    });

    it('第一行是现在时间，每个任务两行，第一行带全部字段，第二行是需求说明', async () => {
      seed(
        { kind: 'daily', time: '08:00', expiresOn: FUTURE },
        '每天早上喝水提醒'
      );
      const weekly = seed(
        { kind: 'weekly', weekday: 1, time: '09:00', expiresOn: '2099-01-31' },
        '周报整理'
      );
      setTaskEnabled(weekly.id, false, new Date());
      const lines = await runLines(new TaskListTool(deps()), {});
      expect(lines).toHaveLength(5);
      expect(lines[0]).toMatch(/^Now \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      expect(lines[1]).toMatch(
        /^#1 每天早上喝水提醒, active, next \d{4}-\d{2}-\d{2} \d{2}:\d{2}, daily 08:00, expires 2099-06-30, resident, glm-4.6$/
      );
      expect(lines[2]).toBe('   prompt: prompt of 每天早上喝水提醒');
      expect(lines[3]).toBe(
        '#2 周报整理, paused, next -, weekly Mon 09:00, expires 2099-01-31, resident, glm-4.6'
      );
      expect(lines[4]).toBe('   prompt: prompt of 周报整理');
    });
  });

  describe('update', () => {
    it('只交 time，落库只有时间变了，名称、需求说明、会话、模型都不变', async () => {
      await new TaskCreateTool(deps()).execute(DAILY_PARAMS);
      const lines = await runLines(new TaskUpdateTool(deps()), {
        id: 1,
        time: '10:00',
      });
      expect(lines[0]).toBe('Updated #1 每天早上喝水提醒');
      expect(lines[1]).toMatch(/^Runs every day at 10:00, next /);
      const task = getTask(1)!;
      expect(task.schedule).toEqual({
        kind: 'daily',
        time: '10:00',
        expiresOn: FUTURE,
      });
      expect(task.name).toBe(DAILY_PARAMS.name);
      expect(task.prompt).toBe(DAILY_PARAMS.prompt);
      expect(task.target).toEqual({ kind: 'session', sessionId: 's1' });
      expect(task.model).toEqual(GLM);
    });

    it('从每天改成每周没交 weekday，回那句且任务没变', async () => {
      await new TaskCreateTool(deps()).execute(DAILY_PARAMS);
      const before = getTask(1);
      const error = await expectRejected(new TaskUpdateTool(deps()), {
        id: 1,
        repeat: 'weekly',
      });
      expect(error).toBe(
        'weekday is required when repeat is weekly, 1 is Monday and 7 is Sunday.'
      );
      expect(getTask(1)).toEqual(before);
    });

    it('从每周改成每天没交 expiresOn 也能合并，摊平的旧值补上了', async () => {
      await new TaskCreateTool(deps()).execute({
        ...DAILY_PARAMS,
        repeat: 'weekly',
        weekday: 7,
      });
      await runLines(new TaskUpdateTool(deps()), { id: 1, repeat: 'daily' });
      expect(getTask(1)!.schedule).toEqual({
        kind: 'daily',
        time: '08:00',
        expiresOn: FUTURE,
      });
    });

    it('交 enabled 是假，状态变 paused，只回一行。再交真是，状态回 active，回四行', async () => {
      await new TaskCreateTool(deps()).execute(DAILY_PARAMS);
      const tool = new TaskUpdateTool(deps());
      const paused = await runLines(tool, { id: 1, enabled: false });
      expect(paused).toEqual(['Paused #1 每天早上喝水提醒']);
      expect(getTask(1)).toMatchObject({ status: 'paused', nextRunAt: null });
      const resumed = await runLines(tool, { id: 1, enabled: true });
      expect(resumed[0]).toBe('Resumed #1 每天早上喝水提醒');
      expect(resumed).toHaveLength(4);
      expect(getTask(1)!.status).toBe('active');
    });

    it('编号不合法、任务不存在、别的 Agent 的任务，各回一句', async () => {
      const tool = new TaskUpdateTool(deps());
      expect(await expectRejected(tool, { id: 0, enabled: false })).toBe(
        'id must be a task number from create or list.'
      );
      expect(await expectRejected(tool, { id: 12, enabled: false })).toBe(
        'No task #12. Run built_in_task__list first.'
      );
      const other = seedOther('别人的');
      expect(await expectRejected(tool, { id: other.id, enabled: false })).toBe(
        `No task #${other.id}. Run built_in_task__list first.`
      );
    });
  });

  describe('delete', () => {
    it('删别的 Agent 的任务回 No task', async () => {
      const other = seedOther('别人的');
      expect(
        await expectRejected(new TaskDeleteTool(deps()), { id: other.id })
      ).toBe(`No task #${other.id}. Run built_in_task__list first.`);
      expect(getTask(other.id)).not.toBeNull();
    });

    it('删自己的任务回一行，之后查不到', async () => {
      await new TaskCreateTool(deps()).execute(DAILY_PARAMS);
      const lines = await runLines(new TaskDeleteTool(deps()), { id: 1 });
      expect(lines).toEqual(['Deleted #1 每天早上喝水提醒']);
      expect(getTask(1)).toBeNull();
    });
  });
});
