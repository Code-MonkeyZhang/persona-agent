/**
 * @fileoverview 运行中会话当前动作的内存登记表。
 *
 * chat-service 在步骤与工具事件上写入，websocket-server 组装 subscribed 时读取，
 * 独立模块保持两者单向依赖，registry 语义对齐 session-registry。
 * 仅进程内存不落盘，重启后由客户端的 runs_snapshot 与订阅链路自然收敛。
 */

import type { CurrentActivity } from '@persona/shared';

const activities = new Map<string, CurrentActivity>();

export function setActivity(
  sessionId: string,
  activity: CurrentActivity
): void {
  activities.set(sessionId, activity);
}

export function getActivity(sessionId: string): CurrentActivity | undefined {
  return activities.get(sessionId);
}

/** 回合结束路径统一调用。 */
export function clearActivity(sessionId: string): void {
  activities.delete(sessionId);
}
