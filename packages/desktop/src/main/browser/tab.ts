/**
 * @fileoverview 单个标签，创建、生命周期事件、agent 的八个动作与用户的三种导航。
 *
 * 标签是 WebContentsView，平时铺满隐藏的宿主窗口，被用户看着时由引擎接进主窗口。
 * agent 标签上 Playwright 经 debugger 骑在它上面，连接活在标签的一生里，标签关闭时连接一起收掉。
 * 标签的生死只认建标签时保存的那份网页内容。网页内容可以在引擎之外被销毁，比如网页自己调用 window.close，
 * 那时标签通知引擎把自己移出账本，之后对它的只读读取一律得到空值。
 * 用户标签不挂调试通道，agent 感知不到它，只有地址栏、导航按钮与网页自己的跳转会动它。
 * 这里只认绝对截止时刻，每次等待取默认上限与剩余预算的较小者。
 * 动作结果不带标签编号与回执，那两样由引擎拼上。
 */

import { WebContentsView } from 'electron';
import type {
  DownloadItem,
  Event,
  NativeImage,
  Rectangle,
  Session,
  View,
  WebContents,
} from 'electron';
import { chromium, errors as playwrightErrors } from 'playwright-core';
import type { Locator, Page } from 'playwright-core';
import log from 'electron-log';
import { parseRefLine } from '@persona/shared';
import type { BrowserTabInfo, BrowserTravel } from '@shared/browser';
import { DebuggerTransport } from './debugger-transport';
import { RefRegistry, extractRefs, truncateSnapshot } from './snapshot';
import {
  BrowserError,
  DeadlineReached,
  isContextDestroyed,
  toActionError,
} from './errors';
import type { TabBusy, TabOwner } from './turn-state';

/** 打开网页最多等加载 */
const LOAD_WAIT_MS = 30_000;
/** 等页面加载完、建连接与等元素就绪共用的上限 */
const READY_WAIT_MS = 10_000;
/** 点击或提交之后看主框架有没有跳转的窗口 */
const NAVIGATION_WATCH_MS = 500;
/** 问页面有没有在播放的等待上限，页面卡住时不能把淘汰拖住 */
const PROBE_WAIT_MS = 1_000;
/** 给遮盖期间顶替用的定帧最多等这么久。截取卡住时页面一直盖在图层上面，所以不等它 */
const STILL_WAIT_MS = 500;
/** 截止时刻之前留给 Playwright 自己超时的余量 */
const DEADLINE_MARGIN_MS = 100;
/** 截图宽度上限，宿主窗口的内容区就是这个宽 */
const SCREENSHOT_MAX_WIDTH = 1280;
/** 截图 base64 超过这个长度就改 JPEG */
const SCREENSHOT_BASE64_LIMIT = 600_000;
/** 截到空图时的重试间隔 */
const CAPTURE_RETRY_MS = 100;
/** JPEG 的压缩质量 */
const SCREENSHOT_JPEG_QUALITY = 80;
/** 定帧的压缩质量，它只在遮盖期间给人看一眼 */
const STILL_JPEG_QUALITY = 85;
/** Chromium 的 ERR_ABORTED，被另一次跳转打断的加载不算加载失败 */
const ERR_ABORTED = -3;

/**
 * 两种标签共用的 webPreferences。
 * session 是浏览器会话。隔离与安全的开关全部取最严的一档。
 * focusOnNavigation 关掉，两种标签平时都住在不显示的宿主窗口里，导航之后抢焦点会把焦点交给看不见的窗口。
 * 用户自己在地址栏跳转之后由引擎显式把焦点交给页面。
 */
const WEB_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  webSecurity: true,
  nodeIntegration: false,
  webviewTag: false,
  devTools: false,
  focusOnNavigation: false,
} as const;

/**
 * 只给 agent 标签的两项，用户标签取 Electron 的默认值。
 * - backgroundThrottling 关掉，标签在隐藏窗口里也照常渲染
 * - disableDialogs 打开，两次调用之间的提示框按取消算
 */
const AGENT_WEB_PREFERENCES = {
  backgroundThrottling: false,
  disableDialogs: true,
} as const;

/**
 * 页内脚本能用到的最小一组页面接口。
 * 主进程的类型环境不带 DOM 库，而这些函数要原样交给 Playwright 到页面里执行，所以只按用到的部分描述。
 */
interface PageElement {
  outerHTML: string;
  cloneNode(deep?: boolean): PageElement;
  querySelectorAll(selector: string): PageElement[];
  remove(): void;
}

/** 页内初始化脚本挂在窗口上的状态，后面的读取脚本按同一个形状取 */
interface PageState {
  dialogs: DialogRecord[];
  /** 正在播放的音视频元素 */
  playing: Set<unknown>;
}

