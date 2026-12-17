// @vitest-environment jsdom
/**
 * @fileoverview 小手机顶栏药丸打开到浏览器的测试
 * 真实的 PhoneAppBar 与 PhoneAppView 同台，只替换翻译、日志与接口层。
 * 钉住不传回调时药丸是一块标题，传了是按钮，点下去交给 openExternal 的地址与 webview 的 src 一致，屏内页面不销毁，webview 以 attribute 形式带上 allowpopups。
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppInfo } from '@/stores/appPanelStore';
import type { WindowAPI } from '@shared/api';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

/** chatStore 的全局 i18n 实例会初始化 react-i18next，这里只替换翻译 */
vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { baseUrl } = vi.hoisted(() => ({ baseUrl: 'http://127.0.0.1:51415' }));

vi.mock('@/lib/api', () => ({
  createMessage: vi.fn(),
  sendChatMessage: vi.fn(),
  WebSocketClient: vi.fn(),
  resolveTimelineIconUrl: (url?: string) => url,
  listMcpServers: vi.fn().mockResolvedValue([]),
  getBaseUrl: vi.fn().mockResolvedValue(baseUrl),
}));

import { PhoneAppBar } from '@/components/phone/PhoneAppBar';
import { PhoneAppView } from '@/components/phone/PhoneAppView';
import { useChatStore } from '@/stores/chatStore';

const APP: AppInfo = { name: 'boards', displayName: '看板' };
const APP_URL = `${baseUrl}/apps/boards/?agentId=agent-1&sessionId=session-1`;

const api = {
  openExternal: vi.fn().mockResolvedValue(undefined),
};

/** 顶栏格子里从左到右是返回钮与药丸，取第二格 */
function pillOf(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('.grid')!
    .children[1] as HTMLElement;
}

beforeEach(() => {
  window.api = api as unknown as WindowAPI;
  useChatStore.setState({ agentId: 'agent-1', currentSessionId: 'session-1' });
});

afterEach(() => {
  cleanup();
});

describe('PhoneAppBar', () => {
  it('不传回调时药丸是一块标题，顶栏里只有返回钮一颗按钮', () => {
    const { container } = render(
      createElement(PhoneAppBar, {
        title: 'phone.settings',
        tile: null,
        onBack: () => {},
      })
    );

    expect(pillOf(container).tagName).toBe('DIV');
    expect(pillOf(container).textContent).toBe('phone.settings');
    expect(container.querySelectorAll('button')).toHaveLength(1);
  });

  it('传了回调时药丸是按钮，提示接上，点击只触发回调', () => {
    const onBack = vi.fn();
    const onTitleClick = vi.fn();
    const { container } = render(
      createElement(PhoneAppBar, {
        title: APP.displayName,
        tile: null,
        onBack,
        onTitleClick,
        titleHint: 'phone.openInBrowser',
      })
    );

    const pill = pillOf(container);
    expect(pill.tagName).toBe('BUTTON');
    expect(pill.getAttribute('title')).toBe('phone.openInBrowser');
    expect(pill.textContent).toBe(APP.displayName);

    fireEvent.click(pill);

    expect(onTitleClick).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('PhoneAppView', () => {
  it('webview 带 allowpopups，点药丸交给 openExternal 的地址与 src 一致，屏内页面保留', async () => {
    const { container } = render(createElement(PhoneAppView, { app: APP }));
    await act(async () => {});

    const webview = container.querySelector('webview') as HTMLElement & {
      src: string;
    };
    expect(webview.src).toBe(APP_URL);
    expect(webview.getAttribute('allowpopups')).toBe('');
    expect(pillOf(container).tagName).toBe('BUTTON');

    fireEvent.click(pillOf(container));

    expect(api.openExternal).toHaveBeenCalledTimes(1);
    expect(api.openExternal).toHaveBeenCalledWith(APP_URL);
    expect(container.querySelector('webview')).toBe(webview);
  });
});
