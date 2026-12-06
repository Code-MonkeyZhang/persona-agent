/**
 * @fileoverview 聊天服务 - 处理消息的核心逻辑。
 */

import { SessionManager } from '../../session/index.js';
import {
  getAgentConfig,
  AgentCore,
  createAgentRunConfig,
  ORIGINS,
  formatOriginForAgent,
  formatPendingInputForAgent,
  originKindOfRole,
  resolveWorkspaceDir,
  persistResolvedWorkspace,
  toOriginMessage,
} from '../../agent/index.js';
import type { MessageOrigin, TurnOverrides } from '../../agent/index.js';
import { getMcpToolLogoUrl } from '../../mcp/index.js';
import {
  runCompression,
  currentSummary,
  wrapCompressionSummary,
} from './compress-service.js';
import {
  recordReport,
  recordEstimatedBase,
  pushUsageSnapshot,
  currentNumerator,
} from './usage-service.js';
import { appendChatErrorMessage } from './chat-error.js';
import { sanitizeHistoryForModel } from './history-sanitizer.js';
import { buildRuntimeContext } from './runtime-context.js';
import {
  estimateAssemblyTokens,
  estimateMessagesTokens,
  estimateMessageTokens,
  estimateTextTokens,
} from '../../agent/memory/token-estimate.js';
import type { Message, ToolCall } from '../../schema/index.js';
import type { AgentRunConfig, ModelConfig } from '../../agent/types.js';
import type { BreakdownShares } from '@persona/shared';
import {
  messagePreviewText,
  type AppNotificationMessage,
  type ContentBlock,
  type PendingInput,
  type TaskTriggerMessage,
} from '@persona/shared';
import {
  getLanguageBoost,
  summarizeToolInput,
  successfulShowPose,
} from '@persona/shared';
import type { ToolResult } from '../../tools/index.js';
import {
  POSE_TOOLSET_ID,
  TASK_RUN_WITHHELD_TOOLS,
  effectiveToolNames,
  toFullName,
} from '../../tools/index.js';
import { Logger } from '../../util/logger.js';
import { loadConfig } from '../../config.js';
import { getConfigPath } from '../../util/paths.js';
import { broadcastToSession, broadcastToAll } from '../websocket-server.js';
import * as sessionRegistry from './session-registry.js';
import * as activityRegistry from './activity-registry.js';
import {
  addPendingInput,
  drainPendingInputs,
  hasPendingInputs,
} from './pending-input-service.js';
import { generateTitle } from '../../session/title-generator.js';
import { loadTtsConfig } from '../../tts/store.js';
import { getAllVoices } from '../../tts/voices.js';
import { processTextForTTS } from '../../tts/text-processor.js';

const MAX_RESULT_LENGTH = 1000;
/** 溢出安全网：未摘要消息估算 token 超过上下文窗口的该比例时触发头部裁切 */
const SAFETY_NET_RATIO = 0.9;

/**
 * 主流 provider 的上下文超限报错关键词。
 * 认不出的超限文案走原样报错，由安全网与下一次报数兜住。
 */
const CONTEXT_OVERFLOW_PATTERN =
  /context_length_exceeded|context length|context window|prompt is too long|too many (input )?tokens|request too large|input token.*(exceed|limit)|reduce.*context/i;

/** 判定模型报错是否为上下文超限，超限证据路径的识别依据 */
export function isContextOverflowError(error: string): boolean {
  return CONTEXT_OVERFLOW_PATTERN.test(error);
}

