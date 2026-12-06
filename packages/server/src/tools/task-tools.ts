/**
 * @fileoverview built_in_task 工具壳，建、列出、修改、删除四个动作各自一个类。
 *
 * 参数是扁平的，和任务页表单上的格子一一对应。weekday 给 Agent 的口径是 1 到 7，落库前换算成 0 到 6。
 * 返回文本是英文框架词加任务原文，模型读得懂即可，不抛异常，
 * 参数错误和被拒绝统一回 success false 加英文说明。
 */

import type { JsonSchema, Tool, ToolResult } from './base.js';
import type { BuiltinToolDeps } from './builtin-toolsets.js';
import {
  MAX_TASKS_PER_AGENT,
  ModelConfigSchema,
  TASK_NAME_MAX_LENGTH,
  TaskDateSchema,
  TaskTimeSchema,
  type ModelConfig,
  type TaskDraft,
  type TaskItem,
  type TaskSchedule,
  type TaskTarget,
} from '@persona/shared';
import { getAgentConfig } from '../agent/agent-config-store.js';
import {
  createTask,
  deleteTask,
  getTask,
  listTasks,
  setTaskEnabled,
  updateTask,
} from '../task/task-store.js';
import {
  describeSchedule,
  describeScheduleShort,
  formatRunAt,
  scheduleProblem,
} from '../task/task-schedule.js';
import { Logger } from '../util/logger.js';

/** 排程在扁平参数里的六个键，update 据此把交来的排程盖到当前任务的排程上 */
const SCHEDULE_KEYS = [
  'repeat',
  'time',
  'weekday',
  'monthDay',
  'date',
  'expiresOn',
] as const;

/** 内容字段的全部键，update 只在这些键出现时才合并 */
const CONTENT_KEYS: readonly string[] = [
  ...SCHEDULE_KEYS,
  'name',
  'prompt',
  'model',
  'target',
];

/** 要么带着结果，要么带着给 Agent 看的英文句子 */
type ScheduleResult = { schedule: TaskSchedule } | { problem: string };
type DraftResult = { draft: TaskDraft } | { problem: string };
type TaskResult = { task: TaskItem } | { problem: string };

export const TASK_CREATE_DESCRIPTION = `Save a task that runs on a schedule, then report back when it will run next.
Use it only when the user asks for something to happen at a time or repeatedly.
Never call it from inside a scheduled run.
When a similar task may already exist, run list first.`;

export const TASK_LIST_DESCRIPTION = `List this agent's tasks in full, with every field you need to update one.
Run it before creating a task that may already exist, and whenever the user asks what is scheduled.`;

export const TASK_UPDATE_DESCRIPTION = `Change one task by its number, or turn it on or off. Only pass the fields that change.
Never call it from inside a scheduled run. Run list first when the number is unknown.
Use it when the user asks to change, pause or resume a task.`;

export const TASK_DELETE_DESCRIPTION = `Delete one task by its number. Run list first when the number is unknown.
Only when the user clearly wants it gone. To pause, use update with enabled false.`;

const ID_PARAM = {
  type: 'integer',
  description: 'The task number from create or list.',
};

const NAME_PARAM = {
  type: 'string',
  description: `Short label on the task card, in the conversation language, at most 50 characters.
Keep the user's own schedule phrase in it.`,
};

const PROMPT_PARAM = {
  type: 'string',
  description: `The message sent to the agent at each run, as if the user typed it. The user may be away,
so say what to do and what the reply should look like. Never ask it to create another task.`,
};

const REPEAT_PARAM = {
  type: 'string',
  enum: ['daily', 'weekly', 'monthly', 'once'],
  description: 'How the task repeats.',
};

const TIME_PARAM = {
  type: 'string',
  description: 'Local time of day, 24 hour HH:mm form.',
};

const WEEKDAY_PARAM = {
  type: 'integer',
  description: '1 is Monday and 7 is Sunday. Required when repeat is weekly.',
};

