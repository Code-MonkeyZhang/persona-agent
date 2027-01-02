/**
 * @fileoverview 待注入缓冲与注入文本形态单元测试
 */

import { describe, it, expect } from 'bun:test';

import {
  addPendingInput,
  drainPendingInputs,
  hasPendingInputs,
} from '../src/server/services/pending-input-service.js';
import {
  formatOriginForAgent,
  formatPendingInputForAgent,
  originKindOfRole,
  toOriginMessage,
} from '../src/agent/inject.js';

describe('pending-input-service', () => {
  it('写入后按序取出并生成 id，取空后再次取出为空', () => {
    const sessionId = `pending-test-${crypto.randomUUID()}`;
    addPendingInput(sessionId, { source: 'user', content: '第一条' });
    const app = addPendingInput(sessionId, {
      source: 'app',
      sourceName: 'pomodoro-timer',
      content: '番茄钟完成',
    });

    expect(app.id).toBeTruthy();
    expect(hasPendingInputs(sessionId)).toBe(true);

    const drained = drainPendingInputs(sessionId);
    expect(drained).toHaveLength(2);
    expect(drained[0]!.content).toBe('第一条');
    expect(drained[1]!.sourceName).toBe('pomodoro-timer');
    // 缓冲已取空，且未注册的会话查询与取空不抛错
    expect(hasPendingInputs(sessionId)).toBe(false);
    expect(drainPendingInputs(sessionId)).toHaveLength(0);
    expect(drainPendingInputs(`no-such-${crypto.randomUUID()}`)).toHaveLength(
      0
    );
  });
});

describe('inject', () => {
  it('App 通知按描述表拼来源前缀', () => {
    expect(formatOriginForAgent({ kind: 'app', name: '番茄钟' }, '完成')).toBe(
      '[来自应用「番茄钟」的事件] 完成'
    );
  });

  it('定时任务触发带任务名，准时没有迟到说明，迟到时多一句', () => {
    expect(
      formatOriginForAgent({ kind: 'task', name: '喝水' }, '该喝水了')
    ).toBe('[定时任务「喝水」到点了] 该喝水了');
    expect(
      formatOriginForAgent(
        { kind: 'task', name: '喝水', late: '原定 09:00，迟到了 14 小时' },
        '该喝水了'
      )
    ).toBe('[定时任务「喝水」到点了，原定 09:00，迟到了 14 小时] 该喝水了');
  });

  it('落盘只存原文和来源名，角色按来源查表，角色也能反查来源', () => {
    expect(toOriginMessage({ kind: 'app', name: '番茄钟' }, '完成')).toEqual({
      role: 'app_notification',
      source: '番茄钟',
      content: '完成',
    });
    expect(
      toOriginMessage({ kind: 'task', name: '喝水', late: '迟到' }, '该喝水了')
    ).toEqual({ role: 'task_trigger', source: '喝水', content: '该喝水了' });
    expect(originKindOfRole('app_notification')).toBe('app');
    expect(originKindOfRole('task_trigger')).toBe('task');
    expect(originKindOfRole('user')).toBeUndefined();
  });

  it('用户插话保持原话零包装，App 通知按来源分派', () => {
    expect(
      formatPendingInputForAgent({ id: 'x', source: 'user', content: '继续' })
    ).toBe('继续');
    expect(
      formatPendingInputForAgent({
        id: 'x',
        source: 'app',
        content: '通知内容',
      })
    ).toContain('[来自应用「app」的事件]');
  });
});
