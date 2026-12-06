/**
 * @file renderer/lib/api.ts
 * @description 核心 API 通信层 - 封装所有 HTTP 接口调用与 WebSocket 客户端，提供后端服务地址管理
 */

import type { UIMessage, ConnectionStatus } from '../types/chat';
import type { SessionMeta, Session } from '../types/session';
import type {
  AgentConfig,
  AgentConfigInput,
  AgentConfigUpdate,
} from '../types/agent';
import type { AppConfig } from '../stores/configStore';
import type {
  ServerMessage,
  ClientMessage,
  DeviceType,
  ModelConfig,
  McpServerInfo,
  McpToolInfo,
  McpConnectionType,
  McpOAuthStatus,
  ToolEntryInfo,
  ProviderStatus,
  SkillInfo,
  SkillDetail,
  MarketplaceEntry,
  McpMarketplaceEntry,
  AgentMarketplaceEntry,
  ClonedVoice,
  TtsConfig,
  TtsModel,
  VoiceOption,
  AgentSeedStatus,
  InitialAgentTemplate,
  LandingCommit,
  LandingCommitResult,
  LandingTemplateProfile,
  LauncherOrderDoc,
  LauncherPrefEntry,
  WallpaperDoc,
  SessionChange,
  SyncSnapshot,
  HandshakeInfo,
  ContentBlock,
  MemoryEntry,
  MemoryWriteInput,
  MemoryUpdateInput,
  RuntimeStatus,
  TaskDraft,
  TaskItem,
} from '@persona/shared';
import { logger } from './logger';
import { getErrorMessage } from './utils';
import { getInitiatorDeviceId } from './device-id';
import type { WallpaperImagePair } from './wallpaper-image';

/**
 * 接口回了非 2xx。
 * status 是状态码，code 是服务端给的错误码，没有时为 undefined，表单拿它查语言文件。
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** 读非 2xx 响应的正文。服务端按 { error, code } 回，读不出 JSON 就只留状态码 */
async function readApiError(
  response: Response,
  fallback: string
): Promise<ApiError> {
  const data = (await response.json().catch(() => null)) as {
    error?: string;
    code?: string;
  } | null;
  return new ApiError(response.status, data?.error ?? fallback, data?.code);
}

interface ListAgentsResponse {
  agents: AgentConfig[];
}

interface AgentResponse {
  agent: AgentConfig;
}

interface ListSessionsResponse {
  sessions: SessionMeta[];
}

interface SessionResponse {
  session: Session;
}

interface DeleteSessionResponse {
  success: boolean;
}

const DEFAULT_PORT = 3847;

let cachedBaseUrl: string | null = null;

/**
 * 把带内容哈希的图片绝对地址转成协议地址。
 * 主机名是内容哈希，承担缓存键，src 只是未命中路径的一次性传输工具，
 * 命中与网络地址无关，换隧道地址不失效。
 */
function toProtocolUrl(hash: string, httpUrl: string): string {
  return `persona-image://${hash}?src=${encodeURIComponent(httpUrl)}`;
}

/**
 * 获取 API 请求的基础 URL。通过 Electron IPC 查询主进程当前连接并缓存结果。
 */
export async function getBaseUrl(): Promise<string> {
  if (cachedBaseUrl) {
    return cachedBaseUrl;
  }

  if (window.api?.getConnection) {
    const address = (await window.api.getConnection()).current.address;
    if (address) {
      cachedBaseUrl = address;
      return address;
    }
  }

  return `http://localhost:${DEFAULT_PORT}`;
}

/**
 * 失效地址缓存并以当前连接立即回填。
 * 切换连接后调用，头像与素材地址这类同步读者不留 localhost 空窗。
 */
export async function invalidateBaseUrl(): Promise<string> {
  cachedBaseUrl = null;
  return getBaseUrl();
}

/**
 * 取目标地址的握手信息。
 * 地址不可达或响应异常时抛错，调用方据此给出明确提示。
 * timeoutMs 限定等待上限，探测场景用它裁掉挂死的地址。
 */
