/**
 * @fileoverview 浏览器引擎，管宿主窗口、浏览器分区、账本、排队、锁、视图接入与请求分发。
 *
 * 引擎不依赖面板。标签住在从不出现在屏幕上的宿主窗口里，用户停在浏览器页时才把正在看的那个视图接进主窗口。
 * 每个请求先过单操作者排队，再按会话找到账本，按 tabId 找到标签，把动作交给标签执行。
 * 新建 agent 标签前先按八个上限淘汰，网页弹出的新标签替它入账。
 * agent 的请求与用户在浏览器页上的操作改的是同一本账，界面状态每次变化整份推给渲染层。
 * 任何异常都在这里收成带码的失败应答，日志里留原始错误。
 */

import { app, session } from 'electron';
import type {
  BrowserWindow,
  Rectangle,
  Session,
  View,
  WebContentsView,
} from 'electron';
import log from 'electron-log';
import type { CapabilityResult } from '@persona/shared';
import { toBrowserUrl } from '@shared/browser';
import type {
  BrowserTravel,
  BrowserUiState,
  BrowserViewport,
} from '@shared/browser';
import type { CapabilityHandler } from './engine-connection';
import { BrowserTab } from './tab';
import type { SiteChanges, TabGone, TabHooks } from './tab';
import {
  IdleLock,
  LedgerBook,
  OperatorQueue,
  QueueRejected,
  TAB_LIMIT,
  neighborAfter,
  pickEviction,
  targetTab,
} from './turn-state';
import type {
  EvictionCandidate,
  LedgerEntry,
  TabLedger,
  TabOwner,
} from './turn-state';
import { BrowserError, toActionError } from './errors';

/** 浏览器会话所在的分区，登录态落在其中，重启后还在 */
const BROWSER_PARTITION = 'persist:browser';

/** 只读取数的四个动作，页面跳转毁掉脚本上下文时按失败算，不存在动作有没有生效的问题 */
const READ_ONLY_METHODS: ReadonlySet<string> = new Set([
  'navigate',
  'snapshot',
  'read',
  'screenshot',
]);

/** 一次请求的参数，动作字段随方法而定，没传的字段缺省 */
interface RequestParams {
  sessionId: string;
  tabId?: string;
  url?: string;
  newTab?: boolean;
  back?: boolean;
  ref?: string;
  text?: string;
  submit?: boolean;
  direction?: 'up' | 'down';
  pixels?: number;
}

/** 一个动作的结果，只读动作没有现场变化这一层 */
interface Outcome {
  result: object;
  changes?: SiteChanges;
}

/** 视图在两个窗口之间挪动的原因，只进日志 */
type MoveReason = 'viewport' | 'viewed' | 'lock' | 'capture';

/**
 * 读出请求里的会话标识。
 * 动作字段已经由服务端的工具层校验过，这里只做一次结构断言。
 */
function parseParams(params: unknown): RequestParams {
  const { sessionId, ...args } = (params ?? {}) as Partial<RequestParams>;
  if (typeof sessionId !== 'string' || !sessionId) {
    throw new BrowserError('failed', 'params.sessionId is required');
  }
  return { sessionId, ...args };
}

/** 取一个必填的动作字段，服务端已经校验过，这里只防引擎被直接调用时缺字段 */
function requireField<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new BrowserError('failed', `params.${name} is required`);
  }
  return value;
}

/** 浏览器会话的 UA 去掉应用名与 Electron 字样，剩下的就是一个普通的 Chrome UA */
function browserUserAgent(fallback: string, appName: string): string {
  return fallback
    .split(' ')
    .filter(
      (token) =>
        !token.startsWith('Electron/') && !token.startsWith(`${appName}/`)
    )
    .join(' ');
}

