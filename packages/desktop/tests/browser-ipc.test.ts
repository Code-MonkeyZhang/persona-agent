/**
 * @fileoverview 浏览器页 IPC 的直测，假 ipcMain、假引擎与假主窗口，
 *   覆盖渲染层的动作转给引擎、两条上报的载荷校验、状态与定帧推给主窗口。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const handlers = vi.hoisted(
  () => new Map<string, (...args: unknown[]) => unknown>()
);

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    },
    on: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener);
    },
  },
}));

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { registerBrowserIpc } from '../src/main/browser/browser-ipc';
import type { BrowserEngine } from '../src/main/browser/engine';
import { IPC } from '@shared/channels';
import type { BrowserUiState } from '@shared/browser';

const EMPTY: BrowserUiState = {
  tabs: [],
  activeTabId: null,
  agentBusy: false,
  agentCurrentTabId: null,
  lockedTabId: null,
};

/** 假引擎，只带探针与两处订阅 */
function makeEngine() {
  const stateListeners: Array<(state: BrowserUiState) => void> = [];
  const placeholderListeners: Array<(dataUrl: string | null) => void> = [];
  return {
    uiState: vi.fn(() => EMPTY),
    createUserTab: vi.fn(async () => undefined),
    closeTab: vi.fn(),
    activateTab: vi.fn(),
    navigate: vi.fn(async (_input: string) => undefined),
    travel: vi.fn(),
    setViewport: vi.fn(),
    setOccluded: vi.fn(),
    onStateChange: vi.fn((listener: (state: BrowserUiState) => void) => {
      stateListeners.push(listener);
      return () => undefined;
    }),
    onPlaceholder: vi.fn((listener: (dataUrl: string | null) => void) => {
      placeholderListeners.push(listener);
      return () => undefined;
    }),
    stateListeners,
    placeholderListeners,
  };
}

let engine: ReturnType<typeof makeEngine>;
let window: {
  isDestroyed: () => boolean;
  webContents: { send: ReturnType<typeof vi.fn> };
};

beforeEach(() => {
  handlers.clear();
  engine = makeEngine();
  window = { isDestroyed: () => false, webContents: { send: vi.fn() } };
  registerBrowserIpc(engine as unknown as BrowserEngine, () => window as never);
});

describe('渲染层的动作转给引擎', () => {
  it('取状态与新建标签不带参数', async () => {
    expect(handlers.get(IPC.BROWSER_GET_STATE)!()).toBe(EMPTY);
    await handlers.get(IPC.BROWSER_CREATE_TAB)!();
    expect(engine.createUserTab).toHaveBeenCalledOnce();
  });

  it('关闭与切换只收字符串编号', () => {
    handlers.get(IPC.BROWSER_CLOSE_TAB)!(undefined, '7');
    handlers.get(IPC.BROWSER_CLOSE_TAB)!(undefined, 7);
    handlers.get(IPC.BROWSER_ACTIVATE_TAB)!(undefined, '7');
    handlers.get(IPC.BROWSER_ACTIVATE_TAB)!(undefined, undefined);

    expect(engine.closeTab).toHaveBeenCalledWith('7');
    expect(engine.activateTab).toHaveBeenCalledWith('7');
  });

  it('地址栏提交把输入原样交给引擎，等它落定', async () => {
    await handlers.get(IPC.BROWSER_NAVIGATE)!(undefined, ' example.com ');
    await handlers.get(IPC.BROWSER_NAVIGATE)!(undefined, 42);

    expect(engine.navigate).toHaveBeenCalledTimes(1);
    expect(engine.navigate).toHaveBeenCalledWith(' example.com ');
  });

  it('导航按钮只认三个动作', () => {
    handlers.get(IPC.BROWSER_TRAVEL)!(undefined, '7', 'back');
    handlers.get(IPC.BROWSER_TRAVEL)!(undefined, '7', 'home');
    handlers.get(IPC.BROWSER_TRAVEL)!(undefined, 7, 'reload');

    expect(engine.travel).toHaveBeenCalledTimes(1);
    expect(engine.travel).toHaveBeenCalledWith('7', 'back');
  });
});

describe('两条上报的载荷校验', () => {
  const rect = { x: 10, y: 20, width: 400, height: 300 };

  it('页面区位置形状正确或者为 null 时才交给引擎', () => {
    handlers.get(IPC.BROWSER_SET_VIEWPORT)!(undefined, rect);
    handlers.get(IPC.BROWSER_SET_VIEWPORT)!(undefined, null);
    handlers.get(IPC.BROWSER_SET_VIEWPORT)!(undefined, { x: 10, y: 20 });
    handlers.get(IPC.BROWSER_SET_VIEWPORT)!(undefined, undefined);

    expect(engine.setViewport).toHaveBeenNthCalledWith(1, rect);
    expect(engine.setViewport).toHaveBeenNthCalledWith(2, null);
    expect(engine.setViewport).toHaveBeenCalledTimes(2);
  });

  it('遮盖通知只收布尔值', () => {
    handlers.get(IPC.BROWSER_SET_OCCLUDED)!(undefined, true);
    handlers.get(IPC.BROWSER_SET_OCCLUDED)!(undefined, 'false');

    expect(engine.setOccluded).toHaveBeenCalledTimes(1);
    expect(engine.setOccluded).toHaveBeenCalledWith(true);
  });
});

describe('推给主窗口', () => {
  it('界面状态整份推过去', () => {
    const state: BrowserUiState = { ...EMPTY, agentBusy: true };

    engine.onStateChange.mock.calls[0]![0](state);

    expect(window.webContents.send).toHaveBeenCalledWith(
      IPC.BROWSER_CHANGED,
      state
    );
  });

  it('遮盖期间的定帧推过去，恢复时的 null 也推', () => {
    const push = engine.onPlaceholder.mock.calls[0]![0];

    push('data:image/jpeg;base64,abc');
    push(null);

    expect(window.webContents.send).toHaveBeenNthCalledWith(
      1,
      IPC.BROWSER_PLACEHOLDER,
      'data:image/jpeg;base64,abc'
    );
    expect(window.webContents.send).toHaveBeenNthCalledWith(
      2,
      IPC.BROWSER_PLACEHOLDER,
      null
    );
  });

  it('主窗口真关闭后没有收件人，推送丢弃不抛错', () => {
    window.isDestroyed = () => true;

    expect(() => engine.onPlaceholder.mock.calls[0]![0](null)).not.toThrow();
    expect(window.webContents.send).not.toHaveBeenCalled();
  });
});