export async function fetchHandshake(
  address: string,
  timeoutMs?: number
): Promise<HandshakeInfo> {
  const base = address.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer =
    timeoutMs === undefined
      ? null
      : setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${base}/api/handshake`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`handshake failed with status ${response.status}`);
    }
    const info = (await response.json()) as HandshakeInfo;
    if (!info.hostId || !info.hostName || !info.version) {
      throw new Error('handshake response missing fields');
    }
    return info;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// DTO 类型已迁移至 @persona/shared
export type {
  McpServerInfo,
  McpToolInfo,
  McpConnectionType,
  ToolEntryInfo,
  ProviderStatus,
  SkillInfo,
  SkillDetail,
  MarketplaceEntry,
  McpMarketplaceEntry,
  AgentMarketplaceEntry,
  ClonedVoice,
  TtsConfig,
  TtsModel,
  VoiceOption,
};

interface ListMcpsResponse {
  servers: McpServerInfo[];
}

interface ListSkillsResponse {
  skills: SkillInfo[];
}

interface GetSkillResponse {
  skill: SkillDetail;
}

interface ListMarketplaceSkillsResponse {
  skills: SkillMarketplaceItem[];
}

/** GET /skills 每条多了 logoUrl, 后端拼的 CDN 地址, 无 logo 时为 undefined */
export interface SkillMarketplaceItem extends MarketplaceEntry {
  logoUrl?: string;
}

/** GET /mcps 每条多了 logoUrl, 后端拼的 CDN 地址, 无 logo 时为 undefined */
export interface McpMarketplaceItem extends McpMarketplaceEntry {
  logoUrl?: string;
}

interface ListMarketplaceMcpsResponse {
  mcps: McpMarketplaceItem[];
}

/** install 端点的返回，多了连接状态 */
interface InstallMcpResponse {
  success: boolean;
  name: string;
  status: string;
  error?: string;
}

/** GET /agents 每条多了 logoUrl 和 source, logoUrl 是后端拼的 raw URL, source 是商城来源标识 */
export interface AgentMarketplaceItem extends AgentMarketplaceEntry {
  logoUrl?: string;
  source: string;
}

interface ListMarketplaceAgentsResponse {
  agents: AgentMarketplaceItem[];
}

interface ListProvidersResponse {
  providers: ProviderStatus[];
}

/**
 * WebSocket 客户端，负责与后端建立实时连接、自动重连和消息分发。
 * 聊天消息通过 HTTP POST 发送，WebSocket 仅用于订阅事件流。
 * 连接建立后自动发送 register 注册设备身份。
 * 保活由服务端协议层探测与应用层 keepalive 承担，客户端不发心跳，
 * 下行新鲜度看门狗只收不发，静默死亡的连接由它揭穿，
 * 重连有 2 分钟窗口，耗尽进入离线态由慢探测与窗口点亮接管，
 * 单实例单连接由在途防重与旧 socket 回调摘除保证。
 */
export class WebSocketClient {
  private ws: WebSocket | null = null;
  private listeners: Set<(msg: ServerMessage) => void> = new Set();
  private connectionListeners: Set<(status: ConnectionStatus) => void> =
    new Set();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private offlineProbeTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempts = 0;
  /** 指数退避的基准与封顶，窗口内断线追平依赖密集重试 */
  private static readonly RECONNECT_BASE_DELAY_MS = 1000;
  private static readonly RECONNECT_MAX_DELAY_MS = 10_000;
  /** 建立连接的超时，超时视为拨号失败走统一的断开退避路径 */
  private static readonly CONNECT_TIMEOUT_MS = 15_000;
  /** 密集重连的期限，耗尽即进入离线态停止空转 */
  private static readonly RECONNECT_WINDOW_MS = 40_000;
  /** 连接稳定存活的判定时长，达到才算新断线事件并重置窗口与退避 */
  private static readonly STABLE_CONNECTION_MS = 10_000;
  /** 离线态的慢探测节拍，插电常驻下以此保住挂机自愈 */
  private static readonly OFFLINE_PROBE_INTERVAL_MS = 60_000;
  /** 看门狗的检查节拍，与服务端保活节拍同量级 */
  private static readonly WATCHDOG_CHECK_INTERVAL_MS = 5_000;
  /** 最近一条下行到达时间，看门狗据此判定连接新鲜度 */
  private lastDownlinkAt = 0;
  /** 下行断供判定阈值，服务端在 connected 消息声明节拍后按三倍推导，null 表示未武装 */
  private stallThresholdMs: number | null = null;
  /** 当前断线事件的窗口起点，连接稳定存活满 10 秒才视为新事件周期 */
  private reconnectWindowStart = 0;
  /** 当前连接的打开时刻，关闭时据此判定存活时长 */
  private openedAt: number | null = null;
  /** 是否处于离线终态，慢探测期间保持 true 避免状态来回翻 */
  private offline = false;
  private stopped = false;
  private activeSessionIds: Set<string> = new Set();

  constructor(
    private urlProvider: () => Promise<string>,
    private deviceInfo?: {
      deviceId: string;
      deviceType: DeviceType;
      deviceName: string;
    }
  ) {}

  /**
   * 注册连接状态变化的监听器。
   * 发射值为 ConnectionStatus 四值中的三种，主动断开不发射，
   * 切换连接期间界面保持上一个状态不闪断开。
   * @param listener - 连接状态变化时的回调函数
   * @returns 取消监听的函数
   */
  onConnectionChange(listener: (status: ConnectionStatus) => void): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  /** 向全部连接监听器发射状态 */
  private emitStatus(status: ConnectionStatus): void {
    this.connectionListeners.forEach((l) => l(status));
  }

  /**
   * 建立 WebSocket 连接，重置重连计数与离线态，解除停止标记。
   * 全新拨号意图对外发 connecting，覆盖开机首连、切换后的重拨与离线态的焕新。
   */
  connect(): void {
    this.stopped = false;
    this.exitOffline();
    this.reconnectAttempts = 0;
    this.reconnectWindowStart = 0;
    this.openedAt = null;
    this.emitStatus('connecting');
    this.doConnect();
  }

  private doConnect(): void {
    // 在途拨号防重，已有一条正在建立的连接时直接复用
    if (this.ws?.readyState === WebSocket.CONNECTING) return;

    this.urlProvider().then((baseUrl) => {
      // urlProvider 异步期间可能已断开或已有在途拨号，本轮放弃
      if (this.stopped) return;
      if (this.ws?.readyState === WebSocket.CONNECTING) return;

      this.detachSocket();

      const ws = new WebSocket(baseUrl.replace(/^http/, 'ws') + '/ws');
      this.ws = ws;

      // 建立超时兜底，网络半开时 onopen 永不触发，超时经 close 走统一断开路径
      this.connectTimer = setTimeout(() => {
        if (this.ws !== ws) return;
        logger.info('[WebSocket] Connect timeout, closing');
        ws.close();
      }, WebSocketClient.CONNECT_TIMEOUT_MS);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.clearConnectTimer();
        logger.info('[WebSocket] Connected');
        this.openedAt = Date.now();
        this.exitOffline();
        this.startWatchdog(ws);
        this.emitStatus('connected');

        // 注册设备身份
        if (this.deviceInfo) {
          this.send({
            type: 'register',
            ...this.deviceInfo,
          });
        }

        // 重连时重新订阅所有活跃 session
        for (const sessionId of this.activeSessionIds) {
          this.send({
            type: 'subscribe',
            payload: { sessionId },
          });
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        try {
          const msg: ServerMessage = JSON.parse(event.data);
          this.lastDownlinkAt = Date.now();
          if (msg.type === 'connected') {
            this.armWatchdog(msg.keepaliveIntervalMs);
          }
          // 保活消息每 5 秒一条，打进通用接收日志会刷屏
          if (msg.type !== 'keepalive') {
            logger.info(
              '[WebSocket] ← Received from server:',
              JSON.stringify(msg, null, 2)
            );
          }
          this.listeners.forEach((listener) => listener(msg));
        } catch (error) {
          logger.error(
            '[WebSocket] Failed to parse message:',
            getErrorMessage(error)
          );
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.clearConnectTimer();
        this.stopWatchdog();
        // 主动断开静默，切换连接期间不向界面发断开信号
        // 离线态的慢探测失败不再翻 reconnecting，界面保持未连接
        if (!this.stopped && !this.offline) {
          this.emitStatus('reconnecting');
        }
        this.evaluateStability();
        this.attemptReconnect();
      };

      ws.onerror = () => {
        // Error event provides no useful information, skip logging
      };
    });
  }

  /**
   * 关闭旧 socket 并摘除其全部回调。
   * 旧连接的事件不再触发任何处理与重连，一个实例名下永远只有一条连接。
   */
  private detachSocket(): void {
    const old = this.ws;
    if (!old) return;
    this.ws = null;
    old.onopen = null;
    old.onmessage = null;
    old.onclose = null;
    old.onerror = null;
    old.close();
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  /**
   * 依据连接存活时长判定是否为新的断线事件。
   * 稳定满 10 秒才重置窗口与退避计数，短命连接视为同一事件的失败尝试，
   * 半死服务端的连断循环因此自然耗尽窗口进入离线态，界面不再无限闪跳。
   */
  private evaluateStability(): void {
    const openedAt = this.openedAt;
    this.openedAt = null;
    if (
      openedAt === null ||
      Date.now() - openedAt < WebSocketClient.STABLE_CONNECTION_MS
    ) {
      return;
    }
    logger.info('[WebSocket] Stable connection ended, resetting window');
    this.reconnectAttempts = 0;
    this.reconnectWindowStart = 0;
  }

  /**
   * 以指数退避在重连窗口内重试，窗口耗尽进入离线态停止密集重试。
   * 窗口起点只在断线事件的首轮记录，稳定连接断开或拨号失败都不重开窗口。
   */
  private attemptReconnect(): void {
    if (this.stopped) {
      return;
    }

    if (!this.reconnectWindowStart) {
      this.reconnectWindowStart = Date.now();
    }
    if (
      Date.now() - this.reconnectWindowStart >=
      WebSocketClient.RECONNECT_WINDOW_MS
    ) {
      this.enterOffline();
      return;
    }

    const delay = Math.min(
      WebSocketClient.RECONNECT_BASE_DELAY_MS * 2 ** this.reconnectAttempts,
      WebSocketClient.RECONNECT_MAX_DELAY_MS
    );
    this.reconnectAttempts++;
    logger.info(
      `[WebSocket] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`
    );

    this.reconnectTimer = setTimeout(() => {
      this.doConnect();
    }, delay);
  }

  /**
   * 进入离线终态，对外只发一次 disconnected，停止密集重连并起慢探测。
   * 慢探测失败回流的 onclose 走 attemptReconnect 的耗尽分支，离线态保持不翻。
   */
  private enterOffline(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.offline) return;
    this.offline = true;
    logger.warn('[WebSocket] Reconnect window exhausted, entering offline');
    this.emitStatus('disconnected');
    this.offlineProbeTimer = setInterval(() => {
      if (this.stopped) return;
      logger.info('[WebSocket] Offline probe dialing');
      this.reconnectAttempts = 0;
      this.doConnect();
    }, WebSocketClient.OFFLINE_PROBE_INTERVAL_MS);
  }

  /** 离开离线态，清慢探测并复位标记，connect 与连接成功两条路径共用 */
  private exitOffline(): void {
    if (this.offlineProbeTimer) {
      clearInterval(this.offlineProbeTimer);
      this.offlineProbeTimer = null;
    }
    this.offline = false;
  }

  /**
   * 依据服务端声明的保活节拍武装看门狗，阈值取节拍三倍。
   * 连续三条保活全部缺席才判死，单条丢失不会误杀。
   * 字段缺失说明对面是旧服务端不发保活，看门狗保持关闭。
   */
  private armWatchdog(intervalMs: number | undefined): void {
    this.stallThresholdMs = intervalMs === undefined ? null : intervalMs * 3;
  }

  /**
   * 启动下行新鲜度看门狗，只收不发。
   * 连接健康时保活或业务消息持续刷新到达时间，超阈值无任何下行即判静默死亡，主动掐断走统一重连路径。
   * 检查被节流时只会晚发现，不会误杀，误报方向从头不存在。
   */
  private startWatchdog(ws: WebSocket): void {
    this.stopWatchdog();
    this.lastDownlinkAt = Date.now();
    this.watchdogTimer = setInterval(() => {
      if (this.ws !== ws) return;
      const threshold = this.stallThresholdMs;
      if (threshold === null) return;
      if (Date.now() - this.lastDownlinkAt > threshold) {
        logger.warn(
          `[WebSocket] Downlink stalled over ${threshold}ms, closing to reconnect`
        );
        ws.close();
      }
    }, WebSocketClient.WATCHDOG_CHECK_INTERVAL_MS);
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /**
   * 关闭连接并停止重连，旧 socket 回调先行摘除，迟到的关闭事件全程静默。
   */
  disconnect(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearConnectTimer();
    this.stopWatchdog();
    this.exitOffline();
    this.detachSocket();
  }

  /**
   * 跳过退避等待立即重连，红条点按的入口。
   * 已停止、已连接或正在拨号时静默返回。
   * 窗口内跳过等待且退避计数保持不动，下一次失败仍按原退避曲线等待，
   * 离线态则焕新窗口与曲线，等同一次全新的 connect。
   */
  reconnectNow(): void {
    if (this.stopped) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.offline) {
      logger.info('[WebSocket] Manual reconnect from offline');
      this.connect();
      return;
    }
    logger.info('[WebSocket] Manual reconnect requested');
    this.emitStatus('reconnecting');
    this.doConnect();
  }

  /**
   * 通过 WebSocket 发送原始消息，仅在连接打开时生效。
   */
  private send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      logger.info(
        '[WebSocket] → Sent to server:',
        JSON.stringify(msg, null, 2)
      );
      this.ws.send(JSON.stringify(msg));
    }
  }

  /**
   * 订阅指定会话的事件流。
   * @param sessionId - 要订阅的会话 ID
   */
  subscribe(sessionId: string): void {
    this.activeSessionIds.add(sessionId);
    this.send({ type: 'subscribe', payload: { sessionId } });
  }

  /**
   * 请求服务端中止指定会话的当前生成。
   * 服务端中止后会推送 'aborted' 事件，本方法不等待响应。
   * 不加入 activeSessionIds — abort 是一次性动作，重连不需补发。
   */
  abort(sessionId: string): void {
    this.send({ type: 'abort', payload: { sessionId } });
  }

  /**
   * 上报进入会话的已读，服务端据此清除 hasUnread 并经变更流广播全端。
   * 一次性动作不加入 activeSessionIds，重复上报在服务端是幂等空写。
   */
  viewed(sessionId: string): void {
    this.send({ type: 'viewed', payload: { sessionId } });
  }

  /**
   * 注册消息监听器，收到服务端推送时触发。
   * @param listener - 消息回调函数
   * @returns 取消监听的函数
   */
  onMessage(listener: (msg: ServerMessage) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

/**
 * 构造一条带有自动生成 ID 和当前时间戳的 UIMessage 对象。
 * @param type - 消息类型
 * @param content - 消息文本内容
 * @param extra - 可选的额外字段，合并到消息对象中
 * @returns 完整的 UIMessage 对象
 */
export function createMessage(
  type: UIMessage['type'],
  content: string,
  extra?: Partial<UIMessage>
): UIMessage {
  return {
    id: crypto.randomUUID(),
    type,
    content,
    timestamp: new Date(),
    ...extra,
  };
}

/**
 * 获取指定 agent 下的所有会话列表。
 * @param agentId - Agent ID
 * @returns 会话元数据数组
 */
export async function listSessions(agentId: string): Promise<SessionMeta[]> {
  const baseUrl = await getBaseUrl();
  const url = `${baseUrl}/api/agents/${agentId}/sessions`;

  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to list sessions: ${response.status}`);
  }

  const data: ListSessionsResponse = await response.json();
  return data.sessions;
}

