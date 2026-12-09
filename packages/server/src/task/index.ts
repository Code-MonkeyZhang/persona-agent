/**
 * @fileoverview 定时任务模块的出口，调用方从这里拿调度器。
 * 只读任务表的调用方直接引 task-store，不必把调度器连带加载进来。
 */

export { startTaskScheduler, stopTaskScheduler } from './task-scheduler.js';