interface PageWindow {
  __personaBrowser?: PageState;
  document: {
    title: string;
    body: PageElement;
    querySelectorAll(selector: string): PageElement[];
    addEventListener(
      type: string,
      listener: (event: { target: unknown }) => void,
      capture: boolean
    ): void;
  };
  location: { href: string };
  scrollBy(x: number, y: number): void;
  alert(message?: unknown): unknown;
  confirm(message?: unknown): boolean;
  prompt(message?: unknown): string | null;
  close(): void;
}

/**
 * 在页内取正文，交给服务端清洗。
 * 优先取唯一的 article 或 main，否则取 body，剔掉脚本、样式与导航页脚。
 * 页内函数不能引用函数外的任何东西，Playwright 只把函数体本身送到页面里。
 */
function readInPage(): ReadOutcome {
  const { document, location } = (
    globalThis as unknown as { window: PageWindow }
  ).window;
  const unique = (selector: string): PageElement | null => {
    const nodes = document.querySelectorAll(selector);
    return nodes.length === 1 ? nodes[0]! : null;
  };
  const root =
    unique('article') ??
    unique('main') ??
    unique('[role="main"]') ??
    document.body;
  const clone = root.cloneNode(true);
  for (const element of clone.querySelectorAll(
    'script, style, noscript, template, nav, aside, footer, iframe, svg'
  )) {
    element.remove();
  }
  return { html: clone.outerHTML, url: location.href, title: document.title };
}

/**
 * 页内初始化脚本，每个新文档开始时先跑它。
 * - 包住 alert、confirm、prompt，把类型与文字记进页面上的数组，然后按取消返回
 * - 把 window.close 换成空函数，agent 标签归一次运行所有，只能由引擎关闭，网页不能自己把它关掉
 * - 在 document 上以捕获阶段监听 play、pause、ended，维护正在播放的音视频元素集合
 */
function initInPage(): void {
  const window = (globalThis as unknown as { window: PageWindow }).window;
  const state: PageState = { dialogs: [], playing: new Set() };
  window.__personaBrowser = state;
  const note = (type: DialogRecord['type'], message: unknown): void => {
    state.dialogs.push({ type, message: String(message ?? '') });
  };
  window.alert = (message) => note('alert', message);
  window.confirm = (message) => {
    note('confirm', message);
    return false;
  };
  window.prompt = (message) => {
    note('prompt', message);
    return null;
  };
  window.close = () => undefined;
  for (const type of ['play', 'pause', 'ended']) {
    window.document.addEventListener(
      type,
      (event) => {
        if (type === 'play') state.playing.add(event.target);
        else state.playing.delete(event.target);
      },
      true
    );
  }
}

/** 取出页面记下的全部提示框并清空，初始化脚本还没跑过时当作没有 */
function takeDialogsInPage(): DialogRecord[] {
  const state = (globalThis as unknown as { window: PageWindow }).window
    .__personaBrowser;
  return state ? state.dialogs.splice(0) : [];
}

/** 页面里正在播放的音视频元素个数 */
function playingCountInPage(): number {
  const state = (globalThis as unknown as { window: PageWindow }).window
    .__personaBrowser;
  return state ? state.playing.size : 0;
}

/** 滚动主框架的滚动条 */
function scrollInPage(pixels: number): void {
  (globalThis as unknown as { window: PageWindow }).window.scrollBy(0, pixels);
}

/** 标签没了的两种原因。渲染进程崩溃，或者网页内容在引擎之外被销毁 */
export type TabGone = 'crashed' | 'destroyed';

/** 标签把生命周期里需要引擎接手的事交出去 */
export interface TabHooks {
  /** 网页请求弹出新标签，引擎替它开一个进账本的标签 */
  onPopup: (opener: BrowserTab, url: string) => void;
  /** 渲染进程崩溃或网页内容在引擎之外被销毁，引擎把标签移出账本 */
  onGone: (tab: BrowserTab, cause: TabGone) => void;
  /** 标题、网址、加载与历史变了，引擎重新推一份界面状态 */
  onState: (tab: BrowserTab) => void;
}

/** 页面调用过又被按取消返回的提示框 */
export interface DialogRecord {
  type: 'alert' | 'confirm' | 'prompt';
  message: string;
}

/**
 * 一步动作引发的现场变化，只报这一步的增量。
 * 新开出来的标签由引擎按账本补上，这里不知道账本。
 */
export interface SiteChanges {
  /** 主框架跳转到了别的网址 */
  navigated: boolean;
  /** 这一步自动关掉的提示框 */
  dialogs: DialogRecord[];
  /** 主框架加载失败 */
  failedLoad: boolean;
}

