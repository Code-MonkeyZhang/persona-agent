/**
 * @fileoverview desktop 与 server 之间 WebSocket 消息的实时通信契约。
 *
 * ServerMessage 是 server 发给 client 的封闭联合类型，ClientMessage 是 client 发给 server 的封闭联合类型，handleClientMessage 靠它们区分消息，不需要 as 强转。
 */

/** 设备类型，用于设备身份注册 */
export type DeviceType = 'desktop' | 'mobile';

import type { SessionChange } from './changes.js';
import type { BubbleName, MotionName } from './performance.js';
import type { ContentBlock } from './schema.js';
import type { BreakdownShares } from './session.js';

// ── Server → Client 事件 ──

interface ConnectedMessage {
  type: 'connected';
  clientId: string;
  /** 服务端保活节拍毫秒数，缺失表示旧服务端不发保活，客户端看门狗据此决定是否武装 */
  keepaliveIntervalMs?: number;
}

interface SubscribedMessage {
  type: 'subscribed';
  sessionId: string;
  /** 该 session 是否正在生成，前端据此恢复加载状态 */
  isGenerating?: boolean;
  /** 生成中会话的当前动作，中途接入端据此立即显示工具执行或思考中 */
  currentActivity?: CurrentActivity;
}

/** 运行中会话的当前动作，subscribed 携带，thinking、tool 与 replying 三态 */
export type CurrentActivity =
  | { kind: 'thinking' }
  | {
      kind: 'tool';
      stepIndex: number;
      toolName: string;
      paramSummary: string;
    }
  | { kind: 'replying' };

/**
 * 工具调用开始事件。
 * Agent 开始执行单个工具时即时广播，UI 据此显示执行中的工具身份，
 * 不进步骤聚合，步骤落盘口径不变。
 */
interface ToolStartedMessage {
  type: 'tool_started';
  sessionId: string;
  stepIndex: number;
  toolName: string;
  /** 入参经掩码与摘要压成的一句参数摘要 */
  paramSummary: string;
  /** 模型自写的工具叙述，显示层优先显示 */
  toolTitle?: string;
  toolIntent?: string;
  /** MCP 工具所属服务的 logo 地址，内置工具缺省，客户端缺失回退 Wrench */
  iconUrl?: string;
  /** 子代理工具链路的挂载点，当前无写入方，演进预留 */
  parent_tool_use_id?: string;
}

interface WsToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** 模型自写的工具叙述，随 toolCalls 项透传，供显示层取值优先读 */
  toolTitle?: string;
  toolIntent?: string;
  /** MCP 工具所属服务的 logo 图址，随 toolCalls 项透传，历史行复用 */
  iconUrl?: string;
}

/**
 * 正文开始信号。
 * 模型开始产出正文时广播一次，只报开始不带文字，
 * 正文仍在步末随 step_complete 整段发出，UI 据此切换正在回复相位。
 */
interface ContentStartedMessage {
  type: 'content_started';
  sessionId: string;
  stepIndex: number;
}

interface WsToolResult {
  toolCallId: string;
  toolName: string;
  result: string;
  success: boolean;
}

export interface StepCompleteMessage {
  type: 'step_complete';
  sessionId: string;
  stepIndex: number;
  thinking?: string;
  content?: string;
  toolCalls?: WsToolCall[];
  toolResults?: WsToolResult[];
  /** 子代理工具链路的挂载点，当前无写入方，演进预留 */
  parent_tool_use_id?: string;
}

/**
 * 立绘演出事件。
 * show_pose 执行成功时随步骤落定广播，原样携带请求的三个参数，
 * pose 缺省代表本次不换脸，同名短路由客户端按实际显示的脸判定，
 * 老客户端不认识该类型自动忽略，正文链路不受影响。
 */
interface PoseChangedMessage {
  type: 'pose_changed';
  sessionId: string;
  pose?: string;
  motion?: MotionName;
  bubble?: BubbleName;
}

/**
 * 回合边界信号。
 * 回合的工作结束时广播，出错路径随 error 一起发出，用户中止走 aborted。
 */