/**
 * 拉全量同步快照，冷启动镜像用。
 * @returns 快照对象，含全部会话消息与服务端最新序号
 */
export async function getSyncSnapshot(): Promise<SyncSnapshot> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/sync/snapshot`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Failed to get sync snapshot: ${response.status}`);
  }
  const data = (await response.json()) as { snapshot: SyncSnapshot };
  return data.snapshot;
}

/** 变更流分页响应 */
interface SyncChangesResponse {
  changes: SessionChange[];
  head: number;
}

/**
 * 提交小手机排列文档，返回带服务端时间戳的信封。
 * 服务端落库后经变更流回推，缓存与界面据此追平。
 */
export async function putLauncherOrder(
  appOrder: (string | null)[]
): Promise<LauncherPrefEntry<LauncherOrderDoc>> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/launcher/order`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appOrder }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to save launcher order: ${response.status}`
    );
  }
  return response.json();
}

/**
 * 提交壁纸当前选择，返回带服务端时间戳的信封。
 */
export async function putLauncherWallpaperCurrent(
  currentId: string | null
): Promise<LauncherPrefEntry<WallpaperDoc>> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/launcher/wallpaper`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentId }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to save wallpaper choice: ${response.status}`
    );
  }
  return response.json();
}

/**
 * 上传自定义壁纸，主图与缩略图两个 JPEG Blob 随表单提交。
 */
export async function uploadLauncherWallpaper(
  pair: WallpaperImagePair
): Promise<LauncherPrefEntry<WallpaperDoc>> {
  const baseUrl = await getBaseUrl();
  const formData = new FormData();
  formData.append('image', pair.image, 'wallpaper.jpg');
  formData.append('thumb', pair.thumb, 'thumb.jpg');
  const response = await fetch(`${baseUrl}/api/launcher/wallpaper/image`, {
    method: 'POST',
    body: formData,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to upload wallpaper: ${response.status}`
    );
  }
  return response.json();
}

/**
 * 删除一条自定义壁纸，正使用时服务端把当前选择置回默认。
 */
export async function deleteLauncherWallpaperImage(
  id: string
): Promise<LauncherPrefEntry<WallpaperDoc>> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/launcher/wallpaper/image/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to delete wallpaper: ${response.status}`
    );
  }
  return response.json();
}

