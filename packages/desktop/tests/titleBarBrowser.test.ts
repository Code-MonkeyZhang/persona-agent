// @vitest-environment jsdom
/**
 * @fileoverview 标题栏浏览器入口的渲染测试，真实的 browserStore 与 viewStore 同台，只替换翻译、日志与窗口按钮。
 * 钉住空态是一枚罗盘图标，有标签时是带图标与标题的 chip，agent 忙时带转圈，
 * 点击后先切到 agent 正在操作的标签再换到浏览器页，停在浏览器页时点击只收起面板。
 * 连着别的主机时不出浏览器入口，面板按显示的那一页亮图标。
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserTabInfo } from '@shared/browser';
import type { WindowAPI } from '@shared/api';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

vi.mock('@/components/shell/WindowControls', () => ({
  WindowControls: () => null,
}));

import { TitleBar } from '@/components/shell/TitleBar';
import { useBrowserStore } from '@/stores/browserStore';
import { useConnectionStore } from '@/stores/connectionStore';
import { useViewStore } from '@/stores/viewStore';

const USER: BrowserTabInfo = {
  id: '1',
  owner: 'user',
  title: 'Example',
  url: 'https://example.com',
  faviconUrl: 'https://example.com/favicon.ico',
  loading: false,
  canGoBack: false,
  canGoForward: false,
};
const AGENT: BrowserTabInfo = {
  ...USER,
  id: '2',
  owner: 'agent',
  title: 'Agent Page',
  faviconUrl: null,
};

const api = {
  log: vi.fn(),
  browser: {
    activateTab: vi.fn(async () => undefined),
  },
} as unknown as WindowAPI;

function mount() {
  return render(createElement(TitleBar));
}

/** 标题栏上的浏览器入口，空态与 chip 带同一个标记 */
const chip = (container: HTMLElement) =>
  container.querySelector('[data-browser-chip]') as HTMLButtonElement;

/** 标题栏上的小手机入口 */
const phoneButton = (container: HTMLElement) =>
  container.querySelector(
    '[title="common.togglePhonePanel"]'
  ) as HTMLButtonElement;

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
  window.api = api;
  useConnectionStore.setState({ snapshot: null });
  useViewStore.setState({
    currentView: 'chat',
    landing: { mode: null, status: null, character: null },
    phonePanelCollapsed: true,
    phonePanelPage: 'phone',
    phonePanelCover: false,
  });
  useBrowserStore.setState({
    tabs: [],
    activeTabId: null,
    agentBusy: false,
    agentCurrentTabId: null,
    lockedTabId: null,
    occluders: 0,
    cover: 'idle',
    placeholder: null,
  });
});

afterEach(() => {
  cleanup();
});

