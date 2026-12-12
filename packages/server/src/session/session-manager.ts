/** @fileoverview 会话管理，管会话的创建、读取、删除与元信息更新 */

import { randomUUID } from 'node:crypto';
import { SessionStore } from './store.js';
import type { Session, SessionMeta, CreateSessionOptions } from './types.js';
import type { CompressionRecord, UsageState } from '@persona/shared';
import type { AgentConfig, ModelConfig } from '../agent/types.js';
import type { Message } from '../schema/index.js';
import { getAgentConfig } from '../agent/agent-config-store.js';
import { Logger } from '../util/logger.js';
import { mixTurnEnds } from '@persona/shared';

const MAX_COMPRESSION_RECORDS = 50;

/**
 * 用本地时间加短 UUID 生成可读的会话 ID，形如 YYYYMMDD-HHmmss-xxxxxxxx，例如 20260616-143000-a1b2c3d4
 * 时间戳让 ID 可排序且一眼能认，8 位 UUID 后缀保证同一秒内不重复
 */
function generateSessionId(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const shortId = randomUUID().slice(0, 8);
  return `${date}-${time}-${shortId}`;
}

export class SessionManager {
  /**
   * 算出指定 Agent 的常驻聊天会话 ID，形如 chat-{agentId}
   * 带上 agentId 是为了全局唯一，不同 Agent 的聊天会话不会在前端缓存与 WebSocket 路由里因同名串台
   * 判断是否为聊天会话用 id.startsWith('chat')
   */
  static chatSessionIdFor(agentId: string): string {
    return `chat-${agentId}`;
  }

  constructor(
    private readonly store: SessionStore,
    private readonly agentId: string
  ) {}

  chatSessionId(): string {
    return SessionManager.chatSessionIdFor(this.agentId);
  }

