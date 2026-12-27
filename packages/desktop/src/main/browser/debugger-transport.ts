/**
 * @fileoverview 把 webContents.debugger 包成 Playwright 的 CDP transport。
 *
 * chromium.connectOverCDP 期望一条浏览器级会话，Electron 的 debugger 只是页面级。
 * 这里把浏览器级的握手方法就地应答，把其余命令转给 debugger。
 * Chromium 自动附加到页面会话上的目标里，只把 iframe 与 worker 交给 Playwright，其余的扣在这里。
 * Playwright 依赖这条连接的接口面很窄，升级 playwright-core 时按探针回归。
 */

import { app } from 'electron';
import type { WebContents } from 'electron';
import log from 'electron-log';
import type { ConnectOverCDPTransport } from 'playwright-core';

/** CDP 消息的最小形状，命令与应答共用 */
interface CdpMessage {
  id?: number;
  method?: string;
  params?: object;
  sessionId?: string;
  result?: object;
  error?: { code: number; message: string };
}

/** 页面会话的编号。debugger 自己不发会话号，没有会话号的消息都属于页面 */
export const PAGE_SESSION_ID = 'page';

/**
 * Playwright 接管的两种目标。
 * 它拿到 iframe 会建子会话，拿到 worker 会初始化，别的类型一拿到就发 detachFromTarget 把会话摘掉。
 */
const PLAYWRIGHT_TARGET_TYPES: ReadonlySet<string> = new Set([
  'iframe',
  'worker',
]);

/**
 * 骑在 webContents.debugger 上的 Playwright transport。
 * Playwright 侧的根会话在 Electron 里不存在，浏览器级的方法由这里应答。
 * 其余命令一律转给 debugger，带页面编号的会话号在转发前剥掉。
 */
export class DebuggerTransport implements ConnectOverCDPTransport {
  onmessage: ((message: object) => void) | undefined;
  onclose: ((reason?: string) => void) | undefined;

  private closed = false;
  /** 页面的 attachedToTarget 事件只发一次，重复发送会让 Playwright 报重复目标 */
  private attached = false;
  /** Chromium 自动附加进来、扣在这里没有交给 Playwright 的会话，键是会话号 */
  private held = new Set<string>();
  /**
   * 建连接时这份网页内容的编号。连接可能在网页内容销毁的途中收尾，
   * 那时不保证还能从它身上读出东西，日志只认保存下来的这个
   */
  private readonly webContentsId: number;

  constructor(private readonly contents: WebContents) {
    this.webContentsId = contents.id;
  }

  /**
   * 附加调试通道。
   * 先挂监听再 attach，attach 之后 debugger 的事件才开始流向 Playwright。
   */
  attach(): void {
    this.contents.debugger.on('message', this.onDebuggerMessage);
    this.contents.debugger.on('detach', this.onDebuggerDetach);
    this.contents.debugger.attach('1.3');
  }

