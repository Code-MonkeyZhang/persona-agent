/**
 * @file 任务文案纯函数测试
 * 排程的四种说法、下一次执行的五档相对说法、开关关着与不重复返回空
 */
import { describe, expect, it, vi } from 'vitest';
import type { TaskItem, TaskSchedule } from '@persona/shared';

vi.mock('@/i18n', () => ({
  default: { language: 'zh-CN' },
}));

import {
  nextRunLabel,
  nextRunParts,
  scheduleLabel,
  weekdayName,
} from '@/components/tasks/taskShared';

/** 假翻译，按 zh-CN 的文案插值，key 不在表里就原样返回好让断言暴露 */
const t = (key: string, values?: Record<string, unknown>) => {
  const dict: Record<string, string> = {
    'tasks.schedule.daily': '每天 {{time}}',
    'tasks.schedule.weekly': '每{{weekday}} {{time}}',
    'tasks.schedule.monthly': '每月 {{day}} 日 {{time}}',
    'tasks.date.md': '{{month}} 月 {{day}} 日',
    'tasks.next.today': '今天',
    'tasks.next.tomorrow': '明天',
    'tasks.next.afterTomorrow': '后天',
    'tasks.next.later': '{{count}} 天后',
  };
  return (dict[key] ?? key).replace(/{{(\w+)}}/g, (_, name: string) =>
    String(values?.[name])
  );
};

/** 2026-12-01 是周二，拿它当今天 */
const TUESDAY = new Date(2026, 11, 1, 12);
/** 今天往后数 n 天的九点 */
const at = (days: number) => new Date(2026, 11, 1 + days, 9).getTime();

/** 造一个任务，只关心排程、状态和下一次 */
function item(
  schedule: TaskSchedule,
  status: TaskItem['status'] = 'active',
  nextRunAt: number | null = at(1)
): TaskItem {
  return {
    id: 1,
    agentId: 'a1',
    name: 'n',
    prompt: 'p',
    schedule,
    target: { kind: 'resident' },
    model: { provider: 'zhipu', model: 'glm-4.6' },
    status,
    nextRunAt,
  };
}

const DAILY: TaskSchedule = {
  kind: 'daily',
  time: '09:00',
  expiresOn: '2099-06-30',
};

describe('scheduleLabel', () => {
  it('四种排程各一句', () => {
    expect(scheduleLabel(DAILY, t)).toBe('每天 09:00');
    expect(
      scheduleLabel(
        { kind: 'weekly', weekday: 1, time: '20:00', expiresOn: '2099-06-30' },
        t
      )
    ).toBe('每周一 20:00');
    expect(
      scheduleLabel(
        {
          kind: 'monthly',
          monthDay: 31,
          time: '09:00',
          expiresOn: '2099-06-30',
        },
        t
      )
    ).toBe('每月 31 日 09:00');
    expect(
      scheduleLabel({ kind: 'once', date: '2026-11-30', time: '10:00' }, t)
    ).toBe('11 月 30 日 10:00');
  });

  it('星期名走 Intl，周日是 0', () => {
    expect(weekdayName(0)).toBe('周日');
    expect(weekdayName(1)).toBe('周一');
    expect(weekdayName(6)).toBe('周六');
  });
});

describe('nextRunParts', () => {
  it('今天、明天、后天、三天到六天、七天起五档，按自然日算不按毫秒差', () => {
    const now = TUESDAY.getTime();
    expect(nextRunParts(at(0), now).kind).toBe('today');
    expect(nextRunParts(at(1), now).kind).toBe('tomorrow');
    expect(nextRunParts(at(2), now).kind).toBe('afterTomorrow');
    expect(nextRunParts(at(3), now)).toEqual({
      kind: 'weekday',
      weekday: 5,
      days: 3,
    });
    expect(nextRunParts(at(6), now).kind).toBe('weekday');
    expect(nextRunParts(at(7), now)).toEqual({
      kind: 'later',
      weekday: 2,
      days: 7,
    });
    // 已经过去的时刻也算今天
    expect(nextRunParts(new Date(2026, 11, 1, 0, 5).getTime(), now).kind).toBe(
      'today'
    );
  });

  it('跨过零点就算下一天，哪怕只差十分钟', () => {
    expect(
      nextRunParts(
        new Date(2026, 11, 2, 0, 5).getTime(),
        new Date(2026, 11, 1, 23, 55).getTime()
      ).days
    ).toBe(1);
  });
});

describe('nextRunLabel', () => {
  it('开着的重复任务写相对日子加几点', () => {
    const now = TUESDAY.getTime();
    expect(nextRunLabel(item(DAILY, 'active', at(0)), t, now)).toBe(
      '今天 09:00'
    );
    expect(nextRunLabel(item(DAILY, 'active', at(1)), t, now)).toBe(
      '明天 09:00'
    );
    expect(nextRunLabel(item(DAILY, 'active', at(2)), t, now)).toBe(
      '后天 09:00'
    );
    expect(nextRunLabel(item(DAILY, 'active', at(3)), t, now)).toBe(
      '周五 09:00'
    );
    expect(nextRunLabel(item(DAILY, 'active', at(7)), t, now)).toBe(
      '7 天后 09:00'
    );
  });

  it('开关关着、不重复、没有下一次的都返回空', () => {
    expect(nextRunLabel(item(DAILY, 'paused', null), t)).toBe('');
    expect(nextRunLabel(item(DAILY, 'finished', null), t)).toBe('');
    expect(
      nextRunLabel(
        item(
          { kind: 'once', date: '2026-12-03', time: '09:00' },
          'active',
          at(1)
        ),
        t
      )
    ).toBe('');
    expect(nextRunLabel(item(DAILY, 'active', null), t)).toBe('');
  });
});
