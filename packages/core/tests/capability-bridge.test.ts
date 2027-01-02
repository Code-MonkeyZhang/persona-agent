/**
 * @fileoverview 能力桥的测试，走真实 WS 连接。
 *
 * 覆盖：请求路由到声明方，应答回填，超时拒绝，断连拒绝，无人声明返回 unavailable，
 * 只通知不应答的调用，服务端关闭时拒掉全部在途请求。
 * 运行：`bun test ./tests/capability-bridge.test.ts`
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  vi,
} from 'vitest';
import { createServer, type Server } from 'http';
import * as fs from 'node:fs';
import { rmTempDir } from './temp-cleanup.js';
import * as path from 'node:path';
import * as os from 'node:os';
import { connectClient, findAvailablePort } from './ws-test-client.js';

vi.mock('../src/util/logger.js', () => ({
  Logger: {
    log: vi.fn(),
    initialize: vi.fn(),
    setEnabled: vi.fn(),
    setSessionManagers: vi.fn(),
  },
}));

/** 临时测试目录 */
let tempDir: string;

vi.mock('../src/util/paths.js', () => ({
  getDbPath: () => path.join(tempDir, 'persona.db'),
}));

import {
  initWebSocket,
  shutdownWebSocket,
} from '../src/server/websocket-server.js';
import {
  CapabilityBridgeError,
  notifyClientCapability,
  requestClientCapability,
} from '../src/server/services/capability-bridge.js';
import { closeDb } from '../src/db/index.js';

/** 等一个 Promise 落定，返回它拒绝时抛出的错误，意外成功时让用例失败 */
async function failureOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('Expected the request to fail');
}

describe('capability bridge', () => {
  let httpServer: Server;
  let wsUrl: string;
  /** 本用例连上的全部客户端，用例结束统一关闭，失败路径不留残留连接 */
  let clients: Awaited<ReturnType<typeof connectClient>>[] = [];

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capability-test-'));
    const port = await findAvailablePort();
    httpServer = createServer();
    initWebSocket(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(port, '0.0.0.0', () => resolve());
    });
    wsUrl = `ws://localhost:${port}/ws`;
  });

  afterEach(async () => {
    await Promise.all(
      clients.map((client) => client.close().catch(() => undefined))
    );
    clients = [];
  });

  afterAll(async () => {
    shutdownWebSocket();
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    closeDb();
    rmTempDir(tempDir);
  });

  async function connect(): Promise<Awaited<ReturnType<typeof connectClient>>> {
    const client = await connectClient(wsUrl);
    clients.push(client);
    return client;
  }

  /** 连一个声明了浏览器能力的客户端，等价于桌面端引擎上线 */
  async function connectEngine(): Promise<
    Awaited<ReturnType<typeof connectClient>>
  > {
    const engine = await connect();
    engine.send({ type: 'announce', capabilities: ['browser'] });
    // 同一条连接上的消息按序处理，排在声明后面的 ping 换回 pong 时声明已经落账
    engine.send({ type: 'ping' });
    await engine.waitFor('pong');
    return engine;
  }

  it('请求只路由到声明了该能力的连接', async () => {
    const plain = await connect();
    const engine = await connectEngine();

    const pending = requestClientCapability(
      'browser',
      'snapshot',
      { sessionId: 's1' },
      2000,
      0
    );
    const request = await engine.waitFor('capability_request');
    expect(request).toMatchObject({
      capability: 'browser',
      method: 'snapshot',
      params: { sessionId: 's1' },
    });
    expect(typeof request.id).toBe('string');
    expect(request.deadline as number).toBeGreaterThan(Date.now());

    engine.send({
      type: 'capability_result',
      id: request.id,
      ok: true,
      result: '- button',
    });
    expect(await pending).toBe('- button');
    await expect(plain.waitFor('capability_request', 200)).rejects.toThrow();
  });

  it('应答里的错误原样带回错误码', async () => {
    const engine = await connectEngine();

    const pending = requestClientCapability(
      'browser',
      'click',
      { sessionId: 's1' },
      2000,
      0
    );
    const request = await engine.waitFor('capability_request');
    engine.send({
      type: 'capability_result',
      id: request.id,
      ok: false,
      error: { code: 'stale_ref', message: 'ref e3 is gone' },
      result: { tabs: { current: 't1' } },
    });

    const error = await failureOf(pending);
    expect(error).toMatchObject({
      name: 'CapabilityReplyError',
      code: 'stale_ref',
      message: 'ref e3 is gone',
      result: { tabs: { current: 't1' } },
    });
  });

  it('等不到应答时按 timeout 拒绝，迟到的应答被丢弃', async () => {
    const engine = await connectEngine();

    const pending = requestClientCapability(
      'browser',
      'navigate',
      { sessionId: 's1' },
      50,
      0
    );
    const request = await engine.waitFor('capability_request');
    const error = await failureOf(pending);
    expect(error).toBeInstanceOf(CapabilityBridgeError);
    expect((error as CapabilityBridgeError).failure).toBe('timeout');

    engine.send({
      type: 'capability_result',
      id: request.id,
      ok: true,
      result: 'late',
    });
  });

  it('承接请求的连接断开时按 disconnected 拒绝', async () => {
    const engine = await connectEngine();

    const pending = requestClientCapability(
      'browser',
      'read',
      { sessionId: 's1' },
      5000,
      0
    );
    await engine.waitFor('capability_request');
    await engine.close();

    const error = await failureOf(pending);
    expect(error).toBeInstanceOf(CapabilityBridgeError);
    expect((error as CapabilityBridgeError).failure).toBe('disconnected');
  });

  it('没有连接声明该能力时按 unavailable 拒绝', async () => {
    await connect();

    const error = await failureOf(
      requestClientCapability(
        'browser',
        'screenshot',
        { sessionId: 's1' },
        2000,
        0
      )
    );
    expect(error).toBeInstanceOf(CapabilityBridgeError);
    expect((error as CapabilityBridgeError).failure).toBe('unavailable');
  });

  it('只通知不应答的调用送到声明方，无人声明时静默丢弃', async () => {
    notifyClientCapability('browser', 'turn_end', { sessionId: 's1' });

    const engine = await connectEngine();
    notifyClientCapability('browser', 'turn_end', { sessionId: 's2' });
    const request = await engine.waitFor('capability_request');
    expect(request).toMatchObject({
      capability: 'browser',
      method: 'turn_end',
      params: { sessionId: 's2' },
    });
  });

  it('服务端关闭时拒掉全部在途请求', async () => {
    const engine = await connectEngine();

    const pending = requestClientCapability(
      'browser',
      'snapshot',
      { sessionId: 's1' },
      5000,
      0
    );
    await engine.waitFor('capability_request');
    shutdownWebSocket();

    const error = await failureOf(pending);
    expect(error).toBeInstanceOf(CapabilityBridgeError);
    expect((error as CapabilityBridgeError).failure).toBe('disconnected');
  });
});