/**
 * 按内容哈希取壁纸文件地址，服务端 immutable 强缓存兜底。
 */
export function getWallpaperFileUrl(hash: string): string {
  const base = cachedBaseUrl || `http://localhost:${DEFAULT_PORT}`;
  return `${base}/api/launcher/wallpaper/file/${hash}`;
}

/**
 * 按游标分页拉变更流，追平用。
 * @param since - 客户端当前游标
 * @param limit - 单页上限
 * @returns 按序变更与服务端最新序号
 */
export async function getSyncChanges(
  since: number,
  limit: number
): Promise<SyncChangesResponse> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/changes?since=${since}&limit=${limit}`,
    { headers: { Accept: 'application/json' } }
  );
  if (!response.ok) {
    throw new Error(`Failed to get sync changes: ${response.status}`);
  }
  return (await response.json()) as SyncChangesResponse;
}

/**
 * 为指定 agent 创建一个新会话。
 * @param agentId - Agent ID
 * @param title - 可选的会话标题
 * @returns 创建的会话对象
 */
export async function createSession(
  agentId: string,
  title?: string
): Promise<Session> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/agents/${agentId}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });

  if (!response.ok) {
    throw new Error(`Failed to create session: ${response.status}`);
  }

  const data: SessionResponse = await response.json();
  return data.session;
}

/**
 * 根据 ID 获取指定 agent 下的完整会话。
 * @param agentId - 所属 Agent ID
 * @param id - 会话 ID
 * @returns 包含消息的完整会话对象
 */
export async function getSession(
  agentId: string,
  id: string
): Promise<Session> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/sessions/${id}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to get session: ${response.status}`);
  }

  const data: SessionResponse = await response.json();
  return data.session;
}

/**
 * 删除指定 agent 下的某个会话。
 * @param agentId - 所属 Agent ID
 * @param id - 会话 ID
 * @returns 是否删除成功
 */
export async function deleteSession(
  agentId: string,
  id: string
): Promise<boolean> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/sessions/${id}`,
    {
      method: 'DELETE',
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to delete session: ${response.status}`);
  }

  const data: DeleteSessionResponse = await response.json();
  return data.success;
}

interface UpdateSessionInput {
  title?: string;
  workspacePath?: string;
  model?: ModelConfig;
}

/**
 * 更新指定会话的部分字段。
 * @param agentId - 所属 Agent ID
 * @param id - 会话 ID
 * @param input - 要更新的字段
 * @returns 更新后的会话对象
 */
export async function updateSession(
  agentId: string,
  id: string,
  input: UpdateSessionInput
): Promise<Session> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/sessions/${id}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to update session: ${response.status}`);
  }

  const data: SessionResponse = await response.json();
  return data.session;
}

/**
 * 上传单个附件到服务端哈希仓。
 * FormData 单文件字段，任意类型放行，体积控制已在发送前由压缩完成。
 * @param file - 待上传的文件或压缩产物 Blob
 * @param name - 上传声明的文件名，Blob 时由调用方提供
 * @returns 附件引用，含哈希、格式、字节数与清洗后的文件名
 */
export async function uploadAttachment(
  file: File | Blob,
  name = 'attachment.bin'
): Promise<UploadResult> {
  const baseUrl = await getBaseUrl();
  const form = new FormData();
  form.append('file', file, name);
  const response = await fetch(`${baseUrl}/api/attachments`, {
    method: 'POST',
    body: form,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(
      data.error || `Failed to upload attachment: ${response.status}`
    );
  }
  return data as UploadResult;
}

/** 附件上传接口的响应体 */
export interface UploadResult {
  hash: string;
  format: string;
  size: number;
  name: string;
}

/**
 * 附件读取的协议地址，与头像同款手法。
 * 哈希承担缓存身份，主进程经 persona-image 协议下载校验落盘后本地命中。
 * @param hash - 附件内容哈希
 * @returns persona-image 协议地址
 */
export function getAttachmentUrl(hash: string): string {
  const base = cachedBaseUrl || `http://localhost:${DEFAULT_PORT}`;
  return toProtocolUrl(hash, `${base}/api/attachments/${hash}`);
}

/**
 * 通过 HTTP POST 发送聊天消息。调用前应先通过 WebSocket subscribe 订阅会话事件以接收响应。
 * 请求体携带本机设备编号，服务端将其写进语音事件，用于多端过滤播放。
 * @param agentId - Agent ID
 * @param sessionId - 会话 ID
 * @param content - 消息内容，纯文本字符串或带附件的内容块数组
 * @returns 发送结果；会话忙时携带 pendingId 表示已进待注入缓冲
 */
export async function sendChatMessage(
  agentId: string,
  sessionId: string,
  content: string | ContentBlock[],
  voiceEnabled?: boolean
): Promise<{
  success: boolean;
  error?: string;
  pendingId?: string;
}> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/sessions/${sessionId}/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        voiceEnabled,
        deviceId: getInitiatorDeviceId(),
      }),
    }
  );

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `Failed to send chat: ${response.status}`);
  }

  return data;
}

/**
 * 手动触发一次上下文压缩。
 * 服务端受理即返回，过程与终态经 WS 压缩事件族到达，失败分类见事件原因码。
 * @param agentId - Agent ID
 * @param sessionId - 会话 ID
 */
export async function triggerCompression(
  agentId: string,
  sessionId: string
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/sessions/${sessionId}/compress`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }
  );

  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      data.error || `Failed to trigger compression: ${response.status}`
    );
  }
}

/**
 * 从服务器获取全局 agent 配置。
 * @returns 当前的 agent 配置
 */
export async function getConfig(): Promise<AppConfig> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/config`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to get config: ${response.status}`);
  }

  const data = await response.json();
  return data.config;
}

/**
 * 更新全局 agent 配置。
 * @param config - 新的配置对象
 */
export async function updateConfig(config: AppConfig): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(
      (errorData as { error?: string }).error ||
        `Failed to update config: ${response.status}`
    );
  }
}

export interface BashStatus {
  ok: boolean;
  path: string | null;
}

/**
 * 查询 server 端 Git Bash 检测结果，通过 /health 端点。
 * @returns bash 可用性及路径
 */
export async function getBashStatus(): Promise<BashStatus> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/health`);
  if (!response.ok) {
    return { ok: false, path: null };
  }
  const data = await response.json();
  const bash = data?.requirements?.bash;
  return bash ?? { ok: false, path: null };
}

