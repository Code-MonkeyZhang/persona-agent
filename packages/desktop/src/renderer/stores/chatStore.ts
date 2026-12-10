/**
 * @file renderer/stores/chatStore.ts
 * @description 聊天状态管理 - 负责消息发送、WebSocket 消息接收分发与聊天状态维护
 *
 * 采用 per-session state map 隔离不同 session 的消息和加载状态，
 * 切换 session 时只更新 currentSessionId 指针，不再替换整个消息数组。
 */

import { create } from 'zustand';
import type { UIMessage, ConnectionStatus, Thought } from '../types/chat';
import type { SyncState } from '../lib/sync-engine';
import type {
  ServerMessage,
  StepCompleteMessage,
  UsageSnapshot,
  CompressionFailReason,
  CompressionRecord,
  ModelConfig,
} from '@persona/shared';
import {
  buildPreviewText,
  summarizeToolInput,
  messagePreviewText,
} from '@persona/shared';
import type { LiveRunState, LiveStep } from '../components/chat/LiveStripModel';
import {
  createMessage,
  sendChatMessage,
  WebSocketClient,
  resolveTimelineIconUrl,
} from '../lib/api';
import { getInitiatorDeviceId } from '../lib/device-id';
import { WINDOW_KIND } from '../lib/window-kind';
import { toContentBlocks, fromContentBlocks } from '../lib/attachments';
import type { UIAttachment } from '../types/chat';
import { toast } from './toastStore';
import { logger } from '../lib/logger';
import { getErrorMessage } from '../lib/utils';
import i18n from '../i18n';
import { useAgentStore } from './agentStore';
import { useSessionStore, stripLastTextThought } from './sessionStore';
import { usePerformanceStore } from './performanceStore';
import { useVoiceStore } from './voiceStore';
import { useProviderStore } from './providerStore';

/** 缓存变更驱动界面刷新的去抖间隔，主窗口和小窗共用一个数，把连续的写合并成一次重载 */
export const CACHE_REFRESH_DEBOUNCE_MS = 300;

/**
 * 将 step_complete 消息中的思考过程和工具调用转换为 Thought 数组。
 * 每步的 content 作为 text thought 保留在时间线，最终回答会在 complete 时移除。
 * @param msg - 服务端推送的步骤完成消息
 * @returns 转换后的 Thought 数组
 */
function cycleToThoughts(msg: StepCompleteMessage): Thought[] {
  const thoughts: Thought[] = [];

  // Add thinking
  if (msg.thinking) {
    thoughts.push({
      id: crypto.randomUUID(),
      type: 'thinking',
      timestamp: new Date(),
      content: msg.thinking,
    });
  }

  // Add intermediate text content
  if (msg.content) {
    thoughts.push({
      id: crypto.randomUUID(),
      type: 'text',
      timestamp: new Date(),
      content: msg.content,
    });
  }

  // Add tool_use with results
  msg.toolCalls?.forEach((tc) => {
    const result = msg.toolResults?.find((r) => r.toolCallId === tc.id);
    thoughts.push({
      id: tc.id,
      type: 'tool_use',
      timestamp: new Date(),
      toolName: tc.name,
      toolInput: tc.arguments,
      toolTitle: tc.toolTitle,
      toolIntent: tc.toolIntent,
      iconUrl: resolveTimelineIconUrl(tc.iconUrl),
      toolResult: result
        ? {
            output: result.result,
            isError: !result.success,
          }
        : undefined,
    });
  });

  return thoughts;
}

/**
 * 把 step_complete 的思考步骤合并进实时时间线。
 * 本步的思考段与解说文本插到未闭合工具步之前还原先思考后执行的叙述顺序，
 * 未闭合工具步与本次 tool_use 按出现顺序一一配对，agent 串行执行保证顺序一致，
 * 闭合时补全输入输出与失败态，tool_started 漏收的 tool_use 补一条已完成步，
 * 配对不上的未闭合步按孤儿收尾避免呼吸行悬挂，文字步带 text 标记落行，
 * 渲染时按后面跟不跟工具分中间解说行与回复内容行，合并即步落行，replying 复位。
 * @param liveRun - 当前实时状态，null 时惰性创建
 * @param thoughts - cycleToThoughts 的产物
 * @returns 合并后的实时状态
 */
