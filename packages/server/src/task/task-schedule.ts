/**
 * @fileoverview 定时任务的时间计算，全部是纯函数，不碰库也不碰会话，测试不需要起库。
 * - 日历型重复的下一次交给 croner 算，大小月和夏令时由它保证
 * - 一次性不是日历语义，按时间戳直接比
 * - 所有日期和时间都按进程所在时区解释，不带时区后缀
 */
import { Cron } from 'croner';
import { addDays, format } from 'date-fns';
import {
  TASK_ERROR_CODES,
  type TaskProblem,
  type TaskSchedule,
} from '@persona/shared';

type CalendarRepeat = Extract<
  TaskSchedule,
  { kind: 'daily' | 'weekly' | 'monthly' }
>;

/** 把 YYYY-MM-DD 和 HH:mm 拼成本机时区的时刻 */
function localDate(dateStamp: string, time: string): Date {
  const [year, month, day] = dateStamp.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

/**
 * 日历型重复转成五位 cron 表达式，依次是分钟、小时、日、月、星期。
 * 星期位和表单内部一样是 0 到 6，0 是周日，不用换算。
 */
function toCronPattern(schedule: CalendarRepeat): string {
  const [hour, minute] = schedule.time.split(':').map(Number);
  switch (schedule.kind) {
    case 'daily':
      return `${minute} ${hour} * * *`;
    case 'weekly':
      return `${minute} ${hour} * * ${schedule.weekday}`;
    case 'monthly':
      return `${minute} ${hour} ${schedule.monthDay} * *`;
  }
}

/**
 * after 之后的下一次触发，没有返回 null。
 * after 是排他的，恰好落在触发时刻的锚点会得到再下一次，同一次触发因此不会被认领两次。
 */
export function nextRunAt(schedule: TaskSchedule, after: Date): number | null {
  if (schedule.kind === 'once') {
    const at = localDate(schedule.date, schedule.time).getTime();
    return at > after.getTime() ? at : null;
  }
  return (
    new Cron(toCronPattern(schedule), { paused: true })
      .nextRun(after)
      ?.getTime() ?? null
  );
}

/**
 * 过期日当天结束的时间戳，晚于它的触发都不算数。
 * 走日历运算取次日零点而不是加 24 小时，夏令时切换那天一天不是 24 小时。
 */
function expiryEnd(expiresOn: string): number {
  return addDays(localDate(expiresOn, '00:00'), 1).getTime() - 1;
}

/**
 * after 之后第一次落在过期日之前的触发，是任务真正会执行的下一次。
 * 不重复的任务没有过期日，过期日之外的下一次视为没有下一次。
 */
export function firstRunAt(schedule: TaskSchedule, after: Date): number | null {
  const next = nextRunAt(schedule, after);
  if (next === null) return null;
  return schedule.kind === 'once' || next <= expiryEnd(schedule.expiresOn)
    ? next
    : null;
}

/**
 * 时间上的不合法，合法返回 null。
 * - code 给客户端查语言文件
 * - message 给 Agent 看的英文句子，带着真实时间，Agent 据此自己改
 * - 不重复的任务要严格晚于现在，重复的任务过期日不能早于今天
 */
export function scheduleProblem(
  schedule: TaskSchedule,
  now: Date
): TaskProblem | null {
  if (schedule.kind === 'once') {
    const at = localDate(schedule.date, schedule.time);
    if (at.getTime() <= now.getTime()) {
      return {
        code: TASK_ERROR_CODES.timeInPast,
        message: `${format(at, 'yyyy-MM-dd HH:mm')} is in the past. Now is ${format(now, 'yyyy-MM-dd HH:mm')}.`,
      };
    }
    return null;
  }
  if (expiryEnd(schedule.expiresOn) < now.getTime()) {
    return {
      code: TASK_ERROR_CODES.expiryBeforeToday,
      message: `expiresOn ${schedule.expiresOn} is before today. Now is ${format(now, 'yyyy-MM-dd')}.`,
    };
  }
  return null;
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/** 排程的一句话说法，建和改的返回用，例如 every Monday at 09:00 */
export function describeSchedule(schedule: TaskSchedule): string {
  switch (schedule.kind) {
    case 'daily':
      return `every day at ${schedule.time}`;
    case 'weekly':
      return `every ${WEEKDAYS[schedule.weekday]} at ${schedule.time}`;
    case 'monthly':
      return `monthly on day ${schedule.monthDay} at ${schedule.time}`;
    case 'once':
      return `once on ${schedule.date} at ${schedule.time}`;
  }
}

/** 列出时用的短说法，例如 weekly Mon 09:00 */
export function describeScheduleShort(schedule: TaskSchedule): string {
  switch (schedule.kind) {
    case 'daily':
      return `daily ${schedule.time}`;
    case 'weekly':
      return `weekly ${WEEKDAYS[schedule.weekday].slice(0, 3)} ${schedule.time}`;
    case 'monthly':
      return `monthly ${schedule.monthDay} ${schedule.time}`;
    case 'once':
      return `once ${schedule.date} ${schedule.time}`;
  }
}

/** 时间戳在本机时区的 yyyy-MM-dd HH:mm，没有下一次时写一个短横 */
export function formatRunAt(ts: number | null): string {
  return ts === null ? '-' : format(new Date(ts), 'yyyy-MM-dd HH:mm');
}

/** 迟到多久才值得告诉 Agent。正常巡检最多晚 15 秒触发，不到一分钟不算迟到 */
export const LATE_NOTICE_THRESHOLD_MS = 60_000;

/**
 * 迟到的说明句，例如 原定 09:00，迟到了 14 小时。
 * 不到一分钟返回 null，调用方据此不往前缀里加。天数和小时数都向下取整。
 */
export function lateNotice(dueAt: number, now: number): string | null {
  const late = now - dueAt;
  if (late < LATE_NOTICE_THRESHOLD_MS) return null;
  return `原定 ${format(new Date(dueAt), 'HH:mm')}，迟到了 ${describeDuration(late)}`;
}

/** 时长的说法。不到一小时写分钟，不满一天写小时，满一天写天加小时，小时为零时只写天 */
function describeDuration(ms: number): string {
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60_000))} 分钟`;
  if (hours < 24) return `${hours} 小时`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest > 0 ? `${days} 天 ${rest} 小时` : `${days} 天`;
}

/** 不重复的任务唯一的那次时间，重复的任务返回 null。立即执行据此判断这一轮是不是补做 */
export function dueTimeOf(schedule: TaskSchedule): number | null {
  return schedule.kind === 'once'
    ? localDate(schedule.date, schedule.time).getTime()
    : null;
}