/** 查询运行时状态，拿回 uv 的检测结果和进行中或刚失败的那一次安装。 */
export async function getRuntimeStatus(): Promise<RuntimeStatus> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/runtimes`);
  if (!response.ok) {
    throw new Error(`Failed to get runtime status: ${response.status}`);
  }
  return (await response.json()) as RuntimeStatus;
}

/** 发起环境安装。服务端收到就返回 202，不等装完，进度和结果靠 WebSocket 推送。 */
export async function startRuntimeInstall(): Promise<RuntimeStatus> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/runtimes/uv/install`, {
    method: 'POST',
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to install runtime: ${response.status}`
    );
  }
  return (await response.json()) as RuntimeStatus;
}

/**
 * 获取所有 agent 列表。
 * @returns agent 数组
 */
export async function listAgents(): Promise<AgentConfig[]> {
  const baseUrl = await getBaseUrl();
  const url = `${baseUrl}/api/agents`;
  logger.info(`[API] GET ${url}`);
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  logger.info(`[API] GET ${url} → status ${response.status}`);
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    logger.error(`[API] GET ${url} failed: ${response.status} ${body}`);
    throw new Error(`Failed to list agents: ${response.status}`);
  }

  const data: ListAgentsResponse = await response.json();
  logger.info(`[API] GET ${url} response body:`, JSON.stringify(data, null, 2));
  return data.agents;
}

/**
 * 读取初始角色记录文件，它回答引导走完没有与哪两个是初始角色。
 * 文件缺失或旧格式由 server 回默认值，向导触发判定据此跳过。
 * @returns 记录文件内容
 */
export async function getSeedStatus(): Promise<AgentSeedStatus> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/landing/status`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to get seed status: ${response.status}`);
  }

  return response.json();
}

/**
 * 按语言读随包的两份模板档案，供引导为还没建的角色预填。
 * @param lang - 档案语言，与界面语言一致
 * @returns 固定顺序的模板名与档案
 */
export async function getLandingTemplates(
  lang: 'zh-CN' | 'en'
): Promise<
  Array<{ name: InitialAgentTemplate; profile: LandingTemplateProfile }>
> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/landing/templates?lang=${lang}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to get landing templates: ${response.status}`);
  }

  const data = (await response.json()) as {
    templates: Array<{
      name: InitialAgentTemplate;
      profile: LandingTemplateProfile;
    }>;
  };
  return data.templates;
}

/**
 * 引导提交，唯一一个往电脑上写角色的时刻。
 * server 永远回 200 加 errors 数组，部分失败不抛错，调用方按数组是否为空分支。
 * @param input - 档案语言与每个角色的模板名、编号、改过的档案字段与可选的默认模型
 * @returns 新的记录文件与失败清单
 */
export async function commitLanding(
  input: LandingCommit
): Promise<LandingCommitResult> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/landing/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    throw new Error(`Failed to commit landing: ${response.status}`);
  }

  return response.json();
}

/**
 * 根据 ID 获取单个 agent 的详细信息。
 * @param id - Agent ID
 * @returns agent 对象
 */
export async function getAgent(id: string): Promise<AgentConfig> {
  const baseUrl = await getBaseUrl();
  const url = `${baseUrl}/api/agents/${id}`;
  logger.info(`[API] GET ${url}`);
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  logger.info(`[API] GET ${url} → status ${response.status}`);
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    logger.error(`[API] GET ${url} failed: ${response.status} ${body}`);
    throw new Error(`Failed to get agent: ${response.status}`);
  }

  const data: AgentResponse = await response.json();
  logger.info(`[API] GET ${url} response body:`, JSON.stringify(data, null, 2));
  return data.agent;
}

/**
 * 创建一个新的 agent。
 * @param input - 创建参数
 * @returns 创建的 agent 对象
 */
export async function createAgent(
  input: AgentConfigInput
): Promise<AgentConfig> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/agents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    throw new Error(`Failed to create agent: ${response.status}`);
  }

  const data: AgentResponse = await response.json();
  return data.agent;
}

/**
 * 更新指定 agent 的配置。
 * @param id - Agent ID
 * @param input - 更新参数
 * @returns 更新后的 agent 对象
 */
export async function updateAgent(
  id: string,
  input: AgentConfigUpdate
): Promise<AgentConfig> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/agents/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    throw new Error(`Failed to update agent: ${response.status}`);
  }

  const data: AgentResponse = await response.json();
  return data.agent;
}

/**
 * 删除指定 agent。
 * @param id - Agent ID
 * @returns 是否删除成功
 */
export async function deleteAgent(id: string): Promise<boolean> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/agents/${id}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    throw new Error(`Failed to delete agent: ${response.status}`);
  }

  const data = await response.json();
  return data.success;
}

/** 记忆条目列表接口的返回形态 */
interface MemoryEntriesResponse {
  entries: MemoryEntry[];
}

/** 单条记忆条目接口的返回形态 */
interface MemoryEntryResponse {
  entry: MemoryEntry;
}

/**
 * 拉取指定 agent 的全部记忆条目。
 * @param agentId - Agent ID
 * @returns 条目数组，编号升序含停用
 */
export async function listAgentMemories(
  agentId: string
): Promise<MemoryEntry[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/agents/${agentId}/memory`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Failed to list memories: ${response.status}`);
  }
  const data: MemoryEntriesResponse = await response.json();
  return data.entries;
}

/**
 * 新增一条记忆条目，用户通道不查重。
 * @param agentId - Agent ID
 * @param input - 新增参数
 * @returns 创建的条目
 */
export async function createAgentMemory(
  agentId: string,
  input: MemoryWriteInput
): Promise<MemoryEntry> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/agents/${agentId}/memory`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error(`Failed to create memory: ${response.status}`);
  }
  const data: MemoryEntryResponse = await response.json();
  return data.entry;
}

/**
 * 更新一条记忆条目。
 * @param agentId - Agent ID
 * @param uid - 条目编号
 * @param patch - 只传需要修改的字段
 * @returns 更新后的条目
 */
export async function updateAgentMemory(
  agentId: string,
  uid: number,
  patch: MemoryUpdateInput
): Promise<MemoryEntry> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/memory/${uid}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }
  );
  if (!response.ok) {
    throw new Error(`Failed to update memory: ${response.status}`);
  }
  const data: MemoryEntryResponse = await response.json();
  return data.entry;
}

/**
 * 删除一条记忆条目，遗忘当场生效。
 * @param agentId - Agent ID
 * @param uid - 条目编号
 */
export async function deleteAgentMemory(
  agentId: string,
  uid: number
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/memory/${uid}`,
    { method: 'DELETE' }
  );
  if (!response.ok) {
    throw new Error(`Failed to delete memory: ${response.status}`);
  }
}

/** 任务接口的地址前缀，六个任务函数共用 */
async function tasksUrl(agentId: string, suffix = ''): Promise<string> {
  return `${await getBaseUrl()}/api/agents/${agentId}/tasks${suffix}`;
}