const MONTH_DAY_PARAM = {
  type: 'integer',
  description:
    'Day of the month, 1 to 31. Months without this day are skipped. Required when repeat is monthly.',
};

const DATE_PARAM = {
  type: 'string',
  description:
    'Local date, YYYY-MM-DD form, today or later. Required when repeat is once.',
};

const EXPIRES_PARAM = {
  type: 'string',
  description: `Last local date the task runs, YYYY-MM-DD form. Required when repeat is daily, weekly or monthly,
and not allowed when repeat is once.`,
};

const MODEL_PARAM = {
  type: 'object',
  properties: {
    provider: { type: 'string' },
    model: { type: 'string' },
  },
  required: ['provider', 'model'],
  description:
    'provider and model. Defaults to the model this conversation is using.',
};

const TARGET_PARAM = {
  type: 'string',
  enum: ['current', 'resident'],
  description: 'current or resident. Defaults to current.',
};

export const TASK_CREATE_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: {
    name: NAME_PARAM,
    prompt: PROMPT_PARAM,
    repeat: REPEAT_PARAM,
    time: TIME_PARAM,
    weekday: WEEKDAY_PARAM,
    monthDay: MONTH_DAY_PARAM,
    date: DATE_PARAM,
    expiresOn: EXPIRES_PARAM,
    model: MODEL_PARAM,
    target: TARGET_PARAM,
  },
  required: ['name', 'prompt', 'repeat', 'time'],
};

export const TASK_LIST_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: {},
  required: [],
};

export const TASK_UPDATE_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: {
    id: ID_PARAM,
    name: NAME_PARAM,
    prompt: PROMPT_PARAM,
    repeat: REPEAT_PARAM,
    time: TIME_PARAM,
    weekday: WEEKDAY_PARAM,
    monthDay: MONTH_DAY_PARAM,
    date: DATE_PARAM,
    expiresOn: EXPIRES_PARAM,
    model: MODEL_PARAM,
    target: TARGET_PARAM,
    enabled: {
      type: 'boolean',
      description:
        'false pauses the task without deleting it, true turns it back on.',
    },
  },
  required: ['id'],
};

export const TASK_DELETE_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: { id: ID_PARAM },
  required: ['id'],
};

/** 取去空白后的非空文本，超过上限视为没交 */
function takeText(value: unknown, max = Infinity): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text.length > 0 && text.length <= max ? text : undefined;
}

/** 是不是 HH:mm 形式的 24 小时时间 */
function isTime(value: unknown): value is string {
  return TaskTimeSchema.safeParse(value).success;
}

/** 是不是 YYYY-MM-DD 形式的日期 */
function isDateStamp(value: unknown): value is string {
  return TaskDateSchema.safeParse(value).success;
}

/** 取闭区间里的整数 */
function takeIntegerIn(
  value: unknown,
  min: number,
  max: number
): number | undefined {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : undefined;
}

/**
 * 把扁平参数按重复方式收成排程。
 * 和重复方式对不上的参数直接忽略，不报错，少一次失败的来回。
 * 每一项先查必需再查形状，problem 是给 Agent 看的英文句子。
 */