function mergeStepIntoLiveRun(
  liveRun: LiveRunState | null,
  thoughts: Thought[]
): LiveRunState {
  const now = Date.now();
  const steps = (liveRun?.steps ?? []).map((s) => ({ ...s }));
  const isOpenTool = (s: LiveStep) => s.tool !== '' && s.endedAt === undefined;

  const thinkSteps: LiveStep[] = [];
  for (const th of thoughts) {
    if ((th.type === 'thinking' || th.type === 'text') && th.content) {
      thinkSteps.push({
        tool: '',
        detail: th.content,
        startedAt: now,
        endedAt: now,
        text: th.type === 'text' || undefined,
      });
    }
  }

  const toolThoughts = thoughts.filter((th) => th.type === 'tool_use');
  const openSteps = steps.filter(isOpenTool);
  const closed: LiveStep[] = [];
  const missed: LiveStep[] = [];
  toolThoughts.forEach((th, i) => {
    const step: LiveStep = {
      tool: th.toolName ?? '',
      detail: summarizeToolInput(th.toolName ?? '', th.toolInput),
      startedAt: openSteps[i]?.startedAt ?? now,
      endedAt: now,
      input: th.toolInput ? JSON.stringify(th.toolInput) : undefined,
      output: th.toolResult?.output,
      // 闭合时以落盘侧的存档文案为准，tool_started 漏收的步从这里补上取值链第一档
      toolTitle: th.toolTitle ?? openSteps[i]?.toolTitle,
      // 图址已随步骤落盘，闭合步优先读落盘侧，活动步的图址兜底
      iconUrl: th.iconUrl ?? openSteps[i]?.iconUrl,
      failed: th.isError || th.toolResult?.isError || undefined,
    };
    if (i < openSteps.length) closed.push(step);
    else missed.push(step);
  });
  const orphans = openSteps
    .slice(toolThoughts.length)
    .map((s) => ({ ...s, endedAt: s.endedAt ?? now }));

  const result: LiveStep[] = [];
  let spliced = false;
  for (const s of steps) {
    if (isOpenTool(s)) {
      if (!spliced) {
        result.push(...thinkSteps, ...closed, ...orphans);
        spliced = true;
      }
      continue;
    }
    result.push(s);
  }
  if (!spliced) result.push(...thinkSteps);
  result.push(...missed);
  // 步落行后写作相位结束，下一个信号重新点亮
  return { steps: result, replying: false };
}

/**
 * 把轮次缓冲组装成一条助手消息，可能为空。
 *
 * turn_complete 正常组装与 aborted / error 的半截冲刷共用。
 * - 最终回答的 content 同时存在于缓冲与最后一条 text thought，
 *   组装时移除该 thought 避免重复展示
 * - aborted 为 true 时打中止标记，保留已到达的部分内容
 * - 缓冲全空时返回空数组，不产空泡
 * @param state - 目标 session 的聊天状态
 * @param aborted - 是否按中止冲刷处理
 * @returns 待追加的助手消息数组
 */
function assemblePendingBubble(
  state: SessionChatState,
  aborted = false
): UIMessage[] {
  if (!state.pendingContent && state.pendingThoughts.length === 0) return [];
  const finalThoughts = stripLastTextThought(state.pendingThoughts);
  return [
    {
      id: crypto.randomUUID(),
      type: 'assistant',
      content: state.pendingContent,
      timestamp: new Date(),
      thoughts: finalThoughts.length > 0 ? finalThoughts : undefined,
      aborted: aborted || undefined,
    },
  ];
}

/** 轮次缓冲与时间线的复位态，供切换生成态与回合结束时复位 */
function emptyPending(): Pick<
  SessionChatState,
  'pendingThoughts' | 'pendingContent' | 'armedCacheRefresh' | 'liveRun'
> {
  return {
    pendingThoughts: [],
    pendingContent: '',
    armedCacheRefresh: false,
    liveRun: null,
  };
}

/**
 * 将 session 切到生成态。
 * 用于用户发消息以及 App 通知/恢复订阅触发的外部回合——
 * isLoading 置位后，步骤事件进轮次缓冲，turn_complete 到达时组装整轮气泡，
 * liveRun 同步开空时间线供顶栏时间线驱动。
 */
function withLoadingState(sessionState: SessionChatState): SessionChatState {
  return {
    ...sessionState,
    ...emptyPending(),
    isLoading: true,
    liveRun: { steps: [] },
  };
}

/**
 * 发送前的本地拒收：用户消息照常上屏，紧跟一条红底提示，不进生成态也不发起回合。
 * 断连与供应商没有密钥两种情况共用，提示文案由调用方给。
 */
function appendLocalRejection(
  sessionId: string,
  content: string,
  messageExtra: Partial<UIMessage> | undefined,
  reason: string
): void {
  useChatStore.setState((state) => {
    const newStates = new Map(state.sessionStates);
    const sessionState = newStates.get(sessionId) || {
      messages: [],
      isLoading: false,
      ...emptyPending(),
    };
    newStates.set(sessionId, {
      messages: [
        ...sessionState.messages,
        createMessage('user', content, messageExtra),
        createMessage('error', reason),
      ],
      isLoading: false,
      ...emptyPending(),
    });
    return { sessionStates: newStates };
  });
}

/**
 * 这一回合要用的模型，会话自带优先，否则取角色默认，与服务端拼运行配置的取法一致。
 * 两处都没有时返回 null，角色照模板建出来又跳过了模型页就是这种情况。
 */
function resolveTurnModel(
  agentId: string,
  sessionId: string
): ModelConfig | null {
  return (
    useSessionStore.getState().sessions.find((s) => s.id === sessionId)
      ?.model ??
    useAgentStore.getState().agents.find((a) => a.id === agentId)
      ?.defaultModel ??
    null
  );
}

/** 单个 session 的聊天状态 */
interface SessionChatState {
  messages: UIMessage[];
  isLoading: boolean;
  /** 当前轮的步骤缓冲，轮末组装成一条助手消息 */
  pendingThoughts: Thought[];
  pendingContent: string;
  /** 错过步骤事件的轮次由空缓冲 turn_complete 武装，round_complete 后从磁盘整包刷新 */
  armedCacheRefresh: boolean;
  /** 回合运行期的实时时间线缓冲，步骤事件推进，轮末随气泡组装清空，null 表示空闲 */
  liveRun: LiveRunState | null;
}

