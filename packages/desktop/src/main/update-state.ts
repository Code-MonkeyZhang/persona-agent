/**
 * @file main/update-state.ts
 * @description 更新流程的纯状态机，不依赖 Electron，主进程的 UpdateManager 与单测共用
 */

import type { UpdateFailure, UpdateStatus, UpdateStep } from '@shared/api';

/** 喂给状态机的事件，一条对应更新库的一次通知或者用户的一个命令 */
export type UpdateEvent =
  | { type: 'check' }
  | { type: 'available'; version: string }
  | { type: 'upToDate' }
  | { type: 'download'; version: string }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded' }
  | { type: 'restart'; version: string }
  | { type: 'ignored' }
  | { type: 'failed'; step: UpdateStep; failure: UpdateFailure };

/** 每一种出错之前必然处于的状态 */
const STEP_STATE: Record<UpdateStep, UpdateStatus['state']> = {
  check: 'checking',
  download: 'downloading',
  install: 'restarting',
};

/**
 * 推进一步。
 * 事件在当前状态下说不通时原样返回当前对象，调用方据此记一条被拦下的日志，不广播。
 * 检查的结果除了从检查中进来，也从未检查、已是最新和检查失败进来，
 * 因为应用自己发起的检查不发布检查中，结果直接落到检查前的状态上。
 */
export function reduceUpdateStatus(
  current: UpdateStatus,
  event: UpdateEvent
): UpdateStatus {
  switch (event.type) {
    case 'check':
      return canCheck(current) ? { state: 'checking' } : current;
    case 'available':
      return checkSettlesFrom(current)
        ? { state: 'available', version: event.version }
        : current;
    case 'upToDate':
      // 已经是最新时每 6 小时都会再查一次，没有变化就不算一次状态变化
      if (current.state === 'upToDate') return current;
      return checkSettlesFrom(current) ? { state: 'upToDate' } : current;
    case 'download':
      return current.state === 'available' || isFailed(current, 'download')
        ? { state: 'downloading', version: event.version, progress: 0 }
        : current;
    case 'progress': {
      if (current.state !== 'downloading') return current;
      const progress = clampPercent(event.percent);
      return progress === current.progress ? current : { ...current, progress };
    }
    case 'downloaded':
      return current.state === 'downloading'
        ? { state: 'downloaded', version: current.version }
        : current;
    case 'restart':
      return current.state === 'downloaded' || isFailed(current, 'install')
        ? { state: 'restarting', version: event.version }
        : current;
    case 'ignored':
      return canIgnore(current) ? { state: 'idle' } : current;
    case 'failed':
      return current.state === STEP_STATE[event.step]
        ? { state: 'error', step: event.step, failure: event.failure }
        : current;
  }
}

/** 应用自己的检查从哪些状态起算，也是它的结果不经过检查中直接落下去的那几个状态 */
export function checkStartsFrom(status: UpdateStatus): boolean {
  return (
    status.state === 'idle' ||
    status.state === 'upToDate' ||
    isFailed(status, 'check')
  );
}

/** 检查的结果能落在哪里 */
function checkSettlesFrom(status: UpdateStatus): boolean {
  return status.state === 'checking' || checkStartsFrom(status);
}

/** 手动检查能从哪些状态发起，发现新版本里再查一次是为了看有没有更新的版本 */
function canCheck(status: UpdateStatus): boolean {
  return checkStartsFrom(status) || status.state === 'available';
}

/** 哪些状态下有版本可以忽略，正在重启不行，安装已经在进行 */
function canIgnore(status: UpdateStatus): boolean {
  return (
    status.state === 'available' ||
    status.state === 'downloading' ||
    status.state === 'downloaded'
  );
}

function isFailed(status: UpdateStatus, step: UpdateStep): boolean {
  return status.state === 'error' && status.step === step;
}

/** 进度取整并夹在 0 到 100，库给了非有限数时当 0 */
function clampPercent(value: number): number {
  return Number.isFinite(value)
    ? Math.min(100, Math.max(0, Math.round(value)))
    : 0;
}
