/**
 * @fileoverview 走真实 WS 连接的测试共用助手。
 *
 * 提供借端口的函数、缓冲消息的测试客户端与连接握手，消息按类型缓冲，先到的消息不会丢。
 */

import * as net from 'node:net';
import { WebSocket, type RawData } from 'ws';

/** 借一个空闲端口再还回去，测试服务端随后监听它 */
export function findAvailablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '0.0.0.0', () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

/**
 * 测试用的 WS 客户端包装，缓冲所有收到的消息以避免竞态。
 * 消息处理器在连接建立前同步挂载，确保不丢失服务器首条消息。
 */
export class TestClient {
  readonly ws: WebSocket;
  private buffer: Record<string, unknown>[] = [];
  private waiters: Array<{
    type: string;
    resolve: (msg: Record<string, unknown>) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data: RawData) => {
      try {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        this.dispatch(msg);
      } catch {
        // ignore parse errors
      }
    });
  }

  private dispatch(msg: Record<string, unknown>): void {
    const idx = this.waiters.findIndex((w) => w.type === msg.type);
    if (idx >= 0) {
      const waiter = this.waiters[idx];
      this.waiters.splice(idx, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(msg);
    } else {
      this.buffer.push(msg);
    }
  }

  /** 等待指定类型的消息，优先从缓冲区取 */
  waitFor(type: string, timeout = 3000): Promise<Record<string, unknown>> {
    const idx = this.buffer.findIndex((m) => m.type === type);
    if (idx >= 0) {
      return Promise.resolve(this.buffer.splice(idx, 1)[0]!);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const widx = this.waiters.findIndex((w) => w.type === type);
        if (widx >= 0) this.waiters.splice(widx, 1);
        reject(new Error(`Timeout waiting for "${type}"`));
      }, timeout);
      this.waiters.push({ type, resolve, timer });
    });
  }

  send(msg: object): void {
    this.ws.send(JSON.stringify(msg));
  }

  /** 关闭连接，已经关掉的直接返回 */
  close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

/** 连接并等待服务器 'connected' 确认 */
export function connectClient(url: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const client = new TestClient(url);
    client.ws.on('error', reject);
    client
      .waitFor('connected')
      .then(() => resolve(client))
      .catch(reject);
  });
}