/** 压缩落定显示数据，顶条已压缩对比的前后分子 */
interface LandedDisplay {
  before: number | null;
  after: number | null;
}

/** 压缩运行态，压缩行与小壳与顶条共用一源
 *  phase 四态，running 首跑 retry 重试 failed 终态失败 idle 空闲或已终态
 *  lastLanded 持最近一次落定的对比数字，failReason 持失败原因码区分真底线，
 *  两者同受新一轮 run_started 吊销，让位后不复活
 *  failedAt 持失败回执的时间戳，小壳读它亮三秒红色感叹号，新一轮压缩启动时清空 */
export interface CompressionRuntimeState {
  recordId: string;
  phase: 'running' | 'retry' | 'failed' | 'idle';
  attempt: number;
  lastLanded: LandedDisplay | null;
  failReason: CompressionFailReason | null;
  failedAt: number | null;
}

/** 压缩记录按发生时间升序，meta 的清单即权威全量 */
function sortCompressionRecords(log: CompressionRecord[]): CompressionRecord[] {
  return [...log].sort((a, b) => a.at - b.at);
}

interface ChatStore {
  sessionStates: Map<string, SessionChatState>;
  currentSessionId: string | null;
  connectionStatus: ConnectionStatus;
  /** 镜像追平状态，来自同步引擎的状态回调 */
  syncState: SyncState;
  agentId: string | null;
  wsClient: WebSocketClient | null;
  /**
   * 运行中会话的全局集合，run_started 与 run_ended 广播维护，
   * runs_snapshot 整体替换，信号位运行腿与本机 isLoading 取或。
   */
  runningSessions: string[];
  /**
   * 运行归属的单一数据源，sessionId 指向 agentId，
   * runningSessions 与 runningAgents 都从这里推导。
   */
  runningOwners: Map<string, string>;
  /** 运行中 Agent 的全局集合，头像运行圈据此起转停转 */
  runningAgents: string[];
  /** 占用快照，context_usage 事件写入，订阅补推与会话切换后自愈校准 */
  usageSnapshots: Map<string, UsageSnapshot>;
  /** 压缩运行态，压缩行与小壳与顶条三处同源读它 */
  compressionStates: Map<string, CompressionRuntimeState>;
  /** 压缩记录清单，meta 变更流幂等覆盖，时间线压缩行的唯一数据源 */
  compressionLogs: Map<string, CompressionRecord[]>;

  setCurrentSessionId: (id: string | null) => void;
  initSessionState: (
    sessionId: string,
    messages: UIMessage[],
    compressionLog?: CompressionRecord[]
  ) => void;
  sendMessage: (
    content: string,
    attachments: UIAttachment[],
    sessionId?: string
  ) => Promise<void>;
  abortGeneration: (sessionId?: string) => void;
  subscribeSession: (sessionId: string) => void;
  /** 读缓存重载指定会话的消息，生成中的会话不应调用 */
  refreshSessionMessages: (sessionId: string) => Promise<void>;
  handleWsMessage: (msg: ServerMessage) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setSyncState: (state: SyncState) => void;
  setAgentId: (id: string | null) => void;
  setWsClient: (client: WebSocketClient | null) => void;
}

/** 从归属表推导会话与 Agent 两个运行集合，运行族事件的维护只改 owners 一处 */
function deriveRunning(owners: Map<string, string>) {
  return {
    runningSessions: [...owners.keys()],
    runningAgents: [...new Set(owners.values())],
  };
}

