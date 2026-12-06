/**
 * @file src/renderer/components/tasks/taskShared.ts
 * @description 任务页各处共用的纯函数，排程与时间的文案、草稿与任务的互转、接口错误的翻译都在这里，界面只管摆位置。
 * 只放和任务有关的纯函数，不碰 store，测试不用渲染。
 */

import type {
  ModelConfig,
  TaskDraft,
  TaskItem,
  TaskRepeatKind,
  TaskSchedule,
} from '@persona/shared';
import i18n from '../../i18n';
import { ApiError } from '../../lib/api';

/** 翻译函数的极简签名，react-i18next 的 t 和测试里的假函数都满足 */
export type Translate = (
  key: string,
  values?: Record<string, unknown>
) => string;

/** 相对说法的零件，weekday 是目标落在星期几，0 是周日，days 是距今天几天 */
export interface NextRunParts {
  kind: 'today' | 'tomorrow' | 'afterTomorrow' | 'weekday' | 'later';
  weekday: number;
  days: number;
}

/**
 * 把时间戳折成相对说法的零件。
 * 日期按本机时区的零点比，不按毫秒差比，夏令时切换那天相差的时长不是 24 小时，按自然日算才对。
 * 两天以内是今天、明天、后天，三天到六天写星期几，七天起写几天后。
 */
export function nextRunParts(
  ts: number,
  now: number = Date.now()
): NextRunParts {
  const midnight = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round(
    (midnight(new Date(ts)) - midnight(new Date(now))) / 86_400_000
  );
  const weekday = new Date(ts).getDay();
  if (days <= 0) return { kind: 'today', weekday, days: 0 };
  if (days === 1) return { kind: 'tomorrow', weekday, days };
  if (days === 2) return { kind: 'afterTomorrow', weekday, days };
  if (days <= 6) return { kind: 'weekday', weekday, days };
  return { kind: 'later', weekday, days };
}

/** 2026-12-06 是周日，从它往后数天数就得到对应的星期 */
const SUNDAY = new Date(2026, 11, 6);

/** 星期名按界面语言走 Intl，不另写七条文案。短名在中文得到 周一，在英文得到 Mon */
export function weekdayName(weekday: number): string {
  const date = new Date(
    SUNDAY.getFullYear(),
    SUNDAY.getMonth(),
    SUNDAY.getDate() + weekday
  );
  return new Intl.DateTimeFormat(i18n.language, { weekday: 'short' }).format(
    date
  );
}

/** 排程文案，如 每天 09:00、每周一 20:00、每月 1 日 09:00，不重复的任务直接写日期加时间 */
export function scheduleLabel(schedule: TaskSchedule, t: Translate): string {
  switch (schedule.kind) {
    case 'daily':
      return t('tasks.schedule.daily', { time: schedule.time });
    case 'weekly':
      return t('tasks.schedule.weekly', {
        weekday: weekdayName(schedule.weekday),
        time: schedule.time,
      });
    case 'monthly':
      return t('tasks.schedule.monthly', {
        day: schedule.monthDay,
        time: schedule.time,
      });
    case 'once': {
      const [, month, day] = schedule.date.split('-');
      return `${t('tasks.date.md', { month, day })} ${schedule.time}`;
    }
  }
}

/**
 * 卡片右侧的下一次执行文案，前面是相对日子后面是几点。
 * 开关关着的与不重复的任务没有可写的下一次，返回空串。
 * now 是比较相对日子的基准，默认取当前时间，测试可以传固定值。
 */
export function nextRunLabel(
  task: TaskItem,
  t: Translate,
  now: number = Date.now()
): string {
  if (
    task.status !== 'active' ||
    task.nextRunAt === null ||
    task.schedule.kind === 'once'
  ) {
    return '';
  }
  const parts = nextRunParts(task.nextRunAt, now);
  const day =
    parts.kind === 'today'
      ? t('tasks.next.today')
      : parts.kind === 'tomorrow'
        ? t('tasks.next.tomorrow')
        : parts.kind === 'afterTomorrow'
          ? t('tasks.next.afterTomorrow')
          : parts.kind === 'weekday'
            ? weekdayName(parts.weekday)
            : t('tasks.next.later', { count: parts.days });
  const at = new Date(task.nextRunAt);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return `${day} ${time}`;
}

