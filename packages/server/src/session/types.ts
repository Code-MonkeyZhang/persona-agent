/** @fileoverview 会话管理的类型定义。 */

export type { SessionMeta, Session } from '@persona/shared';

export interface CreateSessionOptions {
  /** 会话编号，缺省按时间戳生成，常驻聊天会话按 Agent 编号固定 */
  id?: string;
  title?: string;
}