export const useChatStore = create<ChatStore>((set, get) => {
  /**
   * 从本地缓存重新拉取指定 session 的消息列表。
   * 用于 isGenerating 恢复场景：complete 事件到达时本地没有流式内容，
   * 需要读缓存里最终落盘的完整消息，缓存由同步引擎随变更流维护。
   */
  async function refreshSessionMessages(sessionId: string): Promise<void> {
    const agentId = get().agentId;
    if (!agentId) {
      logger.warn('Cannot refresh: no agentId', { sessionId });
      return;
    }
    try {
      const session = (await window.api?.cache.getSession(sessionId)) ?? null;
      if (!session) {
        logger.warn('Cannot refresh: session not in cache', { sessionId });
        return;
      }
      const converted = useSessionStore
        .getState()
        .convertSessionMessages(session.messages);
      set((state) => {
        const newStates = new Map(state.sessionStates);
        const ss = newStates.get(sessionId);
        if (ss) {
          newStates.set(sessionId, { ...ss, messages: converted });
        }
        // 压缩记录与消息同源读缓存，meta 的清单幂等覆盖本地
        const newLogs = new Map(state.compressionLogs);
        newLogs.set(
          sessionId,
          sortCompressionRecords(session.compressionLog ?? [])
        );
        return { sessionStates: newStates, compressionLogs: newLogs };
      });
      logger.info('Session messages refreshed from cache', { sessionId });
    } catch (err) {
      logger.error('Failed to refresh session messages', {
        sessionId,
        error: getErrorMessage(err),
      });
    }
  }

  return {
    sessionStates: new Map(),
    currentSessionId: null,
    connectionStatus: 'connecting',
    syncState: 'idle',
    agentId: null,
    wsClient: null,
    runningSessions: [],
    runningOwners: new Map(),
    runningAgents: [],
    usageSnapshots: new Map(),
    compressionStates: new Map(),
    compressionLogs: new Map(),

    setConnectionStatus: (status: ConnectionStatus) => {
      set({ connectionStatus: status });
    },

    setSyncState: (state: SyncState) => {
      set({ syncState: state });
    },

    setCurrentSessionId: (id: string | null) => {
      set({ currentSessionId: id });
    },

    refreshSessionMessages,

    initSessionState: (
      sessionId: string,
      messages: UIMessage[],
      compressionLog?: CompressionRecord[]
    ) => {
      set((state) => {
        const newStates = new Map(state.sessionStates);
        newStates.set(sessionId, {
          messages,
          isLoading: false,
          ...emptyPending(),
        });
        // 压缩记录随会话加载初始化，meta 变更流随后幂等覆盖
        const newLogs = new Map(state.compressionLogs);
        newLogs.set(sessionId, sortCompressionRecords(compressionLog ?? []));
        return { sessionStates: newStates, compressionLogs: newLogs };
      });
    },

    setAgentId: (id: string | null) => {
      set({ agentId: id });
    },

    setWsClient: (client: WebSocketClient | null) => {
      set({ wsClient: client });
    },

    sendMessage: async (
      content: string,
      attachments: UIAttachment[] = [],
      explicitSessionId?: string
    ) => {
      const state = get();
      const sessionId = explicitSessionId || state.currentSessionId;
      const agentId = state.agentId;
      const { connectionStatus, wsClient } = state;

      if (!agentId || !sessionId) {
        toast.error('No agent or session selected');
        return;
      }

      /** 消息载荷：附件为空保持纯字符串，带附件组装为块数组 */
      const payload = toContentBlocks(content, attachments);
      /** 乐观消息携带附件，objectURL 地址所有权随消息移交 */
      const messageExtra = attachments.length > 0 ? { attachments } : undefined;

      if (connectionStatus !== 'connected') {
        appendLocalRejection(
          sessionId,
          content,
          messageExtra,
          'Cannot connect to server. Please ensure Agent Server is running.'
        );
        toast.error('Cannot connect to server');
        return;
      }

      /** 会话预览文本：块数组取文字与文件名，纯附件消息预览来自文件名 */
      const previewText =
        typeof payload === 'string'
          ? payload
          : (messagePreviewText({ role: 'user', content: payload }) ?? content);

      // 忙时插话：消息进服务端待注入缓冲，灰气泡由 pending_input_changed 广播渲染。
      // 不提前上屏，发送失败也就没有需要回滚的本地状态
      if (get().sessionStates.get(sessionId)?.isLoading) {
        useSessionStore
          .getState()
          .updateSessionPreview(sessionId, buildPreviewText(previewText));
        wsClient?.subscribe(sessionId);

        try {
          const voiceEnabled = useVoiceStore.getState().voiceEnabled;
          const result = await sendChatMessage(
            agentId,
            sessionId,
            payload,
            voiceEnabled
          );
          if (result.success) {
            logger.info('Interjection sent while generating', {
              sessionId,
              pendingId: result.pendingId,
              attachments: attachments.length,
            });
          } else {
            logger.warn('Interjection rejected', {
              sessionId,
              error: result.error,
            });
            toast.error(i18n.t('inputBox.queueFailed'));
          }
        } catch {
          toast.error(i18n.t('inputBox.queueFailed'));
        }
        return;
      }

      // 发起新回合前的两项本地预检。忙时插话进的是正在跑的回合，模型在回合开始时已经固化，不走这里
      /** 会话与角色都没有模型时发不出回合，角色照模板建出来又跳过了模型页就是这种情况 */
      const turnModel = resolveTurnModel(agentId, sessionId);
      if (!turnModel) {
        logger.warn('Turn rejected, no model for the turn', {
          sessionId,
          agentId,
        });
        const agentName = useAgentStore
          .getState()
          .agents.find((a) => a.id === agentId)?.name;
        // 小窗里没有模型选择器，这条提示让它去主窗口选，文案另给一条
        appendLocalRejection(
          sessionId,
          content,
          messageExtra,
          i18n.t(
            WINDOW_KIND === 'mini'
              ? 'mini.modelMissing'
              : 'inputBox.modelMissing',
            {
              name: agentName ?? agentId,
            }
          )
        );
        return;
      }

      /** 没有密钥的供应商发不出回合，服务端拼运行配置时会抛错，这里在本地先拦下并把原因说清楚 */
      const turnProvider = useProviderStore
        .getState()
        .providers.find((p) => p.id === turnModel.provider);
      if (turnProvider && !turnProvider.hasAuth) {
        logger.warn('Turn rejected, provider has no key', {
          sessionId,
          provider: turnProvider.id,
        });
        appendLocalRejection(
          sessionId,
          content,
          messageExtra,
          i18n.t('inputBox.providerKeyMissing', { provider: turnProvider.name })
        );
        return;
      }

      // 乐观追加用户消息并切生成态，助手气泡由 turn_complete 从轮次缓冲组装
      set((state) => {
        const newStates = new Map(state.sessionStates);
        const sessionState = newStates.get(sessionId) || {
          messages: [],
          isLoading: false,
          ...emptyPending(),
        };
        newStates.set(sessionId, {
          ...withLoadingState(sessionState),
          messages: [
            ...sessionState.messages,
            createMessage('user', content, messageExtra),
          ],
        });
        return { sessionStates: newStates };
      });
      logger.info('Message sent, loading state entered', {
        sessionId,
        attachments: attachments.length,
      });

      // 同步更新会话预览
      useSessionStore
        .getState()
        .updateSessionPreview(sessionId, buildPreviewText(previewText));

      wsClient?.subscribe(sessionId);

      /** 失败回滚：结束生成态并清空轮次缓冲，乐观用户消息保留 */
      const rollbackLoading = () =>
        set((state) => {
          const newStates = new Map(state.sessionStates);
          const sessionState = newStates.get(sessionId);
          if (sessionState) {
            newStates.set(sessionId, {
              ...sessionState,
              isLoading: false,
              ...emptyPending(),
            });
          }
          return { sessionStates: newStates };
        });

      try {
        const voiceEnabled = useVoiceStore.getState().voiceEnabled;
        useVoiceStore.getState().noteChatSent(voiceEnabled, sessionId);
        const result = await sendChatMessage(
          agentId,
          sessionId,
          payload,
          voiceEnabled
        );
        if (!result.success) {
          rollbackLoading();
          logger.warn('Chat send rejected', {
            sessionId,
            error: result.error,
          });
          toast.error(result.error ?? 'Send failed');
        }
      } catch (error) {
        rollbackLoading();
        logger.warn('Chat send failed', {
          sessionId,
          error: getErrorMessage(error),
        });
        toast.error(getErrorMessage(error));
      }
    },

    abortGeneration: (explicitSessionId?: string) => {
      const sessionId = explicitSessionId || get().currentSessionId;
      if (!sessionId) return;
      get().wsClient?.abort(sessionId);
      logger.info('Abort requested', { sessionId });
    },

    subscribeSession: (sessionId: string) => {
      get().wsClient?.subscribe(sessionId);
    },

    /**
     * 处理 WebSocket 推送消息，按 sessionId 路由到对应 session 的状态。
     * 所有 session 作用域事件均通过 msg.sessionId 定位 Map entry。
     */
    handleWsMessage: (msg: ServerMessage) => {
      switch (msg.type) {
        case 'run_started': {
          const sessionId = msg.sessionId;
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const sessionState = newStates.get(sessionId);
            // 已加载的会话补建空时间线，远端发起的回合在本端立即显示思考中
            if (sessionState) {
              newStates.set(sessionId, {
                ...sessionState,
                liveRun: { steps: [] },
              });
            }
            // 顶条闸门：模型新一轮运行吊销压缩落定显示，成功失败一并清空，让位后不复活
            const compStates = new Map(state.compressionStates);
            const comp = compStates.get(sessionId);
            if (comp?.lastLanded || comp?.phase === 'failed') {
              compStates.set(sessionId, {
                ...comp,
                phase: 'idle',
                lastLanded: null,
                failReason: null,
              });
            }
            // 幂等登记归属,广播重放或快照竞态不产生重复成员
            const owners = new Map(state.runningOwners);
            owners.set(sessionId, msg.agentId);
            return {
              runningOwners: owners,
              ...deriveRunning(owners),
              sessionStates: newStates,
              compressionStates: compStates,
            };
          });
          logger.info('[live-strip] Run started, timeline armed', {
            sessionId,
            agentId: msg.agentId,
          });
          break;
        }

        case 'run_ended': {
          set((state) => {
            const owners = new Map(state.runningOwners);
            owners.delete(msg.sessionId);
            return { runningOwners: owners, ...deriveRunning(owners) };
          });
          logger.info('Run ended', {
            sessionId: msg.sessionId,
            agentId: msg.agentId,
          });
          useVoiceStore.getState().noteRoundEnded(msg.sessionId);
          break;
        }

        case 'runs_snapshot': {
          // 快照整体替换,晚接入与重连端据此对齐 server 运行全量
          const owners = new Map(
            msg.runs.map((run) => [run.sessionId, run.agentId])
          );
          set({ runningOwners: owners, ...deriveRunning(owners) });
          logger.info('Runs snapshot received', {
            count: msg.runs.length,
          });
          break;
        }

        case 'subscribed': {
          const sessionId = msg.sessionId;
          const activity = msg.currentActivity;
          if (msg.isGenerating) {
            set((state) => {
              const newStates = new Map(state.sessionStates);
              const sessionState = newStates.get(sessionId);
              // 只增不减：仅在当前未加载时恢复，避免与 sendMessage 已切入的生成态冲突
              if (sessionState && !sessionState.isLoading) {
                newStates.set(sessionId, {
                  ...withLoadingState(sessionState),
                  // tool 态当前动作直接开活动工具步，replying 态置写作标志，中途接入立即显示对应相位
                  liveRun:
                    activity?.kind === 'tool'
                      ? {
                          steps: [
                            {
                              tool: activity.toolName,
                              detail: activity.paramSummary,
                              startedAt: Date.now(),
                            },
                          ],
                        }
                      : {
                          steps: [],
                          replying: activity?.kind === 'replying' || undefined,
                        },
                });
              }
              return { sessionStates: newStates };
            });
            logger.info('[live-strip] Generating restored via subscribe', {
              sessionId,
              activity: activity?.kind ?? 'thinking',
            });
          } else {
            logger.info('Subscribed to session:', sessionId);
          }
          break;
        }

        case 'app_notification':
        case 'task_trigger': {
          // 来源触发的回合，App 通知与定时任务触发共用：与用户发消息一样切生成态，
          // 首步 step_complete 现场创建助手消息并填入，而非被 isLoading 守卫丢弃
          const sessionId = msg.sessionId;
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const sessionState = newStates.get(sessionId);
            if (sessionState && !sessionState.isLoading) {
              newStates.set(sessionId, withLoadingState(sessionState));
            }
            return { sessionStates: newStates };
          });
          logger.info('Origin message received', {
            sessionId,
            kind: msg.type,
            source: msg.source,
          });
          break;
        }

        case 'pending_input_changed': {
          // 待注入缓冲全量同步：未知条目补灰气泡，注入取空时灰气泡转正常
          const sessionId = msg.sessionId;
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const sessionState = newStates.get(sessionId);
            if (!sessionState) return {};
            const pendingIds = new Set(msg.pending.map((p) => p.id));
            // 灰气泡随广播创建并自带 pendingId，不在服务端列表即已注入
            const messages = sessionState.messages.map((m) =>
              m.queued && m.pendingId && !pendingIds.has(m.pendingId)
                ? { ...m, queued: false }
                : m
            );
            // 服务端有而本地没有的条目：本窗口刚发的与其他客户端写入的插话，补灰气泡；
            // app 来源的通知不在聊天窗口显示，直接过滤，剩下的都是 user 来源
            const localPendingIds = new Set(
              messages
                .filter((m) => m.pendingId)
                .map((m) => m.pendingId as string)
            );
            const additions = msg.pending
              .filter((p) => !localPendingIds.has(p.id) && p.source !== 'app')
              .map((p) => {
                // 块数组解析出文字与附件，灰气泡同样渲染附件
                const parsed = fromContentBlocks(p.content);
                return createMessage('user', parsed.text, {
                  queued: true,
                  pendingId: p.id,
                  ...(parsed.attachments.length > 0
                    ? { attachments: parsed.attachments }
                    : {}),
                });
              });
            newStates.set(sessionId, {
              ...sessionState,
              messages: [...messages, ...additions],
            });
            return { sessionStates: newStates };
          });
          logger.info('Pending inputs synced', {
            sessionId,
            pendingCount: msg.pending.length,
            appFiltered: msg.pending.filter((p) => p.source === 'app').length,
          });
          break;
        }

        case 'tool_started': {
          const sessionId = msg.sessionId;
          const sessionState = get().sessionStates.get(sessionId);
          // 迟到守卫：回合未在进行中即丢弃，不污染空闲时间线
          if (!sessionState?.isLoading) {
            logger.info('Late tool_started ignored', { sessionId });
            break;
          }
          const startedAt = Date.now();
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const ss = newStates.get(sessionId);
            if (!ss) return {};
            newStates.set(sessionId, {
              ...ss,
              liveRun: {
                steps: [
                  ...(ss.liveRun?.steps ?? []),
                  {
                    tool: msg.toolName,
                    detail: msg.paramSummary,
                    toolTitle: msg.toolTitle,
                    iconUrl: resolveTimelineIconUrl(msg.iconUrl),
                    startedAt,
                  },
                ],
                // 同步内先写正文后接工具时保住写作标志，步落行时统一复位
                replying: ss.liveRun?.replying,
              },
            });
            return { sessionStates: newStates };
          });
          logger.info('[live-strip] Tool started', {
            sessionId,
            stepIndex: msg.stepIndex,
            toolName: msg.toolName,
            iconUrl: msg.iconUrl,
          });
          break;
        }

        case 'content_started': {
          const sessionId = msg.sessionId;
          const sessionState = get().sessionStates.get(sessionId);
          // 迟到守卫：回合未在进行中即丢弃，不污染空闲时间线
          if (!sessionState?.isLoading) {
            logger.info('Late content_started ignored', { sessionId });
            break;
          }
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const ss = newStates.get(sessionId);
            if (!ss) return {};
            newStates.set(sessionId, {
              ...ss,
              // 只报开始的轻量信号，正文不直播，步末随 step_complete 整段落行
              liveRun: {
                steps: ss.liveRun?.steps ?? [],
                replying: true,
              },
            });
            return { sessionStates: newStates };
          });
          logger.info('[live-strip] Content started', {
            sessionId,
            stepIndex: msg.stepIndex,
          });
          break;
        }

        case 'pose_changed': {
          // ws 客户端订阅不退订，后台会话的事件也会到达，非当前会话的演出请求丢弃
          if (msg.sessionId !== get().currentSessionId) {
            logger.info('pose_changed ignored: not current session', {
              sessionId: msg.sessionId,
            });
            break;
          }
          usePerformanceStore.getState().perform({
            pose: msg.pose,
            motion: msg.motion,
            bubble: msg.bubble,
          });
          logger.info('Pose changed', {
            sessionId: msg.sessionId,
            pose: msg.pose,
            motion: msg.motion,
            bubble: msg.bubble,
          });
          break;
        }

        case 'step_complete': {
          const sessionId = msg.sessionId;
          const newThoughts = cycleToThoughts(msg);

          // 在 set 回调外读取当前 sessionState，避免在回调内调用 get()
          const currentSnap = get();
          const sessionState = currentSnap.sessionStates.get(sessionId);
          if (sessionState) {
            // 防御：本回合已结束后迟到的 step_complete 直接丢弃，不污染下一轮缓冲
            if (!sessionState.isLoading) {
              logger.info('Late step_complete ignored', { sessionId });
              break;
            }

            // 步骤进轮次缓冲与实时时间线，界面无中间助手内容，
            // turn_complete 到达时整轮组装，liveRun 惰性创建覆盖续跑轮次
            const mergedLiveRun = mergeStepIntoLiveRun(
              sessionState.liveRun,
              newThoughts
            );
            set((state) => {
              const newStates = new Map(state.sessionStates);
              const ss = newStates.get(sessionId);
              if (!ss) return {};
              newStates.set(sessionId, {
                ...ss,
                pendingThoughts: [...ss.pendingThoughts, ...newThoughts],
                pendingContent: msg.content || ss.pendingContent,
                liveRun: mergedLiveRun,
              });
              return { sessionStates: newStates };
            });
            logger.info('[live-strip] Step merged', {
              sessionId,
              stepIndex: msg.stepIndex,
              timelineSteps: mergedLiveRun.steps.length,
            });

            // 同步更新会话预览
            useSessionStore
              .getState()
              .updateSessionPreview(
                sessionId,
                buildPreviewText(msg.content || '')
              );
          }
          break;
        }

        case 'turn_complete': {
          const sessionId = msg.sessionId;
          const sessionState = get().sessionStates.get(sessionId);
          if (!sessionState) break;

          const bubble = assemblePendingBubble(sessionState);

          // 空缓冲说明重载后错过了本轮步骤事件，武装刷新标志，
          // round_complete 后从磁盘整包刷新，不打断其他客户端仍在收的后续轮次
          if (bubble.length === 0) {
            set((state) => {
              const newStates = new Map(state.sessionStates);
              const ss = newStates.get(sessionId);
              if (ss) {
                newStates.set(sessionId, {
                  ...ss,
                  ...emptyPending(),
                  armedCacheRefresh: true,
                });
              }
              return { sessionStates: newStates };
            });
            logger.info('Turn end with empty buffer, arming disk refresh', {
              sessionId,
            });
            break;
          }

          // 组装整轮气泡追加到末尾，追加天然形成聊天顺序，插话灰气泡排在整轮之上
          // 时间线步骤随组装迁入消息流，liveRun 换空时间线保持运动态跨过轮次间隙
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const ss = newStates.get(sessionId);
            if (ss) {
              newStates.set(sessionId, {
                ...ss,
                messages: [...ss.messages, ...bubble],
                pendingThoughts: [],
                pendingContent: '',
                // 回合未结束蓝条不停，写作标志保住续轮事件先到时已置位的竞态
                liveRun: {
                  steps: [],
                  replying: ss.liveRun?.replying || undefined,
                },
              });
            }
            return { sessionStates: newStates };
          });
          logger.info('Turn bubble assembled', {
            sessionId,
            thoughtCount: bubble[0]?.thoughts?.length ?? 0,
            contentLength: bubble[0]?.content.length ?? 0,
          });
          break;
        }

        case 'round_complete': {
          const sessionId = msg.sessionId;
          const snap = get();
          const sessionState = snap.sessionStates.get(sessionId);
          if (!sessionState) break;
          const needsRefresh = sessionState.armedCacheRefresh;

          set((state) => {
            const newStates = new Map(state.sessionStates);
            const ss = newStates.get(sessionId);
            if (ss) {
              newStates.set(sessionId, {
                ...ss,
                isLoading: false,
                ...emptyPending(),
              });
            }
            return { sessionStates: newStates };
          });

          if (needsRefresh) {
            logger.info('Round complete, refreshing from disk', { sessionId });
            void refreshSessionMessages(sessionId);
          } else {
            logger.info('Round complete', { sessionId });
          }
          break;
        }

        case 'context_usage': {
          // 压缩事件族不挂 isLoading 守卫，天然发生在回合收尾之后
          set((state) => {
            const snapshots = new Map(state.usageSnapshots);
            snapshots.set(msg.sessionId, {
              used: msg.used,
              window: msg.window,
              shares: msg.shares,
            });
            return { usageSnapshots: snapshots };
          });
          logger.info('Context usage snapshot', {
            sessionId: msg.sessionId,
            used: msg.used,
            window: msg.window,
            source: msg.source,
          });
          break;
        }

        case 'compression_started': {
          set((state) => {
            const states = new Map(state.compressionStates);
            // 过程态重置，上一轮落定显示清空，attempt 递增转重试相位
            states.set(msg.sessionId, {
              recordId: msg.recordId,
              phase: msg.attempt > 1 ? 'retry' : 'running',
              attempt: msg.attempt,
              lastLanded: null,
              failReason: null,
              failedAt: null,
            });
            return { compressionStates: states };
          });
          logger.info('Compression started', {
            sessionId: msg.sessionId,
            recordId: msg.recordId,
            attempt: msg.attempt,
            before: msg.before,
          });
          break;
        }

        case 'compression_complete': {
          set((state) => {
            const states = new Map(state.compressionStates);
            const prev = states.get(msg.sessionId);
            // recordId 对不上说明是陈旧事件，不覆盖新一轮状态
            if (prev && prev.recordId !== msg.recordId) return {};
            states.set(msg.sessionId, {
              recordId: msg.recordId,
              phase: 'idle',
              attempt: prev?.attempt ?? 1,
              lastLanded: { before: msg.before, after: msg.after },
              failReason: null,
              failedAt: null,
            });
            return { compressionStates: states };
          });
          logger.info('Compression complete', {
            sessionId: msg.sessionId,
            recordId: msg.recordId,
            before: msg.before,
            after: msg.after,
            trigger: msg.trigger,
          });
          break;
        }

        case 'compression_failed': {
          set((state) => {
            const states = new Map(state.compressionStates);
            const prev = states.get(msg.sessionId);
            // 陈旧守护只拦压缩进行中的陌生编号，无 started 领路的连发失败带新编号照常受理
            if (
              prev &&
              (prev.phase === 'running' || prev.phase === 'retry') &&
              prev.recordId !== msg.recordId
            ) {
              return {};
            }
            // 终态失败落 failed 相位带时间戳与原因码，顶条读它亮红字，小壳读时间戳亮三秒红色感叹号
            states.set(msg.sessionId, {
              recordId: msg.recordId,
              phase: 'failed',
              attempt: prev?.attempt ?? 1,
              lastLanded: null,
              failReason: msg.reason,
              failedAt: Date.now(),
            });
            return { compressionStates: states };
          });
          logger.info('Compression failed', {
            sessionId: msg.sessionId,
            recordId: msg.recordId,
            reason: msg.reason,
          });
          break;
        }

        case 'speak_ready': {
          if (
            msg.initiatorDeviceId &&
            msg.initiatorDeviceId !== getInitiatorDeviceId()
          ) {
            logger.info('speak_ready ignored: initiated by another device');
            break;
          }
          if (msg.sessionId !== get().currentSessionId) {
            // 用户已切走会话，等待动画无处落地，收掉避免点亮后悬空
            useVoiceStore.getState().clearSpeakStage();
            break;
          }
          const { voiceEnabled, speak } = useVoiceStore.getState();
          if (voiceEnabled) {
            void speak(
              msg.speakText,
              msg.voiceId,
              msg.apiKey,
              msg.model,
              msg.languageBoost
            );
          }
          break;
        }

        case 'speak_error': {
          if (
            msg.initiatorDeviceId &&
            msg.initiatorDeviceId !== getInitiatorDeviceId()
          ) {
            logger.info('speak_error ignored: initiated by another device');
            break;
          }
          useVoiceStore.getState().noteSpeakError(msg.reason);
          break;
        }

        case 'assets_changed': {
          // 素材变更：挂载中的同一 Agent 重拉清单，其余 Agent 由 refresh 忽略
          usePerformanceStore.getState().refresh(msg.agentId);
          break;
        }

        case 'workspace_fallback': {
          // 工作目录失效已被写回配置：提示用户并刷新 Agent 与会话的路径显示
          toast.warning(
            i18n.t('workspace.fallbackNotice', { path: msg.fallbackPath })
          );
          void useAgentStore.getState().loadAgents();
          void useSessionStore.getState().loadSessions(msg.agentId);
          break;
        }

        case 'error': {
          const sessionId = msg.sessionId;
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const sessionState = newStates.get(sessionId);
            if (sessionState) {
              // 缓冲冲刷成半截气泡再退出，与刷新链路的 error 结组口径一致
              newStates.set(sessionId, {
                ...sessionState,
                messages: [
                  ...sessionState.messages,
                  ...assemblePendingBubble(sessionState),
                  createMessage('error', msg.message),
                ],
                isLoading: false,
                ...emptyPending(),
              });
            }
            return { sessionStates: newStates };
          });
          logger.info('Turn errored, partial flushed', { sessionId });
          break;
        }

        case 'aborted': {
          const sessionId = msg.sessionId;
          set((state) => {
            const newStates = new Map(state.sessionStates);
            const sessionState = newStates.get(sessionId);
            if (sessionState) {
              // 缓冲冲刷成带中止标记的半截气泡，保留部分内容
              newStates.set(sessionId, {
                ...sessionState,
                messages: [
                  ...sessionState.messages,
                  ...assemblePendingBubble(sessionState, true),
                ],
                isLoading: false,
                ...emptyPending(),
              });
            }
            return { sessionStates: newStates };
          });
          logger.info('Turn aborted, partial flushed', { sessionId });
          break;
        }

        case 'title_updated':
          logger.info('Title updated:', msg.title);
          useSessionStore
            .getState()
            .updateSessionTitleLocally(msg.sessionId, msg.title);
          break;
      }
    },
  };
});
