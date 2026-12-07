// @vitest-environment jsdom
/**
 * @fileoverview 右下角更新卡片的渲染测试
 * 真实的 updateStore 与 viewStore 同台，只替换翻译与日志。
 * 钉住每种状态下出不出卡片、带哪些按钮、点了调哪条 IPC，以及按 Esc 的规则。
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { UpdateStatus, WindowAPI } from '@shared/api';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

/** viewStore 的离开守卫直接读 i18n 取确认文案，这里只替换翻译 */
vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { UpdateNotice } from '@/components/shell/UpdateNotice';
import { useUpdateStore } from '@/stores/updateStore';
import { useViewStore } from '@/stores/viewStore';

const VERSION = '1.21.0';

/** 主进程推状态进来的回调，init 订阅时抓到 */
let pushCallback: ((status: UpdateStatus) => void) | undefined;

const api = {
  log: vi.fn(),
  openExternal: vi.fn().mockResolvedValue(undefined),
  updater: {
    getStatus: vi.fn().mockResolvedValue({ state: 'idle' }),
    getVersion: vi.fn().mockResolvedValue(VERSION),
    checkForUpdates: vi.fn().mockResolvedValue(undefined),
    downloadUpdate: vi.fn().mockResolvedValue(undefined),
    installUpdate: vi.fn().mockResolvedValue(undefined),
    ignoreUpdate: vi.fn().mockResolvedValue(undefined),
    onStatusChange: vi.fn((callback: (status: UpdateStatus) => void) => {
      pushCallback = callback;
      return () => {};
    }),
  },
};

/** 模拟主进程推一条状态，走的是订阅回调，收起与否的规则在那里算 */
function push(status: UpdateStatus): void {
  act(() => pushCallback?.(status));
}

function renderNotice() {
  return render(createElement(UpdateNotice));
}

/** 卡片里所有按钮的文案，顺序就是从左到右 */
function buttonTexts(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll('button')].map((b) => b.textContent);
}

const expectNoCard = (container: HTMLElement) =>
  expect(container.querySelector('.fixed')).toBeNull();

beforeAll(() => {
  window.api = api as unknown as WindowAPI;
  useUpdateStore.getState().init();
});

beforeEach(() => {
  vi.clearAllMocks();
  useUpdateStore.setState({ status: { state: 'idle' }, dismissed: false });
  useViewStore.setState({ currentView: 'chat' });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('UpdateNotice', () => {
  it('平时不出卡片', () => {
    const { container } = renderNotice();
    expectNoCard(container);
  });

  it.each([
    [
      '发现新版本',
      { state: 'available', version: VERSION } satisfies UpdateStatus,
      [
        'config.updateViewDetails',
        'config.updateIgnore',
        'config.downloadUpdate',
      ],
    ],
    [
      '正在下载',
      {
        state: 'downloading',
        version: VERSION,
        progress: 42,
      } satisfies UpdateStatus,
      ['config.updateIgnore'],
    ],
    [
      '下载完成',
      { state: 'downloaded', version: VERSION } satisfies UpdateStatus,
      ['config.updateIgnore', 'config.restartAndInstall'],
    ],
    [
      '正在重启',
      { state: 'restarting', version: VERSION } satisfies UpdateStatus,
      ['config.updateRestarting'],
    ],
    [
      '下载失败',
      {
        state: 'error',
        step: 'download',
        failure: { kind: 'library', message: 'offline' },
      } satisfies UpdateStatus,
      ['config.retry'],
    ],
    [
      '安装失败',
      {
        state: 'error',
        step: 'install',
        failure: { kind: 'timeout' },
      } satisfies UpdateStatus,
      ['config.retry'],
    ],
  ])('%s时出卡片，按钮是这些', (_, status, expected) => {
    push(status);

    const { container } = renderNotice();

    expect(container.querySelector('.fixed')).not.toBeNull();
    expect(buttonTexts(container)).toEqual(expected);
  });

  it('正在重启时按钮是灰的', () => {
    push({ state: 'restarting', version: VERSION });

    const { container } = renderNotice();

    expect(container.querySelector('button')?.hasAttribute('disabled')).toBe(
      true
    );
  });

  it('出错时第二行是原因，超时按种类取文案', () => {
    push({
      state: 'error',
      step: 'download',
      failure: { kind: 'timeout' },
    });

    const { container } = renderNotice();

    expect(container.textContent).toContain('config.updateTimeout');
  });

  it('检查失败不出卡片', () => {
    push({
      state: 'error',
      step: 'check',
      failure: { kind: 'library', message: 'offline' },
    });

    const { container } = renderNotice();
    expectNoCard(container);
  });

  it('设置页开着时不出，关了再出', () => {
    push({ state: 'available', version: VERSION });
    const { container } = renderNotice();

    act(() => useViewStore.setState({ currentView: 'settings' }));
    expectNoCard(container);

    act(() => useViewStore.setState({ currentView: 'chat' }));
    expect(container.querySelector('.fixed')).not.toBeNull();
  });

  it('按 Esc 收起，同一版本的状态再变也不出来，出错时再出现', () => {
    push({ state: 'downloading', version: VERSION, progress: 10 });
    const { container } = renderNotice();

    fireEvent.keyDown(window, { key: 'Escape' });
    expectNoCard(container);

    push({ state: 'downloaded', version: VERSION });
    expectNoCard(container);

    push({
      state: 'error',
      step: 'install',
      failure: { kind: 'library', message: 'boom' },
    });
    expect(container.querySelector('.fixed')).not.toBeNull();
  });

  it('正在重启时按 Esc 没有反应', () => {
    push({ state: 'restarting', version: VERSION });
    const { container } = renderNotice();

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(container.querySelector('.fixed')).not.toBeNull();
    expect(useUpdateStore.getState().dismissed).toBe(false);
  });

  it('有弹窗开着时 Esc 让给弹窗', () => {
    push({ state: 'available', version: VERSION });
    const { container } = renderNotice();
    document.body.innerHTML += '<div role="dialog"></div>';

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(container.querySelector('.fixed')).not.toBeNull();
  });

  it('点卡片外面不会关', () => {
    push({ state: 'available', version: VERSION });
    const { container } = renderNotice();

    fireEvent.click(document.body);

    expect(container.querySelector('.fixed')).not.toBeNull();
  });

  it('用户手动检查时收起的卡片重新出现', async () => {
    push({ state: 'available', version: VERSION });
    const { container } = renderNotice();
    fireEvent.keyDown(window, { key: 'Escape' });
    expectNoCard(container);

    await act(async () => useUpdateStore.getState().check());

    expect(container.querySelector('.fixed')).not.toBeNull();
  });

  it('查看详情、忽略与下载各自走对应的通道', () => {
    push({ state: 'available', version: VERSION });
    const { container } = renderNotice();
    const [details, ignore, download] =
      container.querySelectorAll<HTMLButtonElement>('button');

    fireEvent.click(details);
    fireEvent.click(ignore);
    fireEvent.click(download);

    expect(api.openExternal).toHaveBeenCalledWith(
      `https://github.com/Code-MonkeyZhang/persona-agent/releases/tag/v${VERSION}`
    );
    expect(api.updater.ignoreUpdate).toHaveBeenCalledTimes(1);
    expect(api.updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });
});