interface RoundCompleteMessage {
  type: 'round_complete';
  sessionId: string;
}

/**
 * 轮次边界信号。
 * 续跑判定处缓冲非空决定续跑下一轮时广播，客户端据此关闭当前轮气泡，
 * 生成状态保持，下一轮首条 step_complete 创建新气泡。
 */
interface TurnCompleteMessage {
  type: 'turn_complete';
  sessionId: string;
}

interface ErrorMessage {
  type: 'error';
  sessionId: string;
  message: string;
}

interface TitleUpdatedMessage {
  type: 'title_updated';
  sessionId: string;
  title: string;
}

interface SpeakReadyMessage {
  type: 'speak_ready';
  sessionId: string;
  speakText: string;
  voiceId: string;
  apiKey: string;
  model: string;
  languageBoost?: string;
  /** 发起本次对话的设备编号，接收端据此跳过非本机的播放，App 通知路径不携带 */
  initiatorDeviceId?: string;
}

export type SpeakErrorReason =
  | 'no_api_key'
  | 'no_voice_id'
  | 'no_content'
  | 'voice_not_found';

interface SpeakErrorMessage {
  type: 'speak_error';
  sessionId: string;
  reason: SpeakErrorReason;
  message: string;
  /** 发起本次对话的设备编号，与 speak_ready 同源，App 通知路径不携带 */
  initiatorDeviceId?: string;
}

interface PongMessage {
  type: 'pong';
}

/**
 * 服务端向下行空闲的连接发送的保活心跳。
 * 协议层探测回复对客户端脚本不可见，看门狗的新鲜度判定只能依赖这条数据帧。
 */
interface KeepaliveMessage {
  type: 'keepalive';
}

interface PairRequestMessage {
  type: 'pair_request';
  deviceName: string;
  deviceId?: string;
  deviceType?: DeviceType;
  timestamp: number;
}

interface DeviceOnlineMessage {
  type: 'device_online';
  device: { deviceId: string; deviceType: DeviceType; deviceName: string };
}

interface DeviceOfflineMessage {
  type: 'device_offline';
  deviceId: string;
}

/** 服务端确认会话生成已被中止后推送的事件 */
interface AbortedMessage {
  type: 'aborted';
  sessionId: string;
  reason: string;
}

/**
 * App 通知触发的服务端回合开始信号。
 * 服务端在 Agent 循环开始前广播，客户端据此创建 AI 占位气泡并切换为生成状态。
 * 这是 WS 事件，不是存储层消息。存储层的同名概念是 schema.ts 里 role 为 app_notification 的 AppNotificationMessage，两者刻意区分命名。
 */
interface AppNotificationEvent {
  type: 'app_notification';
  sessionId: string;
  source: string;
  content: string;
}

/**
 * 定时任务触发的服务端回合开始信号。
 * 服务端在 Agent 循环开始前广播，客户端据此把会话切到生成态，首条 step_complete 现场创建助手气泡。
 * 这是 WS 事件，不是存储层消息。存储层的同名概念是 schema.ts 里 role 为 task_trigger 的 TaskTriggerMessage，两者刻意区分命名。
 */
interface TaskTriggerEvent {
  type: 'task_trigger';
  sessionId: string;
  /** 任务名 */
  source: string;
  content: string;
}

/**
 * 用户消息落盘事件。
 * 空闲路径的普通用户消息持久化后广播，订阅了会话的客户端据此追加用户气泡，
 * 发起端已乐观追加，回声由客户端的运行态守卫拦截。
 */
interface UserMessageEvent {
  type: 'user_message';
  sessionId: string;
  /** 纯文本消息为字符串，带附件消息为块数组 */
  content: string | ContentBlock[];
}

/**
 * 工作目录解析回退通知。
 * 用户显式配置的路径失效时由服务端广播：生效路径已写回配置，
 * 客户端据此提示用户并刷新 Agent 与会话显示。
 */
interface WorkspaceFallbackMessage {
  type: 'workspace_fallback';
  sessionId: string;
  agentId: string;
  fallbackPath: string;
}

