/**
 * @fileoverview 浏览器引擎对标签没了的处理，标签用替身，假的宿主窗口，没有主窗口。
 * 覆盖：标签在引擎之外被销毁后移出账本并关闭，之后的请求照常得到应答；
 * 标签已死但还在账上时动作按 tab_closed 应答，失败应答带着标签回执正常交回。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, WebContentsView } from 'electron';
import { BrowserEngine } from '../src/main/browser/engine';
import type { BrowserTab, TabHooks } from '../src/main/browser/tab';

const open = vi.hoisted(() => vi.fn());

vi.mock('../src/main/browser/tab', () => ({ BrowserTab: { open } }));

vi.mock('electron', () => ({
  app: {
    userAgentFallback:
      'Mozilla/5.0 (Macintosh) persona-agent/1.0.0 Chrome/142.0.0.0 Electron/42.4.1',
    getName: () => 'persona-agent',
  },
  session: { fromPartition: () => ({ setUserAgent: vi.fn() }) },
}));

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const hostWindow = {
  contentView: {
    addChildView: vi.fn(),
    removeChildView: vi.fn(),
    getBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
  },
  isDestroyed: () => false,
  destroy: vi.fn(),
};

/** 标签的替身，引擎会碰到的成员都在，动作一律成功 */
function fakeTab() {
  const tab = {
    webContentsId: 7,
    lastActivityAt: Date.now(),
    isDead: false,
    get title(): string {
      return tab.isDead ? '' : '标题';
    },
    info: () => ({
      title: '标题',
      url: 'https://a/',
      faviconUrl: null,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    }),
    attachTo: vi.fn(),
    detach: vi.fn(),
    setBounds: vi.fn(),
    setLocked: vi.fn(),
    focus: vi.fn(),
    busy: async () => null,
    load: vi.fn(),
    travel: vi.fn(),
    still: async () => null,
    close: vi.fn(),
    navigate: async () => ({
      url: 'https://a/',
      title: '标题',
      loaded: true,
      canGoBack: false,
      urlChanged: true,
    }),
    snapshot: vi.fn(async () => ({
      snapshot: '',
      url: 'https://a/',
      title: '标题',
      truncated: false,
      refs: {},
    })),
  };
  tab.close.mockImplementation(() => {
    tab.isDead = true;
  });
  return tab;
}

type FakeTab = ReturnType<typeof fakeTab>;

const soon = (): number => Date.now() + 10_000;

let engine: BrowserEngine;
let tabs: FakeTab[];
let tabHooks: TabHooks;

beforeEach(() => {
  vi.clearAllMocks();
  tabs = [];
  open.mockReset();
  open.mockImplementation(async (_session: unknown, hooks: TabHooks) => {
    tabHooks = hooks;
    const tab = fakeTab();
    tabs.push(tab);
    return tab;
  });
  engine = new BrowserEngine({
    createHostWindow: () => hostWindow as unknown as BrowserWindow,
    getMainWindow: () => null,
    createOverlayView: (): WebContentsView => {
      throw new Error('the test has no main window to cover');
    },
  });
});

afterEach(() => {
  engine.dispose();
});

describe('BrowserEngine 对标签没了的处理', () => {
  it('标签在引擎之外被销毁后移出账本并关闭，之后的请求照常得到应答', async () => {
    const navigate = await engine.handle(
      'navigate',
      { sessionId: 's', url: 'https://a/' },
      soon()
    );
    expect(navigate.ok).toBe(true);
    expect(engine.uiState().tabs).toHaveLength(1);

    tabHooks.onGone(tabs[0] as unknown as BrowserTab, 'destroyed');

    expect(tabs[0].close).toHaveBeenCalledOnce();
    expect(engine.uiState().tabs).toEqual([]);
    expect(engine.uiState().lockedTabId).toBeNull();

    const snapshot = await engine.handle(
      'snapshot',
      { sessionId: 's' },
      soon()
    );
    expect(snapshot.ok).toBe(true);
    expect(tabs).toHaveLength(2);
  });

  it('标签已死但还在账上时动作按 tab_closed 应答，回执里标题为空', async () => {
    await engine.handle(
      'navigate',
      { sessionId: 's', url: 'https://a/' },
      soon()
    );
    const tab = tabs[0]!;
    tab.isDead = true;
    tab.snapshot.mockImplementation(async () => {
      throw new Error('Target page, context or browser has been closed');
    });

    const snapshot = await engine.handle(
      'snapshot',
      { sessionId: 's' },
      soon()
    );

    expect(snapshot).toMatchObject({
      ok: false,
      error: { code: 'tab_closed' },
    });
    expect(snapshot).toMatchObject({
      result: { tabs: { list: [{ id: 't1', title: '' }] } },
    });
  });
});