/** 发一次带 JSON 请求体的请求，非 2xx 时抛带错误码的 ApiError */
async function sendTaskRequest(
  url: string,
  method: string,
  fallback: string,
  body?: unknown
): Promise<Response> {
  const response = await fetch(url, {
    method,
    headers:
      body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw await readApiError(response, fallback);
  return response;
}

/**
 * 列出某个 Agent 的全部定时任务。
 * @param agentId - Agent ID
 * @returns 任务数组，编号升序，含暂停与结束的
 */
export async function listTasks(agentId: string): Promise<TaskItem[]> {
  const response = await sendTaskRequest(
    await tasksUrl(agentId),
    'GET',
    'Failed to list tasks'
  );
  const data = (await response.json()) as { tasks: TaskItem[] };
  return data.tasks;
}

/**
 * 新建一个定时任务。
 * @param agentId - Agent ID
 * @param draft - 任务内容
 * @returns 建好的任务
 */
export async function createTask(
  agentId: string,
  draft: TaskDraft
): Promise<TaskItem> {
  const response = await sendTaskRequest(
    await tasksUrl(agentId),
    'POST',
    'Failed to create task',
    draft
  );
  const data = (await response.json()) as { task: TaskItem };
  return data.task;
}

/**
 * 修改一个定时任务的内容与排程。
 * @param agentId - Agent ID
 * @param id - 任务编号
 * @param draft - 任务内容
 * @returns 改后的任务
 */
export async function updateTask(
  agentId: string,
  id: number,
  draft: TaskDraft
): Promise<TaskItem> {
  const response = await sendTaskRequest(
    await tasksUrl(agentId, `/${id}`),
    'PUT',
    'Failed to update task',
    draft
  );
  const data = (await response.json()) as { task: TaskItem };
  return data.task;
}

/**
 * 打开或者关掉一个定时任务。
 * @param agentId - Agent ID
 * @param id - 任务编号
 * @param enabled - true 打开，false 关掉
 * @returns 改后的任务
 */
export async function setTaskEnabled(
  agentId: string,
  id: number,
  enabled: boolean
): Promise<TaskItem> {
  const response = await sendTaskRequest(
    await tasksUrl(agentId, `/${id}/enabled`),
    'PUT',
    'Failed to toggle task',
    { enabled }
  );
  const data = (await response.json()) as { task: TaskItem };
  return data.task;
}

/**
 * 让一个定时任务立刻执行一次，不改它自己的排程。
 * @param agentId - Agent ID
 * @param id - 任务编号
 */
export async function runTaskNow(agentId: string, id: number): Promise<void> {
  await sendTaskRequest(
    await tasksUrl(agentId, `/${id}/run`),
    'POST',
    'Failed to run task'
  );
}

/**
 * 删除一个定时任务。
 * @param agentId - Agent ID
 * @param id - 任务编号
 */
export async function deleteTask(agentId: string, id: number): Promise<void> {
  await sendTaskRequest(
    await tasksUrl(agentId, `/${id}`),
    'DELETE',
    'Failed to delete task'
  );
}

/**
 * 把后端下发的相对图标地址补全并转成协议地址。
 * 已安装商品的图标由服务端下发挂内容哈希的本地路由相对路径，补全 baseUrl
 * 后经 toProtocolUrl 转协议地址，命中走本地缓存。远程回退网址原样保留。
 */
function withAbsoluteLogoUrl<T extends { logoUrl?: string }>(
  item: T,
  baseUrl: string
): T {
  if (item.logoUrl && item.logoUrl.startsWith('/')) {
    const absolute = baseUrl + item.logoUrl;
    const hash = new URL(absolute).searchParams.get('h');
    return {
      ...item,
      logoUrl: hash ? toProtocolUrl(hash, absolute) : absolute,
    };
  }
  return item;
}

/**
 * 解析时间线工具行图址为可直接显示的地址。
 * 相对路由地址补当前主机并转协议地址走本地缓存，远程回退网址原样返回。
 * 同步读缓存的连接地址，ws 消息分发不能引入异步，冷缓存回退 localhost 与未连接态一致。
 * @param iconUrl 事件或落盘步骤携带的图址
 */
export function resolveTimelineIconUrl(
  iconUrl: string | undefined
): string | undefined {
  if (!iconUrl) return undefined;
  const base = cachedBaseUrl || `http://localhost:${DEFAULT_PORT}`;
  return withAbsoluteLogoUrl({ logoUrl: iconUrl }, base).logoUrl;
}

/**
 * 获取已连接的 MCP 服务器列表。
 * 图标地址经相对路径补全，已装商品走本机服务，断网也能显示。
 * @returns MCP 服务器数组
 */
export async function listMcpServers(): Promise<McpServerInfo[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/mcp`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to list MCP servers: ${response.status}`);
  }

  const data: ListMcpsResponse = await response.json();
  return data.servers.map((server) => withAbsoluteLogoUrl(server, baseUrl));
}

/** GET /api/tools 的响应体 */
interface ListToolsResponse {
  tools: ToolEntryInfo[];
}

/**
 * 拉取工具注册表条目，带 agentId 时每条附分配标记并做立绘可见性过滤。
 * lang 随请求携带，服务端按它挑中英文案，图标地址补全逻辑与 MCP 服务清单一致。
 * @param agentId - 当前 Agent 的 id，工具页必带
 * @param lang - 客户端界面语言，服务端按它现挑显示文案
 */
export async function listTools(
  agentId?: string,
  lang?: string
): Promise<ToolEntryInfo[]> {
  const baseUrl = await getBaseUrl();
  const params = new URLSearchParams();
  if (agentId) params.set('agentId', agentId);
  if (lang) params.set('lang', lang);
  const query = params.size > 0 ? `?${params.toString()}` : '';
  const response = await fetch(`${baseUrl}/api/tools${query}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to list tools: ${response.status}`);
  }

  const data: ListToolsResponse = await response.json();
  return data.tools.map((entry) => ({
    ...entry,
    logoUrl: entry.logoUrl
      ? withAbsoluteLogoUrl({ logoUrl: entry.logoUrl }, baseUrl).logoUrl
      : undefined,
  }));
}

/**
 * 写一条工具分配记录，开关与挂载解绑共用。
 * @param agentId - Agent 的 id
 * @param entryId - 注册表条目 id
 * @param assigned - true 加条目 false 去条目
 */
export async function assignTool(
  agentId: string,
  entryId: string,
  assigned: boolean
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/tools/assignment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, entryId, assigned }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to assign tool: ${response.status}`
    );
  }
}

/**
 * 重连一个连接失败的 MCP 服务器。
 * 服务端对同名服务的并发重连做了互斥，重复调用复用同一次连接。
 * @param name - MCP 服务器名称
 */
export async function reconnectMcp(name: string): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/mcp/${encodeURIComponent(name)}/reconnect`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' } }
  );

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to reconnect: ${response.status}`
    );
  }
}

/**
 * 启动指定 MCP 服务器的 OAuth 授权流程。
 * 返回授权 URL，前端应使用 shell.openExternal 打开浏览器。
 * @param name - MCP 服务器名称
 * @returns 包含授权 URL 的对象
 */
export async function startMcpOAuth(
  name: string
): Promise<{ authorizationUrl: string }> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/mcp/${encodeURIComponent(name)}/oauth/authorize`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' } }
  );

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to start OAuth: ${response.status}`
    );
  }

  return response.json();
}

/**
 * 查询指定 MCP 服务器的 OAuth 授权状态，用于前端轮询。
 * @param name - MCP 服务器名称
 */
export async function getMcpOAuthStatus(name: string): Promise<McpOAuthStatus> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/mcp/${encodeURIComponent(name)}/oauth/status`,
    { method: 'GET', headers: { Accept: 'application/json' } }
  );

  if (!response.ok) {
    throw new Error(`Failed to get OAuth status: ${response.status}`);
  }

  return response.json();
}

/**
 * 获取可用的技能列表。
 * 图标地址经相对路径补全，已装商品走本机服务，断网也能显示。
 * @returns 技能数组
 */
export async function listSkills(): Promise<SkillInfo[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/skills`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to list skills: ${response.status}`);
  }

  const data: ListSkillsResponse = await response.json();
  return data.skills.map((skill) => withAbsoluteLogoUrl(skill, baseUrl));
}