export interface BrowserEngineDeps {
  /** 建宿主窗口。窗口只在 main/index.ts 里建，引擎在第一个标签创建时才调它 */
  createHostWindow: () => BrowserWindow;
  /** 取主窗口。窗口只在 main/index.ts 里建与关，引擎每次要用时再问 */
  getMainWindow: () => BrowserWindow | null;
  /** 建蒙层视图。蒙层盖在被锁的标签上，第一次要盖时才建，建过就一直留着 */
  createOverlayView: () => WebContentsView;
}

export class BrowserEngine implements CapabilityHandler {
  private readonly ledgers = new LedgerBook<BrowserTab>();
  private readonly queue = new OperatorQueue();
  private readonly lock: IdleLock<LedgerEntry<BrowserTab>>;
  /** 键盘正被拦着的标签，与锁是同一个，分开记是为了只在上锁与解锁时动监听 */
  private locked: LedgerEntry<BrowserTab> | null = null;
  /** 用户正在看的标签 */
  private viewed: LedgerEntry<BrowserTab> | null = null;
  /** 用户最近看过的自己的标签，agent 的标签清场后回到它 */
  private lastUserViewed: LedgerEntry<BrowserTab> | null = null;
  /** agent 最近一次新开或操作的标签，运行点落在它上面 */
  private agentCurrent: LedgerEntry<BrowserTab> | null = null;
  /** 正在被在途请求操作的标签，淘汰时要护住它 */
  private active: LedgerEntry<BrowserTab> | null = null;
  /** 视图此刻接在主窗口上的标签，其余时候为 null */
  private attached: LedgerEntry<BrowserTab> | null = null;
  /** 浏览器页的页面区在主窗口内容区里的位置，页面不在屏幕上时为 null */
  private viewport: BrowserViewport | null = null;
  /** 渲染层拿到了定帧，正用整窗图层或对话框盖着页面区 */
  private occluded = false;
  /** 遮盖的开关依次处理，各自回一条定帧，先来后到不乱序 */
  private occlusions: Promise<void> = Promise.resolve();
  /** 正在进行的截图数，agent 的截图与遮盖的定帧都可能占着，这期间不挪视图 */
  private capturing = 0;
  /** 截图期间欠下的一次视图摆放，截完补上 */
  private viewStale = false;
  private overlay: WebContentsView | null = null;
  /** 蒙层此刻接在主窗口上 */
  private overlayShown = false;
  /** 进了引擎还没落定的请求数，界面上的转圈看它 */
  private pending = 0;
  /** 上一次推出去的状态，没变就不重复推 */
  private lastStateKey = '';
  private readonly stateListeners = new Set<(state: BrowserUiState) => void>();
  private readonly placeholderListeners = new Set<
    (dataUrl: string | null) => void
  >();
  private readonly browserSession: Session;
  private readonly hooks: TabHooks;
  private hostWindow: BrowserWindow | null = null;

  constructor(private readonly deps: BrowserEngineDeps) {
    this.browserSession = session.fromPartition(BROWSER_PARTITION);
    this.browserSession.setUserAgent(
      browserUserAgent(app.userAgentFallback, app.getName())
    );
    this.lock = new IdleLock<LedgerEntry<BrowserTab>>((entry, reason) => {
      log.info(`[browser] tab unlocked`, {
        tabId: entry.id,
        webContentsId: entry.tab.webContentsId,
        reason,
      });
      this.syncLock();
    });
    this.hooks = {
      onPopup: (opener, url) => {
        // 弹出的接管不占任何请求，开标签失败时没人接应答，日志里留一条
        void this.takePopup(opener, url).catch((error: Error) =>
          log.warn(`[browser] popup tab failed to open`, { url, error })
        );
      },
      onGone: (tab, cause) => this.dropGone(tab, cause),
      onState: () => this.changed(),
    };
  }

