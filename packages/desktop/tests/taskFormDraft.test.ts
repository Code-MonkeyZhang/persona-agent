/**
 * @file 任务表单草稿的纯函数测试
 * 任务与草稿的互逆转换、不重复的任务不带过期时间、能保存的三条规则、接口错误按错误码翻译
 */
import { describe, expect, it, vi } from 'vitest';
import type { TaskItem, TaskSchedule } from '@persona/shared';

vi.mock('@/i18n', () => ({
  default: { language: 'zh-CN' },
}));

import { ApiError } from '@/lib/api';
import {
  canSaveDraft,
  dateStamp,
  defaultDraft,
  describeApiError,
  draftOf,
  localDate,
  scheduleOf,
  stampOf,
  toTaskDraft,
} from '@/components/tasks/taskShared';

const GLM = { provider: 'zhipu', model: 'glm-4.6' };

/** 造一个任务，只关心排程、会话与模型 */
function item(
  schedule: TaskSchedule,
  target: TaskItem['target'] = { kind: 'resident' }
): TaskItem {
  return {
    id: 7,
    agentId: 'a1',
    name: '喝水提醒',
    prompt: '提醒我喝水',
    schedule,
    target,
    model: GLM,
    status: 'active',
    nextRunAt: 1,
  };
}

const DAILY: TaskSchedule = {
  kind: 'daily',
  time: '08:00',
  expiresOn: '2099-06-30',
};
const WEEKLY: TaskSchedule = {
  kind: 'weekly',
  weekday: 0,
  time: '20:00',
  expiresOn: '2099-01-31',
};
const MONTHLY: TaskSchedule = {
  kind: 'monthly',
  monthDay: 31,
  time: '09:00',
  expiresOn: '2099-12-31',
};
const ONCE: TaskSchedule = { kind: 'once', date: '2026-12-05', time: '10:00' };

/** 假翻译，带插值，查不到的 key 走 defaultValue */
const t = (key: string, values?: Record<string, unknown>) => {
  const dict: Record<string, string> = {
    'tasks.actionFailed': '操作失败，请重试',
    'tasks.errors.task_time_in_past': '这个时间已经过去了，选一个以后的时间',
    'tasks.errors.task_limit_reached': '任务满了，最多 40 个',
  };
  const hit = dict[key] ?? String(values?.['defaultValue'] ?? key);
  return hit.replace(/{{(\w+)}}/g, (_, name: string) => String(values?.[name]));
};

describe('draftOf 与 scheduleOf', () => {
  it('四种排程往返不变，不重复的任务没有 expiresOn', () => {
    for (const schedule of [DAILY, WEEKLY, MONTHLY, ONCE]) {
      const draft = draftOf(item(schedule));
      expect(scheduleOf(draft)).toEqual(schedule);
    }
    const once = draftOf(item(ONCE));
    expect('expiresOn' in scheduleOf(once)).toBe(false);
    // 用不到的字段留着默认值，切到别的重复方式时有东西可用
    expect(once.weekday).toBe(1);
    expect(once.monthDay).toBe(1);
    expect(once.expiresOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('绑定的会话与会话编号一起摊开', () => {
    const draft = draftOf(item(DAILY, { kind: 'session', sessionId: 's1' }));
    expect(draft.target).toBe('session');
    expect(draft.sessionId).toBe('s1');
    expect(
      toTaskDraft({ ...draft, name: ' x ', prompt: ' y ' })?.target
    ).toEqual({ kind: 'session', sessionId: 's1' });
  });
});

describe('defaultDraft', () => {
  it('重复每天，会话常驻聊天，星期与日期是周一和 1 号，时间和日期都是合法的形状', () => {
    const draft = defaultDraft(GLM);
    expect(draft.repeat).toBe('daily');
    expect(draft.target).toBe('resident');
    expect(draft.weekday).toBe(1);
    expect(draft.monthDay).toBe(1);
    expect(draft.time).toMatch(/^\d{2}:\d{2}$/);
    expect(draft.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(draft.expiresOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('dateStamp 走日历运算，跨月跨年都落在正确的日子', () => {
    const base = new Date(2026, 11, 1, 9, 5);
    expect(dateStamp(1, base)).toBe('2026-12-02');
    expect(dateStamp(7, base)).toBe('2026-12-08');
    expect(dateStamp(-1, new Date(2026, 0, 1))).toBe('2025-12-31');
  });
});

describe('canSaveDraft 与 toTaskDraft', () => {
  const valid = { ...defaultDraft(GLM), name: '喝水', prompt: '提醒我' };

  it('三条都满足才能保存', () => {
    expect(canSaveDraft(valid)).toBe(true);
    expect(canSaveDraft({ ...valid, name: '   ' })).toBe(false);
    expect(canSaveDraft({ ...valid, prompt: '' })).toBe(false);
    expect(canSaveDraft({ ...valid, model: null })).toBe(false);
  });

  it('能保存时收成接口要的形状并去掉两头空白，不能保存时返回 null', () => {
    const payload = toTaskDraft({
      ...valid,
      name: '  喝水  ',
      prompt: ' 提醒 ',
    });
    expect(payload).toEqual({
      name: '喝水',
      prompt: '提醒',
      schedule: scheduleOf(valid),
      target: { kind: 'resident' },
      model: GLM,
    });
    expect(toTaskDraft({ ...valid, model: null })).toBeNull();
  });
});

describe('日期与时刻的互转', () => {
  it('日期戳加时间拼成本机时刻，再写回日期戳', () => {
    const date = localDate('2026-12-05', '10:30');
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([
      2026, 11, 5,
    ]);
    expect([date.getHours(), date.getMinutes()]).toEqual([10, 30]);
    expect(stampOf(date)).toBe('2026-12-05');
  });
});

describe('describeApiError', () => {
  it('带错误码的 ApiError 查到对应文案', () => {
    expect(
      describeApiError(new ApiError(400, 'x', 'task_time_in_past'), t)
    ).toBe('这个时间已经过去了，选一个以后的时间');
    expect(
      describeApiError(new ApiError(409, 'x', 'task_limit_reached'), t)
    ).toBe('任务满了，最多 40 个');
  });

  it('没有错误码的 ApiError、普通 Error 和没见过的码都回兜底那句', () => {
    expect(describeApiError(new ApiError(500, 'boom'), t)).toBe(
      '操作失败，请重试'
    );
    expect(describeApiError(new Error('network'), t)).toBe('操作失败，请重试');
    expect(describeApiError(new ApiError(400, 'x', 'never_seen'), t)).toBe(
      '操作失败，请重试'
    );
  });
});