/**
 * 获取单个技能的完整详情，正文按需单查。
 * 图标地址与列表同口径补全。
 * @param name - 技能的机器键
 * @returns 含正文的技能详情
 */
export async function getSkill(name: string): Promise<SkillDetail> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/skills/${encodeURIComponent(name)}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to get skill: ${response.status}`);
  }

  const data: GetSkillResponse = await response.json();
  return withAbsoluteLogoUrl(data.skill, baseUrl);
}

/**
 * 拉取商城 Skill 清单。
 * @returns 商城条目数组，每条附带可选 logoUrl
 */
export async function listMarketplaceSkills(): Promise<SkillMarketplaceItem[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/marketplace/skills`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to list marketplace skills: ${response.status}`
    );
  }
  const data: ListMarketplaceSkillsResponse = await response.json();
  return data.skills;
}

/**
 * 安装一个商城 Skill。
 * @param name - Skill 文件夹名
 */
export async function installMarketplaceSkill(name: string): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/marketplace/skills/${encodeURIComponent(name)}/install`,
    { method: 'POST' }
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to install skill: ${response.status}`
    );
  }
}

/**
 * 卸载一个本地 Skill。阶段 5 用。
 * @param name - Skill 文件夹名
 */
export async function uninstallSkill(name: string): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/marketplace/skills/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to uninstall skill: ${response.status}`
    );
  }
}

/**
 * 拉取 MCP 商城清单。
 * @returns 商城条目数组，每条含 logoUrl
 */
export async function listMarketplaceMcps(): Promise<McpMarketplaceItem[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/marketplace/mcps`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to list marketplace MCPs: ${response.status}`
    );
  }
  const data: ListMarketplaceMcpsResponse = await response.json();
  return data.mcps;
}

/**
 * 安装一个商城 MCP，一键安装无表单。
 * @param name MCP 文件夹名
 */
export async function installMarketplaceMcp(
  name: string
): Promise<InstallMcpResponse> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/marketplace/mcps/${encodeURIComponent(name)}/install`,
    { method: 'POST' }
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to install MCP: ${response.status}`
    );
  }
  return response.json();
}

/**
 * 卸载一个 MCP。
 * @param name MCP 文件夹名
 */
export async function uninstallMcp(name: string): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/marketplace/mcps/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to uninstall MCP: ${response.status}`
    );
  }
}

/**
 * 拉取 Agent 商城清单。
 * @returns 商城条目数组, 每条含 logoUrl
 */
export async function listMarketplaceAgents(): Promise<AgentMarketplaceItem[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/marketplace/agents`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to list marketplace agents: ${response.status}`
    );
  }
  const data: ListMarketplaceAgentsResponse = await response.json();
  return data.agents;
}

/**
 * 从商城安装一个 Agent。
 * 后端会下载商品包、创建新 Agent、复制资产、注册 SessionManager。
 * @param name Agent 文件夹名
 * @returns 新创建的 AgentConfig, 含新 ID
 */
export async function installMarketplaceAgent(
  name: string
): Promise<AgentConfig> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/marketplace/agents/${encodeURIComponent(name)}/install`,
    { method: 'POST' }
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to install agent: ${response.status}`
    );
  }
  const data: { agent: AgentConfig } = await response.json();
  return data.agent;
}

/**
 * 获取所有可用的模型提供商信息。
 * @returns 提供商信息数组
 */
export async function listProviders(): Promise<ProviderStatus[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/providers`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to list providers: ${response.status}`);
  }

  const data: ListProvidersResponse = await response.json();
  return data.providers;
}

export interface VerifyResult {
  valid: boolean;
  models?: string[];
  error?: string;
}

interface CredentialResponse {
  provider: string;
  apiKey: string;
}

/**
 * 为指定提供商设置 API 密钥。
 * @param provider - 提供商名称
 * @param apiKey - API 密钥
 * @returns 包含提供商和密钥的确认信息
 */
export async function setCredential(
  provider: string,
  apiKey: string
): Promise<CredentialResponse> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/auth/${provider}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey }),
  });

  if (!response.ok) {
    throw new Error(`Failed to set credential: ${response.status}`);
  }

  return response.json();
}

/**
 * 验证指定提供商的 API 密钥是否有效。
 * @param provider - 提供商名称
 * @param apiKey - 可选的 API 密钥，不传则验证已存储的密钥
 * @returns 验证结果，包含有效性标志和可选的错误信息
 */
export async function verifyCredential(
  provider: string,
  apiKey?: string
): Promise<VerifyResult> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/auth/${provider}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey }),
  });

  if (!response.ok) {
    throw new Error(`Failed to verify credential: ${response.status}`);
  }

  return response.json();
}

interface TunnelStatusResponse {
  status: 'stopped' | 'starting' | 'running' | 'error';
  url: string | null;
  error: string | null;
  health: 'unknown' | 'healthy' | 'unhealthy';
  onlineDevices: Array<{
    deviceId: string;
    deviceType: DeviceType;
    deviceName: string;
  }>;
}

/**
 * 取本机常驻服务端地址。
 * 隧道控制这类被人连的方向专用，不随连接切换漂移。
 */
export async function getLocalBaseUrl(): Promise<string> {
  if (cachedLocalBaseUrl) {
    return cachedLocalBaseUrl;
  }
  const snapshot = await window.api?.getConnection();
  if (snapshot?.local.address) {
    cachedLocalBaseUrl = snapshot.local.address;
    return snapshot.local.address;
  }
  return `http://localhost:${DEFAULT_PORT}`;
}

let cachedLocalBaseUrl: string | null = null;

/**
 * 启动远程隧道。
 * @returns 包含状态信息的对象
 */
export async function startTunnel(): Promise<{ status: string }> {
  const baseUrl = await getLocalBaseUrl();
  const response = await fetch(`${baseUrl}/api/tunnel/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to start tunnel: ${response.status}`);
  }

  return response.json();
}

/**
 * 停止远程隧道。
 * @returns 是否成功停止
 */
export async function stopTunnel(): Promise<{ success: boolean }> {
  const baseUrl = await getLocalBaseUrl();
  const response = await fetch(`${baseUrl}/api/tunnel/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to stop tunnel: ${response.status}`);
  }

  return response.json();
}

/**
 * 获取远程隧道的当前状态。
 * @returns 隧道状态信息
 */