function scheduleFromParams(params: Record<string, unknown>): ScheduleResult {
  const repeat = params['repeat'];
  const time = params['time'];
  if (!isTime(time)) {
    return { problem: 'time must be 24 hour HH:mm form.' };
  }
  switch (repeat) {
    case 'daily':
    case 'weekly':
    case 'monthly': {
      const expiresOn = params['expiresOn'];
      if (!isDateStamp(expiresOn)) {
        return {
          problem:
            'expiresOn is required when repeat is daily, weekly or monthly.',
        };
      }
      if (repeat === 'daily') {
        return { schedule: { kind: 'daily', time, expiresOn } };
      }
      if (repeat === 'weekly') {
        // Agent 的口径是 1 到 7，7 是周日，落库换算成 0 到 6
        const weekday = takeIntegerIn(params['weekday'], 1, 7);
        if (weekday === undefined) {
          return {
            problem:
              'weekday is required when repeat is weekly, 1 is Monday and 7 is Sunday.',
          };
        }
        return {
          schedule: { kind: 'weekly', weekday: weekday % 7, time, expiresOn },
        };
      }
      const monthDay = takeIntegerIn(params['monthDay'], 1, 31);
      if (monthDay === undefined) {
        return {
          problem: 'monthDay is required when repeat is monthly, from 1 to 31.',
        };
      }
      return { schedule: { kind: 'monthly', monthDay, time, expiresOn } };
    }
    case 'once': {
      const date = params['date'];
      if (!isDateStamp(date)) {
        return {
          problem: 'date is required when repeat is once, YYYY-MM-DD form.',
        };
      }
      return { schedule: { kind: 'once', date, time } };
    }
    default:
      return { problem: 'repeat must be daily, weekly, monthly or once.' };
  }
}

/** 把排程摊回 create 的扁平参数，update 用它和 Agent 交来的那几项合并。星期按 Agent 的口径写回 1 到 7 */
function flatOf(schedule: TaskSchedule): Record<string, unknown> {
  switch (schedule.kind) {
    case 'daily':
      return {
        repeat: 'daily',
        time: schedule.time,
        expiresOn: schedule.expiresOn,
      };
    case 'weekly':
      return {
        repeat: 'weekly',
        weekday: schedule.weekday === 0 ? 7 : schedule.weekday,
        time: schedule.time,
        expiresOn: schedule.expiresOn,
      };
    case 'monthly':
      return {
        repeat: 'monthly',
        monthDay: schedule.monthDay,
        time: schedule.time,
        expiresOn: schedule.expiresOn,
      };
    case 'once':
      return { repeat: 'once', date: schedule.date, time: schedule.time };
  }
}

/**
 * 工具只能交 current 或 resident。
 * 当前对话本来就是常驻聊天时 current 也存成 resident，不存成绑定常驻聊天会话的 session，
 * 否则两端的编辑表单显示不出这个会话，校验也过不去。
 */
function targetOf(deps: BuiltinToolDeps, target: unknown): TaskTarget {
  if (
    target === 'resident' ||
    deps.sessionId === deps.sessionManager.chatSessionId()
  ) {
    return { kind: 'resident' };
  }
  return { kind: 'session', sessionId: deps.sessionId };
}

/** Agent 交来的模型形状正确就用它，否则回落到会话当前模型，再回落到 Agent 的默认模型 */
function modelFrom(
  model: unknown,
  deps: BuiltinToolDeps
): ModelConfig | undefined {
  const given = ModelConfigSchema.safeParse(model);
  if (given.success) return given.data;
  return (
    deps.sessionManager.getSession(deps.sessionId)?.model ??
    getAgentConfig(deps.agentId)?.defaultModel ??
    undefined
  );
}

/**
 * 把扁平参数收成一份草稿，新建和修改共用。
 * base 是正在被修改的任务，没交的字段从它回落。新建时没有 base，名称、需求说明和模型都必填。
 * 修改时排程先摊平再合并，从每天改成每周却没交 weekday 会被同一个检查拦住。
 */
function draftFrom(
  params: Record<string, unknown>,
  deps: BuiltinToolDeps,
  now: Date,
  base: TaskItem | null
): DraftResult {
  const name = takeText(params['name'], TASK_NAME_MAX_LENGTH) ?? base?.name;
  if (!name) {
    return {
      problem: `name is required, at most ${TASK_NAME_MAX_LENGTH} characters.`,
    };
  }
  const prompt = takeText(params['prompt']) ?? base?.prompt;
  if (!prompt) return { problem: 'prompt is required.' };

  let flat = params;
  if (base) {
    flat = flatOf(base.schedule);
    for (const key of SCHEDULE_KEYS) {
      if (key in params) flat[key] = params[key];
    }
  }
  const schedule = scheduleFromParams(flat);
  if ('problem' in schedule) return { problem: schedule.problem };
  const timeProblem = scheduleProblem(schedule.schedule, now);
  if (timeProblem) return { problem: timeProblem.message };

  const target =
    base && !('target' in params)
      ? base.target
      : targetOf(deps, params['target']);
  const model = modelFrom(params['model'], deps) ?? base?.model;
  if (!model) {
    return {
      problem:
        'model is required because this conversation and the agent have no default model.',
    };
  }
  return {
    draft: { name, prompt, schedule: schedule.schedule, target, model },
  };
}

