/**
 * @file renderer/stores/sessionStore.ts
 * @description 会话状态管理 - 负责会话列表获取、切换、创建、删除及消息格式转换
 */

import { create } from 'zustand';
import type { SessionMeta, Session } from '../types/session';
import {
  createSession,
  deleteSession,
  updateSession,
  resolveTimelineIconUrl,
} from '../lib/api';
import type { UIMessage, Thought } from '../types/chat';
import type { Message } from '@persona/shared';
import { fromContentBlocks } from '../lib/attachments';
import { logger } from '../lib/logger';
import { deleteScrollPosition } from './scrollPositionCache';

const LAST_SESSION_KEY = 'last-session-id';

/** 最近一次加载的角色，缓存更新事件回来时刷新它 */
let loadedAgentId: string | null = null;

/**
 * 读缓存里的完整会话，preload 缺席的环境返回 null。
 * @param id - 会话 ID
 */
async function readSessionFromCache(id: string): Promise<Session | null> {
  return (await window.api?.cache.getSession(id)) ?? null;
}

/**
 * 移除 thoughts 数组中最后一条 text thought。
 * 最终回答已在主气泡显示，时间线中不再重复出现。
 */
export function stripLastTextThought(thoughts: Thought[]): Thought[] {
  for (let i = thoughts.length - 1; i >= 0; i--) {
    if (thoughts[i].type === 'text') {
      return thoughts.filter((_, idx) => idx !== i);
    }
  }
  return thoughts;
}

interface SessionStore {
  sessions: SessionMeta[];
  currentSession: Session | null;
  isNewlyCreated: boolean;

  loadSessions: (agentId: string) => Promise<void>;
  createNewSession: (
    agentId: string,
    title?: string
  ) => Promise<Session | null>;
  switchSession: (agentId: string, id: string) => Promise<Session | null>;
  deleteSessionById: (agentId: string, id: string) => Promise<boolean>;
  updateSessionTitle: (
    agentId: string,
    id: string,
    title: string
  ) => Promise<boolean>;
  updateSessionModel: (
    agentId: string,
    id: string,
    provider: string,
    model: string
  ) => Promise<boolean>;
  updateSessionWorkspace: (
    agentId: string,
    id: string,
    workspacePath: string | undefined
  ) => Promise<boolean>;
  updateCurrentSession: (session: Session) => void;
  updateSessionTitleLocally: (sessionId: string, title: string) => void;
  convertSessionMessages: (messages: Message[]) => UIMessage[];
  /** 缓存更新后的受控刷新，reloadCurrent 为假时只刷新列表 */
  refreshFromCache: (reloadCurrent: boolean) => Promise<void>;

  sessionPreviews: Record<string, string>;
  updateSessionPreview: (sessionId: string, preview: string) => void;
}

