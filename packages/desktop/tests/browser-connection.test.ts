/**
 * @file 引擎连接的测试，起真实的 WS 服务端。
 * 覆盖：上线声明，请求转发，应答回传，断线退避重连，地址变更后重连，关闭后不再重连。
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';

const fake = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('electron-log', () => ({ default: fake }));

import {
  EngineConnection,
  type CapabilityHandler,
} from '../src/main/browser/engine-connection';

/** 服务端收到的一条上行消息，连同它来自哪条连接 */
interface Received {
  socket: WebSocket;
  message: Record<string, unknown>;
}

/** 真实的 WS 服务端，按到达顺序交出每条上行消息 */
class FakeServer {
  readonly address: string;
  /** 服务端看到过的连接数，有没有重连看它 */
  connections = 0;
  /** 监听是否已经关掉，关掉的监听再关一次回调不会来 */
  private stopped = false;
  private received: Received[] = [];
  private waiters: Array<(item: Received) => void> = [];

  private constructor(
    private readonly wss: WebSocketServer,
    port: number
  ) {
    this.address = `http://127.0.0.1:${port}`;
    wss.on('connection', (socket) => this.accept(socket));
  }

  static async start(): Promise<FakeServer> {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => wss.once('listening', resolve));
    const { port } = wss.address() as AddressInfo;
    return new FakeServer(wss, port);
  }

  private accept(socket: WebSocket): void {
    this.connections += 1;
    socket.on('message', (data) => {
      const item = {
        socket,
        message: JSON.parse(data.toString()) as Record<string, unknown>,
      };
      const waiter = this.waiters.shift();
      if (waiter) waiter(item);
      else this.received.push(item);
    });
  }

  /** 按到达顺序取下一条消息 */
  next(): Promise<Received> {
    const item = this.received.shift();
    if (item) return Promise.resolve(item);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  /** 取下一条指定类型的消息，其它类型按序留给后面的调用 */
  async nextOfType(type: string): Promise<Received> {
    for (;;) {
      const item = await this.next();
      if (item.message['type'] === type) return item;
    }
  }

  /**
   * 停止接受新连接，已在场的连接不受影响，用来模拟服务端宕机。
   * 停监听当场生效，关闭回调要等在场连接走完才会来，所以不等它。
   */
  stopListening(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.wss.close(() => undefined);
  }

  async close(): Promise<void> {
    for (const client of this.wss.clients) client.terminate();
    if (this.stopped) return;
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
      this.stopped = true;
    });
  }
}

/** 引擎的替身，handle 与 disconnect 都是探针 */
function fakeHandler(
  handle: CapabilityHandler['handle'] = async (method, params) => ({
    ok: true,
    result: { echo: method, params },
  })
) {
  return { handle: vi.fn(handle), disconnect: vi.fn() };
}

