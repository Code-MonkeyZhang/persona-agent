/**
 * @fileoverview 标签生命周期的测试，真的 BrowserTab 配假的 Electron 与假的 Playwright 连接。
 * 覆盖：网页内容在引擎之外被销毁后标签通知引擎、只读的读取得到空值、动作按 tab_closed 拒绝，
 * 引擎随后关闭它不抛错也不重复通知；引擎自己关闭与渲染进程崩溃两条路；
 * agent 标签装上的初始化脚本拦下 window.close，提示框照旧记下。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { EventEmitter } from 'node:events';
import type { Session } from 'electron';
import { chromium } from 'playwright-core';
import { BrowserTab } from '../src/main/browser/tab';
import type { TabHooks } from '../src/main/browser/tab';

/** 引擎建出来的视图，按建出的先后排，测试从这里拿网页内容 */
const views = vi.hoisted(() => [] as Array<{ webContents?: unknown }>);

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');

  /** 假的调试通道，事件由测试发出去 */
  class FakeDebugger extends EventEmitter {
    readonly attach = vi.fn();
    readonly detach = vi.fn();
    isAttached = (): boolean => true;
    readonly sendCommand = vi.fn(async () => ({}));
  }

  /**
   * 假的网页内容。destroy 按 Electron 的做法把视图上的属性置成 undefined 再发出 destroyed，
   * 引擎之外销毁与引擎自己关闭在测试里都走它。
   */
  class FakeContents extends EventEmitter {
    readonly id = 7;
    private gone = false;
    readonly debugger = new FakeDebugger();
    readonly navigationHistory = {
      canGoBack: () => true,
      canGoForward: () => false,
    };
    readonly close = vi.fn(() => this.destroy());
    readonly focus = vi.fn();
    readonly loadURL = vi.fn(async () => undefined);
    readonly setWindowOpenHandler = vi.fn();

    constructor(private readonly view: { webContents?: FakeContents }) {
      super();
    }

    isDestroyed = (): boolean => this.gone;
    getTitle = (): string => '标题';
    getURL = (): string => 'https://a/';
    isLoading = (): boolean => false;
    isLoadingMainFrame = (): boolean => false;
    isCurrentlyAudible = (): boolean => false;

    destroy(): void {
      this.gone = true;
      this.view.webContents = undefined;
      this.emit('destroyed');
    }
  }

  /** 假的视图 */
  class FakeView {
    webContents: FakeContents | undefined = new FakeContents(this);
    readonly setBounds = vi.fn();

    constructor() {
      views.push(this);
    }
  }

  return { WebContentsView: FakeView };
});

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const page = vi.hoisted(() => ({
  addInitScript: vi.fn(async (_script: () => void) => undefined),
}));

vi.mock('playwright-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('playwright-core')>()),
  chromium: {
    connectOverCDP: vi.fn(async () => ({
      contexts: () => [{ pages: () => [page] }],
    })),
  },
}));

/** 测试会用到的那部分假网页内容 */
type FakeContents = EventEmitter & { close: Mock; destroy: () => void };

/** 标签已死时界面状态里的那一项 */
const DEAD_INFO = {
  title: '',
  url: '',
  faviconUrl: null,
  loading: false,
  canGoBack: false,
  canGoForward: false,
};

const session = { on: vi.fn(), off: vi.fn() } as unknown as Session;

function hooks(): TabHooks {
  return { onPopup: vi.fn(), onGone: vi.fn(), onState: vi.fn() };
}

/** 引擎最近建出来的那份网页内容 */
function lastContents(): FakeContents {
  return views.at(-1)?.webContents as FakeContents;
}

beforeEach(() => {
  vi.clearAllMocks();
  views.length = 0;
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
});

describe('BrowserTab 的生命周期', () => {
  it('建标签时记下网页内容的编号，活着时各项读取正常', async () => {
    const tab = await BrowserTab.open(session, hooks(), 'user');

    expect(tab.webContentsId).toBe(7);
    expect(tab.isDead).toBe(false);
    expect(tab.title).toBe('标题');
    expect(tab.info()).toEqual({
      title: '标题',
      url: 'https://a/',
      faviconUrl: null,
      loading: false,
      canGoBack: true,
      canGoForward: false,
    });
  });

  it('网页内容在引擎之外被销毁时通知引擎，之后只读的读取全部得到空值', async () => {
    const tabHooks = hooks();
    const tab = await BrowserTab.open(session, tabHooks, 'user');
    const contents = lastContents();

    contents.destroy();

    expect(tabHooks.onGone).toHaveBeenCalledOnce();
    expect(tabHooks.onGone).toHaveBeenCalledWith(tab, 'destroyed');
    expect(tab.isDead).toBe(true);
    expect(tab.title).toBe('');
    expect(tab.info()).toEqual(DEAD_INFO);
    expect(tab.webContentsId).toBe(7);
    tab.focus();
    tab.travel('back');
    tab.setLocked(true);
    await expect(tab.busy()).resolves.toBeNull();

    // 引擎随后关掉它，收尾不抛错，也不重复通知
    tab.close();
    tab.close();
    expect(tabHooks.onGone).toHaveBeenCalledOnce();
  });

  it('引擎自己关闭标签时不通知引擎，收尾只做一次', async () => {
    const tabHooks = hooks();
    const tab = await BrowserTab.open(session, tabHooks, 'user');
    const contents = lastContents();

    tab.setLocked(true);
    tab.close();
    tab.close();

    expect(contents.close).toHaveBeenCalledOnce();
    expect(tabHooks.onGone).not.toHaveBeenCalled();
    expect(tab.isDead).toBe(true);
  });

  it('渲染进程崩溃时通知引擎，之后标签按已死处理', async () => {
    const tabHooks = hooks();
    const tab = await BrowserTab.open(session, tabHooks, 'user');

    lastContents().emit(
      'render-process-gone',
      {},
      { reason: 'crashed', exitCode: 1 }
    );

    expect(tabHooks.onGone).toHaveBeenCalledWith(tab, 'crashed');
    expect(tab.isDead).toBe(true);
    expect(tab.title).toBe('');
  });

  it('标签已死时动作用到的网页内容按 tab_closed 拒绝', async () => {
    const tab = await BrowserTab.open(session, hooks(), 'user');
    lastContents().destroy();

    await expect(tab.screenshot(Date.now() + 1_000)).rejects.toMatchObject({
      code: 'tab_closed',
    });
  });
});

describe('agent 标签的初始化脚本', () => {
  it('把 window.close 换成空函数，提示框照旧记下', async () => {
    await BrowserTab.open(session, hooks(), 'agent');

    expect(chromium.connectOverCDP).toHaveBeenCalledOnce();
    const script = page.addInitScript.mock.calls[0]?.[0];
    const window: Record<string, unknown> = {
      document: { addEventListener: vi.fn() },
    };
    Object.defineProperty(globalThis, 'window', {
      value: window,
      configurable: true,
    });
    script!();
    const state = window['__personaBrowser'] as { dialogs: unknown[] };

    (window.alert as (message?: unknown) => unknown)('你好');
    expect(state.dialogs).toEqual([{ type: 'alert', message: '你好' }]);
    expect(() => (window.close as () => void)()).not.toThrow();
  });
});
