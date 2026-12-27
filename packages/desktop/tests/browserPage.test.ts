// @vitest-environment jsdom
/**
 * @fileoverview 浏览器页的渲染测试，真实的 browserStore 与 viewStore 同台，只替换翻译与日志。
 * 钉住空态文案，标签的激活与关闭，agent 标签的运行点，地址栏的只读、编辑、禁用三态与导航按钮，
 * 以及页面区位置的上报规则，包括遮盖期间先画定帧再撤走原生视图，连着别的主机时不占着页面区。
 */
import { createElement, StrictMode } from 'react';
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

import { BrowserPage } from '@/components/browser/BrowserPage';
import { useBrowserStore } from '@/stores/browserStore';
import { useConnectionStore } from '@/stores/connectionStore';
import { useViewStore } from '@/stores/viewStore';
import { logger } from '@/lib/logger';

/** 造一个标签 */
function tab(patch: Partial<BrowserTabInfo> & { id: string }): BrowserTabInfo {
  return {
    owner: 'user',
    title: `Title ${patch.id}`,
    url: `https://example.com/${patch.id}`,
    faviconUrl: null,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    ...patch,
  };
}

const api = {
  log: vi.fn(),
  browser: {
    setViewport: vi.fn(),
    createTab: vi.fn(async () => undefined),
    closeTab: vi.fn(async () => undefined),
    activateTab: vi.fn(async () => undefined),
    navigate: vi.fn(async () => undefined),
    travel: vi.fn(async () => undefined),
  },
} as unknown as WindowAPI;

const setViewport = api.browser.setViewport as unknown as ReturnType<
  typeof vi.fn
>;

/** 页面区量出来的位置，默认是一块正常大小 */
let rect = {
  x: 10,
  y: 20,
  width: 400,
  height: 300,
  top: 20,
  left: 10,
  right: 410,
  bottom: 320,
};

