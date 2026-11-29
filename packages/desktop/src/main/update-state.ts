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
 */
export function reduceUpdateStatus(
  current: UpdateStatus,
  event: UpdateEvent
): UpdateStatus {
  switch (event.type) {
    case 'check':
      return canCheck(current) ? { state: 'checking' } : current;
    case 'available':
      return current.state === 'checking'
        ? { state: 'available', version: event.version }
        : current;
    case 'upToDate':
      return current.state === 'checking' ? { state: 'upToDate' } : current;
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
    case 'failed':
      return current.state === STEP_STATE[event.step]
        ? { state: 'error', step: event.step, failure: event.failure }
        : current;
  }
}

/** 手动检查能从哪些状态发起，发现新版本里再查一次是为了看有没有更新的版本 */
function canCheck(status: UpdateStatus): boolean {
  return (
    status.state === 'idle' ||
    status.state === 'upToDate' ||
    status.state === 'available' ||
    isFailed(status, 'check')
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
