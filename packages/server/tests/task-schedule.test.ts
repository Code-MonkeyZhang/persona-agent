/**
 * @fileoverview 定时任务时间计算的单元测试，全部是纯函数，不需要起库。
 *
 * 覆盖：四种排程的下一次与排他锚点、过期日当天的触发算数、夏令时切换日的过期截止时刻、
 * 两种时间不合法的错误码与句子、两种描述、迟到说明的几档时长、补做时间的取值。
 * 运行：`bun test ./tests/task-schedule.test.ts`
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import {
  TASK_ERROR_CODES,
  type TaskSchedule,
  type TaskRepeatKind,
} from '@persona/shared';
import {
  describeSchedule,
  describeScheduleShort,
  dueTimeOf,
  firstRunAt,
  formatRunAt,
  lateNotice,
  nextRunAt,
  scheduleProblem,
} from '../src/task/task-schedule.js';

/** 本机时区的某个时刻 */
function at(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0
): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

/** 造一份排程，默认每天九点，2027 年六月底过期 */
function schedule(kind: TaskRepeatKind): TaskSchedule {
  switch (kind) {
    case 'weekly':
      return { kind, weekday: 1, time: '09:00', expiresOn: '2027-01-31' };
    case 'monthly':
      return { kind, monthDay: 31, time: '09:00', expiresOn: '2027-12-31' };
    case 'once':
      return { kind, date: '2026-12-03', time: '09:00' };
    default:
      return { kind, time: '09:00', expiresOn: '2027-06-30' };
  }
}

describe('nextRunAt', () => {
  it('当天的九点还没到，下一次是当天', () => {
    expect(nextRunAt(schedule('daily'), at(2026, 12, 1, 8))).toBe(
      at(2026, 12, 1, 9).getTime()
    );
  });

  it('锚点恰好是触发时刻，得到再下一次', () => {
    expect(nextRunAt(schedule('daily'), at(2026, 12, 1, 9))).toBe(
      at(2026, 12, 2, 9).getTime()
    );
  });

  it('每周一，锚点是周一九点整得到下周一', () => {
    // 2026-11-30 是周一
    expect(nextRunAt(schedule('weekly'), at(2026, 11, 30, 9))).toBe(
      at(2026, 12, 7, 9).getTime()
    );
  });

  it('每月 31 号，二月一号之后是三月三十一号', () => {
    expect(nextRunAt(schedule('monthly'), at(2026, 2, 1))).toBe(
      at(2026, 3, 31, 9).getTime()
    );
  });

  it('一次性任务的锚点恰好等于触发时刻，没有下一次', () => {
    const once = schedule('once');
    expect(nextRunAt(once, at(2026, 12, 3, 9))).toBeNull();
    expect(nextRunAt(once, at(2026, 12, 3, 8))).toBe(
      at(2026, 12, 3, 9).getTime()
    );
  });
});

describe('firstRunAt', () => {
  const daily = { kind: 'daily', time: '09:00', expiresOn: '2026-12-03' };

  it('过期日当天的触发算数', () => {
    expect(firstRunAt(daily, at(2026, 12, 3, 8))).toBe(
      at(2026, 12, 3, 9).getTime()
    );
  });

  it('过期日之后的触发返回 null', () => {
    expect(firstRunAt(daily, at(2026, 12, 3, 9))).toBeNull();
  });

  it('不重复的任务没有过期日', () => {
    expect(firstRunAt(schedule('once'), at(2026, 12, 1))).toBe(
      at(2026, 12, 3, 9).getTime()
    );
  });
});

describe('夏令时切换日', () => {
  const originalTz = process.env.TZ;
  // 2026-03-08 两点进入夏令时，03-07 这一天只有 23 小时
  const daily = { kind: 'daily', time: '00:30', expiresOn: '2026-03-07' };

  // bun test 默认在 UTC 下跑，还原时显式写回而不是删掉变量，删掉会落到系统时区
  beforeEach(() => {
    process.env.TZ = 'America/New_York';
  });
  afterEach(() => {
    process.env.TZ = originalTz ?? 'UTC';
  });

  it('过期日的截止时刻落在次日零点前一刻，不是 24 小时之后', () => {
    expect(firstRunAt(daily, at(2026, 3, 7, 0))).toBe(
      at(2026, 3, 7, 0, 30).getTime()
    );
    expect(firstRunAt(daily, at(2026, 3, 7, 1))).toBeNull();
  });

  it('过期日当天的最后一刻仍然合法，次日凌晨起不合法', () => {
    expect(scheduleProblem(daily, at(2026, 3, 7, 23, 59))).toBeNull();
    expect(scheduleProblem(daily, at(2026, 3, 8, 0, 0))?.code).toBe(
      TASK_ERROR_CODES.expiryBeforeToday
    );
  });
});

