/**
 * @file src/renderer/lib/api/websocket.ts
 * @description WebSocket 客户端 - 实时连接、自动重连、看门狗与消息分发
 */

import type { ConnectionStatus } from '../../types/chat';
import type { ServerMessage, ClientMessage, DeviceType } from '@persona/shared';
import { logger } from '../logger';
import { getErrorMessage } from '../utils';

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
