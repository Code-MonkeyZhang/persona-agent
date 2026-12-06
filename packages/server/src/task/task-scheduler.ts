/**
 * @fileoverview 定时任务调度器。
 *
 * - 计时器跟着服务端进程走，应用没开的时候不计时，上一进程错过的在启动巡检里收尾
 * - 每 15 秒巡检一次，到点先认领再投递，认领时就推进下一次，崩在中间这一次当错过，不会跑两遍
 * - 投递是把需求说明当作一条带来源的消息发进目标会话，用任务自己的模型跑一轮
 * - 任务不记失败，一轮跑成什么样只进日志
 */

import type { TaskItem } from '@persona/shared';
import type { MessageOrigin } from '../agent/inject.js';
import { processChat } from '../server/services/chat-service.js';
import type { SessionManager } from '../session/session-manager.js';
import { Logger } from '../util/logger.js';
import { dueTimeOf, lateNotice } from './task-schedule.js';
import {
  getTask,
  listDueTasks,
  markFired,
  recordRun,
  setTaskEnabled,
  sweepMissedTasks,
} from './task-store.js';

/** 巡检间隔，到点最多晚这么多触发 */
const TICK_MS = 15_000;

let timer: ReturnType<typeof setInterval> | null = null;
let managers: Map<string, SessionManager> | null = null;
/** 正在投递中的任务编号，立即执行据此拒绝重复发起 */
const inFlight = new Set<number>();

/**
 * 启动调度器。先收尾上一进程留下的行，再起固定间隔的巡检。
 * 计时器 unref，不阻止进程退出。
 */
export function startTaskScheduler(
  sessionManagers: Map<string, SessionManager>,
  now: Date = new Date()
): void {
  if (timer) return;
  managers = sessionManagers;
  Logger.log('TASK', 'Startup sweep done', sweepMissedTasks(now));
  let lastTickAt = Date.now();
  timer = setInterval(() => {
    const tickAt = Date.now();
    // 两次巡检之间隔得太久说明进程睡过或者事件循环被卡住，留一笔便于排查到点为什么晚了
    const gap = tickAt - lastTickAt;
    if (gap > TICK_MS * 2) Logger.log('TASK', 'Tick delayed', { gapMs: gap });
    lastTickAt = tickAt;
    runTick(new Date(tickAt));
  }, TICK_MS);
  timer.unref?.();
  Logger.log('TASK', 'Scheduler started', { tickMs: TICK_MS });
}

/** 停掉巡检，退出收尾时调用。只清掉计时器，正在跑的那一轮交给退出预算处理 */
export function stopTaskScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
  inFlight.clear();
  Logger.log('TASK', 'Scheduler stopped');
}

/** 巡检一次，到点的任务逐个认领。导出供测试直接调用 */
export function runTick(now: Date): void {
  let due: TaskItem[];
  try {
    due = listDueTasks(now.getTime());
  } catch (error) {
    Logger.log('TASK', 'Tick failed', { error: (error as Error).message });
    return;
  }
  for (const task of due) {
    // 投递自己兜住异常，这里只接认领那一步的
    fire(task, now).catch((error) => {
      Logger.log('TASK', 'Tick failed', {
        agentId: task.agentId,
        taskId: task.id,
        error: (error as Error).message,
      });
    });
  }
}

/**
 * 认领并投递一个到点的任务。
 * 先推进下一次时间再去投递，记完以后进程崩了这一次就当错过，反过来会跑两遍。
 * 原定时间要在认领之前留住，认领后 nextRunAt 已经是推进后的值。
 */
async function fire(task: TaskItem, now: Date): Promise<void> {
  // listDueTasks 只回 active 且到点的行，nextRunAt 必然有值
  const dueAt = task.nextRunAt!;
  const claimed = markFired(task.id, dueAt, now);
  if (!claimed) {
    Logger.log('TASK', 'Claim lost', {
      agentId: task.agentId,
      taskId: task.id,
    });
    return;
  }
  await dispatch(claimed, dueAt);
}

/**
 * 立即执行。排队中、执行中或者已经结束的任务返回 false，由路由回 409。
 * 不改任务自己的排程，跑完之后的收尾规则和到点触发一样。
 * 不重复的任务带原定时间，这一轮是补做，迟到了要告诉 Agent。重复的任务是手动加跑一轮，不算迟到。
 */
export function runTaskNow(taskId: number): boolean {
  const task = getTask(taskId);
  if (!task || task.status === 'finished' || inFlight.has(taskId)) {
    return false;
  }
  Logger.log('TASK', 'Run now requested', { agentId: task.agentId, taskId });
  void dispatch(task, dueTimeOf(task.schedule) ?? undefined);
  return true;
}

/** 目标会话所在的 manager 与会话 id。Agent 没有管理器，或者绑定的会话已经不在，返回 null */
function resolveTarget(
  task: TaskItem
): { manager: SessionManager; sessionId: string } | null {
  const manager = managers?.get(task.agentId);
  if (!manager) return null;
  const sessionId =
    task.target.kind === 'resident'
      ? manager.chatSessionId()
      : task.target.sessionId;
  return manager.getSession(sessionId) ? { manager, sessionId } : null;
}

/**
 * 投递一轮，结果落回任务行。
 * dueAt 是这一轮原定的时间，没有就不是补做也不是迟到，前缀里不写迟到。
 */
async function dispatch(task: TaskItem, dueAt?: number): Promise<void> {
  inFlight.add(task.id);
  try {
    // 会话没了走暂停而不是收尾，用户换一个会话之后还能打开它
    const target = resolveTarget(task);
    if (!target) {
      setTaskEnabled(task.id, false, new Date());
      Logger.log('TASK', 'Target session gone, task paused', {
        agentId: task.agentId,
        taskId: task.id,
      });
      return;
    }
    const origin: MessageOrigin = { kind: 'task', name: task.name };
    const late = dueAt === undefined ? null : lateNotice(dueAt, Date.now());
    if (late) origin.late = late;
    Logger.log('TASK', 'Dispatching', {
      agentId: task.agentId,
      taskId: task.id,
      sessionId: target.sessionId,
      model: `${task.model.provider}/${task.model.model}`,
      promptLength: task.prompt.length,
      late,
    });
    const result = await processChat({
      agentId: task.agentId,
      sessionId: target.sessionId,
      content: task.prompt,
      sessionManager: target.manager,
      origin,
      modelOverride: task.model,
      // 定时轮不合成语音，回复只以文字进对话，立即执行走同一条路所以同样不出声
      voiceEnabled: false,
    });
    // 等待期间会话被删掉，这一轮没有跑，任务暂停等用户换会话
    if (!result.success && !resolveTarget(task)) {
      setTaskEnabled(task.id, false, new Date());
      Logger.log('TASK', 'Target session gone during run, task paused', {
        agentId: task.agentId,
        taskId: task.id,
      });
      return;
    }
    // 任务不记失败，一轮结束只收尾一次性任务，成没成只进日志
    const updated = recordRun(task.id);
    Logger.log('TASK', result.success ? 'Run completed' : 'Run failed', {
      agentId: task.agentId,
      taskId: task.id,
      sessionId: target.sessionId,
      error: result.error,
      status: updated?.status,
    });
  } catch (error) {
    // 出错和正常结束一样收尾，任务不记失败
    recordRun(task.id);
    Logger.log('TASK', 'Dispatch threw', {
      agentId: task.agentId,
      taskId: task.id,
      error: (error as Error).message,
    });
  } finally {
    inFlight.delete(task.id);
  }
}