/** 取当前 Agent 名下的任务，编号不合法或任务不属于这个 Agent 时给出给 Agent 看的句子 */
function findOwnTask(
  deps: BuiltinToolDeps,
  params: Record<string, unknown>
): TaskResult {
  const id = takeIntegerIn(params['id'], 1, Number.MAX_SAFE_INTEGER);
  if (id === undefined) {
    return { problem: 'id must be a task number from create or list.' };
  }
  const task = getTask(id);
  if (!task || task.agentId !== deps.agentId) {
    return { problem: `No task #${id}. Run built_in_task__list first.` };
  }
  return { task };
}

/** 执行会话在列出时的短说法 */
function describeTarget(task: TaskItem): string {
  return task.target.kind === 'resident' ? 'resident' : 'this conversation';
}

/**
 * 建或改成功后的返回。
 * 第一行是 headline 加编号和名称，之后依次是排程与下一次、过期时间、执行会话与模型。
 * 不重复的任务没有 Expires 那一行。
 */
function describeTask(headline: string, task: TaskItem): string {
  const lines = [
    `${headline} #${task.id} ${task.name}`,
    `Runs ${describeSchedule(task.schedule)}, next ${formatRunAt(task.nextRunAt)}`,
  ];
  if (task.schedule.kind !== 'once') {
    lines.push(`Expires ${task.schedule.expiresOn}`);
  }
  const where =
    task.target.kind === 'resident'
      ? 'In the resident chat'
      : 'In this conversation';
  lines.push(`${where} with ${task.model.model}`);
  return lines.join('\n');
}

/**
 * 四个动作共用的执行壳，构造时绑定会话依赖。
 * 默认模型、默认会话和常驻聊天的判断都要从会话上读。
 * 参数错误和异常都回 success false 加英文说明，不抛异常。
 */
abstract class TaskActionTool implements Tool {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly parameters: JsonSchema;

  constructor(protected readonly deps: BuiltinToolDeps) {}

  async execute(params: Record<string, unknown>): Promise<ToolResult> {
    try {
      return this.run(params);
    } catch (error) {
      return this.reject(`Task tool failed: ${(error as Error).message}`);
    }
  }

  protected abstract run(params: Record<string, unknown>): ToolResult;

  /** 被拒绝的结果，同时留一条日志 */
  protected reject(reason: string): ToolResult {
    Logger.log('TASK', 'Task tool rejected', {
      agentId: this.deps.agentId,
      sessionId: this.deps.sessionId,
      tool: this.name,
      reason,
    });
    return { success: false, content: '', error: reason };
  }
}

/** create，建成功回四行 */
export class TaskCreateTool extends TaskActionTool {
  readonly name = 'create';
  readonly description = TASK_CREATE_DESCRIPTION;
  readonly parameters = TASK_CREATE_PARAMETERS;

  protected run(params: Record<string, unknown>): ToolResult {
    const now = new Date();
    const result = draftFrom(params, this.deps, now, null);
    if ('problem' in result) return this.reject(result.problem);
    const created = createTask(this.deps.agentId, result.draft, now);
    if (!created.ok) {
      return this.reject(
        `Task limit reached (${MAX_TASKS_PER_AGENT}). Run built_in_task__list and delete unused tasks first.`
      );
    }
    Logger.log('TASK', 'Task tool created', {
      agentId: this.deps.agentId,
      sessionId: this.deps.sessionId,
      taskId: created.task.id,
    });
    return { success: true, content: describeTask('Created', created.task) };
  }
}