function showBrowserPage(onScreen = true): void {
  useViewStore.setState({
    phonePanelCollapsed: !onScreen,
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

function renderPage() {
  return render(createElement(BrowserPage));
}

/** 页面区量出来的一块正常大小 */
const ON_SCREEN = { x: 10, y: 20, width: 400, height: 300 };

/** 只读态的地址条 */
const addressBar = (container: HTMLElement) =>
  container.querySelector('[data-browser-address]') as HTMLButtonElement;

const tick = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(() => {
  vi.clearAllMocks();
  rect = {
    x: 10,
    y: 20,
    width: 400,
    height: 300,
    top: 20,
    left: 10,
    right: 410,
    bottom: 320,
  };
  window.api = api;
  connectTo('local');
  showBrowserPage();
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
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => rect as DOMRect
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  // jsdom 的动画帧换成定时器，撤走原生视图的时机才测得到
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) =>
    window.setTimeout(callback, 1)
  );
  vi.stubGlobal('cancelAnimationFrame', (handle: number) =>
    window.clearTimeout(handle)
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('空态', () => {
  it('没有标签时只有一枚加号与居中的引导文案', () => {
    const { container } = renderPage();

    expect(container.querySelector('[role="tab"]')).toBeNull();
    expect(container.textContent).toContain('browser.emptyTitle');
    expect(container.textContent).toContain('browser.addressPlaceholder');
    expect(
      container.querySelector('[aria-label="browser.newTab"]')
    ).not.toBeNull();
  });

  it('点加号新建标签', () => {
    const { container } = renderPage();

    fireEvent.click(container.querySelector('[aria-label="browser.newTab"]')!);

    expect(api.browser.createTab).toHaveBeenCalledOnce();
  });

  it('没有标签时没有占位元素，不报页面区位置', () => {
    renderPage();
    expect(api.browser.setViewport).not.toHaveBeenCalled();
  });
});

describe('标签栏', () => {
  it('点标签切换，点关闭按钮关掉那一个', () => {
    useBrowserStore.setState({
      tabs: [tab({ id: '1' }), tab({ id: '2' })],
      activeTabId: '1',
    });
    const { container } = renderPage();
    const tabs = container.querySelectorAll('[role="tab"]');

    expect(tabs).toHaveLength(2);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('false');

    fireEvent.click(tabs[1]!);
    expect(api.browser.activateTab).toHaveBeenCalledWith('2');

    fireEvent.click(tabs[1]!.querySelector('[aria-label="browser.closeTab"]')!);
    expect(api.browser.closeTab).toHaveBeenCalledWith('2');
  });

  it('agent 正在操作的标签带运行点，别的标签没有', () => {
    useBrowserStore.setState({
      tabs: [tab({ id: '1' }), tab({ id: '2', owner: 'agent' })],
      activeTabId: '1',
      lockedTabId: '2',
    });
    const { container } = renderPage();
    const dots = container.querySelectorAll('[data-browser-tab-running]');

    expect(dots).toHaveLength(1);
    expect(dots[0]!.getAttribute('title')).toBe('browser.tabRunningTip');
    expect(dots[0]!.closest('[role="tab"]')).toBe(
      container.querySelectorAll('[role="tab"]')[1]
    );
  });

  it('加载中的标签图标换成转圈', () => {
    useBrowserStore.setState({
      tabs: [tab({ id: '1', loading: true })],
      activeTabId: '1',
    });
    const { container } = renderPage();

    expect(container.querySelector('.animate-spin')).not.toBeNull();
  });

  it('没有标题的标签显示新建标签页', () => {
    useBrowserStore.setState({
      tabs: [tab({ id: '1', title: '' })],
      activeTabId: '1',
    });
    const { container } = renderPage();

    expect(container.querySelector('[role="tab"]')!.textContent).toContain(
      'browser.newTab'
    );
  });
});

describe('地址栏', () => {
  it('平时是只读的，显示网址，点一下进入编辑并全选', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    const { container } = renderPage();
    const bar = addressBar(container)!;

    expect(bar.textContent).toContain('https://example.com/1');
    expect(bar.disabled).toBe(false);

    fireEvent.click(bar);

    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('https://example.com/1');
    expect(document.activeElement).toBe(input);
  });

  it('编辑后提交把输入交给主进程并退出编辑', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    const { container } = renderPage();
    fireEvent.click(addressBar(container)!);

    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'example.com' } });
    fireEvent.submit(input.closest('form')!);

    expect(api.browser.navigate).toHaveBeenCalledTimes(1);
    expect(api.browser.navigate).toHaveBeenCalledWith('example.com');
    expect(container.querySelector('input')).toBeNull();
  });

  it('按 Escape 放弃编辑', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    const { container } = renderPage();
    fireEvent.click(addressBar(container)!);

    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'changed' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(api.browser.navigate).not.toHaveBeenCalled();
    expect(container.querySelector('input')).toBeNull();
    expect(addressBar(container)!.textContent).toContain(
      'https://example.com/1'
    );
  });

  it('一个标签都没有时显示引导文案，照样能输入', () => {
    const { container } = renderPage();
    expect(addressBar(container)!.textContent).toContain(
      'browser.addressPlaceholder'
    );

    fireEvent.click(addressBar(container)!);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'hello' } });
    fireEvent.submit(input.closest('form')!);

    expect(api.browser.navigate).toHaveBeenCalledWith('hello');
  });

  it('停在 agent 正在操作的标签上时地址栏与三个导航按钮都禁用', () => {
    useBrowserStore.setState({
      tabs: [
        tab({ id: '2', owner: 'agent', canGoBack: true, canGoForward: true }),
      ],
      activeTabId: '2',
      lockedTabId: '2',
    });
    const { container } = renderPage();
    const bar = addressBar(container)!;

    expect(bar.disabled).toBe(true);
    fireEvent.click(bar);
    expect(container.querySelector('input')).toBeNull();
    for (const label of ['browser.back', 'browser.forward', 'browser.reload']) {
      expect(
        container
          .querySelector(`[aria-label="${label}"]`)!
          .hasAttribute('disabled')
      ).toBe(true);
    }
  });

  it('导航按钮按历史能不能走决定可用，点了带上动作', () => {
    useBrowserStore.setState({
      tabs: [tab({ id: '1', canGoBack: true })],
      activeTabId: '1',
    });
    const { container } = renderPage();

    expect(
      container
        .querySelector('[aria-label="browser.back"]')!
        .hasAttribute('disabled')
    ).toBe(false);
    expect(
      container
        .querySelector('[aria-label="browser.forward"]')!
        .hasAttribute('disabled')
    ).toBe(true);

    fireEvent.click(container.querySelector('[aria-label="browser.back"]')!);
    fireEvent.click(container.querySelector('[aria-label="browser.reload"]')!);

    expect(api.browser.travel).toHaveBeenCalledWith('1', 'back');
    expect(api.browser.travel).toHaveBeenCalledWith('1', 'reload');
  });
});