  /** 关闭连接。先置关闭标志再 detach，detach 引发的事件不再回灌给 Playwright */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.contents.debugger.isAttached()) {
      this.contents.debugger.detach();
    }
    this.shut();
  }

  /**
   * Playwright 发来一条命令。
   * 根会话上的浏览器级方法就地应答，其余命令转给 debugger。
   * 会话号等于页面编号的命令属于页面本身，转发时剥掉会话号。
   * 应答要带回命令发出时的会话号，Playwright 靠它找到发起命令的会话。
   */
  send(message: CdpMessage): void {
    const { id, method, params, sessionId } = message;
    if (id === undefined || method === undefined || this.closed) return;
    if (sessionId === undefined && this.answerRoot(id, method)) return;
    const targetSession = sessionId === PAGE_SESSION_ID ? undefined : sessionId;
    this.contents.debugger
      .sendCommand(method, params ?? {}, targetSession)
      .then(this.reply(id, sessionId), this.reject(id, sessionId));
  }

  /**
   * 应答根会话上的浏览器级方法，这些方法在页面级的 debugger 上没有着落。
   * 同名方法也可能出现在页面会话上，所以只在根会话上拦截。
   * @returns 命令已被就地应答时为 true，其余命令留给调用方转发
   */
  private answerRoot(id: number, method: string): boolean {
    switch (method) {
      case 'Browser.getVersion':
        this.deliver({
          id,
          result: {
            protocolVersion: '1.3',
            product: `Chrome/${process.versions.chrome ?? '0'}`,
            revision: '',
            userAgent: app.userAgentFallback,
            jsVersion: '',
          },
        });
        return true;
      case 'Browser.setDownloadBehavior':
        this.deliver({ id, result: {} });
        return true;
      case 'Target.getTargetInfo':
        this.deliver({
          id,
          result: {
            targetInfo: {
              targetId: 'browser',
              type: 'browser',
              attached: true,
              canAccessOpener: false,
            },
          },
        });
        return true;
      case 'Target.setAutoAttach':
        this.deliver({ id, result: {} });
        this.attachedToPage();
        return true;
      default:
        return false;
    }
  }

  /**
   * 告诉 Playwright 页面目标已附上。
   * Playwright 把 browserContextId 为空的目标直接丢弃，所以必须带上一个值。
   */
  private attachedToPage(): void {
    if (this.attached || this.closed) return;
    this.attached = true;
    this.deliver({
      method: 'Target.attachedToTarget',
      params: {
        sessionId: PAGE_SESSION_ID,
        waitingForDebugger: true,
        targetInfo: {
          targetId: String(this.contents.id),
          type: 'page',
          title: this.contents.getTitle(),
          url: this.contents.getURL(),
          attached: true,
          canAccessOpener: false,
          browserContextId: 'default',
        },
      },
    });
  }

  private reply(id: number, sessionId?: string): (result: object) => void {
    return (result) => this.deliver({ id, result, sessionId });
  }

  private reject(id: number, sessionId?: string): (error: Error) => void {
    return (error) =>
      this.deliver({
        id,
        sessionId,
        error: { code: -32000, message: error.message },
      });
  }

  /**
   * debugger 的事件转给 Playwright。
   * 页面自己的事件不带会话号，Electron 给的是空字符串，补上页面编号后 Playwright 才找得到接收的会话。
   * Chromium 自动附加进来的目标先过一道，Playwright 不接管的类型扣下来。
   */
  private onDebuggerMessage = (
    _event: unknown,
    method: string,
    params: object,
    sessionId?: string
  ): void => {
    const session = sessionId || PAGE_SESSION_ID;
    if (method === 'Target.attachedToTarget') {
      const attached = params as {
        sessionId?: string;
        targetInfo?: { type?: string };
      };
      const child = attached.sessionId;
      const type = attached.targetInfo?.type ?? '';
      if (typeof child === 'string' && !PLAYWRIGHT_TARGET_TYPES.has(type)) {
        this.hold(child, type || 'unknown');
        return;
      }
    }
    // 扣下的会话上的事件与它被 Chromium 摘走的通告都不外流，Playwright 不认识这些会话
    if (this.held.has(session)) return;
    if (method === 'Target.detachedFromTarget') {
      const child = (params as { sessionId?: string }).sessionId;
      if (typeof child === 'string' && this.held.delete(child)) return;
    }
    this.deliver({ method, params, sessionId: session });
  };

  /**
   * 扣下一个 Playwright 不接管的目标，并把它放行。
   *
   * Playwright 在页面会话上开了自动附加，新目标启动时停在调试器上。页面注册 service worker 时 Chromium 把它附加进来，
   * Playwright 收到就发 detachFromTarget，摘掉一个还停着的目标会让 Electron 的主进程段错误，整个应用跟着退出。
   * 这里不把附加事件交出去，自己发 runIfWaitingForDebugger 让目标照常启动，会话留到标签关闭。
   * @param sessionId - Chromium 给这个目标的会话号
   * @param type - 目标的类型
   */
  private hold(sessionId: string, type: string): void {
    this.held.add(sessionId);
    log.info(`[browser] debugger holds a ${type} target`, { sessionId });
    this.contents.debugger
      .sendCommand('Runtime.runIfWaitingForDebugger', {}, sessionId)
      .catch((error: Error) => {
        // 目标在放行之前就没了属于正常情况，比如标签正在关闭
        log.debug(
          `[browser] held ${type} target was not released: ${error.message}`
        );
      });
  }

  /**
   * debugger 被外部摘掉时连接已经不在了，按断连通知 Playwright。
   * 网页内容被销毁时 detach 比 destroyed 先到，连接在这里先一步收掉。
   */
  private onDebuggerDetach = (_event: unknown, reason?: string): void => {
    if (this.closed) return;
    this.shut(reason);
  };

  /**
   * 主动关闭与被摘掉两条终点共用的收尾。摘监听，放掉扣着的会话，记一条日志，再通知 Playwright。
   * @param reason - 被摘掉时 Electron 给的原因，主动关闭时没有
   */
  private shut(reason?: string): void {
    this.closed = true;
    this.contents.debugger.off('message', this.onDebuggerMessage);
    this.contents.debugger.off('detach', this.onDebuggerDetach);
    this.held.clear();
    log.info(
      `[browser] playwright connection closed, webContentsId=${this.webContentsId}` +
        (reason === undefined ? '' : `, reason=${reason}`)
    );
    this.onclose?.(reason);
  }

  /**
   * 向 Playwright 投递一条消息。
   * 投递必须晚于当前调用栈。Playwright 在 send 返回之后才登记这条命令的回调，
   * 同步回包会被当成无人认领的消息而触发断言。
   */
  private deliver(message: CdpMessage): void {
    queueMicrotask(() => {
      if (!this.closed) this.onmessage?.(message);
    });
  }
}
