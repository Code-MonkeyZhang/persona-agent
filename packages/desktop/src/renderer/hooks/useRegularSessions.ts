/**
 * @file src/renderer/hooks/useRegularSessions.ts
 * @description 某个 Agent 的普通会话清单，会话侧栏与任务表单的会话选择器共用。
 * 剔掉常驻聊天，按更新时间倒序。传了 agentId 时先只留该 Agent 的会话，侧栏传的是自己已经筛过的清单。
 */

import { useMemo } from 'react';
import type { SessionMeta } from '../types/session';

export function useRegularSessions(
  sessions: SessionMeta[],
  agentId?: string
): SessionMeta[] {
  return useMemo(
    () =>
      sessions
        .filter(
          (session) =>
            (agentId === undefined || session.agentId === agentId) &&
            !session.id.startsWith('chat')
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions, agentId]
  );
}
