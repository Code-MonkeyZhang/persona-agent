/**
 * @fileoverview 定时任务的形状与校验，desktop 与 server 直接引用，mobile 手抄一份。
 * - 时间和日期都按本机时区书写，不带时区后缀
 * - 移动端仓不依赖本包，形状抄在它的 sync-shapes.ts，改这里要同步改那边
 */
import { z } from 'zod';
import { ModelConfigSchema, type ModelConfig } from './model-config.js';

/** 任务名称的长度上限，表单计数器与 shared 校验共用 */
export const TASK_NAME_MAX_LENGTH = 50;

/** 每个 Agent 最多有几个任务，开着、暂停、结束的都算在内 */
export const MAX_TASKS_PER_AGENT = 40;

/**
 * 任务接口拒绝请求时回的错误码，服务端 AppError 带着它，客户端拿它当 i18n 的 key 查 tasks.errors 下的条目。
 * 值同时是两端语言文件里的 key，改一个要同时改两份语言文件。
 */
export const TASK_ERROR_CODES = {
  invalidDraft: 'task_invalid_draft',
  timeInPast: 'task_time_in_past',
  expiryBeforeToday: 'task_expiry_before_today',
  targetSessionNotFound: 'task_target_session_not_found',
  limitReached: 'task_limit_reached',
  notFound: 'task_not_found',
  runningOrFinished: 'task_running_or_finished',
} as const;

export type TaskErrorCode =
  (typeof TASK_ERROR_CODES)[keyof typeof TASK_ERROR_CODES];

/**
 * 一条校验没过。
 * - code 给客户端翻译
 * - message 给 Agent 读
 */
export interface TaskProblem {
  code: TaskErrorCode;
  message: string;
}

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_STAMP = /^\d{4}-\d{2}-\d{2}$/;
/** HH:mm 形式的 24 小时时间，工具层单独校验一个字段时也用它 */
export const TaskTimeSchema = z.string().regex(HH_MM);
/** YYYY-MM-DD 形式的日期，工具层单独校验一个字段时也用它 */
export const TaskDateSchema = z.string().regex(DATE_STAMP);

/**
 * 任务怎么重复。
 * - 时间与日期都按本机时区，每月几号在当月没有这一天时跳过该月
 * - weekday 是 0 到 6，0 是周日，和 cron 表达式的星期位同一口径
 * - 过期日是最后一天，这一天结束后任务不再触发，不重复的任务没有过期日
 */
export const TaskScheduleSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('daily'),
    time: TaskTimeSchema,
    expiresOn: TaskDateSchema,
  }),
  z.object({
    kind: z.literal('weekly'),
    weekday: z.number().int().min(0).max(6),
    time: TaskTimeSchema,
    expiresOn: TaskDateSchema,
  }),
  z.object({
    kind: z.literal('monthly'),
    monthDay: z.number().int().min(1).max(31),
    time: TaskTimeSchema,
    expiresOn: TaskDateSchema,
  }),
  z.object({
    kind: z.literal('once'),
    date: TaskDateSchema,
    time: TaskTimeSchema,
  }),
]);

/** 在哪个会话里执行，resident 是常驻聊天，session 是绑定的一个已有会话 */
export const TaskTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('resident') }),
  z.object({ kind: z.literal('session'), sessionId: z.string().min(1) }),
]);

/** 新建与修改时提交的内容。模型必填，工具层不传时先补成会话当前模型再走这里 */
export const TaskDraftSchema = z.object({
  name: z.string().trim().min(1).max(TASK_NAME_MAX_LENGTH),
  prompt: z.string().trim().min(1),
  schedule: TaskScheduleSchema,
  target: TaskTargetSchema,
  model: ModelConfigSchema,
});

export type TaskSchedule = z.infer<typeof TaskScheduleSchema>;
export type TaskRepeatKind = TaskSchedule['kind'];
export type TaskTarget = z.infer<typeof TaskTargetSchema>;
export type TaskDraft = z.infer<typeof TaskDraftSchema>;

/**
 * active 到点会触发，paused 不触发但可以重新打开或立即执行，finished 不再有任何一次。
 */
export type TaskStatus = 'active' | 'paused' | 'finished';

/**
 * 任务列表里的一项。
 * - nextRunAt 是毫秒时间戳，只有 active 任务有值，一次性任务投递中途会被短暂置空
 * - 任务不记执行记录，也不记失败次数
 */
export interface TaskItem {
  id: number;
  agentId: string;
  name: string;
  prompt: string;
  schedule: TaskSchedule;
  target: TaskTarget;
  model: ModelConfig;
  status: TaskStatus;
  nextRunAt: number | null;
}