describe('scheduleProblem', () => {
  it('不重复的时间已经过去，句子里带着真实时间', () => {
    const problem = scheduleProblem(
      { kind: 'once', date: '2026-12-01', time: '08:00' },
      at(2026, 12, 1, 14, 5)
    );
    expect(problem?.code).toBe(TASK_ERROR_CODES.timeInPast);
    expect(problem?.message).toBe(
      '2026-12-01 08:00 is in the past. Now is 2026-12-01 14:05.'
    );
  });

  it('不重复的时间恰好等于现在也算过去', () => {
    expect(scheduleProblem(schedule('once'), at(2026, 12, 3, 9))?.code).toBe(
      TASK_ERROR_CODES.timeInPast
    );
  });

  it('过期日早于今天，句子里带着今天的日期', () => {
    const problem = scheduleProblem(
      { kind: 'daily', time: '09:00', expiresOn: '2026-11-30' },
      at(2026, 12, 1, 14, 5)
    );
    expect(problem?.code).toBe(TASK_ERROR_CODES.expiryBeforeToday);
    expect(problem?.message).toBe(
      'expiresOn 2026-11-30 is before today. Now is 2026-12-01.'
    );
  });

  it('过期日是今天，合法', () => {
    expect(
      scheduleProblem(
        { kind: 'daily', time: '09:00', expiresOn: '2026-12-01' },
        at(2026, 12, 1, 14, 5)
      )
    ).toBeNull();
  });
});

describe('描述', () => {
  it('一句话说法', () => {
    expect(describeSchedule(schedule('daily'))).toBe('every day at 09:00');
    expect(describeSchedule(schedule('weekly'))).toBe('every Monday at 09:00');
    expect(describeSchedule(schedule('monthly'))).toBe(
      'monthly on day 31 at 09:00'
    );
    expect(describeSchedule(schedule('once'))).toBe(
      'once on 2026-12-03 at 09:00'
    );
  });

  it('短说法', () => {
    expect(describeScheduleShort(schedule('daily'))).toBe('daily 09:00');
    expect(describeScheduleShort(schedule('weekly'))).toBe('weekly Mon 09:00');
    expect(describeScheduleShort(schedule('monthly'))).toBe('monthly 31 09:00');
    expect(describeScheduleShort(schedule('once'))).toBe(
      'once 2026-12-03 09:00'
    );
  });

  it('周日的短名是 Sun', () => {
    expect(
      describeScheduleShort({
        kind: 'weekly',
        weekday: 0,
        time: '09:00',
        expiresOn: '2027-01-31',
      })
    ).toBe('weekly Sun 09:00');
  });
});

describe('formatRunAt', () => {
  it('按本机时区写年月日时分', () => {
    expect(formatRunAt(at(2026, 12, 2, 8).getTime())).toBe('2026-12-02 08:00');
  });

  it('没有下一次写短横', () => {
    expect(formatRunAt(null)).toBe('-');
  });
});

describe('lateNotice', () => {
  const HOUR = 3_600_000;
  /** 在用例体内取值，和被测函数处在同一个时区 */
  const dueAt = () => at(2026, 12, 1, 9).getTime();

  it('迟到 30 秒不算迟到', () => {
    const due = dueAt();
    expect(lateNotice(due, due + 30_000)).toBeNull();
  });

  it('迟到 14 小时，句子带原定时间和迟到时长', () => {
    const due = dueAt();
    expect(lateNotice(due, due + 14 * HOUR)).toBe('原定 09:00，迟到了 14 小时');
  });

  it('迟到 26 小时写成天加小时', () => {
    const due = dueAt();
    expect(lateNotice(due, due + 26 * HOUR)).toBe(
      '原定 09:00，迟到了 1 天 2 小时'
    );
  });

  it('迟到整两天只写天', () => {
    const due = dueAt();
    expect(lateNotice(due, due + 48 * HOUR)).toBe('原定 09:00，迟到了 2 天');
  });
});

describe('dueTimeOf', () => {
  it('不重复的任务是日期加时间', () => {
    expect(dueTimeOf(schedule('once'))).toBe(at(2026, 12, 3, 9).getTime());
  });

  it('重复的三种都是 null', () => {
    expect(dueTimeOf(schedule('daily'))).toBeNull();
    expect(dueTimeOf(schedule('weekly'))).toBeNull();
    expect(dueTimeOf(schedule('monthly'))).toBeNull();
  });
});