/** 从连接日志里取出每次重连前等待的毫秒数 */
function reconnectDelays(): number[] {
  return fake.info.mock.calls
    .map((call) => /reconnecting in (\d+)ms/.exec(String(call[0]))?.[1])
    .filter((delay): delay is string => delay !== undefined)
    .map(Number);
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** 等到日志里出现至少 count 次重连，超过上限时间就按现有的条数返回 */
async function waitForReconnects(count: number): Promise<number[]> {
  const deadline = Date.now() + 2000;
  while (reconnectDelays().length < count && Date.now() < deadline) {
    await sleep(5);
  }
  return reconnectDelays();
}

describe('EngineConnection', () => {
  let servers: FakeServer[] = [];
  let connections: EngineConnection[] = [];

  afterEach(async () => {
    for (const connection of connections) connection.close();
    for (const server of servers) await server.close();
    servers = [];
    connections = [];
    fake.info.mockClear();
  });

  /** 起一个服务端并配一条连接，退避用的是毫秒级的测试值 */
  async function setup(handler = fakeHandler()): Promise<{
    server: FakeServer;
    engine: typeof handler;
    connection: EngineConnection;
  }> {
    const server = await FakeServer.start();
    servers.push(server);
    const connection = new EngineConnection(handler, {
      minReconnectMs: 5,
      maxReconnectMs: 20,
    });
    connections.push(connection);
    return { server, engine: handler, connection };
  }

  it('连上即声明浏览器能力', async () => {
    const { server, engine, connection } = await setup();

    connection.connect(server.address);

    const { message } = await server.next();
    expect(message).toEqual({ type: 'announce', capabilities: ['browser'] });
    expect(engine.disconnect).not.toHaveBeenCalled();
  });

  it('请求转给引擎，应答带回同一个 id，其它消息不惊动引擎', async () => {
    const { server, engine, connection } = await setup();
    connection.connect(server.address);
    const { socket } = await server.nextOfType('announce');

    socket.send(JSON.stringify({ type: 'keepalive' }));
    socket.send(
      JSON.stringify({
        type: 'capability_request',
        id: 'req-1',
        capability: 'browser',
        method: 'snapshot',
        params: { sessionId: 's1' },
        deadline: 123,
      })
    );

    const reply = await server.nextOfType('capability_result');
    expect(reply.socket).toBe(socket);
    expect(reply.message).toEqual({
      type: 'capability_result',
      id: 'req-1',
      ok: true,
      result: { echo: 'snapshot', params: { sessionId: 's1' } },
    });
    expect(engine.handle).toHaveBeenCalledTimes(1);
    expect(engine.handle).toHaveBeenCalledWith(
      'snapshot',
      { sessionId: 's1' },
      123
    );
  });

  it('引擎的失败应答原样带回', async () => {
    const failing = fakeHandler(async () => ({
      ok: false,
      error: { code: 'unavailable', message: 'no tab' },
    }));
    const { server, connection } = await setup(failing);
    connection.connect(server.address);
    const { socket } = await server.nextOfType('announce');

    socket.send(
      JSON.stringify({
        type: 'capability_request',
        id: 'req-2',
        capability: 'browser',
        method: 'read',
        params: { sessionId: 's1' },
        deadline: 456,
      })
    );

    const { message } = await server.nextOfType('capability_result');
    expect(message).toEqual({
      type: 'capability_result',
      id: 'req-2',
      ok: false,
      error: { code: 'unavailable', message: 'no tab' },
    });
  });

  it('掉线后通知引擎并重连，每次都连上时等待一直是起步值', async () => {
    const { server, engine, connection } = await setup();
    connection.connect(server.address);
    let { socket } = await server.nextOfType('announce');

    for (let drop = 0; drop < 2; drop += 1) {
      socket.terminate();
      ({ socket } = await server.nextOfType('announce'));
    }

    expect(server.connections).toBe(3);
    expect(engine.disconnect).toHaveBeenCalledTimes(2);
    expect(reconnectDelays()).toEqual([5, 5]);
  });

  it('服务端连不上时等待翻倍，到上限后不再增长', async () => {
    const { server, engine, connection } = await setup();
    connection.connect(server.address);
    const { socket } = await server.nextOfType('announce');
    server.stopListening();

    socket.terminate();
    const delays = await waitForReconnects(5);

    expect(delays.slice(0, 5)).toEqual([5, 10, 20, 20, 20]);
    expect(engine.disconnect).toHaveBeenCalledTimes(1);
    expect(server.connections).toBe(1);
  });

  it('地址变了就断掉旧连接连到新地址，同一个地址重复调用不重连', async () => {
    const { server: first, engine, connection } = await setup();
    const second = await FakeServer.start();
    servers.push(second);
    connection.connect(first.address);
    const onFirst = await first.nextOfType('announce');
    const firstClosed = new Promise<void>((resolve) =>
      onFirst.socket.once('close', resolve)
    );

    connection.connect(second.address);
    await second.nextOfType('announce');
    await firstClosed;

    expect(engine.disconnect).toHaveBeenCalledTimes(1);
    expect(first.connections).toBe(1);
    expect(second.connections).toBe(1);

    connection.connect(second.address);
    expect(second.connections).toBe(1);
  });

  it('关闭后通知引擎且不再重连', async () => {
    const { server, engine, connection } = await setup();
    connection.connect(server.address);
    await server.nextOfType('announce');

    connection.close();
    await sleep(60);

    expect(engine.disconnect).toHaveBeenCalled();
    expect(server.connections).toBe(1);
  });
});