  /** 订阅界面状态，每次变化整份推过来，返回退订函数 */
  onStateChange(listener: (state: BrowserUiState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** 订阅遮盖期间的定帧，遮上时推截图，恢复时推 null，返回退订函数 */
  onPlaceholder(listener: (dataUrl: string | null) => void): () => void {
    this.placeholderListeners.add(listener);
    return () => this.placeholderListeners.delete(listener);
  }

  /**
   * 处理服务端下发的一条请求。
   * 先过单操作者排队，排到自己才执行，排队的时长记一条日志。
   * 失败应答也带标签回执，模型在失败时同样知道名下标签的账。
   */
  async handle(
    method: string,
    params: unknown,
    deadline: number
  ): Promise<CapabilityResult> {
    let sessionId = '';
    try {
      const request = parseParams(params);
      sessionId = request.sessionId;
      if (method === 'turn_end') {
        this.endRun(sessionId);
        return { ok: true };
      }
      const queuedAt = Date.now();
      this.pending += 1;
      const settled = this.queue.run({
        deadline,
        key: sessionId,
        job: () => this.dispatch(method, request, deadline, queuedAt),
      });
      // 请求已经进队或者已经在路上，界面上的转圈从这里亮起
      this.changed();
      try {
        return await settled;
      } finally {
        this.pending -= 1;
        this.changed();
      }
    } catch (error) {
      // 走到这里的是排队被拒绝，或者请求里没有会话标识
      const failure =
        error instanceof QueueRejected
          ? new BrowserError(
              error.reason === 'busy' ? 'busy' : 'tab_closed',
              error.reason === 'busy'
                ? 'browser was busy with another request until the deadline passed'
                : 'the run ended before this request was executed'
            )
          : toActionError(error);
      log.warn(`[browser] ${method} rejected with ${failure.code}`, {
        sessionId,
        error,
      });
      return this.failure(failure, sessionId);
    }
  }

  /**
   * 连接断开时调用，排队中的请求作废，agent 的账本全部销毁，名下标签关闭。
   * 用户开的标签与连接无关，留着。
   */
  disconnect(): void {
    this.queue.clear();
    this.lock.unlock('disconnect');
    for (const { sessionId, tabs } of this.ledgers.clear()) {
      for (const entry of tabs) this.closeEntry(entry);
      log.info(`[browser] ledger disposed on disconnect`, {
        sessionId,
        tabs: tabs.length,
      });
    }
  }

  /**
   * 应用退出时调用，和连接断开不同，用户开的标签也一起关，宿主窗口与蒙层一并收掉。
   * 非 mac 上主窗口真关闭之后就是退出，入口在那时调它，宿主窗口不收掉 window-all-closed 发不出来。
   */
  dispose(): void {
    this.queue.clear();
    const tabs = this.ledgers.all();
    for (const entry of tabs) this.closeEntry(entry);
    if (this.overlay) {
      if (!this.overlay.webContents.isDestroyed())
        this.overlay.webContents.close();
      this.overlay = null;
      this.overlayShown = false;
    }
    log.info(`[browser] engine disposed`, { tabs: tabs.length });
  }

  /** 这一时刻的界面状态，渲染层只镜像它 */
  uiState(): BrowserUiState {
    return {
      // 界面里的编号取全局的开标签次序，模型手里的编号按会话各数各的，会撞
      tabs: this.ledgers.all().map((entry) => ({
        id: String(entry.order),
        owner: entry.owner,
        ...entry.tab.info(),
      })),
      activeTabId: this.viewed === null ? null : String(this.viewed.order),
      agentBusy: this.pending > 0 || this.lock.current !== null,
      agentCurrentTabId:
        this.agentCurrent === null ? null : String(this.agentCurrent.order),
      lockedTabId:
        this.lock.current === null ? null : String(this.lock.current.order),
    };
  }

  /** 新建用户标签并成为正在看的那个 */
  async createUserTab(): Promise<void> {
    await this.openUserTab();
  }

  /** 用户关掉一个标签，agent 的也可以关，之后带着它编号的调用得到 tab_closed */
  closeTab(id: string): void {
    const entry = this.findEntry(id);
    if (!entry) {
      log.warn(`[browser] close requested for a tab that is gone`, { id });
      return;
    }
    this.closeEntry(entry);
  }

  /** 用户切到另一个标签上 */
  activateTab(id: string): void {
    const entry = this.findEntry(id);
    if (entry) {
      log.info(`[browser] tab activated`, { tabId: id, owner: entry.owner });
      this.view(entry);
    }
    this.changed();
  }

  /**
   * 地址栏提交。
   * 正看着自己的标签就在它里面打开。停在 agent 的标签上或者一个标签都没有时另开一个用户标签，
   * 用户改了 agent 标签的页面，agent 手里的快照就和页面对不上。输入不是网址时去搜索。
   * 这是用户自己的跳转，落定之后把键盘焦点交给页面。
   */
  async navigate(input: string): Promise<void> {
    const url = toBrowserUrl(input);
    if (!url) return;
    const current = this.viewed;
    const entry =
      current?.owner === 'user' ? current : await this.openUserTab();
    log.info(`[browser] address bar navigated`, {
      tabId: entry.id,
      owner: entry.owner,
      url,
    });
    entry.tab.load(url);
    this.focusIfShown(entry);
  }

  /** 地址栏右侧的三个按钮，历史里走不出去的方向由标签自己挡 */
  travel(id: string, action: BrowserTravel): void {
    const entry = this.findEntry(id);
    if (!entry) return;
    log.info(`[browser] travel`, { tabId: entry.id, action });
    entry.tab.travel(action);
    this.focusIfShown(entry);
  }

  /** 用户自己跳转之后把键盘焦点交给页面。视图不在主窗口上时不交，免得焦点被不显示的窗口拿走 */
  private focusIfShown(entry: LedgerEntry<BrowserTab>): void {
    if (this.attached === entry) entry.tab.focus();
  }

  /**
   * 渲染层报页面区在主窗口内容区里的位置。
   * 传 null 说明浏览器页不在屏幕上，视图挪回宿主窗口。
   */
  setViewport(viewport: BrowserViewport | null): void {
    this.viewport = viewport;
    this.placeViews('viewport');
  }

  /**
   * 整窗图层或对话框开合时由渲染层通知。
   * 渲染层的图层盖不住原生视图，遮上时先给正在看的页面拍一张定帧推过去，渲染层把定帧画出来之后
   * 再报一次 null 的页面区位置，视图那时才撤回。恢复时推一条 null，视图接回来。
   * 开关排队依次处理，每一次都有自己的回话。
   */
  setOccluded(occluded: boolean): void {
    this.occlusions = this.occlusions
      .then(() => this.applyOcclusion(occluded))
      .catch((error: Error) => {
        // 这条链不能断，断了后面的图层永远等不到回话
        log.error(`[browser] occlusion handling failed`, { occluded, error });
        this.pushPlaceholder(null);
      });
  }

  /**
   * 主窗口真关闭时由入口调用。
   * 接在上面的视图随窗口一起没了着落，页面区的位置作废，正在看的标签住回宿主窗口。
   */
  mainWindowClosed(): void {
    this.attached = null;
    this.overlayShown = false;
    this.viewport = null;
    const viewed = this.viewed;
    if (viewed) {
      viewed.tab.detach();
      viewed.tab.attachTo(this.hostContent());
    }
    log.info(`[browser] main window closed, views returned to host window`, {
      tabId: viewed?.id,
    });
  }

  /** 执行一个已经排到队的请求，成功与失败都收成应答 */
  private async dispatch(
    method: string,
    request: RequestParams,
    deadline: number,
    queuedAt: number
  ): Promise<CapabilityResult> {
    const started = Date.now();
    const sessionId = request.sessionId;
    const waitedMs = started - queuedAt;
    if (waitedMs > 0) {
      log.info(`[browser] request waited in line`, {
        sessionId,
        method,
        waitedMs,
      });
    }
    const known = this.ledgers.get(sessionId);
    const ledger = known ?? this.ledgers.forSession(sessionId);
    if (!known) {
      log.info(`[browser] ledger created`, { sessionId });
    }
    try {
      const entry = await this.pickTab(ledger, method, request);
      this.active = entry;
      this.agentCurrent = entry;
      // 每个请求落到标签上时锁住它并重新计时
      this.lock.touch(entry);
      this.syncLock();
      entry.tab.lastActivityAt = Date.now();
      const idsBefore = new Set(ledger.values().map((item) => item.id));
      const outcome = await this.run(entry.tab, method, request, deadline);
      // 动作期间账本里多出来的标签就是这一步弹出来的新标签
      const newTabs = ledger
        .values()
        .filter((item) => !idsBefore.has(item.id))
        .map((item) => item.id);
      log.info(`[browser] ${method} ok`, {
        sessionId,
        tabId: entry.id,
        ms: Date.now() - started,
      });
      return {
        ok: true,
        result: {
          ...outcome.result,
          ...(outcome.changes
            ? { changes: { ...outcome.changes, newTabs } }
            : {}),
          tabId: entry.id,
          tabs: ledger.receipt(),
        },
      };
    } catch (error) {
      const failure = toActionError(error, {
        closed: this.active?.tab.isDead ?? false,
        readOnly: READ_ONLY_METHODS.has(method),
      });
      log.error(`[browser] ${method} failed with ${failure.code}`, {
        sessionId,
        tabId: this.active?.id,
        ms: Date.now() - started,
        error,
      });
      return this.failure(failure, sessionId);
    } finally {
      this.active = null;
    }
  }

  /** navigate 带 newTab 时新开标签并让它成为当前标签，其余情况按 tabId 或当前标签 */
  private async pickTab(
    ledger: TabLedger<BrowserTab>,
    method: string,
    params: RequestParams
  ): Promise<LedgerEntry<BrowserTab>> {
    if (method === 'navigate' && params.newTab && !params.back) {
      return ledger.get(ledger.open(await this.openTab('agent')))!;
    }
    const entry = await targetTab(ledger, params.tabId, () =>
      this.openTab('agent')
    );
    if (!entry) {
      throw new BrowserError('tab_closed', `tab ${params.tabId} is closed`);
    }
    return entry;
  }

  /** 把请求交给标签执行，只读动作没有现场变化这一层 */
  private async run(
    tab: BrowserTab,
    method: string,
    params: RequestParams,
    deadline: number
  ): Promise<Outcome> {
    switch (method) {
      case 'navigate':
        // 后退不需要网址，服务端已经拦下既不后退也没有网址的调用
        return {
          result: params.back
            ? await tab.goBack(deadline)
            : await tab.navigate(params.url ?? '', deadline),
        };
      case 'snapshot':
        return { result: await tab.snapshot(deadline) };
      case 'read':
        return { result: await tab.read(deadline) };
      case 'screenshot':
        return this.withoutMoving(async () => ({
          result: await tab.screenshot(deadline),
        }));
      case 'click':
        return tab.click(requireField(params.ref, 'ref'), deadline);
      case 'type':
        return tab.type(
          requireField(params.ref, 'ref'),
          requireField(params.text, 'text'),
          params.submit === true,
          deadline
        );
      case 'wait':
        return tab.wait({ ref: params.ref, text: params.text }, deadline);
      case 'scroll':
        return tab.scroll(
          params.direction ?? 'down',
          requireField(params.pixels, 'pixels'),
          deadline
        );
      default:
        throw new BrowserError('failed', `unknown method ${method}`);
    }
  }

  /**
   * 截图期间不挪视图。
   * 挪动会让正在截的帧停住，这期间来的摆放先记下，截完补上。
   */
  private async withoutMoving<T>(capture: () => Promise<T>): Promise<T> {
    this.capturing += 1;
    try {
      return await capture();
    } finally {
      this.capturing -= 1;
      if (this.capturing === 0 && this.viewStale) {
        this.viewStale = false;
        this.placeViews('capture');
      }
    }
  }

  /**
   * 新建一个标签并住进宿主窗口。
   * agent 标签先按上限腾位置，用户标签不计数也不腾。宿主窗口在第一个标签创建时才建。
   */
  private async openTab(owner: TabOwner): Promise<BrowserTab> {
    if (owner === 'agent') await this.evict();
    this.hostWindow ??= this.deps.createHostWindow();
    const tab = await BrowserTab.open(this.browserSession, this.hooks, owner);
    tab.attachTo(this.hostWindow.contentView);
    log.info(`[browser] tab created`, {
      owner,
      webContentsId: tab.webContentsId,
    });
    return tab;
  }

  /** 开一个用户标签入账并成为正在看的那个 */
  private async openUserTab(): Promise<LedgerEntry<BrowserTab>> {
    const tab = await this.openTab('user');
    const ledger = this.ledgers.userTabs;
    const entry = ledger.get(ledger.open(tab, { owner: 'user' }))!;
    this.view(entry);
    this.changed();
    return entry;
  }

  /**
   * 新建 agent 标签之前按上限腾位置。
   * 满八个就在闲着的里面关一个最久没有活动的，一个能关的都没有时不关也不报错，
   * 新标签照常打开，等有标签闲下来在下一次新建前补关。
   */
  private async evict(): Promise<void> {
    while (true) {
      const entries = this.ledgers.agentEntries();
      if (entries.length < TAB_LIMIT) return;
      const candidates = await Promise.all(
        entries.map((entry) => this.candidateOf(entry))
      );
      const victimId = pickEviction(candidates);
      const victim = entries.find((entry) => entry.id === victimId);
      if (!victim) {
        log.info(`[browser] tab limit reached with every tab busy`, {
          busy: candidates
            .filter((candidate) => candidate.busy !== null)
            .map(({ id, busy }) => [id, busy]),
        });
        return;
      }
      log.info(`[browser] tab evicted`, {
        tabId: victim.id,
        webContentsId: victim.tab.webContentsId,
        reason: 'limit',
      });
      this.closeEntry(victim);
    }
  }

  /** 淘汰候选的现状，正在被在途请求操作的标签算忙，其余问标签自己 */
  private async candidateOf(
    entry: LedgerEntry<BrowserTab>
  ): Promise<EvictionCandidate> {
    return {
      id: entry.id,
      lastActivityAt: entry.tab.lastActivityAt,
      busy: this.active === entry ? 'inFlight' : await entry.tab.busy(),
    };
  }

  /**
   * 关掉一个标签并移出账本。
   * 它正被用户看着时，正在看的先落到优先给定的回落标签，没有就右边那个，再没有就左边。
   * @param fallback - 优先落到的标签，运行结束时是用户最近看过的自己的标签
   */
  private closeEntry(
    entry: LedgerEntry<BrowserTab>,
    fallback?: LedgerEntry<BrowserTab> | null
  ): void {
    this.lock.unlock('tab_closed', entry);
    if (this.viewed === entry) {
      this.view(neighborAfter(this.ledgers.all(), entry, fallback));
    }
    if (this.lastUserViewed === entry) this.lastUserViewed = null;
    if (this.agentCurrent === entry) this.agentCurrent = null;
    this.ledgers.removeTab(entry.tab);
    entry.tab.close();
    // 最后一个标签关掉就把宿主窗口销毁，它从不显示，但活着就会压住 window-all-closed
    if (this.ledgers.isEmpty) this.releaseHostWindow();
    this.changed();
  }

  /** 用户换到另一个标签上。agent 的标签被关光时也可能落到空态 */
  private view(entry: LedgerEntry<BrowserTab> | null): void {
    this.viewed = entry;
    if (entry?.owner === 'user') this.lastUserViewed = entry;
    this.placeViews('viewed');
  }

  /** 按界面里的编号找到标签，agent 的与用户的混在一起找 */
  private findEntry(id: string): LedgerEntry<BrowserTab> | null {
    return (
      this.ledgers.all().find((entry) => String(entry.order) === id) ?? null
    );
  }

  /**
   * 网页弹出新标签。打开者是 agent 标签时新标签进同一本账且当前标签不变，
   * 是用户标签时新标签是用户标签并且成为正在看的那个。
   * 带表单请求体的弹出无法复现，一律按 GET 打开网址。
   */
  private async takePopup(opener: BrowserTab, url: string): Promise<void> {
    const origin = this.ledgers.entryOf(opener);
    // 发起弹出的标签所属的运行已经结束，这个弹出不接
    if (!origin) return;
    const tab = await this.openTab(origin.owner);
    const taken = this.ledgers.takePopup(origin, tab);
    if (!taken) {
      tab.close();
      return;
    }
    if (taken.viewed) this.view(taken.entry);
    log.info(`[browser] popup tab opened`, {
      tabId: taken.entry.id,
      openedBy: origin.id,
      webContentsId: tab.webContentsId,
      url,
    });
    tab.load(url);
    this.changed();
  }

  /**
   * 渲染进程崩溃或网页内容在引擎之外被销毁的标签移出账本，之后对它的调用得到 tab_closed。
   * 网页自己调用 window.close 就属于后一种。标签已经不在账上时只留一条日志。
   */
  private dropGone(tab: BrowserTab, cause: TabGone): void {
    const entry = this.ledgers.entryOf(tab);
    log.warn(`[browser] tab gone`, {
      tabId: entry?.id ?? null,
      webContentsId: tab.webContentsId,
      cause,
    });
    if (entry) this.closeEntry(entry);
  }

  /** 运行结束，作废这个会话排在后面的请求，锁解开，销毁账本，名下标签全部关闭 */
  private endRun(sessionId: string): void {
    this.queue.cancelWhere((key) => key === sessionId);
    this.lock.unlock('turn_end');
    const tabs = this.ledgers.drop(sessionId);
    // 这个会话的运行没有用过浏览器
    if (tabs.length === 0) return;
    const home = this.lastUserViewed;
    for (const entry of tabs) this.closeEntry(entry, home);
    log.info(`[browser] ledger disposed on turn end`, {
      sessionId,
      tabs: tabs.length,
    });
  }

  /** 锁变了之后跟上：拦键盘，摆蒙层，推状态 */
  private syncLock(): void {
    const entry = this.lock.current;
    if (this.locked !== entry) {
      this.locked?.tab.setLocked(false);
      this.locked = entry;
      entry?.tab.setLocked(true);
      if (entry) {
        log.info(`[browser] tab locked`, {
          tabId: entry.id,
          webContentsId: entry.tab.webContentsId,
        });
      }
    }
    this.placeViews('lock');
    this.changed();
  }

  /**
   * 按正在看的标签、页面区的位置与锁，摆放接进主窗口的视图与蒙层。
   * 渲染层报了页面区位置时，正在看的标签的视图住进主窗口，其余时候住回宿主窗口。
   * 遮盖也走这条路，渲染层画完定帧才把位置收回去，所以这里不用另判有没有遮盖。
   * 蒙层只盖被锁的标签，且只在它正被看着时接进主窗口，次序在页面视图之上。
   * 截图进行中不挪视图，挪动会让正在截的帧停住，记下这笔欠账，截图结束后补摆一次。
   */
  private placeViews(reason: MoveReason): void {
    if (this.capturing > 0) {
      this.viewStale = true;
      return;
    }
    const window = this.deps.getMainWindow();
    const host = window !== null && !window.isDestroyed() ? window : null;
    const bounds =
      host && this.viewport ? this.scaledViewport(host, this.viewport) : null;
    const target = bounds ? this.viewed : null;
    if (this.attached !== target) {
      log.info(`[browser] view moved`, {
        reason,
        from: this.attached === null ? 'host window' : 'main window',
        to: target === null ? 'host window' : 'main window',
        tabId: (target ?? this.attached)?.id,
      });
      this.attached?.tab.attachTo(this.hostContent());
      if (target && host && bounds) {
        target.tab.attachTo(host.contentView, bounds);
      }
      this.attached = target;
    } else if (target && bounds) {
      target.tab.setBounds(bounds);
    }
    this.placeOverlay(
      host,
      target !== null && this.lock.current === target ? bounds : null
    );
  }

  /**
   * 摆蒙层。要盖时接进主窗口并铺满页面区，不盖时从主窗口摘下来。
   * @param bounds - 蒙层的边界，为 null 表示这一刻不盖
   */
  private placeOverlay(
    mainWindow: BrowserWindow | null,
    bounds: Rectangle | null
  ): void {
    const content = mainWindow?.contentView;
    if (!content) return;
    if (bounds === null) {
      if (this.overlayShown) {
        content.removeChildView(this.overlay!);
        this.overlayShown = false;
      }
      return;
    }
    if (!this.overlay) {
      log.info(`[browser] overlay view created`);
      this.overlay = this.deps.createOverlayView();
    }
    if (!this.overlayShown) {
      content.addChildView(this.overlay);
      this.overlayShown = true;
    }
    this.overlay.setBounds(bounds);
  }

  /** 渲染层量的是 CSS 像素，应用缩放后要乘上缩放因子才是视图的边界 */
  private scaledViewport(
    mainWindow: BrowserWindow,
    viewport: BrowserViewport
  ): Rectangle {
    const factor = mainWindow.webContents.getZoomFactor();
    return {
      x: Math.round(viewport.x * factor),
      y: Math.round(viewport.y * factor),
      width: Math.round(viewport.width * factor),
      height: Math.round(viewport.height * factor),
    };
  }

  /**
   * 处理一次遮盖开关。
   * 遮上时给正接在主窗口的页面拍一张定帧推过去，没有页面接着就推 null，渲染层画完定帧会把页面区位置收回去。
   * 恢复时推一条 null，渲染层撤掉定帧并重新报页面区位置，视图那时接回来。
   */
  private async applyOcclusion(occluded: boolean): Promise<void> {
    if (occluded === this.occluded) return;
    this.occluded = occluded;
    log.info(`[browser] occlusion ${occluded ? 'on' : 'off'}`, {
      tabId: this.attached?.id,
    });
    if (!occluded) {
      this.pushPlaceholder(null);
      return;
    }
    const attached = this.attached;
    this.pushPlaceholder(
      attached ? await this.withoutMoving(() => attached.tab.still()) : null
    );
  }

  /** 把定帧推给渲染层，只有渲染层报过遮盖才有推这一条 */
  private pushPlaceholder(dataUrl: string | null): void {
    for (const listener of this.placeholderListeners) listener(dataUrl);
  }

  /** 状态变了就整份推出去，和上一次一样时不推 */
  private changed(): void {
    const state = this.uiState();
    const key = JSON.stringify(state);
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    for (const listener of this.stateListeners) listener(state);
  }

  /** 带标签回执的失败应答，账本已经不在时只有错误本身 */
  private failure(failure: BrowserError, sessionId: string): CapabilityResult {
    const ledger = this.ledgers.get(sessionId);
    return {
      ok: false,
      error: { code: failure.code, message: failure.message },
      ...(ledger ? { result: { tabs: ledger.receipt() } } : {}),
    };
  }

  /** 宿主窗口的内容区。有标签在就一定有宿主窗口 */
  private hostContent(): View {
    return this.hostWindow!.contentView;
  }

  /** 最后一个标签关掉时调用，把宿主窗口销毁。它从不显示，但活着就会压住 window-all-closed */
  private releaseHostWindow(): void {
    if (!this.hostWindow) return;
    if (!this.hostWindow.isDestroyed()) this.hostWindow.destroy();
    this.hostWindow = null;
    log.info(`[browser] host window released`);
  }
}