export const useSessionStore = create<SessionStore>((set, get) => ({
  sessions: [],
  currentSession: null,
  isNewlyCreated: false,
  sessionPreviews: {},

  /**
   * 加载指定 agent 的所有会话，读本地缓存即时渲染，同步引擎在后台追平。
   * @param agentId - Agent ID
   */
  loadSessions: async (agentId: string) => {
    loadedAgentId = agentId;
    try {
      const sessions = (await window.api?.cache.getSessions(agentId)) ?? [];
      set({ sessions });

      if (sessions.length > 0) {
        const lastSessionId = localStorage.getItem(LAST_SESSION_KEY);
        const chatSession = sessions.find((s) => s.id.startsWith('chat'));

        let targetId: string;
        if (lastSessionId && sessions.some((s) => s.id === lastSessionId)) {
          targetId = lastSessionId;
        } else if (chatSession) {
          targetId = chatSession.id;
        } else {
          targetId = sessions[0].id;
        }

        const session = await readSessionFromCache(targetId);
        set({ currentSession: session });
      } else {
        set({ currentSession: null });
      }
    } catch (error) {
      // 读缓存失败保持现有列表，调用方通过返回的 Promise 感知异常
      logger.warn(`[SessionStore] loadSessions from cache failed: ${agentId}`, {
        error,
      });
    }
  },

  /**
   * 缓存更新后的受控刷新，列表重读，当前会话按需重读。
   * @param reloadCurrent - 是否重载当前会话，生成中应传 false
   */
  refreshFromCache: async (reloadCurrent: boolean) => {
    if (!loadedAgentId) return;
    try {
      const sessions =
        (await window.api?.cache.getSessions(loadedAgentId)) ?? [];
      set({ sessions });
      if (reloadCurrent) {
        const current = get().currentSession;
        if (current) {
          const session = await readSessionFromCache(current.id);
          if (session) set({ currentSession: session });
        }
      }
    } catch (error) {
      // 刷新失败保持现状，下一轮缓存事件再试
      logger.warn('[SessionStore] refreshFromCache failed', { error });
    }
  },

  /**
   * 创建新会话并自动切换到该会话。
   * @param agentId - Agent ID
   * @param title - 可选的会话标题
   * @returns 创建的会话对象，失败返回 null
   */
  createNewSession: async (agentId: string, title?: string) => {
    try {
      const session = await createSession(agentId, title);
      const { sessions } = get();
      localStorage.setItem(LAST_SESSION_KEY, session.id);
      set({
        sessions: [session, ...sessions],
        currentSession: session,
        isNewlyCreated: true,
      });
      return session;
    } catch {
      return null;
    }
  },

  /**
   * 切换到指定会话，从本地缓存取完整数据。
   * @param _agentId - 所属 Agent ID，缓存按会话 ID 直查，参数保留给调用方契约
   * @param id - 会话 ID
   * @returns 切换后的会话对象，失败返回 null
   */
  switchSession: async (_agentId: string, id: string) => {
    try {
      const session = await readSessionFromCache(id);
      localStorage.setItem(LAST_SESSION_KEY, id);
      set({ currentSession: session });
      return session;
    } catch {
      return null;
    }
  },

  /**
   * 删除指定会话，若删除的是当前会话则自动切换到下一个。
   * @param agentId - Agent ID
   * @param id - 会话 ID
   * @returns 是否删除成功
   */
  deleteSessionById: async (agentId: string, id: string) => {
    try {
      const success = await deleteSession(agentId, id);
      if (success) {
        deleteScrollPosition(id);
        const { sessions, currentSession, sessionPreviews } = get();
        const newSessions = sessions.filter((s) => s.id !== id);
        const { [id]: _removedPreview, ...remainingPreviews } = sessionPreviews;
        const isCurrentDeleted = currentSession?.id === id;

        if (isCurrentDeleted) {
          if (newSessions.length > 0) {
            const nextSession = await readSessionFromCache(newSessions[0].id);
            localStorage.setItem(LAST_SESSION_KEY, newSessions[0].id);
            set({
              sessions: newSessions,
              currentSession: nextSession,
              sessionPreviews: remainingPreviews,
            });
          } else {
            localStorage.removeItem(LAST_SESSION_KEY);
            set({
              sessions: newSessions,
              currentSession: null,
              sessionPreviews: remainingPreviews,
            });
          }
        } else {
          set({ sessions: newSessions, sessionPreviews: remainingPreviews });
        }
      }
      return success;
    } catch {
      return false;
    }
  },

  /**
   * 更新指定会话的标题，同步更新服务端和本地状态。
   * @param agentId - Agent ID
   * @param id - 会话 ID
   * @param title - 新标题
   * @returns 是否更新成功
   */
  updateSessionTitle: async (agentId: string, id: string, title: string) => {
    try {
      const session = await updateSession(agentId, id, { title });
      const { sessions, currentSession } = get();
      const newSessions = sessions.map((s) =>
        s.id === id ? { ...s, title, updatedAt: session.updatedAt } : s
      );
      set({ sessions: newSessions });
      if (currentSession?.id === id) {
        set({ currentSession: session });
      }
      return true;
    } catch {
      return false;
    }
  },

  /**
   * 更新指定会话使用的模型。
   * @param agentId - Agent ID
   * @param id - 会话 ID
   * @param provider - 模型提供商
   * @param model - 模型名称
   * @returns 是否更新成功
   */
  updateSessionModel: async (
    agentId: string,
    id: string,
    provider: string,
    model: string
  ) => {
    try {
      const session = await updateSession(agentId, id, {
        model: { provider, model },
      });
      const { currentSession } = get();
      if (currentSession?.id === id) {
        set({ currentSession: session });
      }
      return true;
    } catch {
      return false;
    }
  },

  /**
   * 更新指定会话的工作区路径。
   * @param agentId - Agent ID
   * @param id - 会话 ID
   * @param workspacePath - 工作区路径
   * @returns 是否更新成功
   */
  updateSessionWorkspace: async (
    agentId: string,
    id: string,
    workspacePath: string | undefined
  ) => {
    try {
      const session = await updateSession(agentId, id, { workspacePath });
      const { currentSession } = get();
      if (currentSession?.id === id) {
        set({ currentSession: session });
      }
      return true;
    } catch {
      return false;
    }
  },

  /**
   * 直接替换当前会话对象，同时更新会话列表中的对应项。
   * @param session - 新的会话对象
   */
  updateCurrentSession: (session: Session) => {
    set({ currentSession: session });
    const { sessions } = get();
    const index = sessions.findIndex((s) => s.id === session.id);
    if (index >= 0) {
      const newSessions = [...sessions];
      newSessions[index] = session;
      set({ sessions: newSessions });
    }
  },

  /**
   * 仅在本地更新会话标题，不调用服务端接口。用于接收 title_updated WebSocket 事件时更新 UI。
   * @param sessionId - 会话 ID
   * @param title - 新标题
   */
  updateSessionTitleLocally: (sessionId: string, title: string) => {
    const { sessions, currentSession } = get();
    const newSessions = sessions.map((s) =>
      s.id === sessionId ? { ...s, title, updatedAt: Date.now() } : s
    );
    set({ sessions: newSessions });
    if (currentSession?.id === sessionId) {
      set({
        currentSession: { ...currentSession, title, updatedAt: Date.now() },
      });
    }
  },

  /**
   * 将服务端返回的 Message 数组转换为客户端 UIMessage 格式，双信号单规则。
   * 每条 assistant 消息是一个步骤的落盘产物，同一轮次的连续 assistant 消息合并为一条 UIMessage：
   * - thoughts 全部拼接，保留原始顺序
   * - 各步骤的 content 作为 text thought 进入时间线
   * - 最终回答的 content 取最后一条非空值，同时从 thoughts 移除避免重复
   * - 用户消息原地显示从不结组，插话因此排在整轮回复之前
   * - 收尾信号取双信号，遇到边界条目或不带 tool_calls 的助手消息即结组
   * - app_notification 跳过，不显示也不结组；task_trigger 显示成带定时任务标签的用户气泡，同样不结组；
   *   error 保持结组，错误截断的半截组不与下一轮合并
   * - 扫描结束强制结一次，兜底崩溃留下的半截内容；旧数据没有边界条目，形状信号单独工作
   * - 消息标识取行号，行号是服务端消息主键，旧数据无行号回退下标
   * @param messages - 服务端返回的原始消息数组
   * @returns 转换后的客户端 UIMessage 数组
   */
  convertSessionMessages: (messages: Message[]): UIMessage[] => {
    const result: UIMessage[] = [];
    let pendingThoughts: Thought[] = [];
    let pendingContent = '';
    let pendingStartIndex = -1;

    /** 消息 UI 标识，行号在场时稳定唯一，旧数据回退下标 */
    const messageId = (message: Message, index: number): string =>
      message.seq !== undefined ? `msg-${message.seq}` : `session-msg-${index}`;

    /** 消息展示时间，落库时间在场时取真实值，旧数据回退当前时刻 */
    const messageTime = (message: Message): Date =>
      new Date(message.createdAt ?? Date.now());

    /** 将缓冲区中的 assistant 消息合并为一条 UIMessage 产出 */
    const flushPending = () => {
      if (pendingStartIndex === -1) return;
      const finalThoughts = stripLastTextThought(pendingThoughts);
      const start = messages[pendingStartIndex];
      result.push({
        id: messageId(start, pendingStartIndex),
        type: 'assistant',
        content: pendingContent,
        timestamp: messageTime(start),
        thoughts: finalThoughts.length > 0 ? finalThoughts : undefined,
      });
      pendingThoughts = [];
      pendingContent = '';
      pendingStartIndex = -1;
    };

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];

      if (msg.role === 'system') {
        // 边界条目结组，普通 system 消息照旧跳过
        if (msg.turnEnd) flushPending();
        continue;
      }

      if (msg.role === 'context' || msg.role === 'app_notification') {
        continue;
      }

      // 定时任务触发的正文是需求说明，照用户消息显示并带来源标签，同样不结组
      if (msg.role === 'task_trigger') {
        result.push({
          id: messageId(msg, i),
          type: 'user',
          content: msg.content,
          timestamp: messageTime(msg),
          source: 'task',
          sourceName: msg.source,
        });
        continue;
      }

      if (msg.role === 'assistant') {
        if (pendingStartIndex === -1) pendingStartIndex = i;

        if (msg.thinking) {
          pendingThoughts.push({
            id: `thought-${i}-thinking`,
            type: 'thinking',
            timestamp: new Date(),
            content: msg.thinking,
          });
        }

        if (msg.tool_calls && msg.tool_calls.length > 0) {
          msg.tool_calls.forEach((tc, tcIndex) => {
            pendingThoughts.push({
              id: `thought-${i}-tool-${tcIndex}`,
              type: 'tool_use',
              timestamp: new Date(),
              toolName: tc.function.name,
              toolInput: tc.function.arguments,
              toolTitle: tc.toolTitle,
              toolIntent: tc.toolIntent,
              iconUrl: resolveTimelineIconUrl(tc.iconUrl),
              toolResult: tc.toolResult
                ? {
                    output: tc.toolResult.content,
                    isError: tc.toolResult.isError,
                  }
                : undefined,
            });
          });
        }

        if (msg.content) {
          pendingContent = msg.content;
          pendingThoughts.push({
            id: `thought-${i}-text`,
            type: 'text',
            timestamp: new Date(),
            content: msg.content,
          });
        }

        // 形状信号：不带 tool_calls 的助手消息是收尾步，整轮打包
        if (!msg.tool_calls || msg.tool_calls.length === 0) {
          flushPending();
        }
      } else if (msg.role === 'user' || msg.role === 'error') {
        // error 保持结组，错误截断的半截组不与下一轮合并；用户消息从不结组
        if (msg.role === 'error') flushPending();

        // 块数组解析出正文与附件，图片地址走协议命中本地缓存
        const parsed = fromContentBlocks(msg.content);
        result.push({
          id: messageId(msg, i),
          type: msg.role,
          content: parsed.text,
          timestamp: messageTime(msg),
          ...(parsed.attachments.length > 0
            ? { attachments: parsed.attachments }
            : {}),
        });
      }
    }
    flushPending();

    return result;
  },

  /**
   * 更新指定会话的本地预览补丁，覆盖服务端 lastMessage，下次列表刷新后归位。
   * @param sessionId - 会话 ID
   * @param preview - 预览文本
   */
  updateSessionPreview: (sessionId: string, preview: string) => {
    set((state) => ({
      sessionPreviews: { ...state.sessionPreviews, [sessionId]: preview },
    }));
  },
}));
