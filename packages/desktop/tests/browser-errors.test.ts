/**
 * @file 引擎错误映射的纯函数测试，覆盖映射表的每一行。
 * stale_ref 由引擎自己抛出，定位超时是 element_not_ready，脚本上下文被毁与截止时刻先到是
 * outcome_unknown，标签关掉与渲染进程崩溃是 tab_closed，其余是 failed。
 */
import { describe, expect, it } from 'vitest';
import { errors as playwrightErrors } from 'playwright-core';
import {
  BrowserError,
  DeadlineReached,
  isContextDestroyed,
  toActionError,
} from '../src/main/browser/errors';

describe('toActionError', () => {
  it('已经带码的失败原样放行，失效编号就是这样产生的', () => {
    const stale = new BrowserError(
      'stale_ref',
      'ref e12 is not in the last snapshot'
    );

    expect(toActionError(stale)).toBe(stale);
    expect(
      toActionError(new BrowserError('busy', 'waiting in line'))
    ).toMatchObject({
      code: 'busy',
    });
  });

  it('定位器的动作超时，有目标时是 element_not_ready 并带上那一行', () => {
    const line = '- button "搜索" [ref=e12]';

    const failure = toActionError(new playwrightErrors.TimeoutError(), {
      target: line,
    });

    expect(failure.code).toBe('element_not_ready');
    expect(failure.message).toContain(line);
  });

  it('没有目标的超时不冒充元素没有就绪，落 failed', () => {
    expect(toActionError(new playwrightErrors.TimeoutError()).code).toBe(
      'failed'
    );
  });

  it('页面跳转毁掉脚本上下文，重试仍失败时是 outcome_unknown', () => {
    for (const message of [
      'Execution context was destroyed, most likely because of a navigation.',
      'Cannot find context with specified id',
      'Frame was detached',
    ]) {
      expect(isContextDestroyed(new Error(message))).toBe(true);
      expect(toActionError(new Error(message)).code).toBe('outcome_unknown');
    }
    expect(isContextDestroyed(new Error('something else'))).toBe(false);
  });

  it('只读取数时脚本上下文被毁是 failed，取数没有生效与否的问题', () => {
    const error = new Error(
      'Execution context was destroyed, most likely because of a navigation.'
    );
    const failure = toActionError(error, { readOnly: true });
    expect(failure.code).toBe('failed');
    expect(failure.message).toBe(error.message);
    // 截止时刻先到不区分读写，都是结果未知
    expect(toActionError(new DeadlineReached(), { readOnly: true }).code).toBe(
      'outcome_unknown'
    );
    // 标签关了优先于一切
    expect(toActionError(error, { readOnly: true, closed: true }).code).toBe(
      'tab_closed'
    );
  });

  it('动作发出后截止时刻才到是 outcome_unknown', () => {
    expect(toActionError(new DeadlineReached()).code).toBe('outcome_unknown');
  });

  it('标签被关掉或渲染进程崩溃后落在途动作上是 tab_closed，压过超时', () => {
    const timeout = new playwrightErrors.TimeoutError();

    expect(toActionError(timeout, { closed: true }).code).toBe('tab_closed');
    expect(
      toActionError(
        new Error('Target page, context or browser has been closed')
      ).code
    ).toBe('tab_closed');
    // 没关的标签上同样的超时仍是 failed
    expect(toActionError(timeout, { closed: false }).code).toBe('failed');
  });

  it('连接失败与其它错误是 failed，原始信息保留', () => {
    const failure = toActionError(new Error('Protocol error'));

    expect(failure.code).toBe('failed');
    expect(failure.message).toBe('Protocol error');
    expect(toActionError('plain text').message).toBe('plain text');
  });
});