/** list，第一行给现在时间，每个任务两行，回全部字段供 Agent 原样交给 update */
export class TaskListTool extends TaskActionTool {
  readonly name = 'list';
  readonly description = TASK_LIST_DESCRIPTION;
  readonly parameters = TASK_LIST_PARAMETERS;

  protected run(): ToolResult {
    const tasks = listTasks(this.deps.agentId);
    if (tasks.length === 0) return { success: true, content: 'No tasks yet.' };
    const lines = [`Now ${formatRunAt(Date.now())}`];
    for (const task of tasks) {
      const parts = [
        `#${task.id} ${task.name}`,
        task.status,
        `next ${formatRunAt(task.nextRunAt)}`,
        describeScheduleShort(task.schedule),
      ];
      if (task.schedule.kind !== 'once') {
        parts.push(`expires ${task.schedule.expiresOn}`);
      }
      parts.push(describeTarget(task), task.model.model);
      lines.push(parts.join(', '), `   prompt: ${task.prompt}`);
    }
    return { success: true, content: lines.join('\n') };
  }
}

/** update，只交要改的，不交的保持原样，交了 enabled 再走开关 */
export class TaskUpdateTool extends TaskActionTool {
  readonly name = 'update';
  readonly description = TASK_UPDATE_DESCRIPTION;
  readonly parameters = TASK_UPDATE_PARAMETERS;

  protected run(params: Record<string, unknown>): ToolResult {
    const found = findOwnTask(this.deps, params);
    if ('problem' in found) return this.reject(found.problem);
    const now = new Date();
    let task = found.task;

    const touched = CONTENT_KEYS.filter((key) => key in params);
    if (touched.length > 0) {
      const merged = draftFrom(params, this.deps, now, task);
      if ('problem' in merged) return this.reject(merged.problem);
      task = updateTask(task.id, merged.draft, now) ?? task;
      Logger.log('TASK', 'Task tool updated', {
        agentId: this.deps.agentId,
        taskId: task.id,
        fields: touched,
      });
    }

    // 状态已经一致时不再写，免得把到点还没认领的下一次往后推
    const enabled = params['enabled'];
    let toggled = false;
    if (
      typeof enabled === 'boolean' &&
      enabled !== (task.status === 'active')
    ) {
      task = setTaskEnabled(task.id, enabled, now) ?? task;
      toggled = true;
      Logger.log('TASK', enabled ? 'Task tool resumed' : 'Task tool paused', {
        agentId: this.deps.agentId,
        taskId: task.id,
      });
    }

    // 只动了开关时按结果写第一行，暂停的任务内容没变，一行就够
    const onlyToggle = toggled && touched.length === 0;
    const headline = onlyToggle
      ? task.status === 'active'
        ? 'Resumed'
        : task.status === 'paused'
          ? 'Paused'
          : 'Updated'
      : 'Updated';
    const content =
      onlyToggle && task.status !== 'active'
        ? `${headline} #${task.id} ${task.name}`
        : describeTask(headline, task);
    return { success: true, content };
  }
}

/** delete，删成功回一行 */
export class TaskDeleteTool extends TaskActionTool {
  readonly name = 'delete';
  readonly description = TASK_DELETE_DESCRIPTION;
  readonly parameters = TASK_DELETE_PARAMETERS;

  protected run(params: Record<string, unknown>): ToolResult {
    const found = findOwnTask(this.deps, params);
    if ('problem' in found) return this.reject(found.problem);
    deleteTask(found.task.id);
    Logger.log('TASK', 'Task tool deleted', {
      agentId: this.deps.agentId,
      sessionId: this.deps.sessionId,
      taskId: found.task.id,
    });
    return {
      success: true,
      content: `Deleted #${found.task.id} ${found.task.name}`,
    };
  }
}