describe('TitleBar 的浏览器入口', () => {
  it('没有标签也没有在忙时是一枚罗盘图标，点了展开面板并换到浏览器页', () => {
    const { container } = mount();
    const entry = chip(container);

    expect(entry.textContent).toBe('');
    expect(entry.getAttribute('title')).toBe('rightPanel.browser');

    fireEvent.click(entry);

    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
    expect(api.browser.activateTab).not.toHaveBeenCalled();
  });

  it('有打开的标签时是 chip，带当前标签的图标与标题', () => {
    useBrowserStore.setState({
      tabs: [USER],
      activeTabId: '1',
    });
    const { container } = mount();
    const entry = chip(container);

    expect(entry.textContent).toBe('Example');
    expect(entry.getAttribute('title')).toBe('rightPanel.browser · Example');
    expect(entry.querySelector('img')?.getAttribute('src')).toBe(
      USER.faviconUrl
    );
    expect(container.querySelector('[data-browser-spinner]')).toBeNull();
  });

  it('agent 忙时 chip 带转圈，一个标签都没有时 chip 只写浏览器', () => {
    useBrowserStore.setState({ agentBusy: true });
    const { container } = mount();

    expect(chip(container).textContent).toBe('rightPanel.browser');
    const spinner = container.querySelector('[data-browser-spinner]');
    expect(spinner).not.toBeNull();
    expect(spinner!.getAttribute('aria-label')).toBe('browser.lockedTip');
  });

  it('agent 忙且用户没在看它的标签时，点一下先切到那个标签再换到浏览器页', () => {
    useBrowserStore.setState({
      tabs: [USER, AGENT],
      activeTabId: '1',
      agentBusy: true,
      agentCurrentTabId: '2',
    });
    const { container } = mount();

    fireEvent.click(chip(container));

    expect(api.browser.activateTab).toHaveBeenCalledTimes(1);
    expect(api.browser.activateTab).toHaveBeenCalledWith('2');
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
  });

  it('已经停在浏览器页时点击只切标签，面板不收起', () => {
    useViewStore.setState({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
    useBrowserStore.setState({
      tabs: [USER, AGENT],
      activeTabId: '1',
      agentBusy: true,
      agentCurrentTabId: '2',
    });
    const { container } = mount();

    fireEvent.click(chip(container));

    expect(api.browser.activateTab).toHaveBeenCalledWith('2');
    expect(useViewStore.getState().phonePanelCollapsed).toBe(false);
  });

  it('用户正看着 agent 的标签时点击只换页，不重复切换', () => {
    useBrowserStore.setState({
      tabs: [USER, AGENT],
      activeTabId: '2',
      agentBusy: true,
      agentCurrentTabId: '2',
    });
    const { container } = mount();

    fireEvent.click(chip(container));

    expect(api.browser.activateTab).not.toHaveBeenCalled();
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
  });

  it('停在浏览器页时点击收起面板，停在小手机页时只换页', () => {
    useViewStore.setState({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
    const first = mount();
    fireEvent.click(chip(first.container));
    expect(useViewStore.getState().phonePanelCollapsed).toBe(true);

    fireEvent.click(chip(first.container));
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });

    useViewStore.getState().selectPhonePanelPage('phone');
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelPage: 'phone',
    });
  });

  it('入口图标只在面板展开且停在同一页时才亮', () => {
    const { container } = mount();
    expect(chip(container).className).not.toContain('text-primary');

    act(() => useViewStore.getState().selectPhonePanelPage('browser'));

    expect(chip(container).className).toContain('text-primary');
  });

  it('设置页与启动引导期间不出面板开关', () => {
    useViewStore.setState({ currentView: 'settings' });
    const first = mount();
    expect(first.container.querySelector('[data-browser-chip]')).toBeNull();

    cleanup();
    useViewStore.setState({
      currentView: 'chat',
      landing: { mode: 'first-run', status: null, character: null },
    });
    const second = mount();
    expect(second.container.querySelector('[data-browser-chip]')).toBeNull();
  });
});

describe('TitleBar 连着别的主机', () => {
  it('不出浏览器入口，agent 忙着并且有标签时也不出', () => {
    connectTo('remote');
    useBrowserStore.setState({
      tabs: [USER],
      activeTabId: '1',
      agentBusy: true,
    });
    const { container } = mount();

    expect(container.querySelector('[data-browser-chip]')).toBeNull();
  });

  it('保存的分页是浏览器页时面板显示的是小手机页，图标亮着，点一下收起，保存的分页不动', () => {
    connectTo('remote');
    useViewStore.setState({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
    const { container } = mount();
    expect(phoneButton(container).className).toContain('text-primary');

    fireEvent.click(phoneButton(container));

    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: true,
      phonePanelPage: 'browser',
    });
  });

  it('切回本机后入口回来，面板停在保存的浏览器页上', () => {
    connectTo('remote');
    useViewStore.setState({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
    const { container } = mount();
    expect(container.querySelector('[data-browser-chip]')).toBeNull();

    act(() => connectTo('local'));

    expect(chip(container).className).toContain('text-primary');
    expect(phoneButton(container).className).not.toContain('text-primary');
  });
});
