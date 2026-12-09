/**
 * @fileoverview Type definitions for session management.
 */

export type { SessionMeta, Session } from '@persona/shared';

/** Options for creating a new session */
export interface CreateSessionOptions {
  /** 会话编号，缺省按时间戳生成，常驻聊天会话按 Agent 编号固定 */
  id?: string;
  title?: string;
}
