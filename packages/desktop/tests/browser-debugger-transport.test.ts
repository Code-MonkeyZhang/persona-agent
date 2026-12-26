/**
 * @fileoverview 调试通道 transport 的直测，假的 webContents.debugger。
 * 覆盖：握手方法的就地应答，命令转发时的会话号剥除，事件补上页面会话号后交给 Playwright，
 * 以及 Chromium 自动附加进来的 service worker 被扣下放行、它的事件与摘除通告都不外流。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';

vi.mock('electron', () => ({ app: { userAgentFallback: 'agent/1.0' } }));

const fakeLog = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn() }));

vi.mock('electron-log', () => ({ default: fakeLog }));

import {
  DebuggerTransport,
  PAGE_SESSION_ID,
} from '../src/main/browser/debugger-transport';

/** 假的 debugger，事件用它发，命令落到 sendCommand */
let emitter: EventEmitter;
let sendCommand: Mock<
  [method: string, params?: object, sessionId?: string],
  Promise<{}>
>;
let contents: WebContents;
let transport: DebuggerTransport;
let received: Array<Record<string, unknown>>;

/** Chromium 发给 debugger 的一条事件，页面会话的会话号是空字符串 */
function emit(method: string, params: object = {}, sessionId = ''): void {
  emitter.emit('message', {}, method, params, sessionId);
}

/** Chromium 发来的附加事件 */
function attachEvent(sessionId: string, type: string, url = 'https://a/sw.js') {
  return {
    sessionId,
    waitingForDebugger: true,
    targetInfo: {
      targetId: `t-${sessionId}`,
      type,
      title: url,
      url,
      attached: true,
    },
  };
}

/** 投递走微任务，等微任务队列清空 */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.clearAllMocks();
  emitter = new EventEmitter();
  sendCommand = vi.fn(
    async (_method: string, _params?: object, _sessionId?: string) => ({})
  );
  contents = {
    id: 7,
    getTitle: () => 'Title',
    getURL: () => 'https://a/',
    close: vi.fn(),
    debugger: {
      on: emitter.on.bind(emitter),
      off: emitter.off.bind(emitter),
      attach: vi.fn(),
      detach: vi.fn(),
      isAttached: () => true,
      sendCommand,
    },
  } as unknown as WebContents;
  transport = new DebuggerTransport(contents);
  transport.attach();
  received = [];
  transport.onmessage = (message) => {
    received.push(message as Record<string, unknown>);
  };
});

describe('握手与转发', () => {
  it('浏览器级的握手方法就地应答，不进 debugger', async () => {
    transport.send({ id: 1, method: 'Browser.getVersion' });
    transport.send({ id: 2, method: 'Target.setAutoAttach', params: {} });
    await flush();

    expect(sendCommand).not.toHaveBeenCalled();
    expect(received[0]).toMatchObject({
      id: 1,
      result: { product: 'Chrome/0' },
    });
    expect(received[1]).toMatchObject({ id: 2, result: {} });
    // 页面目标在根会话上报给 Playwright，不带会话号
    expect(received[2]).toMatchObject({
      method: 'Target.attachedToTarget',
      params: { targetInfo: { targetId: '7', type: 'page' } },
    });
    expect(received[2]).not.toHaveProperty('sessionId');
  });

  it('其余命令转给 debugger，页面会话号在转发前剥掉', () => {
    transport.send({
      id: 3,
      method: 'Page.enable',
      sessionId: PAGE_SESSION_ID,
    });
    transport.send({
      id: 4,
      method: 'Runtime.evaluate',
      params: { a: 1 },
      sessionId: 'child',
    });

    expect(sendCommand).toHaveBeenNthCalledWith(
      1,
      'Page.enable',
      {},
      undefined
    );
    expect(sendCommand).toHaveBeenNthCalledWith(
      2,
      'Runtime.evaluate',
      { a: 1 },
      'child'
    );
  });

  it('页面的事件补上页面会话号，子会话的事件保留原会话号', async () => {
    emit('Page.loadEventFired', { timestamp: 1 });
    emit('Runtime.consoleAPICalled', { type: 'log' }, 'worker-1');
    await flush();

    expect(received[0]).toMatchObject({
      method: 'Page.loadEventFired',
      sessionId: PAGE_SESSION_ID,
    });
    expect(received[1]).toMatchObject({
      method: 'Runtime.consoleAPICalled',
      sessionId: 'worker-1',
    });
  });

  it('iframe 与 worker 的附加照常交给 Playwright', async () => {
    emit('Target.attachedToTarget', attachEvent('f1', 'iframe', 'https://b/'));
    emit(
      'Target.attachedToTarget',
      attachEvent('w1', 'worker', 'https://a/w.js')
    );
    await flush();

    expect(received).toHaveLength(2);
    expect(sendCommand).not.toHaveBeenCalled();
  });
});

describe('扣下 Playwright 不接管的目标', () => {
  it('service worker 被扣下并放行，附加事件不外流', async () => {
    emit('Target.attachedToTarget', attachEvent('sw1', 'service_worker'));
    await flush();

    expect(received).toHaveLength(0);
    expect(sendCommand).toHaveBeenCalledOnce();
    expect(sendCommand).toHaveBeenCalledWith(
      'Runtime.runIfWaitingForDebugger',
      {},
      'sw1'
    );
    expect(fakeLog.info).toHaveBeenCalledWith(
      '[browser] debugger holds a service_worker target',
      {
        sessionId: 'sw1',
      }
    );
  });

  it('扣下的会话上的事件与它的摘除通告都不交给 Playwright', async () => {
    emit('Target.attachedToTarget', attachEvent('sw1', 'service_worker'));
    emit('Runtime.executionContextCreated', { ctx: 1 }, 'sw1');
    emit('Target.detachedFromTarget', { sessionId: 'sw1', targetId: 't-sw1' });
    emit('Page.loadEventFired', {});
    await flush();

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ method: 'Page.loadEventFired' });
  });

  it('摘除之后同一个会话号再来事件，按普通子会话处理', async () => {
    emit('Target.attachedToTarget', attachEvent('sw1', 'service_worker'));
    emit('Target.detachedFromTarget', { sessionId: 'sw1', targetId: 't-sw1' });
    emit('Inspector.targetCrashed', {}, 'sw1');
    await flush();

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      method: 'Inspector.targetCrashed',
      sessionId: 'sw1',
    });
  });

  it('别的类型也扣下，Playwright 对它们同样会发摘除', async () => {
    emit('Target.attachedToTarget', attachEvent('p2', 'page', 'https://c/'));
    emit('Target.attachedToTarget', attachEvent('sh1', 'shared_worker'));
    await flush();

    expect(received).toHaveLength(0);
    expect(sendCommand).toHaveBeenCalledTimes(2);
  });

  it('放行失败只记一条 debug，不向外抛', async () => {
    sendCommand.mockRejectedValueOnce(new Error('target closed'));
    emit('Target.attachedToTarget', attachEvent('sw1', 'service_worker'));
    await flush();
    await Promise.resolve();

    expect(fakeLog.debug).toHaveBeenCalledWith(
      '[browser] held service_worker target was not released: target closed'
    );
    expect(received).toHaveLength(0);
  });

  it('连接关闭时扣下的会话清空，之后任何消息都不再投递', async () => {
    emit('Target.attachedToTarget', attachEvent('sw1', 'service_worker'));
    await flush();
    transport.close();

    emit('Runtime.executionContextCreated', { ctx: 1 }, 'sw1');
    await flush();

    expect(received).toHaveLength(0);
    expect(contents.debugger.detach).toHaveBeenCalledOnce();
  });
});
