/**
 * @fileoverview 浏览器引擎到本机服务端的那条连接。
 *
 * 渲染层的连接不承载能力流量，引擎自己连到本机的 /ws 并声明浏览器能力。
 * 服务端下发 capability_request，这里交给引擎处理再把应答发回去。
 * 断线后按退避重连，本机地址变了就断掉旧连接按新地址重连。
 */

import WebSocket from 'ws';
import log from 'electron-log';
import {
  CLIENT_CAPABILITY_BROWSER,
  type CapabilityResult,
  type ServerMessage,
} from '@persona/shared';

/** 引擎在连接上的义务，BrowserEngine 实现它，测试用替身 */
export interface CapabilityHandler {
  /** 处理一条能力请求，任何异常都收成失败应答，不向外抛 */
  handle(
    method: string,
    params: unknown,
    deadline: number
  ): Promise<CapabilityResult>;
  /** 连接断开时调用，引擎放弃在途操作并销毁 agent 的全部账本，没有账本时什么都不做 */
  disconnect(): void;
}

export interface EngineConnectionOptions {
  /** 退避重连的起步毫秒数，默认一秒 */
  minReconnectMs?: number;
  /** 退避重连的等待上限，默认十秒 */
  maxReconnectMs?: number;
}

const DEFAULT_MIN_RECONNECT_MS = 1_000;
const DEFAULT_MAX_RECONNECT_MS = 10_000;

/** 本机服务端的 http 地址换成 /ws 的 WebSocket 地址 */
function toWebSocketUrl(address: string): string {
  return `${address.replace(/^http/, 'ws')}/ws`;
}

export class EngineConnection {
  private socket: WebSocket | null = null;
  /** 当前要连的地址，null 表示已经关闭不再重连 */
  private url: string | null = null;
  private reconnectDelayMs: number;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly minReconnectMs: number;
  private readonly maxReconnectMs: number;

  constructor(
    private readonly handler: CapabilityHandler,
    options: EngineConnectionOptions = {}
  ) {
    this.minReconnectMs = options.minReconnectMs ?? DEFAULT_MIN_RECONNECT_MS;
    this.maxReconnectMs = options.maxReconnectMs ?? DEFAULT_MAX_RECONNECT_MS;
    this.reconnectDelayMs = this.minReconnectMs;
  }

  /**
   * 连到本机服务端。
   * 地址没变时什么都不做，正在连或者正在等重连的连接照旧。
   * 地址变了说明服务端换了端口，旧连接连同它名下的账本一并作废。
   */
  connect(address: string): void {
    const url = toWebSocketUrl(address);
    if (url === this.url) return;
    const previous = this.url;
    this.drop();
    this.url = url;
    this.reconnectDelayMs = this.minReconnectMs;
    if (previous !== null) {
      log.info(`[browser] server address changed from ${previous} to ${url}`);
    }
    this.open(url);
  }

  /** 关闭连接且不再重连，应用退出时调用 */
  close(): void {
    this.url = null;
    this.drop();
  }

  private open(url: string): void {
    const socket = new WebSocket(url);
    let opened = false;
    this.socket = socket;

    socket.on('open', () => {
      if (this.socket !== socket) return;
      opened = true;
      // 连上过一次就把退避归零，下一次掉线重新从起步值等起
      this.reconnectDelayMs = this.minReconnectMs;
      socket.send(
        JSON.stringify({
          type: 'announce',
          capabilities: [CLIENT_CAPABILITY_BROWSER],
        })
      );
      log.info(`[browser] connected to ${url} and announced capability`);
    });

    socket.on('message', (data) => {
      this.dispatch(socket, data).catch((error: Error) =>
        log.error(
          `[browser] failed to handle a server message: ${error.message}`
        )
      );
    });

    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      // 从没连上的套接字关闭时引擎已经处在断连状态，不必再通知一遍
      if (opened) this.handler.disconnect();
      this.scheduleReconnect(url);
    });

    socket.on('error', (error) =>
      log.warn(`[browser] connection error on ${url}: ${error.message}`)
    );
  }

  /** 把服务端的请求交给引擎，应答原路带回同一个 id */
  private async dispatch(
    socket: WebSocket,
    data: WebSocket.RawData
  ): Promise<void> {
    const message = JSON.parse(data.toString()) as ServerMessage;
    if (message.type !== 'capability_request') return;
    const { id, method, params, deadline } = message;
    const result = await this.handler.handle(method, params, deadline);
    if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'capability_result', id, ...result }));
  }

  private scheduleReconnect(url: string): void {
    if (this.url === null) return;
    const delayMs = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(delayMs * 2, this.maxReconnectMs);
    log.info(
      `[browser] connection to ${url} lost, reconnecting in ${delayMs}ms`
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open(url);
    }, delayMs);
  }

  /** 断掉当前连接，等在途的重连与引擎的账本一并作废，没有在场的连接时什么都不做 */
  private drop(): void {
    const waiting = this.reconnectTimer !== null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    if (socket || waiting) this.handler.disconnect();
  }
}