function truncate(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen)}...`;
}

/**
 * 现算本轮的三段构成，派轮时的 shares 与报数缺席补位的重算共用一份公式。
 *
 * messages 段取传入消息数组的估算加临时尾巴估算，装配两段经
 * estimateAssemblyTokens 按 runConfig 现算。
 */
function computeTurnShares(
  runConfig: AgentRunConfig,
  messages: Message[],
  ephemeralTail?: string
): BreakdownShares {
  const assembly = estimateAssemblyTokens(
    runConfig.systemSegments,
    runConfig.tools
  );
  return {
    messages:
      estimateMessagesTokens(messages) +
      estimateTextTokens(ephemeralTail ?? ''),
    systemPersona: assembly.systemPersona,
    toolsSkills: assembly.toolsSkills,
  };
}

/**
 * 处理聊天消息的请求参数。
 */
interface ChatRequest {
  agentId: string;
  sessionId: string;
  /** 纯文本为字符串，带附件为内容块数组 */
  content: string | ContentBlock[];
  voiceEnabled?: boolean;
  /** 发起设备的编号，透传进语音事件，接收端据此跳过非本机的播放，App 通知路径不设置 */
  initiatorDeviceId?: string;
  sessionManager: SessionManager;
  /** 非用户来源的消息从哪来，App 通知和定时任务触发设置，设置时跳过标题生成 */
  origin?: MessageOrigin;
  /** 本回合强制使用的模型，定时任务带着任务自己的模型进来 */
  modelOverride?: ModelConfig;
  /**
   * 内部重投标记：超限证据路径压缩成功后原样重跑本回合。
   * 置位的调用不再重复持久化用户消息，最多重投一次防循环。
   */
  redispatched?: boolean;
}

/**
 * 处理聊天消息的响应。
 */
interface ChatResponse {
  success: boolean;
  error?: string;
  /** 会话忙时消息已进待注入缓冲，条目 id 供前端对账 */
  pendingId?: string;
}

/**
 * 将一条历史消息加载进 Agent 的消息列表。
 *
 * app_notification、task_trigger 与 context 消息在运行时转成 user 消息发给 LLM，不写回存储，
 * 来源消息按描述表加前缀，准时和历史重放都不带迟到说明。
 * error 消息已由上游构建期过滤换成净化短语，此处照常占助手槽位。
 */
function loadMessageIntoAgent(agent: AgentCore, msg: Message): void {
  if (msg.role === 'system') return;
  const originKind = originKindOfRole(msg.role);
  if (originKind) {
    const source = msg as AppNotificationMessage | TaskTriggerMessage;
    agent.messages.push({
      role: 'user',
      content: formatOriginForAgent(
        { kind: originKind, name: source.source },
        source.content
      ),
    });
  } else if (msg.role === 'context') {
    agent.messages.push({
      role: 'user',
      content: msg.content,
    });
  } else {
    agent.messages.push(msg);
  }
}

/**
 * 将存储历史经构建期过滤后推入 Agent。
 *
 * 失败回合的错误原文与附件在过滤中换成净化短语与占位文字，
 * 统计非零时留痕，便于排查毒化历史的愈合情况。
 */
function loadSanitizedHistory(
  agent: AgentCore,
  messages: Message[],
  turnEnds: readonly number[],
  offset: number,
  sessionId: string
): void {
  const { messages: sanitized, stats } = sanitizeHistoryForModel(
    messages,
    turnEnds,
    offset
  );
  if (stats.errors > 0 || stats.placeholders > 0 || stats.skipped > 0) {
    Logger.log('CHAT', 'History sanitized for model', { sessionId, ...stats });
  }
  for (const msg of sanitized) {
    loadMessageIntoAgent(agent, msg);
  }
}

/**
 * 待注入消息的落盘形态：一律存原文，前缀只在进入 Agent 上下文时拼接。
 * - user 插话存原始内容，纯文本或块数组与落盘、上下文、界面显示保持同一份
 * - app 通知按来源描述表落盘，与空闲直发路径一致
 */
function toPersistedMessage(input: PendingInput): Message {
  if (input.source === 'app') {
    // App 通知恒为纯文本，类型收窄守卫
    const content = typeof input.content === 'string' ? input.content : '';
    return toOriginMessage(
      { kind: 'app', name: input.sourceName ?? input.source },
      content
    );
  }
  return { role: 'user', content: input.content };
}

/**
 * 消息内容的日志形态。
 * 块数组记录文本量与图片数与文件数与哈希清单，纯文本记录长度。
 */
function describeChatContent(
  content: string | ContentBlock[]
): Record<string, unknown> {
  if (typeof content === 'string') return { textLength: content.length };
  let textLength = 0;
  let images = 0;
  let files = 0;
  const hashes: string[] = [];
  for (const block of content) {
    if (block.type === 'text') {
      textLength += block.text.length;
    } else {
      hashes.push(block.hash);
      if (block.type === 'image') images += 1;
      else files += 1;
    }
  }
  return { textLength, images, files, hashes };
}

/**
 * 增量保存消息到Session中
 *
 * 从 agent 的消息列表中提取新增消息，
 * 并逐条追加到Session管理器中进行持久化存储。
 *
 * @param sessionManager - Session管理器，负责消息持久化
 * @param sessionId - Session唯一标识符
 * @param agent - agent核心对象，包含完整的消息历史
 * @param historyLength - 历史消息长度，用于界定新增消息的起始位置
 */
function saveStepMessages(
  sessionManager: SessionManager,
  sessionId: string,
  agent: AgentCore,
  historyLength: number
): void {
  const newMessages = agent.messages.slice(historyLength);
  for (const msg of newMessages) {
    sessionManager.appendMessage(sessionId, msg);
  }
}

/**
 * 处理聊天请求，执行 Agent 对话流程
 *
 * @param request - 聊天请求参数
 * @param request.agentId - Agent 标识符
 * @param request.sessionId - Session标识符
 * @param request.content - 用户消息内容
 * @param request.sessionManager - Session管理器
 *
 * @returns 聊天响应，包含成功状态和可能的错误信息
 * 实时内容通过 WebSocket step_complete 事件推送
 */
export async function processChat(request: ChatRequest): Promise<ChatResponse> {
  const {
    agentId,
    sessionId,
    content,
    voiceEnabled,
    initiatorDeviceId,
    sessionManager,
    origin,
    modelOverride,
  } = request;

  /**
   * 持久化错误消息并广播 error + round_complete 事件
   * - 落盘与 error 广播走 appendChatErrorMessage 小助手，压缩失败链共用
   * - 追加 round_complete 广播并返回失败响应
   */
  const emitError = (errorContent: string): ChatResponse => {
    appendChatErrorMessage(sessionManager, sessionId, errorContent);
    Logger.log('CHAT', 'Error persisted', { sessionId, error: errorContent });
    broadcastToSession(sessionId, { type: 'round_complete', sessionId });
    return { success: false, error: errorContent };
  };

  // 重入保护：生成中的会话不做并发回合。
  // 用户插话和 App 通知进待注入缓冲立刻返回，定时任务等这一轮整个结束再单独开一轮，
  // 这样它用的是任务自己的模型和摘过的工具表
  if (sessionRegistry.has(sessionId)) {
    if (origin?.kind === 'task') {
      while (sessionRegistry.has(sessionId)) {
        Logger.log('TASK', 'Target session busy, waiting for idle', {
          sessionId,
          taskName: origin.name,
        });
        await sessionRegistry.waitForIdle(sessionId);
      }
    } else {
      const input: Omit<PendingInput, 'id'> =
        origin?.kind === 'app'
          ? { source: 'app', sourceName: origin.name, content }
          : { source: 'user', content };
      const pending = addPendingInput(sessionId, input);
      return { success: true, pendingId: pending.id };
    }
  }

  // 等空闲之后才读会话，getSession 每次从库里重读，先读再等会拿到一份缺少上一轮消息的旧快照
  const session = sessionManager.getSession(sessionId);
  // TODO: 这个已经在外面查过了, 是不是不用再查一遍了? 或者这个本来就应该放在这里check?
  if (!session) {
    return emitError(`Session not found: ${sessionId}`);
  }

  const agentConfig = getAgentConfig(agentId);
  if (!agentConfig) {
    return emitError(`Agent not found: ${agentId}`);
  }

  // 首条消息固化会话模型:空值取 Agent 默认值落库,后续快照与收尾读到的都是已固化值
  const frozenModel = sessionManager.ensureModel(sessionId, agentConfig);
  if (frozenModel) session.model = frozenModel;

  // 会话与角色都没有模型时发不出回合,这里给出可读的错误,不让空值走到取供应商属性那一步。
  // 带模型覆盖进来的回合放行,定时任务的模型在任务上,会话没选过模型也能跑
  if (!session.model && !modelOverride) {
    return emitError(`No model configured for agent: ${agentConfig.name}`);
  }
  /** 本回合用的模型,标题生成与收尾的语音处理都读它,与回合真正用的模型一致。有覆盖时取覆盖的值 */
  // 上面的检查保证两处必有一处有值
  const turnModel = (modelOverride ?? session.model)!;

  const overrides: TurnOverrides = {
    model: modelOverride,
    // 定时轮不给出建、改、删,任务不会在自己执行的时候再建出新的任务,也不会把自己改掉
    withheldTools:
      origin?.kind === 'task' ? TASK_RUN_WITHHELD_TOOLS : undefined,
  };

  // 运行时解析工作目录：显式配置失效时写回生效路径并广播，
  // 下次解析直接通过，避免每个回合重复回退
  const resolved = resolveWorkspaceDir(session, agentConfig);
  const workspaceDir = resolved.dir;
  if (resolved.invalid.length > 0) {
    persistResolvedWorkspace(resolved, agentId, sessionId, sessionManager);
    Logger.log('WORKSPACE', 'Invalid workspace persisted with fallback', {
      sessionId,
      agentId,
      invalid: resolved.invalid,
      fallbackPath: workspaceDir,
    });
    broadcastToSession(sessionId, {
      type: 'workspace_fallback',
      sessionId,
      agentId,
      fallbackPath: workspaceDir,
    });
  }

  // 重入保护已在前面的读会话之前做完，这里注册控制器开始回合
  const abortController = new AbortController();
  sessionRegistry.register(sessionId, agentId, abortController);
  Logger.log('CHAT', 'Abort controller registered', { sessionId, agentId });
  // 回合开始的全局广播,未订阅该会话的端据此点亮信号位运行腿与头像运行圈
  broadcastToAll({ type: 'run_started', sessionId, agentId });
  Logger.log('CHAT', 'Run started broadcast', { sessionId });

  try {
    // 回合级一次性准备：运行时上下文在首轮构建并持久化，重投轮复用同一份
    const runtimeContext = buildRuntimeContext(
      sessionId,
      session,
      workspaceDir,
      effectiveToolNames(agentConfig),
      agentConfig.skillNames
    );

    /**
     * 回合级报数标记，onUsage 回调内置位。
     * 回合正常结束仍为假时走估算补位，中断与错误路径提前返回天然不补位，
     * 超限重投经 continue redispatch 跳出回合正常结束路径不误触发。
     */
    let usageReported = false;

    /**
     * 超限证据路径的重投轮：模型报上下文超限时把报错当作阈值已到的
     * 确凿证据，压缩成功后重建上下文原样重跑本回合，用户消息已在库，
     * 重载即含不重复持久化。redispatched 标记保证最多重投一次，
     * 压缩失败或自动压缩关闭时错误原样显示。
     */
    redispatch: for (let attempt = 0; ; attempt++) {
      // 重投轮重读会话：压缩推进了指针，新窗口要按最新 summarizedUpTo 取
      const currentSession =
        attempt === 0 ? session : sessionManager.getSession(sessionId);
      if (!currentSession) {
        return emitError(`Session lost: ${sessionId}`);
      }

      const runConfig = createAgentRunConfig(
        agentConfig,
        currentSession,
        workspaceDir,
        sessionManager,
        overrides
      );
      // 忙时插话接线：runStream 每个步骤间隙取空待注入缓冲
      runConfig.takePendingInputs = () => drainPendingInputs(sessionId);

      const agent = new AgentCore(runConfig);

      // 把除了 SystemPrompt 以外的消息推入 Agent, 新的SystemPrompt已经在构建AgentCore时注入了。
      // 压缩感知加载对全会话通用：只加载 summarizedUpTo 之后的近期原始消息，
      // 若该切片估算 token 超过上下文窗口的 90%，从头部裁掉最老的完整轮次。
      const summarizedUpTo = currentSession.summarizedUpTo ?? 0;
      let messagesToLoad = currentSession.messages.slice(summarizedUpTo);
      const safetyNetTokens = Math.floor(
        SAFETY_NET_RATIO * runConfig.model.contextWindow
      );
      if (estimateMessagesTokens(messagesToLoad) > safetyNetTokens) {
        messagesToLoad = trimToSafetyWindow(messagesToLoad, safetyNetTokens);
        Logger.log('CHAT', 'Safety net trimmed messages', {
          sessionId,
          remaining: messagesToLoad.length,
        });
      }
      // 当前生效的摘要单份包信封插在未摘要区之前，摘要是系统生成的
      // 干净文本不经过构建期净化，也不占安全网预算
      const summary = currentSummary(currentSession);
      if (summary) {
        agent.addUserMessage(wrapCompressionSummary(summary));
      }
      // 切片偏移等于完整长度减加载长度，同时覆盖压缩起点与头裁两种情况
      loadSanitizedHistory(
        agent,
        messagesToLoad,
        currentSession.turnEnds ?? [],
        currentSession.messages.length - messagesToLoad.length,
        sessionId
      );

      let historyLength = agent.messages.length;

      if (attempt === 0) {
        // 遗留缓冲消费：上一回合停止后驻留的插话先于本回合新消息进入历史
        for (const input of drainPendingInputs(sessionId)) {
          agent.addUserMessage(formatPendingInputForAgent(input));
          sessionManager.appendMessage(sessionId, toPersistedMessage(input));
        }
        historyLength = agent.messages.length;

        if (origin) {
          // 来源消息：Agent 收到带前缀的 user 消息，session 存原文和来源名，事件名与落盘角色都查描述表
          // 来源消息恒为纯文本，类型收窄守卫
          const originContent = typeof content === 'string' ? content : '';
          agent.addUserMessage(formatOriginForAgent(origin, originContent));
          sessionManager.appendMessage(
            sessionId,
            toOriginMessage(origin, originContent)
          );
          // 广播回合开始信号，客户端据此切生成态，之后 step_complete 正常填入
          broadcastToSession(sessionId, {
            type: ORIGINS[origin.kind].event,
            sessionId,
            source: origin.name,
            content: originContent,
          });
          Logger.log('CHAT', 'Origin message broadcast', {
            sessionId,
            origin: origin.kind,
            source: origin.name,
          });
        } else {
          agent.addUserMessage(content);
          saveStepMessages(sessionManager, sessionId, agent, historyLength);
          // 普通用户消息落盘后广播，空闲的订阅端据此追加气泡切入生成态
          broadcastToSession(sessionId, {
            type: 'user_message',
            sessionId,
            content,
          });
          Logger.log('CHAT', 'User message broadcast', {
            sessionId,
            ...describeChatContent(content),
          });
        }

        // 运行时上下文注入：按寿命分流。
        // persisted 是时间与环境变化，纯文本 user 消息进模型上下文，context
        // 角色副本落盘。双写防重复——落盘后立即推进 historyLength 越过内存中
        // 的 user 副本，避免 saveStepMessages 按 historyLength 切片时再存一遍。
        // ephemeral 是相关记忆节，只设临时尾巴，聊天记录里永远没有它。
        if (runtimeContext.persisted) {
          agent.addUserMessage(runtimeContext.persisted);
          sessionManager.appendMessage(sessionId, {
            role: 'context',
            source: 'runtime-context',
            content: runtimeContext.persisted,
          });
        }
      } else {
        // 重投轮：用户消息与上下文消息已在库随窗口加载，无需再入位
      }
      historyLength = agent.messages.length;
      if (runtimeContext.ephemeral) {
        agent.ephemeralTail = runtimeContext.ephemeral;
      }
      Logger.log('CHAT', 'Message added', {
        agentId,
        sessionId,
        source: origin?.kind ?? 'user',
        redispatched: attempt > 0,
      });

      // 占用接线对全会话通用：现场算三段拼装快照，报数落账随 base 一起写进 usage_state。
      // anchorSeq 在 AgentCore 是消息数组坐标，经 anchorOffset 换算成会话
      // 坐标——两套数组在消息入位后同增减，偏移量此刻捕获后恒定
      const shares = computeTurnShares(
        runConfig,
        agent.messages.slice(1),
        agent.ephemeralTail
      );
      // 偏移量用实时落库条数捕获，旧会话快照不含本轮新消息，
      // 直接相减会少算偏移导致分子多估一轮
      const anchorOffset =
        sessionManager.getMessageCount(sessionId) - agent.messages.length;
      runConfig.onUsage = ({ base, anchorSeq }) => {
        usageReported = true;
        const snapshot = recordReport({
          sessionId,
          sessionManager,
          base,
          anchorSeq: anchorSeq + anchorOffset,
          shares,
          contextWindow: runConfig.model.contextWindow,
        });
        if (snapshot) {
          pushUsageSnapshot(sessionId, snapshot, 'model');
        }
      };

      // Fire-and-forget: auto-generate title base on the first user message
      // 块数组先经预览提取纯文本，文件块贡献文件名，纯附件消息标题来自文件名
      const isFirstMessage = session.messages.length === 0;
      const isDefaultTitle = session.title === 'New Session';
      if (
        attempt === 0 &&
        !origin &&
        isFirstMessage &&
        isDefaultTitle &&
        // 常驻聊天固定标题，不参与首消息自动命名
        !session.id.startsWith('chat')
      ) {
        const titleSource = messagePreviewText({ role: 'user', content }) ?? '';
        if (titleSource.trim()) {
          Logger.log('TITLE', 'Auto-generating title', { sessionId });
          const { provider: modelProvider, model: modelId } = turnModel;
          generateTitle(titleSource, modelProvider, modelId)
            .then((title) => {
              if (!title) {
                return;
              }
              Logger.log('TITLE', 'Title generated', { sessionId, title });
              sessionManager.updateTitle(sessionId, title);
              broadcastToSession(sessionId, {
                type: 'title_updated',
                sessionId,
                title,
              });
            })
            .catch((err) => {
              Logger.log('TITLE', 'Generation error', {
                sessionId,
                error: (err as Error).message,
              });
            });
        }
      }

      // 创建一个临时容器, 收集当前step的所有内容 方便广播
      let lastContentText: string | null = null;
      let currentStep: {
        stepIndex: number;
        thinking: string;
        content: string;
        /** 本步是否已广播过 content_started，只服务广播不进落盘与 step_complete 载荷 */
        contentAnnounced: boolean;
        toolCalls: ToolCall[];
        toolResults: {
          toolCallId: string;
          toolName: string;
          result: string;
          success: boolean;
        }[];
      } | null = null;

      /** Build a step_complete event payload from the current step accumulator. */
      const buildStepCompleteEvent = () => ({
        type: 'step_complete' as const,
        sessionId,
        stepIndex: currentStep!.stepIndex,
        thinking: currentStep!.thinking || undefined,
        // TODO: 临时去重 — 某些 OpenAI 兼容提供者会在 content 和 reasoning_content 中返回相同文本，
        // 导致 thinking 与 content 完全一致。应在 agent.ts 层面改用 streamSimple() 正确控制 reasoning 行为。
        content:
          currentStep!.thinking &&
          currentStep!.thinking === currentStep!.content
            ? undefined
            : currentStep!.content || undefined,
        toolCalls:
          currentStep!.toolCalls.length > 0
            ? currentStep!.toolCalls.map((tc) => ({
                id: tc.id,
                name: tc.function.name,
                arguments: tc.function.arguments,
                toolTitle: tc.toolTitle,
                toolIntent: tc.toolIntent,
                iconUrl: tc.iconUrl,
              }))
            : undefined,
        toolResults:
          currentStep!.toolResults.length > 0
            ? currentStep!.toolResults
            : undefined,
      });

      /**
       * Flush the current step: save messages, log, and broadcast step_complete.
       * Resets currentStep to null after broadcasting.
       *
       * After saving, updates historyLength to the current agent.messages.length
       * so the next flush only saves newly added messages (fixes #56).
       */
      const flushCurrentStep = () => {
        if (!currentStep) return;
        if (currentStep.content) {
          lastContentText = currentStep.content;
        }
        saveStepMessages(sessionManager, sessionId, agent, historyLength);
        historyLength = agent.messages.length;
        Logger.log('CHAT', 'Step complete', {
          sessionId,
          stepIndex: currentStep.stepIndex,
          thinking: currentStep.thinking,
          content: currentStep.content,
          toolCallCount: currentStep.toolCalls.length,
          toolResultCount: currentStep.toolResults.length,
        });
        for (const tr of currentStep.toolResults) {
          const toolCall = currentStep.toolCalls.find(
            (tc) => tc.id === tr.toolCallId
          );
          Logger.log('TOOL', `Tool executed: ${tr.toolName}`, {
            sessionId,
            toolName: tr.toolName,
            arguments: toolCall?.function.arguments,
            success: tr.success,
            result: truncate(tr.result, MAX_RESULT_LENGTH),
          });

          // show_pose 校验通过时持久化 pose 并广播演出事件，客户端据事件即时换脸播演出
          if (
            tr.toolName === toFullName(POSE_TOOLSET_ID, 'show_pose') &&
            tr.success &&
            toolCall
          ) {
            const show = successfulShowPose(toolCall.function.arguments);
            if (show) {
              if (show.pose) {
                sessionManager.updatePose(sessionId, show.pose);
              }
              broadcastToSession(sessionId, {
                type: 'pose_changed',
                sessionId,
                pose: show.pose,
                motion: show.motion,
                bubble: show.bubble,
              });
              Logger.log('POSE', 'Pose changed broadcast', {
                sessionId,
                ...show,
              });
            }
          }
        }
        broadcastToSession(sessionId, buildStepCompleteEvent());
        currentStep = null;
      };

      /**
       * Abort 收尾：存盘 AgentCore 已整理的半成品（含 stopReason: 'aborted'），
       * 广播 aborted 事件，跳过 TTS 和压缩。
       */
      const emitAborted = (): ChatResponse => {
        saveStepMessages(sessionManager, sessionId, agent, historyLength);
        Logger.log('CHAT', 'Turn aborted by user', {
          sessionId,
          stepIndex: currentStep?.stepIndex,
          partialContentLength: currentStep?.content.length ?? 0,
        });
        broadcastToSession(sessionId, {
          type: 'aborted',
          sessionId,
          reason: 'user_cancel',
        });
        return { success: false, error: 'aborted' };
      };

      // 开启agent loop循环。内层跑完一轮 runStream 后检查缓冲，
      // 回合自然结束时缓冲非空则续跑下一轮消费插话，直到缓冲清空才发完成信号
      for (;;) {
        for await (const event of agent.runStream(abortController.signal)) {
          switch (event.type) {
            case 'step_start':
              flushCurrentStep();
              currentStep = {
                stepIndex: event.step,
                thinking: '',
                content: '',
                contentAnnounced: false,
                toolCalls: [],
                toolResults: [],
              };
              // 新步骤开始即回到思考态，中途接入端看到思考中
              activityRegistry.setActivity(sessionId, { kind: 'thinking' });
              break;

            case 'thinking':
              if (currentStep) {
                currentStep.thinking += event.content;
              }
              break;

            case 'content':
              if (currentStep) {
                // 正文首增量到达即广播开始信号并登记回复态，后续增量静默累加，正文仍在步末整段发出
                if (!currentStep.contentAnnounced) {
                  currentStep.contentAnnounced = true;
                  activityRegistry.setActivity(sessionId, {
                    kind: 'replying',
                  });
                  broadcastToSession(sessionId, {
                    type: 'content_started',
                    sessionId,
                    stepIndex: currentStep.stepIndex,
                  });
                  Logger.log('CHAT', 'Content started broadcast', {
                    sessionId,
                    stepIndex: currentStep.stepIndex,
                  });
                }
                currentStep.content += event.content;
              }
              break;

            case 'tool_call':
              if (currentStep) {
                currentStep.toolCalls.push(...event.tool_calls);
              }
              break;

            case 'tool_start': {
              // 工具开始即广播执行中身份，不进 currentStep 聚合，步骤落盘口径不变
              if (!currentStep) break;
              const toolName = event.toolCall.function.name;
              const args = event.toolCall.function.arguments || {};
              const paramSummary = summarizeToolInput(toolName, args);
              // 图址解析一次挂上调用对象，广播、step_complete 与落盘共用同一引用
              event.toolCall.iconUrl = getMcpToolLogoUrl(toolName);
              activityRegistry.setActivity(sessionId, {
                kind: 'tool',
                stepIndex: currentStep.stepIndex,
                toolName,
                paramSummary,
              });
              broadcastToSession(sessionId, {
                type: 'tool_started',
                sessionId,
                stepIndex: currentStep.stepIndex,
                toolName,
                paramSummary,
                toolTitle: event.toolCall.toolTitle,
                toolIntent: event.toolCall.toolIntent,
                // MCP 工具带所属服务 logo，内置工具 undefined 由客户端回退 Wrench
                iconUrl: event.toolCall.iconUrl,
              });
              Logger.log('CHAT', 'Tool started broadcast', {
                sessionId,
                stepIndex: currentStep.stepIndex,
                toolName,
                toolTitle: event.toolCall.toolTitle,
                toolIntent: event.toolCall.toolIntent,
                iconUrl: event.toolCall.iconUrl,
              });
              break;
            }

            case 'tool_result': {
              if (currentStep) {
                const tr: ToolResult = event.result;
                currentStep.toolResults.push({
                  toolCallId: event.toolCallId,
                  toolName: event.toolName,
                  result: tr.success
                    ? tr.content
                    : `Error: ${tr.error ?? 'Unknown error'}`,
                  success: tr.success,
                });
              }
              break;
            }

            case 'inputs_injected': {
              // 注入时机在 step_start 之前，currentStep 仍持有上一步内容，先落盘广播
              flushCurrentStep();
              for (const input of event.inputs) {
                sessionManager.appendMessage(
                  sessionId,
                  toPersistedMessage(input)
                );
              }
              // 双写防御：事件先于消息 push 产出，按条数预推进切片起点，
              // 跳过即将 push 进来的上下文副本，避免 saveStepMessages 重复落盘
              historyLength += event.inputs.length;
              Logger.log('CHAT', 'Pending inputs injected', {
                sessionId,
                count: event.inputs.length,
              });
              break;
            }

            case 'error': {
              // 超限证据路径：自动开启时把超限报错当作阈值已到的确凿证据，
              // 压缩成功后重建上下文重跑本回合，同一条消息最多重投一次，
              // 压缩失败或自动关闭时错误原样显示
              if (
                !request.redispatched &&
                isContextOverflowError(event.error) &&
                loadConfig(getConfigPath()).compression.autoCompress
              ) {
                Logger.log('CHAT', 'Context overflow treated as evidence', {
                  sessionId,
                  error: truncate(event.error, 200),
                });
                const outcome = await runCompression({
                  sessionId,
                  sessionManager,
                  trigger: 'auto',
                  provider: runConfig.provider,
                  modelId: runConfig.modelId,
                });
                if (outcome === 'complete') {
                  request.redispatched = true;
                  currentStep = null;
                  continue redispatch;
                }
              }
              Logger.log('CHAT', 'Stream error, discarding partial step', {
                sessionId,
                stepIndex: currentStep?.stepIndex,
                partialContentLength: currentStep?.content.length ?? 0,
              });
              return emitError(event.error);
            }

            case 'aborted': {
              Logger.log('CHAT', 'Agent reported aborted, finalizing', {
                sessionId,
                stepIndex: currentStep?.stepIndex,
              });
              return emitAborted();
            }
          }
        }

        // 处理最后一个step
        flushCurrentStep();

        // 轮次结束：先落盘标记行再广播轮次边界信号，客户端此时刷新已能看到标记，
        // 渲染层据此组装整轮气泡；中止与错误路径提前返回，不写标记
        sessionManager.appendTurnEnd(sessionId);
        Logger.log('CHAT', 'Turn end marker persisted', { sessionId });
        broadcastToSession(sessionId, { type: 'turn_complete', sessionId });

        // 缓冲非空说明最后一步执行期间有新插话到达，续跑下一轮消费
        if (!hasPendingInputs(sessionId)) break;
        Logger.log('CHAT', 'Starting next round for pending inputs', {
          sessionId,
        });
      }

      // 报数缺席补位：回合正常结束仍无报数，用本轮 runConfig 现算三段构成
      // 落一个估算底数推快照，下一轮真实报数整体覆盖回归真实轨
      if (!usageReported) {
        Logger.log('USAGE', 'Report missing, estimating base', { sessionId });
        const fresh = sessionManager.getSession(sessionId);
        const snapshot = recordEstimatedBase({
          sessionId,
          sessionManager,
          shares: computeTurnShares(
            runConfig,
            fresh?.messages ?? [],
            agent.ephemeralTail
          ),
          contextWindow: runConfig.model.contextWindow,
        });
        if (snapshot) {
          pushUsageSnapshot(sessionId, snapshot, 'estimate');
        }
      }

      // 回合完成落盘后无条件置未读,在场抑制由前端处理,清除经变更流广播全端
      sessionManager.updateHasUnread(sessionId, true);
      Logger.log('CHAT', 'Has unread set on round complete', { sessionId });

      // 回合边界信号，回合工作结束
      broadcastToSession(sessionId, { type: 'round_complete', sessionId });

      // Fire-and-forget: TTS voice processing
      // App 通知触发的回合与手动发消息同权，是否播报由客户端开关决定
      if (voiceEnabled) {
        handleTtsAsync(
          sessionId,
          turnModel,
          agentConfig,
          lastContentText,
          initiatorDeviceId
        ).catch(() => {});
      }

      // Fire-and-forget: 异步上下文压缩，判据读占用分子与全局偏好
      triggerAutoCompression(sessionId, sessionManager, runConfig).catch(
        () => {}
      );

      return { success: true };
    } // redispatch 重投轮结束，成功路径经 return 退出，超限重投经 continue redispatch 回到轮首
  } catch (error) {
    const err = error as Error;
    return emitError(err.message);
  } finally {
    sessionRegistry.unregister(sessionId);
    // 回合结束清除动作登记，成功错误中止共用此出口
    activityRegistry.clearActivity(sessionId);
    // 回合结束的全局广播,完成、出错与中止共用 finally 出口,客户端据此熄灭运行腿与头像运行圈
    broadcastToAll({ type: 'run_ended', sessionId, agentId });
    Logger.log('CHAT', 'Run ended broadcast', { sessionId, agentId });
  }
}

/**
 * Async TTS pipeline after chat completes.
 *
 * Checks preconditions (apiKey, voiceId, content, voice existence),
 * processes text via cleanText + optional LLM, then broadcasts
 * speak_ready or speak_error via WebSocket.
 */
async function handleTtsAsync(
  sessionId: string,
  model: ModelConfig,
  agentConfig: { voiceId?: string; voiceLanguage?: string },
  lastContentText: string | null,
  initiatorDeviceId?: string
): Promise<void> {
  Logger.log('TTS', 'Starting async pipeline', {
    sessionId,
    voiceId: agentConfig.voiceId ?? '(none)',
    voiceLanguage: agentConfig.voiceLanguage ?? 'default',
    hasContent: !!lastContentText,
    contentLength: lastContentText?.length ?? 0,
  });

  const ttsConfig = loadTtsConfig();

  if (!ttsConfig.apiKey) {
    Logger.log('TTS', 'Precondition failed: no API key', { sessionId });
    broadcastToSession(sessionId, {
      type: 'speak_error',
      sessionId,
      initiatorDeviceId,
      reason: 'no_api_key',
      message: '未配置 MiniMax API Key',
    });
    return;
  }

  if (!agentConfig.voiceId) {
    Logger.log('TTS', 'Precondition failed: no voice ID', { sessionId });
    broadcastToSession(sessionId, {
      type: 'speak_error',
      sessionId,
      initiatorDeviceId,
      reason: 'no_voice_id',
      message: '未设置语音音色',
    });
    return;
  }

  if (!lastContentText) {
    Logger.log('TTS', 'Precondition failed: no content', { sessionId });
    broadcastToSession(sessionId, {
      type: 'speak_error',
      sessionId,
      initiatorDeviceId,
      reason: 'no_content',
      message: '无语音内容',
    });
    return;
  }

  const allVoices = getAllVoices();
  if (!allVoices.some((v) => v.id === agentConfig.voiceId)) {
    Logger.log('TTS', 'Precondition failed: voice not found', {
      sessionId,
      voiceId: agentConfig.voiceId,
    });
    broadcastToSession(sessionId, {
      type: 'speak_error',
      sessionId,
      initiatorDeviceId,
      reason: 'voice_not_found',
      message: '音色不存在或已被删除',
    });
    return;
  }

  const speakText = await processTextForTTS(lastContentText, {
    language: agentConfig.voiceLanguage,
    provider: model.provider,
    modelId: model.model,
  });

  Logger.log('TTS', 'speak_ready sent', {
    sessionId,
    initiatorDeviceId,
    speakText,
    speakTextLength: speakText.length,
    voiceId: agentConfig.voiceId,
    ttsModel: ttsConfig.model,
    languageBoost: getLanguageBoost(agentConfig.voiceLanguage) ?? 'none',
  });

  broadcastToSession(sessionId, {
    type: 'speak_ready',
    sessionId,
    initiatorDeviceId,
    speakText,
    voiceId: agentConfig.voiceId,
    apiKey: ttsConfig.apiKey,
    model: ttsConfig.model,
    languageBoost: getLanguageBoost(agentConfig.voiceLanguage),
  });
}

/**
 * 回合末的自动压缩判定。
 *
 * 读全局压缩偏好与占用分子：autoCompress 关闭直接跳过，分子经
 * currentNumerator 两轨选择与面板显示同源，无底数会话走估算轨超阈
 * 同样触发。分子除以分母未达 threshold 百分比跳过，通过才发起一次自动压缩。
 */
async function triggerAutoCompression(
  sessionId: string,
  sessionManager: SessionManager,
  runConfig: AgentRunConfig
): Promise<void> {
  const config = loadConfig(getConfigPath());
  if (!config.compression.autoCompress) return;

  const session = sessionManager.getSession(sessionId);
  if (!session) return;
  const assembly = estimateAssemblyTokens(
    runConfig.systemSegments,
    runConfig.tools
  );
  const numerator = currentNumerator(
    session,
    assembly.systemPersona + assembly.toolsSkills
  );
  const triggerTokens =
    (config.compression.threshold / 100) * runConfig.model.contextWindow;
  if (numerator < triggerTokens) return;

  Logger.log('COMPRESS', 'Auto compression triggered', {
    sessionId,
    numerator,
    threshold: config.compression.threshold,
    contextWindow: runConfig.model.contextWindow,
  });
  await runCompression({
    sessionId,
    sessionManager,
    trigger: 'auto',
    provider: runConfig.provider,
    modelId: runConfig.modelId,
  });
}

/**
 * 溢出安全网裁切：未摘要消息估算 token 超过上下文窗口的 90% 时，
 * 从头部裁掉最老的若干完整轮，只保留能装进预算的最近一段。
 *
 * 从尾部向前累计 token，直到加入下一条会超预算为止；再把起点对齐到
 * 一条 user 消息，避免留下孤立的 assistant 回复。被裁掉的消息仍在磁盘，
 * 下一轮压缩会兜底，不丢数据。
 *
 * @param messages - 未摘要的消息切片
 * @param maxTokens - 安全网预算 token 数
 * @returns 裁切后保留的消息数组
 */
function trimToSafetyWindow(messages: Message[], maxTokens: number): Message[] {
  let acc = 0;
  let start = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    const t = estimateMessageTokens(messages[i]!);
    if (acc + t > maxTokens) break;
    acc += t;
    start = i;
  }
  // 起点对齐到 user 消息
  while (start < messages.length && messages[start]!.role !== 'user') {
    start++;
  }
  return messages.slice(start);
}