describe('页面区位置上报', () => {
  it('有标签且在屏幕上时把占位元素的位置报给主进程', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    renderPage();

    expect(api.browser.setViewport).toHaveBeenLastCalledWith(ON_SCREEN);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('严格模式挂载后位置还在，卸载时补的那次 null 不会把位置冲掉', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    render(createElement(StrictMode, null, createElement(BrowserPage)));

    expect(api.browser.setViewport).toHaveBeenLastCalledWith(ON_SCREEN);
  });

  it('量出来宽或高为零时不报位置并记一条 warn', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    rect = {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
    };
    renderPage();

    expect(api.browser.setViewport).toHaveBeenLastCalledWith(null);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('面板收起时报 null，不记 warn', () => {
    showBrowserPage(false);
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    renderPage();

    expect(api.browser.setViewport).toHaveBeenLastCalledWith(null);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('连着别的主机时不占着页面区，报 null，不记 warn', () => {
    connectTo('remote');
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    renderPage();

    expect(api.browser.setViewport).toHaveBeenLastCalledWith(null);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('停在浏览器页时切到别的主机，页面区退回宿主窗口，切回本机重新报位置', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    renderPage();
    setViewport.mockClear();

    act(() => connectTo('remote'));
    expect(api.browser.setViewport).toHaveBeenLastCalledWith(null);

    act(() => connectTo('local'));
    expect(api.browser.setViewport).toHaveBeenLastCalledWith(ON_SCREEN);
  });

  it('等定帧期间原生视图留在原位，定帧上屏后才撤走', async () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    const { container } = renderPage();
    setViewport.mockClear();

    act(() => useBrowserStore.setState({ cover: 'covering' }));
    expect(api.browser.setViewport).toHaveBeenLastCalledWith(ON_SCREEN);
    expect(container.querySelector('img')).toBeNull();

    act(() =>
      useBrowserStore.setState({
        cover: 'covered',
        placeholder: 'data:image/jpeg;base64,abc',
      })
    );
    expect((container.querySelector('img') as HTMLImageElement).src).toBe(
      'data:image/jpeg;base64,abc'
    );
    // 定帧这一帧还在画，原生视图还没撤
    expect(api.browser.setViewport).toHaveBeenLastCalledWith(ON_SCREEN);

    await act(tick);

    expect(api.browser.setViewport).toHaveBeenLastCalledWith(null);
  });

  it('拍不到定帧时没有可等的，直接撤走', async () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    renderPage();
    setViewport.mockClear();

    act(() =>
      useBrowserStore.setState({ cover: 'covered', placeholder: null })
    );

    await act(tick);

    expect(api.browser.setViewport).toHaveBeenLastCalledWith(null);
    expect(api.browser.setViewport).toHaveBeenCalledOnce();
  });

  it('遮盖结束后位置重新报上去，定帧撤掉', async () => {
    useBrowserStore.setState({
      tabs: [tab({ id: '1' })],
      activeTabId: '1',
      cover: 'covered',
      placeholder: 'data:image/jpeg;base64,abc',
    });
    const { container } = renderPage();
    expect(container.querySelector('img')).not.toBeNull();

    act(() => useBrowserStore.setState({ cover: 'idle', placeholder: null }));

    expect(container.querySelector('img')).toBeNull();
    expect(api.browser.setViewport).toHaveBeenLastCalledWith(ON_SCREEN);
  });

  it('关掉正在看的标签后不再占着页面区', () => {
    useBrowserStore.setState({ tabs: [tab({ id: '1' })], activeTabId: '1' });
    const { container } = renderPage();
    setViewport.mockClear();

    act(() => useBrowserStore.setState({ tabs: [], activeTabId: null }));

    expect(api.browser.setViewport).toHaveBeenCalledTimes(1);
    expect(api.browser.setViewport).toHaveBeenCalledWith(null);
    expect(container.querySelector('[role="tab"]')).toBeNull();
  });
});