  /** 列出该 Agent 的全部会话，按 updatedAt 降序 */
  listSessions(): SessionMeta[] {
    return this.store
      .listSessionFiles()
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * 新建会话
   * model 有意留空，首条消息发送时由 ensureModel 从 Agent 默认模型固化
   */
  createSession(options: CreateSessionOptions = {}): Session {
    const agentConfig = getAgentConfig(this.agentId);
    if (!agentConfig) {
      throw new Error(`Agent config not found: ${this.agentId}`);
    }

    const id = options.id ?? generateSessionId();
    const now = Date.now();

    const session: Session = {
      id,
      agentId: this.agentId,
      title: options.title || 'New Session',
      createdAt: now,
      updatedAt: now,
      messages: [],
      workspacePath: agentConfig.defaultWorkspacePath,
    };

    this.store.createSessionFile(session);
    return session;
  }

  /**
   * 创建常驻聊天会话，ID 用 chatSessionId，标题固定是聊天
   * 调用前先用 getSession 确认不存在，避免覆盖已有的聊天会话
   * model 同样留空，引导流程里后选的默认模型不会被旧副本盖住
   */
  createChatSession(): Session {
    return this.createSession({ id: this.chatSessionId(), title: '聊天' });
  }

  getSession(id: string): Session | null {
    return this.store.loadSession(id);
  }

  /**
   * 客户端视角的会话消息流。
   *
   * 按 turnEnds 记录的消息数把边界条目混入 messages 副本，
   * 混入规则在 shared，与桌面端缓存共用同一实现。
   * - 边界条目借用 system 角色与 turnEnd 标志，走既有 system 跳过规则的消费方自然兼容
   * - 内部消费方继续使用 getSession，数组不含边界，下标语义不变
   */
  getSessionForClient(id: string): Session | null {
    const session = this.getSession(id);
    if (!session?.turnEnds?.length) return session;
    return {
      ...session,
      messages: mixTurnEnds(session.messages, session.turnEnds),
    };
  }

  deleteSession(id: string): boolean {
    return this.store.deleteSessionFile(id);
  }

  /**
   * 往会话文件追加一条消息
   * @returns 成功返回 true，会话不存在返回 false
   */
  appendMessage(id: string, message: Message): boolean {
    return this.store.appendMessageLine(id, message);
  }

  /**
   * 往会话文件追加一行回合结束标记
   * @returns 成功返回 true，会话不存在返回 false
   */
  appendTurnEnd(id: string): boolean {
    return this.store.appendTurnEndLine(id);
  }

  updateTitle(id: string, title: string): Session | null {
    return this.updateSessionField(id, { title });
  }

  updateWorkspacePath(id: string, workspacePath: string): Session | null {
    return this.updateSessionField(id, { workspacePath });
  }

  /**
   * 首次使用时固化会话模型，发送链路开头调用，会话已有模型就直接返回，否则取 Agent 当前的默认模型写入会话，此后不再跟随默认值变化
   * 会话创建时不照抄默认模型，创建到首次发送之间 model 保持空，界面与发送链路在空值期间按 Agent 默认值回落
   * 角色自己也没有默认模型时无从固化，model 保持空并返回 null，由发送链路提示
   * @param id - Session 唯一标识符
   * @param agentConfig - 会话所属 Agent 的配置
   * @returns 固化后的模型配置，会话不存在或角色没有默认模型时返回 null
   */
  ensureModel(id: string, agentConfig: AgentConfig): ModelConfig | null {
    const session = this.getSession(id);
    if (!session) return null;
    if (session.model) return session.model;
    if (!agentConfig.defaultModel) return null;

    const updated = this.updateModel(id, agentConfig.defaultModel);
    Logger.log('SESSION', 'Model frozen from agent default', {
      sessionId: id,
      agentId: this.agentId,
      provider: agentConfig.defaultModel.provider,
      model: agentConfig.defaultModel.model,
    });
    return updated?.model ?? agentConfig.defaultModel;
  }

  updateModel(id: string, model: ModelConfig | undefined): Session | null {
    return this.updateSessionField(id, { model });
  }

  /** 更新会话的 pose，陪伴界面显示用 */
  updatePose(id: string, pose: string): Session | null {
    return this.updateSessionField(id, { currentPose: pose });
  }

  /**
   * 更新会话未读标记。
   *
   * 回合收尾置 true，客户端 viewed 上报置 false，幂等空写无害。
   * 走 store 的窄更新，不触碰 updated_at，列表排序不随未读状态跳动。
   * @returns 会话行存在返回 true，否则返回 false
   */
  updateHasUnread(id: string, hasUnread: boolean): boolean {
    return this.store.setHasUnread(id, hasUnread);
  }

  /**
   * 更新聊天 Session 的压缩进度指针。
   *
   * 压缩完成后由 compress-service 调用，推进 `summarizedUpTo`。
   */
  updateSummarizedUpTo(id: string, summarizedUpTo: number): Session | null {
    return this.updateSessionField(id, { summarizedUpTo });
  }

  /**
   * 更新会话占用底数。
   *
   * 报数落账与压缩净调整由 usage-service 调用，每次整份覆盖。
   */
  updateUsageState(id: string, usageState: UsageState): Session | null {
    return this.updateSessionField(id, { usageState });
  }

  /**
   * 按 id 更新或追加一条压缩记录。
   *
   * 新 complete 落地时抽掉其他记录的 summary，当前摘要只存最新一份；
   * 条数上限五十，超出丢最老。
   */
  upsertCompressionRecord(
    id: string,
    record: CompressionRecord
  ): Session | null {
    const session = this.store.loadSession(id);
    if (!session) return null;
    const records = [...(session.compressionLog ?? [])];
    const index = records.findIndex((r) => r.id === record.id);
    if (index >= 0) {
      records[index] = record;
    } else {
      records.push(record);
    }
    if (record.state === 'complete') {
      for (const other of records) {
        if (other !== record) delete other.summary;
      }
    }
    const trimmed =
      records.length > MAX_COMPRESSION_RECORDS
        ? records.slice(-MAX_COMPRESSION_RECORDS)
        : records;
    return this.updateSessionField(id, { compressionLog: trimmed });
  }

  /** 读压缩记录，供注入与快照用，无记录返回空数组 */
  getCompressionRecords(id: string): CompressionRecord[] {
    return this.getSession(id)?.compressionLog ?? [];
  }

  /**
   * 会话已持久化消息条数，轻量 COUNT 查询。
   *
   * 供占用锚点换算等只需要数量的场景，避免全量加载消息。
   */
  getMessageCount(id: string): number {
    return this.store.countMessages(id);
  }

  /**
   * 通用的会话字段更新，载入会话、套上更新后只重写会话行的元信息列，消息不动
   */
  private updateSessionField(
    id: string,
    updates: Partial<Session>
  ): Session | null {
    const session = this.store.loadSession(id);
    if (!session) {
      return null;
    }

    Object.assign(session, updates, { updatedAt: Date.now() });

    const { messages: _messages, ...meta } = session;
    this.store.rewriteMetaLine(id, meta);
    return session;
  }
}
