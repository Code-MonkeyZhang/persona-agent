// @vitest-environment jsdom
/**
 * @fileoverview 浏览器页状态镜像与遮盖协调的 store 层测试。
 * 钉住主进程推来的状态整份落地，动作各走对应的 IPC，挂载时先订阅后查询，
 * 遮盖来源数跨过零时发出对应的通知，定帧回话推进遮盖，浏览器页不在屏幕上时不通知，
 * 所连的主机在本机与别的主机之间切换时重新判定并记一条日志。
 */
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserUiState } from '@shared/browser';
import type { WindowAPI } from '@shared/api';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

import {
  activeBrowserTab,
  useBrowserOcclusion,
  useBrowserStore,
  useBrowserSync,
} from '@/stores/browserStore';
import { useConnectionStore } from '@/stores/connectionStore';
import { useViewStore } from '@/stores/viewStore';
import { logger } from '@/lib/logger';

const EMPTY: BrowserUiState = {
  tabs: [],
  activeTabId: null,
  agentBusy: false,
  agentCurrentTabId: null,
  lockedTabId: null,
};

const STATE: BrowserUiState = {
  tabs: [
    {
      id: '1',
      owner: 'user',
      title: 'Example',
      url: 'https://example.com',
      faviconUrl: null,
      loading: false,
      canGoBack: true,
      canGoForward: false,
    },
    {
      id: '2',
      owner: 'agent',
      title: 'Agent Page',
      url: 'https://example.org',
      faviconUrl: 'https://example.org/favicon.ico',
      loading: true,
      canGoBack: false,
      canGoForward: false,
    },
  ],
  activeTabId: '2',
  agentBusy: true,
  agentCurrentTabId: '2',
  lockedTabId: '2',
};

/** 主进程两次推送的回调，订阅时抓到 */
let pushState: ((state: BrowserUiState) => void) | undefined;
let pushStill: ((dataUrl: string | null) => void) | undefined;
/** 订阅与查询的先后顺序 */
const order: string[] = [];
let unsubscribed = 0;

const api = {
  log: vi.fn(),
  browser: {
    getState: vi.fn(async () => {
      order.push('getState');
      return EMPTY;
    }),
    onChanged: vi.fn((callback: (state: BrowserUiState) => void) => {
      order.push('onChanged');
      pushState = callback;
      return () => {
        unsubscribed += 1;
      };
    }),
    onPlaceholder: vi.fn((callback: (dataUrl: string | null) => void) => {
      order.push('onPlaceholder');
      pushStill = callback;
      return () => {
        unsubscribed += 1;
      };
    }),
    setViewport: vi.fn(),
    setOccluded: vi.fn(),
    createTab: vi.fn(async () => undefined),
    closeTab: vi.fn(async () => undefined),
    activateTab: vi.fn(async () => undefined),
    navigate: vi.fn(async () => undefined),
    travel: vi.fn(async () => undefined),
  },
} as unknown as WindowAPI;

/** 把浏览器页摆到屏幕上，面板展开并停在浏览器页 */
function showBrowserPage(): void {
  useViewStore.setState({
    phonePanelCollapsed: false,
    phonePanelPage: 'browser',
  });
}

