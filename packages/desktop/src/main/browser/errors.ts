/**
 * @fileoverview 引擎的错误码与原始错误到错误码的映射，纯函数，不依赖 Electron。
 *
 * 动作抛出的 Playwright 错误、截止时刻与标签的关闭都在这里收成带码的失败，
 * 服务端的工具层按码给模型固定的话。
 */

import { errors as playwrightErrors } from 'playwright-core';
import type { BrowserErrorCode } from '@persona/shared';

/** 引擎自己给出的带码失败，原样变成应答里的 error */
export class BrowserError extends Error {
  constructor(
    readonly code: BrowserErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'BrowserError';
  }
}

/** 动作做到一半截止时刻先到，动作有没有生效不知道 */
export class DeadlineReached extends Error {
  constructor() {
    super('deadline reached before the action settled');
    this.name = 'DeadlineReached';
  }
}

/** 动作出错时引擎知道的现场 */
export interface ActionErrorContext {
  /** 标签在动作途中被关掉或崩溃 */
  closed?: boolean;
  /** 动作目标的编号所在的那一行，有它时定位超时按元素没有就绪处理 */
  target?: string;
  /** 动作只读取数，没有生效与否的问题，页面跳转毁掉上下文时按失败算 */
  readOnly?: boolean;
}

/** 页面跳转把脚本上下文毁掉时 Playwright 的几种说法 */
const CONTEXT_DESTROYED =
  /Execution context was destroyed|Cannot find context with specified id|Frame was detached/;

/** 标签关掉后 Playwright 对在途命令的统一说法 */
const TARGET_CLOSED = /has been closed/;

/** 错误是不是页面跳转毁掉脚本上下文造成的，这种错等加载完成后重试一次 */
export function isContextDestroyed(error: unknown): boolean {
  return CONTEXT_DESTROYED.test(messageOf(error));
}

/**
 * 把动作抛出的错误收成带码的失败。
 * 已经带码的原样放行，标签关了是 tab_closed。
 * 截止时刻先到是 outcome_unknown，动作可能已经生效。页面跳转毁掉脚本上下文时，
 * 改动页面的动作同样可能是 outcome_unknown，只读取数没有生效与否的问题，是 failed 并保留原始信息。
 * 定位超时在有目标时是 element_not_ready，其余一律 failed 并保留原始信息。
 * @param error - Playwright、Electron 或引擎自己抛出的错误
 * @param context - 出错时引擎知道的现场
 */
export function toActionError(
  error: unknown,
  context: ActionErrorContext = {}
): BrowserError {
  if (error instanceof BrowserError) return error;
  const message = messageOf(error);
  if (context.closed || TARGET_CLOSED.test(message)) {
    return new BrowserError('tab_closed', message);
  }
  if (error instanceof DeadlineReached) {
    return new BrowserError('outcome_unknown', message);
  }
  if (CONTEXT_DESTROYED.test(message) && !context.readOnly) {
    return new BrowserError('outcome_unknown', message);
  }
  if (error instanceof playwrightErrors.TimeoutError && context.target) {
    return new BrowserError(
      'element_not_ready',
      `${context.target} did not become ready in time: ${message}`
    );
  }
  return new BrowserError('failed', message);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
