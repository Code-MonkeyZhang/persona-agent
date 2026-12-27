// @vitest-environment jsdom
/**
 * @fileoverview 对话框与浏览器页遮盖协调的渲染测试，真实的 Dialog 包装与 browserStore 同台。
 * 钉住遮盖只在对话框开着的时候算数。Dialog 包装随使用它的界面常驻在树上，开关只决定 Radix 的内容挂不挂，
 * 遮盖若跟着外层走，每个常驻的对话框都会永久算一个遮盖来源，浏览器页就永远显示不出来。
 */
import { createElement, StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowAPI } from '@shared/api';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { useBrowserStore } from '@/stores/browserStore';
import { useViewStore } from '@/stores/viewStore';

const api = {
  browser: {
    onChanged: vi.fn(() => () => undefined),
    onPlaceholder: vi.fn(() => () => undefined),
    getState: vi.fn(async () => ({
      tabs: [],
      activeTabId: null,
      agentBusy: false,
      agentCurrentTabId: null,
      lockedTabId: null,
    })),
    setViewport: vi.fn(),
    setOccluded: vi.fn(),
    createTab: vi.fn(),
    closeTab: vi.fn(),
    activateTab: vi.fn(),
    navigate: vi.fn(),
    travel: vi.fn(),
  },
} as unknown as WindowAPI;

const setOccluded = api.browser.setOccluded as unknown as ReturnType<
  typeof vi.fn
>;

/** 一个可以开关的对话框，与输入框里长文本预览的写法相同 */
function Host({ open }: { open: boolean }) {
  return createElement(
    Dialog,
    { open },
    createElement(DialogContent, null, '内容')
  );
}

function renderHost(open: boolean, strict = false) {
  const element = createElement(Host, { open });
  return render(strict ? createElement(StrictMode, null, element) : element);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.api = api;
  useBrowserStore.setState({
    occluders: 0,
    cover: 'idle',
    placeholder: null,
  });
  // 浏览器页在屏幕上，遮盖来源数一变就会通知主进程
  useViewStore.setState({
    phonePanelCollapsed: false,
    phonePanelPage: 'browser',
  });
  useBrowserStore.getState().sync();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('对话框的遮盖', () => {
  it('关着的对话框常驻在树上，不算遮盖来源', () => {
    renderHost(false);

    expect(useBrowserStore.getState().occluders).toBe(0);
    expect(setOccluded).not.toHaveBeenCalledWith(true);
  });

  it('严格模式下的三连挂载之后同样不算', () => {
    renderHost(false, true);

    expect(useBrowserStore.getState().occluders).toBe(0);
  });

  it('打开时报遮盖，关掉后解除', () => {
    const view = renderHost(false);

    act(() => view.rerender(createElement(Host, { open: true })));
    expect(useBrowserStore.getState().occluders).toBe(1);
    expect(setOccluded).toHaveBeenLastCalledWith(true);

    act(() => view.rerender(createElement(Host, { open: false })));
    expect(useBrowserStore.getState().occluders).toBe(0);
    expect(setOccluded).toHaveBeenLastCalledWith(false);
  });

  it('开着的时候卸载整个界面，遮盖跟着解除', () => {
    const view = renderHost(true, true);
    expect(useBrowserStore.getState().occluders).toBe(1);

    act(() => view.unmount());
    expect(useBrowserStore.getState().occluders).toBe(0);
  });
});