/**
 * 忙时插话的缓冲条目。
 * 会话生成期间到达的用户消息与 App 通知进入待注入缓冲，步骤间隙统一取空注入。
 */
export interface PendingInput {
  id: string;
  source: 'user' | 'app';
  /** App 消息的来源显示名，入口处已从机器键解析，如 番茄时钟 */
  sourceName?: string;
  /** user 来源携带原始消息，纯文本为字符串，带附件为块数组 */
  content: string | ContentBlock[];
}

/**
 * 待注入缓冲变化事件。
 * 缓冲写入与取空时广播全量列表，客户端据此同步灰气泡。
 */
interface PendingInputChangedMessage {
  type: 'pending_input_changed';
  sessionId: string;
  pending: PendingInput[];
}

/**
 * 变更流推送事件。
 * 服务端每次写库提交后广播，客户端按 seq 回放镜像或更新本地缓存。
 */
interface ChangeMessage {
  type: 'change';
  change: SessionChange;
}

/** 回合开始的全局广播，registry 登记时发往全部在线端，客户端据此点亮非订阅会话的运行信号与 Agent 运行圈 */
interface RunStartedMessage {
  type: 'run_started';
  sessionId: string;
  /** 运行会话的归属 Agent，头像运行圈据此起转 */
  agentId: string;
}

/** 回合结束的全局广播，registry 注销时发往全部在线端，完成、出错与中止共用此出口 */
interface RunEndedMessage {
  type: 'run_ended';
  sessionId: string;
  /** 结束会话的归属 Agent，与 run_started 对称携带 */
  agentId: string;
}

/** 运行中会话的带归属条目，Agent 级运行集合的数据源 */
export interface RunningSessionEntry {
  sessionId: string;
  agentId: string;
}

interface RunsSnapshotMessage {
  type: 'runs_snapshot';
  /** 连接建立时的运行中会话全量列表，晚接入与重连端据此补态，保留给旧端读取 */
  sessionIds: string[];
  /** 带归属的同一份全量，新端据此维护 Agent 级运行集合 */
  runs: RunningSessionEntry[];
}

/**
 * 占用快照推送。
 * 模型报数落账后、压缩落定后、配置变化的刷新与报数缺席的补位各推一次，
 * 订阅回执后补推一次当前值，
 * 数字随事件到客户端，前端零计算。
 */
interface ContextUsageEvent {
  type: 'context_usage';
  sessionId: string;
  used: number;
  window: number;
  shares: BreakdownShares | null;
  /** model 表示快照跟一次模型报数，compression 表示跟一次压缩落定，estimate 表示跟刷新或补位的估算轨推送 */
  source: 'model' | 'compression' | 'estimate';
}

/** 压缩开始事件，attempt 递增重试时重发喂重试序号 */
interface CompressionStartedEvent {
  type: 'compression_started';
  sessionId: string;
  recordId: string;
  attempt: number;
  before: number | null;
}

/** 压缩落定事件，携带压缩前后的占用分子 */
interface CompressionCompleteEvent {
  type: 'compression_complete';
  sessionId: string;
  recordId: string;
  before: number | null;
  after: number | null;
  trigger: 'auto' | 'manual';
}

/** 压缩终态失败事件，原因码区分无料、服务商、摘要不合格与中断 */
interface CompressionFailedEvent {
  type: 'compression_failed';
  sessionId: string;
  recordId: string;
  reason: 'no_material' | 'provider' | 'bad_summary' | 'interrupted';
}

// ── 能力通道 ──

/**
 * 客户端声明自己能提供的能力，连上后发一次，重连后重发。
 * 服务端只向声明过某能力的客户端发这种能力的请求。
 */
interface AnnounceMessage {
  type: 'announce';
  capabilities: string[];
}

/** 能力请求的应答本体，能力提供方处理完直接给出这个形状，连接层补上路由字段 */
export interface CapabilityResult {
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string };
}

/** 客户端对能力请求的应答，id 与请求一致 */
export interface CapabilityResultMessage extends CapabilityResult {
  type: 'capability_result';
  id: string;
}

/**
 * 服务端向声明过该能力的客户端发起的请求。
 * deadline 是绝对时间戳，客户端的排队与执行都受它约束。
 */