/** 把当前连接指到一台主机，与本机是不是同一台决定连着的是本机还是别的主机 */
function connectTo(hostId: string): void {
  useConnectionStore.setState({
    snapshot: {
      current: { hostId, address: null, status: 'connected' },
      local: { hostId: 'local', address: null, status: 'connected' },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  unsubscribed = 0;
  pushState = undefined;
  pushStill = undefined;
  window.api = api;
  connectTo('local');
  showBrowserPage();
  useBrowserStore.setState({
    ...EMPTY,
    occluders: 0,
    cover: 'idle',
    placeholder: null,
  });
});

afterEach(() => {
  cleanup();
});

describe('状态镜像', () => {
  it('主进程推来的整份状态原样落地', () => {
    useBrowserStore.getState().apply(STATE);

    expect(useBrowserStore.getState()).toMatchObject(STATE);
  });

  it('取正在看的标签，一个标签都没有时为 null', () => {
    expect(activeBrowserTab({ tabs: STATE.tabs, activeTabId: '1' })).toBe(
      STATE.tabs[0]
    );
    expect(
      activeBrowserTab({ tabs: STATE.tabs, activeTabId: null })
    ).toBeNull();
    expect(
      activeBrowserTab({ tabs: STATE.tabs, activeTabId: 'gone' })
    ).toBeNull();
  });
});

describe('动作直接调 IPC', () => {
  it('新建标签不带参数', () => {
    useBrowserStore.getState().createTab();
    expect(api.browser.createTab).toHaveBeenCalledOnce();
  });

  it('关闭与切换带上标签编号', () => {
    useBrowserStore.getState().closeTab('2');
    useBrowserStore.getState().activateTab('1');

    expect(api.browser.closeTab).toHaveBeenCalledWith('2');
    expect(api.browser.activateTab).toHaveBeenCalledWith('1');
  });

  it('地址栏提交把输入原样交给主进程，导航按钮带上动作', () => {
    useBrowserStore.getState().navigate(' example.com ');
    useBrowserStore.getState().travel('1', 'back');

    expect(api.browser.navigate).toHaveBeenCalledWith(' example.com ');
    expect(api.browser.travel).toHaveBeenCalledWith('1', 'back');
  });
});

describe('挂载时同步', () => {
  it('先订阅变化与定帧再查询快照，推来的状态落地，卸载后退订', () => {
    const Probe = () => {
      useBrowserSync();
      return null;
    };
    const view = render(createElement(Probe));

    expect(order).toEqual(['onChanged', 'onPlaceholder', 'getState']);
    pushState?.(STATE);
    expect(useBrowserStore.getState().tabs).toEqual(STATE.tabs);

    view.unmount();
    expect(unsubscribed).toBe(2);
  });

  it('整窗图层与对话框挂载时报一次遮盖，卸载时解除', () => {
    const Layer = () => {
      useBrowserOcclusion();
      return null;
    };
    const view = render(createElement(Layer));
    expect(useBrowserStore.getState().occluders).toBe(1);

    view.unmount();
    expect(useBrowserStore.getState().occluders).toBe(0);
  });
});

describe('遮盖协调', () => {
  let stop: () => void;

  beforeEach(() => {
    // 浏览器页在不在屏幕上随 viewStore 变，遮盖靠 sync 时挂上的订阅重新判定
    stop = useBrowserStore.getState().sync();
  });

  afterEach(() => stop());

  it('来源数从零变正时报遮盖，多出来的来源不重复报', () => {
    useBrowserStore.getState().addOccluder();
    useBrowserStore.getState().addOccluder();

    expect(api.browser.setOccluded).toHaveBeenCalledTimes(1);
    expect(api.browser.setOccluded).toHaveBeenCalledWith(true);
    expect(useBrowserStore.getState().cover).toBe('covering');
  });

  it('定帧回话之前一直在等，回话之后定帧落地并算遮盖办妥', () => {
    useBrowserStore.getState().addOccluder();
    expect(useBrowserStore.getState()).toMatchObject({
      cover: 'covering',
      placeholder: null,
    });

    pushStill?.('data:image/jpeg;base64,abc');

    expect(useBrowserStore.getState()).toMatchObject({
      cover: 'covered',
      placeholder: 'data:image/jpeg;base64,abc',
    });
  });

  it('来源数回到零时通知解除，定帧清掉', () => {
    useBrowserStore.getState().addOccluder();
    useBrowserStore.getState().addOccluder();
    pushStill?.('data:image/jpeg;base64,abc');

    useBrowserStore.getState().removeOccluder();
    expect(useBrowserStore.getState().cover).toBe('covered');

    useBrowserStore.getState().removeOccluder();
    expect(api.browser.setOccluded).toHaveBeenLastCalledWith(false);
    expect(useBrowserStore.getState()).toMatchObject({
      cover: 'idle',
      placeholder: null,
    });
  });

  it('回话到时已经不想遮了，定帧不收', () => {
    useBrowserStore.getState().addOccluder();
    useBrowserStore.getState().removeOccluder();

    pushStill?.('data:image/jpeg;base64,abc');

    expect(useBrowserStore.getState()).toMatchObject({
      cover: 'idle',
      placeholder: null,
    });
  });

  it('浏览器页不在屏幕上时不报遮盖，回到屏幕上时补报', () => {
    useViewStore.getState().setPhonePanelCollapsed(true);
    useBrowserStore.getState().addOccluder();
    expect(api.browser.setOccluded).not.toHaveBeenCalled();

    useViewStore.getState().selectPhonePanelPage('browser');

    expect(api.browser.setOccluded).toHaveBeenCalledWith(true);
    expect(useBrowserStore.getState().cover).toBe('covering');
  });

  it('遮着的时候面板收起，浏览器页离开屏幕，按解除处理', () => {
    useBrowserStore.getState().addOccluder();

    useViewStore.getState().selectPhonePanelPage('browser');

    expect(api.browser.setOccluded).toHaveBeenLastCalledWith(false);
    expect(useBrowserStore.getState().cover).toBe('idle');
  });

  it('连着别的主机时浏览器页不在屏幕上，有遮盖来源也不报', () => {
    connectTo('remote');

    useBrowserStore.getState().addOccluder();

    expect(api.browser.setOccluded).not.toHaveBeenCalled();
    expect(useBrowserStore.getState().cover).toBe('idle');
  });

  it('遮着的时候切到别的主机按解除处理并记日志，切回本机补报', () => {
    useBrowserStore.getState().addOccluder();

    connectTo('remote');

    expect(api.browser.setOccluded).toHaveBeenLastCalledWith(false);
    expect(useBrowserStore.getState().cover).toBe('idle');
    expect(logger.info).toHaveBeenCalledWith(
      '[BrowserStore] host switched to remote, browser page off screen'
    );

    connectTo('local');

    expect(api.browser.setOccluded).toHaveBeenLastCalledWith(true);
    expect(useBrowserStore.getState().cover).toBe('covering');
    expect(logger.info).toHaveBeenCalledWith(
      '[BrowserStore] host switched to local, browser page on screen'
    );
  });

  it('没有主进程可问时不进入等待，图层照常显示', () => {
    window.api = undefined;

    useBrowserStore.getState().addOccluder();

    expect(useBrowserStore.getState()).toMatchObject({
      occluders: 1,
      cover: 'idle',
    });
    window.api = api;
  });
});