/** 交互动作的返回，结果本体之外带上现场变化 */
export interface ActionOutcome<Result> {
  result: Result;
  changes: SiteChanges;
}

export interface NavigateOutcome {
  url: string;
  title: string;
  /** 没等到加载事件时为 false，页面可能还在加载 */
  loaded: boolean;
  canGoBack: boolean;
  /** 打开前后网址有没有变，同一个网址重新加载时为 false */
  urlChanged: boolean;
}

export interface SnapshotOutcome {
  snapshot: string;
  url: string;
  title: string;
  truncated: boolean;
  /** 编号到那一行文字的表 */
  refs: Record<string, string>;
}

export interface ReadOutcome {
  html: string;
  url: string;
  title: string;
}

export interface ScreenshotOutcome {
  url: string;
  pngBase64: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface ClickOutcome {
  ref: string;
  role: string;
  name: string;
}

export interface TypeOutcome {
  ref: string;
  role: string;
  name: string;
  /** 要填进去的与输入框里读回来的，两者不一致时不按失败算，由服务端如实说明 */
  expected: string;
  actual: string;
  submitted: boolean;
}

/** wait 的目标，文字与编号二选一 */
export interface WaitTarget {
  text?: string;
  ref?: string;
}

export interface WaitOutcome {
  /** 等到了没有，没等到是正常返回 */
  appeared: boolean;
  waitedMs: number;
}

export interface ScrollOutcome {
  direction: 'up' | 'down';
  pixels: number;
}

/**
 * 一次等待的上限，取默认上限与剩余预算的较小者。
 * 预算先于默认上限用完时再让出一小段余量，保证 Playwright 自己的超时先于截止时刻落下，
 * 错误码才分得清是元素没就绪还是预算用完。预算用尽时只剩一毫秒，传零会变成不限时。
 */
function within(waitMs: number, deadline: number): number {
  return Math.max(
    1,
    Math.min(waitMs, deadline - Date.now() - DEADLINE_MARGIN_MS)
  );
}

/** 给一次等待加上限，到点还没落定就按给定的错误拒绝 */
function withTimeout<T>(
  work: Promise<T>,
  waitMs: number,
  timeoutError: Error
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(timeoutError), waitMs);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

/** 让一个操作受截止时刻约束。截止先到时动作可能已经生效，所以按 outcome_unknown 拒绝 */
function untilDeadline<T>(work: Promise<T>, deadline: number): Promise<T> {
  return withTimeout(work, deadline - Date.now(), new DeadlineReached());
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class BrowserTab {
  /** Electron 给这份网页内容的编号，标签的一生里不变，只进日志 */
  readonly webContentsId: number;
  private page: Page | null = null;
  private transport: DebuggerTransport | null = null;
  /**
   * 建标签时保存的那份网页内容，之后只认它。
   * 网页内容被销毁后视图上的 webContents 属性是 undefined，类型上看不出来，所以不在用的时候再去视图上取。
   */
  private readonly contents: WebContents;
  /** close() 跑过，清理不再重复 */
  private closed = false;
  /** 渲染进程崩溃过，网页内容还在但页面已经没了 */
  private crashed = false;
  /** 这一步之内主框架加载失败过 */
  private loadFailed = false;
  /** 视图此刻所在的容器视图，还没有接过时为 null */
  private container: View | null = null;
  /** 锁住期间为真，键盘被拦在页面外面 */
  private inputBlocked = false;
  private readonly refs = new RefRegistry();
  /** 页面最近给出的网站图标地址，主框架跳转后清掉 */
  private faviconUrl: string | null = null;

  /** 最近一次被 agent 操作或在页内跳转的时刻，淘汰时最久没活动的先关 */
  lastActivityAt = Date.now();

  private constructor(
    private readonly view: WebContentsView,
    private readonly session: Session,
    private readonly hooks: TabHooks,
    /** 归属，决定挂不挂调试通道与下载要不要取消 */
    readonly owner: TabOwner
  ) {
    this.contents = view.webContents;
    this.webContentsId = this.contents.id;
  }

  /** 当前页面标题，账本的回执与动作结果都用它。标签已死时为空串 */
  get title(): string {
    return this.liveContents?.getTitle() ?? '';
  }

  /** 标签已经关掉、网页内容已被销毁或者渲染进程崩溃，落在它上面的动作一律按 tab_closed 处理 */
  get isDead(): boolean {
    return this.closed || this.liveContents === null;
  }

  /**
   * 还活着的那份网页内容，网页内容已被销毁或渲染进程已崩溃时为 null。
   * 标签里凡是读网页内容的地方都先过这里。只读的读取拿到 null 就返回空值，动作用 requireContents 拒绝。
   */
  private get liveContents(): WebContents | null {
    return this.crashed || this.contents.isDestroyed() ? null : this.contents;
  }

  /**
   * 建一个空白标签。
   * agent 标签先加载 about:blank 并等它加载完再建 Playwright 连接，首次导航前发的命令可能不返回。
   * 用户标签不挂调试通道，建好就用。
   * 建到一半失败时把视图收掉，不留半个标签在外面。
   */
  static async open(
    session: Session,
    hooks: TabHooks,
    owner: TabOwner
  ): Promise<BrowserTab> {
    const view = new WebContentsView({
      webPreferences: {
        session,
        ...WEB_PREFERENCES,
        ...(owner === 'agent' ? AGENT_WEB_PREFERENCES : {}),
      },
    });
    const tab = new BrowserTab(view, session, hooks, owner);
    tab.listen();
    if (owner === 'user') return tab;
    try {
      await withTimeout(
        tab.contents.loadURL('about:blank'),
        READY_WAIT_MS,
        new Error('about:blank did not finish loading')
      );
      await tab.connect();
      return tab;
    } catch (error) {
      tab.close();
      throw error;
    }
  }

  /**
   * 把视图挪进一个容器视图。
   * 不传边界时铺满容器，宿主窗口的内容区就是这样一种容器，没人观看时视口固定 1280 乘 800。
   * @param bounds - 相对容器的边界，渲染层量出的页面区位置换算后传进来
   */
  attachTo(container: View, bounds?: Rectangle): void {
    this.container?.removeChildView(this.view);
    this.container = container;
    container.addChildView(this.view);
    this.view.setBounds(bounds ?? container.getBounds());
  }

  /**
   * 视图原来所在的窗口已经没了时调用，之后再挪进别的容器不必先从旧的里出来。
   * 窗口销毁后它的 contentView 跟着失效，对它调方法会抛错。
   */
  detach(): void {
    this.container = null;
  }

  /** 视图已经在容器里，只改边界 */
  setBounds(bounds: Rectangle): void {
    this.view.setBounds(bounds);
  }

  /** 把键盘焦点交给页面，相当于浏览器里导航之后焦点落在页面上 */
  focus(): void {
    this.liveContents?.focus();
  }

  /** 界面上一个标签要的那几项现状，引擎每次变化取一遍推给渲染层。标签已死时各项为空 */
  info(): Omit<BrowserTabInfo, 'id' | 'owner'> {
    const contents = this.liveContents;
    if (!contents) {
      return {
        title: '',
        url: '',
        faviconUrl: null,
        loading: false,
        canGoBack: false,
        canGoForward: false,
      };
    }
    const url = contents.getURL();
    const history = contents.navigationHistory;
    return {
      title: this.title,
      url: url === 'about:blank' ? '' : url,
      faviconUrl: this.faviconUrl,
      loading: contents.isLoading(),
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
    };
  }

  /** 打开一个网址并等加载，超时不算失败，如实报告没加载完 */
  async navigate(url: string, deadline: number): Promise<NavigateOutcome> {
    const page = this.requirePage();
    const before = page.url();
    let loaded = true;
    try {
      await page.goto(url, {
        waitUntil: 'load',
        timeout: within(LOAD_WAIT_MS, deadline),
      });
    } catch (error) {
      if (!(error instanceof playwrightErrors.TimeoutError)) throw error;
      loaded = false;
    }
    return this.navigateOutcome(before, loaded);
  }

  /**
   * 建好后打开一个网址，不等加载。
   * 弹出的标签与用户在地址栏输入都走这里，agent 自己的跳转另走 navigate 并受截止时刻约束。
   */
  load(url: string): void {
    const contents = this.liveContents;
    if (!contents) return;
    void contents.loadURL(url).catch((error: Error) =>
      log.warn(`[browser] load failed, webContentsId=${this.webContentsId}`, {
        url,
        error,
      })
    );
  }

  /** 后退、前进与刷新，历史里走不出去的方向不动 */
  travel(action: BrowserTravel): void {
    const contents = this.liveContents;
    if (!contents) return;
    const history = contents.navigationHistory;
    if (action === 'reload') contents.reload();
    else if (action === 'back' && history.canGoBack()) history.goBack();
    else if (action === 'forward' && history.canGoForward()) {
      history.goForward();
    }
  }

  /** 在历史里后退一步，超时不算失败，如实报告没加载完 */
  async goBack(deadline: number): Promise<NavigateOutcome> {
    const page = this.requirePage();
    const before = page.url();
    let loaded = true;
    try {
      await page.goBack({
        waitUntil: 'load',
        timeout: within(LOAD_WAIT_MS, deadline),
      });
    } catch (error) {
      if (!(error instanceof playwrightErrors.TimeoutError)) throw error;
      loaded = false;
    }
    return this.navigateOutcome(before, loaded);
  }

  /** 取 AI 快照，主框架还在加载时先等它加载完，最多十秒。编号表换成这一份 */
  async snapshot(deadline: number): Promise<SnapshotOutcome> {
    const page = this.requirePage();
    await this.settle(page, deadline);
    // 上一步导航等满限时返回后还挂在后台，错误页迟一步提交，正好撞上取结构的那一瞬间，等它落定再取一次
    const raw = await this.acrossNavigation(deadline, () =>
      page.ariaSnapshot({
        mode: 'ai',
        timeout: within(READY_WAIT_MS, deadline),
      })
    );
    this.refs.update(raw);
    const { text, truncated } = truncateSnapshot(raw);
    return {
      snapshot: text,
      url: page.url(),
      title: this.title,
      truncated,
      refs: Object.fromEntries(extractRefs(raw)),
    };
  }

  /** 取正文 HTML，主框架还在加载时先等它加载完，最多十秒 */
  async read(deadline: number): Promise<ReadOutcome> {
    const page = this.requirePage();
    await this.settle(page, deadline);
    const { html, url, title } = await this.acrossNavigation(deadline, () =>
      page.evaluate(readInPage)
    );
    return { html, url, title };
  }

  /**
   * 对标签截图。
   * 隐藏窗口里偶尔截到空图，隔一百毫秒重试直到截止时刻。
   * 图宽超过上限时等比缩小，PNG 的 base64 过长时改 JPEG。
   */
  async screenshot(deadline: number): Promise<ScreenshotOutcome> {
    const contents = this.requireContents();
    let image = await this.capture();
    while (image.isEmpty()) {
      if (Date.now() >= deadline) throw new Error('screenshot came back empty');
      await sleep(CAPTURE_RETRY_MS);
      image = await this.capture();
    }
    if (image.getSize().width > SCREENSHOT_MAX_WIDTH) {
      image = image.resize({ width: SCREENSHOT_MAX_WIDTH });
    }
    const size = image.getSize();
    let mimeType = 'image/png';
    let pngBase64 = image.toPNG().toString('base64');
    if (pngBase64.length > SCREENSHOT_BASE64_LIMIT) {
      mimeType = 'image/jpeg';
      pngBase64 = image.toJPEG(SCREENSHOT_JPEG_QUALITY).toString('base64');
    }
    // 只记字节数，截图本体不进日志
    log.info(
      `[browser] screenshot captured, webContentsId=${this.webContentsId}`,
      {
        width: size.width,
        height: size.height,
        base64Length: pngBase64.length,
      }
    );
    return {
      url: contents.getURL(),
      pngBase64,
      mimeType,
      width: size.width,
      height: size.height,
    };
  }

  /**
   * 给页面拍一张定帧，遮盖期间顶替原生视图，拍不到时返回 null。
   * 只拍一次，等太久就放弃。定帧不给模型看，不缩放也不改格式。
   */
  async still(): Promise<string | null> {
    try {
      const image = await withTimeout(
        this.capture(),
        STILL_WAIT_MS,
        new Error('still timed out')
      );
      return image.isEmpty()
        ? null
        : `data:image/jpeg;base64,${image.toJPEG(STILL_JPEG_QUALITY).toString('base64')}`;
    } catch (error) {
      log.warn(`[browser] still failed, webContentsId=${this.webContentsId}`, {
        error,
      });
      return null;
    }
  }

  /**
   * 上锁与解锁。锁住时拦下键盘，页面收不到按键，鼠标与滚动由引擎的蒙层挡。
   * agent 自己的按键经调试通道送进页面，不经过这里。
   */
  setLocked(locked: boolean): void {
    if (locked === this.inputBlocked) return;
    this.inputBlocked = locked;
    const contents = this.liveContents;
    if (!contents) return;
    if (locked) contents.on('before-input-event', this.blockInput);
    else contents.removeListener('before-input-event', this.blockInput);
  }

  /** click，按编号定位元素点一下，点完看主框架有没有跳转 */
  async click(
    ref: string,
    deadline: number
  ): Promise<ActionOutcome<ClickOutcome>> {
    return this.act(
      { method: 'click', ref, deadline, watchNavigation: true },
      async (locator, target) => {
        await locator.click({ timeout: within(READY_WAIT_MS, deadline) });
        return { ref, role: target.role, name: target.name };
      }
    );
  }

  /** type，先清空再逐字符输入，读回输入框里的实际值，带 submit 时最后按回车 */
  async type(
    ref: string,
    text: string,
    submit: boolean,
    deadline: number
  ): Promise<ActionOutcome<TypeOutcome>> {
    return this.act(
      { method: 'type', ref, deadline, watchNavigation: submit },
      async (locator, target) => {
        const options = { timeout: within(READY_WAIT_MS, deadline) };
        await locator.fill('', options);
        await locator.pressSequentially(text, options);
        const actual = await locator.inputValue(options);
        if (submit) await locator.press('Enter', options);
        return {
          ref,
          role: target.role,
          name: target.name,
          expected: text,
          actual,
          submitted: submit,
        };
      }
    );
  }

  /** wait，等一段文字或某个编号的元素出现，最多十秒，超时是正常返回 */
  async wait(
    target: WaitTarget,
    deadline: number
  ): Promise<ActionOutcome<WaitOutcome>> {
    const started = Date.now();
    return this.act(
      { method: 'wait', ...target, deadline, watchNavigation: false },
      async (locator) => {
        let appeared = true;
        try {
          await locator.waitFor({
            state: 'visible',
            timeout: within(READY_WAIT_MS, deadline),
          });
        } catch (error) {
          if (!(error instanceof playwrightErrors.TimeoutError)) throw error;
          appeared = false;
        }
        return { appeared, waitedMs: Date.now() - started };
      }
    );
  }

  /** scroll，把页面向上或向下滚一段 */
  async scroll(
    direction: 'up' | 'down',
    pixels: number,
    deadline: number
  ): Promise<ActionOutcome<ScrollOutcome>> {
    const delta = direction === 'up' ? -pixels : pixels;
    return this.observe(() =>
      this.acrossNavigation(deadline, async () => {
        await this.requirePage().evaluate(scrollInPage, delta);
        return { direction, pixels };
      })
    );
  }

  /**
   * agent 标签现在忙不忙，给淘汰用。
   * 主框架还在加载、正在出声或在播放都算忙，闲着返回 null。
   * 正在被在途操作使用由引擎判断，下载一触发就被取消，不会停在下载中。
   */
  async busy(): Promise<TabBusy | null> {
    const contents = this.liveContents;
    if (!contents) return null;
    if (contents.isLoadingMainFrame()) return 'loading';
    if (contents.isCurrentlyAudible()) return 'playing';
    if (!this.page) return null;
    try {
      const playing = await withTimeout(
        this.page.evaluate(playingCountInPage),
        PROBE_WAIT_MS,
        new Error('probe timed out')
      );
      return playing > 0 ? 'playing' : null;
    } catch {
      // 页面在跳转或者已经没了，读不到就当没在播放
      return null;
    }
  }

  /** 关闭标签，先从容器里摘掉视图并收掉 Playwright 连接，再销毁视图。网页内容已经被销毁时只剩前面的收尾 */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.page = null;
    this.transport?.close();
    this.session.off('will-download', this.onWillDownload);
    this.setLocked(false);
    this.container?.removeChildView(this.view);
    this.container = null;
    if (!this.contents.isDestroyed()) this.contents.close();
    log.info(`[browser] tab closed, webContentsId=${this.webContentsId}`);
  }

  /** 挂上生命周期事件，它们只在标签的一生里有效 */
  private listen(): void {
    const contents = this.contents;
    // 网页请求弹出新标签时一律拒绝，由引擎替它开一个进账本的标签
    contents.setWindowOpenHandler(({ url }) => {
      if (url) this.hooks.onPopup(this, url);
      return { action: 'deny' };
    });
    contents.on('render-process-gone', (_event, details) => {
      this.crashed = true;
      log.warn(
        `[browser] renderer gone, webContentsId=${this.webContentsId}, reason=${details.reason} exitCode=${details.exitCode}`
      );
      this.hooks.onGone(this, 'crashed');
    });
    // 网页内容在引擎之外被销毁时引擎也要知道。引擎自己关闭标签时 close() 先置位，这里的销毁是它引起的，不再通知
    contents.on('destroyed', () => {
      if (!this.closed) this.hooks.onGone(this, 'destroyed');
    });
    // 标题、加载与历史变了，界面上的标签跟着变，交给引擎重新推一份状态
    const touch = (): void => this.hooks.onState(this);
    contents.on('page-title-updated', touch);
    contents.on('did-start-loading', touch);
    contents.on('did-stop-loading', touch);
    contents.on('page-favicon-updated', (_event, favicons) => {
      this.faviconUrl = favicons[0] ?? null;
      touch();
    });
    contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      // 同文档内的路由切换同样改网址，子框架的不算
      if (isMainFrame) touch();
    });
    // 主框架跨文档跳转后 Playwright 的编号从头数起，跳转前的编号一律失效，图标也等新页面重新给。did-navigate 只在主框架跳转时发出
    contents.on('did-navigate', () => {
      this.refs.clear();
      this.faviconUrl = null;
      this.lastActivityAt = Date.now();
      touch();
    });
    // 被另一次跳转打断的加载不算失败。连接被拒这类失败走 did-fail-provisional-load，提交之后的失败走 did-fail-load
    const markFailed = (errorCode: number, isMainFrame: boolean): void => {
      if (isMainFrame && errorCode !== ERR_ABORTED) this.loadFailed = true;
    };
    // 两个事件的信息都按位置给，事件对象上只有 preventDefault
    contents.on(
      'did-fail-load',
      (_event, errorCode, _description, _url, isMainFrame) =>
        markFailed(errorCode, isMainFrame)
    );
    contents.on(
      'did-fail-provisional-load',
      (_event, errorCode, _description, _url, isMainFrame) =>
        markFailed(errorCode, isMainFrame)
    );
    // 用户标签的下载保持 Electron 的默认行为，不挂这条
    if (this.owner === 'agent') {
      this.session.on('will-download', this.onWillDownload);
    }
  }

  /**
   * agent 标签触发的下载直接取消。
   * 下载这一版不开放，也不能让无人值守的运行弹出保存框。
   */
  private onWillDownload = (
    event: Event,
    _item: DownloadItem,
    webContents: WebContents
  ): void => {
    if (webContents !== this.contents) return;
    event.preventDefault();
    log.info(`[browser] download cancelled, webContentsId=${webContents.id}`);
  };

  /** 拦在页面前面的键盘事件，锁住期间一律取消 */
  private readonly blockInput = (event: Event): void => event.preventDefault();

  /** 截取页面当前这一帧，隐藏窗口里也照常截 */
  private capture(): Promise<NativeImage> {
    return this.contents.capturePage(undefined, {
      stayHidden: true,
      stayAwake: true,
    });
  }

  /** 建 Playwright 连接。noDefaults 让 Playwright 不去模拟浅色配色，页面配色跟随应用主题 */
  private async connect(): Promise<void> {
    const transport = new DebuggerTransport(this.contents);
    this.transport = transport;
    transport.attach();
    const browser = await chromium.connectOverCDP(transport, {
      noDefaults: true,
      timeout: READY_WAIT_MS,
    });
    const pages = browser.contexts().flatMap((context) => context.pages());
    if (pages.length !== 1) {
      throw new Error(
        `expected one page after connecting, got ${pages.length}`
      );
    }
    this.page = pages[0]!;
    // 初始化脚本要赶在离开 about:blank 之前装好，之后每个新文档都会先跑它
    await this.page.addInitScript(initInPage);
    log.info(
      `[browser] playwright connected, webContentsId=${this.webContentsId}`
    );
  }

  /**
   * 交互动作共用的壳：核对编号，定位目标，执行，收齐现场变化。
   * 编号不在最近一次快照的表里直接按 stale_ref 拒绝，不等十秒。
   * 失败收成带码的错误并落一条日志，原始错误整条带上。
   * @param plan - 目标、截止时刻与要不要盯住跳转
   * @param run - 动作本体，拿到定位器与目标所在行的角色名字
   */
  private async act<Result>(
    plan: {
      method: string;
      ref?: string;
      text?: string;
      deadline: number;
      watchNavigation: boolean;
    },
    run: (
      locator: Locator,
      target: { role: string; name: string }
    ) => Promise<Result>
  ): Promise<ActionOutcome<Result>> {
    const started = Date.now();
    const line = plan.ref === undefined ? undefined : this.lineOf(plan.ref);
    const page = this.requirePage();
    const locator =
      plan.ref === undefined
        ? page.getByText(plan.text ?? '').first()
        : page.getByRef(plan.ref);
    try {
      const outcome = await this.observe(
        () =>
          this.acrossNavigation(plan.deadline, () =>
            run(locator, line ? parseRefLine(line) : { role: '', name: '' })
          ),
        plan.watchNavigation
      );
      log.info(`[browser] ${plan.method} done`, {
        webContentsId: this.webContentsId,
        ref: plan.ref,
        line,
        ms: Date.now() - started,
      });
      return outcome;
    } catch (error) {
      const failure = toActionError(error, {
        target: line,
        closed: this.isDead,
      });
      log.warn(`[browser] ${plan.method} failed with ${failure.code}`, {
        webContentsId: this.webContentsId,
        ref: plan.ref,
        line,
        ms: Date.now() - started,
        error,
      });
      throw failure;
    }
  }

  /** 编号所在的那一行，编号不在最近一次快照的表里时按 stale_ref 拒绝 */
  private lineOf(ref: string): string {
    if (!this.refs.has(ref)) {
      throw new BrowserError(
        'stale_ref',
        `ref ${ref} is not in the last snapshot, take a new snapshot`
      );
    }
    return this.refs.lineOf(ref)!;
  }

  /**
   * 做一个动作并收齐它引发的现场变化。
   * 盯住跳转时动作结束后最多等五百毫秒看主框架有没有走到别的网址。
   * 最后读出这一步的提示框记录并清空。
   */
  private async observe<Result>(
    action: () => Promise<Result>,
    watchNavigation = false
  ): Promise<ActionOutcome<Result>> {
    const urlBefore = this.requireContents().getURL();
    this.loadFailed = false;
    const result = await action();
    return {
      result,
      changes: {
        navigated: await this.navigatedSince(urlBefore, watchNavigation),
        dialogs: await this.takeDialogs(),
        failedLoad: this.loadFailed,
      },
    };
  }

  /**
   * 看主框架有没有走到别的网址。盯住时最多等五百毫秒，先到的说了算，离开时把监听摘掉。
   * 以 Electron 自己的导航事件为准，Playwright 记着的网址要等它处理完调试消息才更新，会慢一拍。
   */
  private async navigatedSince(
    urlBefore: string,
    watch: boolean
  ): Promise<boolean> {
    const contents = this.requireContents();
    if (contents.getURL() !== urlBefore) return true;
    if (!watch) return false;
    let settled = (): void => undefined;
    const navigated = new Promise<boolean>((resolve) => {
      settled = (): void => resolve(true);
    });
    // did-navigate 只在主框架跨文档跳转时发出，同文档内的路由切换走 did-navigate-in-page，它要自己认主框架
    const onNavigate = (): void => settled();
    const onInPage = (
      _event: unknown,
      _url: string,
      isMainFrame: boolean
    ): void => {
      if (isMainFrame) settled();
    };
    contents.once('did-navigate', onNavigate);
    contents.once('did-navigate-in-page', onInPage);
    const happened = await Promise.race([
      navigated,
      sleep(NAVIGATION_WATCH_MS).then(() => false),
    ]);
    contents.removeListener('did-navigate', onNavigate);
    contents.removeListener('did-navigate-in-page', onInPage);
    return happened;
  }

  /** 读出这一步的提示框记录并清空，页面正在跳转读不到时当作没有 */
  private async takeDialogs(): Promise<DialogRecord[]> {
    try {
      return (await this.page?.evaluate(takeDialogsInPage)) ?? [];
    } catch {
      return [];
    }
  }

  /**
   * 执行一个页内操作，整个操作受截止时刻约束。
   * 页面正在跳转时脚本上下文会被销毁，等加载完成后重试一次，仍失败才交给调用方。
   */
  private async acrossNavigation<Result>(
    deadline: number,
    work: () => Promise<Result>
  ): Promise<Result> {
    const attempt = (): Promise<Result> => untilDeadline(work(), deadline);
    try {
      return await attempt();
    } catch (error) {
      if (!isContextDestroyed(error)) throw error;
      await this.settle(this.requirePage(), deadline);
      return attempt();
    }
  }

  /** 主框架还在加载时先等它加载完，等不到也不当作失败 */
  private async settle(page: Page, deadline: number): Promise<void> {
    try {
      await page.waitForLoadState('load', {
        timeout: within(READY_WAIT_MS, deadline),
      });
    } catch (error) {
      if (!(error instanceof playwrightErrors.TimeoutError)) throw error;
    }
  }

  private navigateOutcome(before: string, loaded: boolean): NavigateOutcome {
    const url = this.requirePage().url();
    return {
      url,
      title: this.title,
      loaded,
      canGoBack: this.liveContents?.navigationHistory.canGoBack() ?? false,
      urlChanged: before !== url,
    };
  }

  /** 动作要用的网页内容，标签已死时按 tab_closed 拒绝 */
  private requireContents(): WebContents {
    const contents = this.liveContents;
    if (!contents) {
      throw new BrowserError('tab_closed', 'tab is closed');
    }
    return contents;
  }

  private requirePage(): Page {
    if (!this.page || !this.liveContents) {
      throw new BrowserError(
        'tab_closed',
        'tab has no page, it is closed or failed to connect'
      );
    }
    return this.page;
  }
}