/** 日期戳 YYYY-MM-DD 与时间 HH:mm 拼成本机时区的时刻 */
export function localDate(dateStamp: string, time: string): Date {
  const [year, month, day] = dateStamp.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

/** 时刻写回日期戳 YYYY-MM-DD */
export function stampOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 新建任务的默认过期天数 */
export const DEFAULT_EXPIRE_DAYS = 7;

/** 从某个时刻起偏移若干天的日期戳，走日历运算而不是加毫秒，跨月跨年与夏令时切换日都落在正确的日子 */
export function dateStamp(offsetDays: number, base: Date = new Date()): string {
  return stampOf(
    new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays)
  );
}

/**
 * 表单草稿把重复方式与执行位置拆成平铺的字段。
 * 切换重复方式时，已经选好的时间、星期与日期都留着，切回去不用重选。
 * 模型可能带不出默认值，所以可以为 null。
 */
export interface FormDraft {
  name: string;
  prompt: string;
  repeat: TaskRepeatKind;
  time: string;
  date: string;
  weekday: number;
  monthDay: number;
  expiresOn: string;
  target: 'resident' | 'session';
  sessionId: string;
  model: ModelConfig | null;
}

/** 新建任务的草稿。重复每天，时间现在，日期明天，过期七天后，会话常驻聊天 */
export function defaultDraft(model: ModelConfig | null): FormDraft {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    name: '',
    prompt: '',
    repeat: 'daily',
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    date: dateStamp(1, now),
    weekday: 1,
    monthDay: 1,
    expiresOn: dateStamp(DEFAULT_EXPIRE_DAYS, now),
    target: 'resident',
    sessionId: '',
    model,
  };
}

/** 任务摊成草稿，编辑时用。从默认草稿起步，只覆盖任务上有的字段，当前重复方式用不到的字段留着默认值 */
export function draftOf(task: TaskItem): FormDraft {
  const { schedule, target } = task;
  return {
    ...defaultDraft(task.model),
    name: task.name,
    prompt: task.prompt,
    repeat: schedule.kind,
    time: schedule.time,
    ...(schedule.kind === 'once'
      ? { date: schedule.date }
      : { expiresOn: schedule.expiresOn }),
    ...(schedule.kind === 'weekly' ? { weekday: schedule.weekday } : {}),
    ...(schedule.kind === 'monthly' ? { monthDay: schedule.monthDay } : {}),
    target: target.kind,
    sessionId: target.kind === 'session' ? target.sessionId : '',
  };
}

/** 草稿的重复方式收成排程，不重复的任务不带过期时间 */
export function scheduleOf(draft: FormDraft): TaskSchedule {
  switch (draft.repeat) {
    case 'once':
      return { kind: 'once', date: draft.date, time: draft.time };
    case 'daily':
      return { kind: 'daily', time: draft.time, expiresOn: draft.expiresOn };
    case 'weekly':
      return {
        kind: 'weekly',
        weekday: draft.weekday,
        time: draft.time,
        expiresOn: draft.expiresOn,
      };
    case 'monthly':
      return {
        kind: 'monthly',
        monthDay: draft.monthDay,
        time: draft.time,
        expiresOn: draft.expiresOn,
      };
  }
}

/**
 * 草稿能发给接口的条件只有三条：名称去空白非空、需求说明去空白非空、模型有值。
 * 绑定的会话还在不在这里不查，服务端拒绝时会给出换一个会话的提示，保存键灰着反而没有提示。
 * 类型上顺带声明模型非空，收草稿时不用再判一次。
 */
export function canSaveDraft(
  draft: FormDraft
): draft is FormDraft & { model: ModelConfig } {
  return (
    draft.name.trim() !== '' &&
    draft.prompt.trim() !== '' &&
    draft.model !== null
  );
}

/** 草稿收成接口要的形状，名称与需求说明去掉两头的空白。三条不满足返回 null */
export function toTaskDraft(draft: FormDraft): TaskDraft | null {
  if (!canSaveDraft(draft)) return null;
  return {
    name: draft.name.trim(),
    prompt: draft.prompt.trim(),
    schedule: scheduleOf(draft),
    target:
      draft.target === 'session'
        ? { kind: 'session', sessionId: draft.sessionId }
        : { kind: 'resident' },
    model: draft.model,
  };
}

/**
 * 把接口错误翻译成给用户看的一句话。有错误码就拿它当 key 查语言文件，查不到或者没有码就用兜底那句。
 * 错误码的值就是 tasks.errors 下的 key，中间不需要映射表。
 */
export function describeApiError(error: unknown, t: Translate): string {
  const fallback = t('tasks.actionFailed');
  const code = error instanceof ApiError ? error.code : undefined;
  return code
    ? t(`tasks.errors.${code}`, { defaultValue: fallback })
    : fallback;
}