export interface CapabilityRequestMessage {
  type: 'capability_request';
  id: string;
  capability: string;
  method: string;
  params: unknown;
  deadline: number;
}

/** 浏览器能力的名字，桌面端主进程的引擎在连上服务端时声明它 */
export const CLIENT_CAPABILITY_BROWSER = 'browser';

// ── 运行时环境 ──

/**
 * uv 的检测结果。
 * ok 表示这个 uv 在不联网的情况下找得到 Python 3.12，只装了 uv 没装 Python 时不算可用。
 */
export interface UvStatus {
  ok: boolean;
  /** app 是应用自己下载的 uv，system 是电脑上原本就有的，两者都没有时为 null */
  source: 'app' | 'system' | null;
  path: string | null;
  version?: string;
}

/** 环境安装的三个步骤，前两步是下载，第三步是 uv 在本机安装 Python */
export type RuntimeInstallStep = 'uv' | 'python' | 'setup';

/** 环境安装失败的六个类别，界面上每个类别对应一句话 */
export type RuntimeInstallError =
  | 'network'
  | 'slow'
  | 'server'
  | 'corrupted'
  | 'unsupported'
  | 'local';

/**
 * 进行中或者刚失败的那一次安装。
 * 进行中带步骤和字节数，失败时另外带着失败类别，两种形态由 status 区分。
 */
export type RuntimeInstallState =
  | {
      status: 'running';
      step: RuntimeInstallStep;
      /** 已经收到的字节数 */
      received: number;
      /** 文件的总字节数，响应头还没到时为 null */
      total: number | null;
    }
  | {
      status: 'failed';
      /** 失败时停在的那一步 */
      step: RuntimeInstallStep;
      received: number;
      total: number | null;
      error: RuntimeInstallError;
    };

/** 查询运行时接口拿回的结果，检测结果加上安装状态 */
export interface RuntimeStatus {
  uv: UvStatus;
  /** null 表示既没有进行中的安装，也没有失败的记录 */
  install: RuntimeInstallState | null;
}

/**
 * 环境安装事件。
 * 服务端在安装开始、进度推进和结束时广播，install 是 null 表示安装成功并且状态已经清空。
 */
interface RuntimeInstallMessage {
  type: 'runtime_install';
  install: RuntimeInstallState | null;
}

export type ServerMessage =
  | ConnectedMessage
  | SubscribedMessage
  | StepCompleteMessage
  | ToolStartedMessage
  | ContentStartedMessage
  | PoseChangedMessage
  | TurnCompleteMessage
  | RoundCompleteMessage
  | ErrorMessage
  | TitleUpdatedMessage
  | SpeakReadyMessage
  | SpeakErrorMessage
  | PongMessage
  | KeepaliveMessage
  | PairRequestMessage
  | DeviceOnlineMessage
  | DeviceOfflineMessage
  | AbortedMessage
  | AppNotificationEvent
  | TaskTriggerEvent
  | UserMessageEvent
  | WorkspaceFallbackMessage
  | PendingInputChangedMessage
  | RunStartedMessage
  | RunEndedMessage
  | RunsSnapshotMessage
  | ContextUsageEvent
  | CompressionStartedEvent
  | CompressionCompleteEvent
  | CompressionFailedEvent
  | CapabilityRequestMessage
  | ChangeMessage
  | RuntimeInstallMessage;

// ── Client → Server 消息 ──

interface RegisterMessage {
  type: 'register';
  deviceId: string;
  deviceType: DeviceType;
  deviceName: string;
}

export type ClientMessage =
  | { type: 'subscribe'; payload: { sessionId: string } }
  | { type: 'unsubscribe'; payload: { sessionId: string } }
  /** 进入会话的已读上报，服务端据此清除 hasUnread 并广播，幂等空写无害 */
  | { type: 'viewed'; payload: { sessionId: string } }
  | { type: 'ping' }
  | RegisterMessage
  | AnnounceMessage
  | CapabilityResultMessage
  | { type: 'abort'; payload: { sessionId: string } };