export async function getTunnelStatus(): Promise<TunnelStatusResponse> {
  const baseUrl = await getLocalBaseUrl();
  const response = await fetch(`${baseUrl}/api/tunnel/status`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to get tunnel status: ${response.status}`);
  }

  return response.json();
}

interface AvatarResponse {
  success: boolean;
}

/**
 * 删除指定提供商的已存储凭据。
 * @param provider - 提供商名称
 * @returns 是否删除成功
 */
export async function deleteCredential(
  provider: string
): Promise<{ success: boolean }> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/auth/${provider}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    throw new Error(`Failed to delete credential: ${response.status}`);
  }

  return response.json();
}

/**
 * 素材来源。字符串是 Agent id，对象是随包模板名。
 * 引导期间角色还没建时按模板读安装目录里的原件，角色存在后按编号读它自己的。
 */
export type AssetSource = string | { template: InitialAgentTemplate };

/** 素材路由的路径段，两种来源只差这一段，与主机地址无关 */
function assetPath(source: AssetSource): string {
  return typeof source === 'string'
    ? `/api/agents/${source}`
    : `/api/templates/${source.template}`;
}

/**
 * 获取素材来源的头像地址，内容哈希承担缓存身份。
 * 哈希存在时产出协议地址，未命中由主进程下载校验落盘后本地命中，
 * 缺失时退回 http 地址，由服务端 no-cache 防御兜底。
 * @param source - 素材来源
 * @param hash - 头像内容哈希
 * @returns 头像图片地址
 */
export function getAvatarUrl(source: AssetSource, hash?: string): string {
  const base = cachedBaseUrl || `http://localhost:${DEFAULT_PORT}`;
  const httpUrl = `${base}${assetPath(source)}/avatar`;
  return hash ? toProtocolUrl(hash, `${httpUrl}?h=${hash}`) : httpUrl;
}

/**
 * 获取素材来源的姿态图片地址，内容哈希承担缓存身份。
 * 哈希存在时产出协议地址，未命中由主进程下载校验落盘后本地命中，
 * 缺失时退回 http 地址，由服务端 no-cache 防御兜底。
 * @param source - 素材来源
 * @param poseName - 姿态名称
 * @param hash - 姿态图片内容哈希
 * @returns 姿态图片地址
 */
export function getPoseImageUrl(
  source: AssetSource,
  poseName: string,
  hash?: string
): string {
  const base = cachedBaseUrl || `http://localhost:${DEFAULT_PORT}`;
  const httpUrl = `${base}${assetPath(source)}/assets/pose/${encodeURIComponent(poseName)}`;
  return hash ? toProtocolUrl(hash, `${httpUrl}?h=${hash}`) : httpUrl;
}

/**
 * 获取素材来源的背景图片地址，内容哈希承担缓存身份。
 * 哈希存在时产出协议地址，未命中由主进程下载校验落盘后本地命中，
 * 缺失时退回 http 地址，由服务端 no-cache 防御兜底。
 * @param source - 素材来源
 * @param hash - 背景内容哈希
 * @returns 背景图片地址
 */
export function getBackgroundImageUrl(
  source: AssetSource,
  hash?: string
): string {
  const base = cachedBaseUrl || `http://localhost:${DEFAULT_PORT}`;
  const httpUrl = `${base}${assetPath(source)}/assets/background`;
  return hash ? toProtocolUrl(hash, `${httpUrl}?h=${hash}`) : httpUrl;
}

/** 立绘素材条目，name 承担业务查找，hash 承担缓存身份 */
export interface PoseAsset {
  name: string;
  hash: string;
}

/** 素材列表响应，poses 为立绘哈希清单，backgroundHash 为背景哈希 */
export interface PoseAssets {
  poses: PoseAsset[];
  backgroundHash: string;
}

/**
 * 获取素材来源的立绘清单与背景哈希。
 * @param source - 素材来源
 * @returns 立绘哈希清单与背景哈希，背景不存在时哈希为空串
 */
export async function listPoses(source: AssetSource): Promise<PoseAssets> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}${assetPath(source)}/assets/pose`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Failed to list poses: ${response.status}`);
  }
  return (await response.json()) as PoseAssets;
}

/**
 * 上传指定 agent 的头像图片。
 * @param agentId - Agent ID
 * @param file - 图片文件
 * @returns 上传结果
 */
export async function uploadAvatar(
  agentId: string,
  file: File
): Promise<AvatarResponse> {
  const baseUrl = await getBaseUrl();
  const formData = new FormData();
  formData.append('avatar', file);

  const response = await fetch(`${baseUrl}/api/agents/${agentId}/avatar`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(`Failed to upload avatar: ${response.status}`);
  }

  return response.json();
}

/**
 * 上传立绘图片。以 poseName 作为文件名，扩展名取自上传文件。
 */
export async function uploadPoseImage(
  agentId: string,
  poseName: string,
  file: File
): Promise<{ success: boolean }> {
  const baseUrl = await getBaseUrl();
  const formData = new FormData();
  formData.append('pose', file);

  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/assets/pose/${encodeURIComponent(poseName)}`,
    { method: 'POST', body: formData }
  );

  if (!response.ok) {
    throw new Error(`Failed to upload pose image: ${response.status}`);
  }

  return response.json();
}

/**
 * 删除指定名称的立绘图片。
 */
export async function deletePoseImage(
  agentId: string,
  poseName: string
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/assets/pose/${encodeURIComponent(poseName)}`,
    { method: 'DELETE' }
  );

  if (!response.ok) {
    throw new Error(`Failed to delete pose image: ${response.status}`);
  }
}

/**
 * 重命名立绘图片。服务端执行 fs.rename，比重新上传更轻量。
 */
export async function renamePoseImage(
  agentId: string,
  oldName: string,
  newName: string
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/assets/pose/${encodeURIComponent(oldName)}/rename`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to rename pose image: ${response.status}`);
  }
}

/**
 * 上传背景图。背景图只保留一张，服务端上传前会自动清理已有图片。
 */
export async function uploadBackgroundImage(
  agentId: string,
  file: File
): Promise<{ success: boolean }> {
  const baseUrl = await getBaseUrl();
  const formData = new FormData();
  formData.append('background', file);

  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/assets/background`,
    { method: 'POST', body: formData }
  );

  if (!response.ok) {
    throw new Error(`Failed to upload background image: ${response.status}`);
  }

  return response.json();
}

/**
 * 删除背景图。
 */
export async function deleteBackgroundImage(agentId: string): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/agents/${agentId}/assets/background`,
    { method: 'DELETE' }
  );

  if (!response.ok) {
    throw new Error(`Failed to delete background image: ${response.status}`);
  }
}

export async function getTtsConfig(): Promise<TtsConfig> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/tts/config`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to get TTS config: ${response.status}`);
  }

  const data = await response.json();
  return data.config;
}

export async function updateTtsConfig(
  updates: Partial<Pick<TtsConfig, 'apiKey' | 'model' | 'summaryThreshold'>>
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/tts/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to update TTS config: ${response.status}`
    );
  }
}

export async function getTtsModels(): Promise<TtsModel[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/tts/models`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to get TTS models: ${response.status}`);
  }

  const data = await response.json();
  return data.models;
}

export async function getVoices(): Promise<VoiceOption[]> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(`${baseUrl}/api/voices`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to get voices: ${response.status}`);
  }

  const data = await response.json();
  return data.voices;
}

export async function cloneVoice(
  file: File,
  voiceId: string,
  name: string
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const formData = new FormData();
  formData.append('file', file);
  formData.append('voice_id', voiceId);
  formData.append('name', name);

  const response = await fetch(`${baseUrl}/api/voices/clone`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to clone voice: ${response.status}`
    );
  }
}

export async function deleteClonedVoice(voiceId: string): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/voices/clone/${encodeURIComponent(voiceId)}`,
    { method: 'DELETE' }
  );

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to delete cloned voice: ${response.status}`
    );
  }
}

/** 重命名克隆音色，只改服务端本地配置不调 MiniMax 接口 */
export async function renameClonedVoice(
  voiceId: string,
  name: string
): Promise<void> {
  const baseUrl = await getBaseUrl();
  const response = await fetch(
    `${baseUrl}/api/voices/clone/${encodeURIComponent(voiceId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }
  );

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: string }).error ||
        `Failed to rename cloned voice: ${response.status}`
    );
  }
}
