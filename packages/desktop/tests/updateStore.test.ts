/**
 * @fileoverview 更新流程渲染层镜像的测试，假的 window.api 记录订阅与命令转发。
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type { UpdateStatus } from '@shared/api';

const updater = vi.hoisted(() => {
  let push: ((status: UpdateStatus) => void) | undefined;
  return {
    getStatus: vi
      .fn()
      .mockResolvedValue({ state: 'idle' } satisfies UpdateStatus),
    getVersion: vi.fn().mockResolvedValue('1.20.1'),
    checkForUpdates: vi.fn().mockResolvedValue(undefined),
    downloadUpdate: vi.fn().mockResolvedValue(undefined),
    installUpdate: vi.fn().mockResolvedValue(undefined),
    onStatusChange: vi.fn((callback: (status: UpdateStatus) => void) => {
      push = callback;
      return () => {};
    }),
    /** 模拟主进程推一条状态 */
    emit: (status: UpdateStatus) => push?.(status),
  };
});

import { useUpdateStore, releasePageUrl } from '@/stores/updateStore';

const AVAILABLE: UpdateStatus = { state: 'available', version: '1.21.0' };
const DOWNLOAD_FAILED: UpdateStatus = {
  state: 'error',
  step: 'download',
  failure: { kind: 'library', message: 'offline' },
};
const CHECK_FAILED: UpdateStatus = {
  state: 'error',
  step: 'check',
  failure: { kind: 'library', message: 'offline' },
};

beforeAll(() => {
  Object.defineProperty(globalThis, 'window', {
    value: { api: { log: vi.fn(), updater } },
    writable: true,
  });
  useUpdateStore.getState().init();
});

beforeEach(() => {
  // 只清三个命令的记录，init 那一次订阅与查询的记录要留着给用例断言
  updater.checkForUpdates.mockClear();
  updater.downloadUpdate.mockClear();
  updater.installUpdate.mockClear();
  useUpdateStore.setState({ status: { state: 'idle' } });
});

describe('updateStore', () => {
  it('init 先订阅再查询，并取当前版本', () => {
    expect(updater.onStatusChange.mock.invocationCallOrder[0]).toBeLessThan(
      updater.getStatus.mock.invocationCallOrder[0]
    );
    expect(updater.getVersion).toHaveBeenCalledTimes(1);
    expect(useUpdateStore.getState().currentVersion).toBe('1.20.1');
  });

  it('init 只订阅一次', () => {
    useUpdateStore.getState().init();

    expect(updater.onStatusChange).toHaveBeenCalledTimes(1);
  });

  it('推送改写 status', () => {
    updater.emit(AVAILABLE);

    expect(useUpdateStore.getState().status).toEqual(AVAILABLE);
  });

  it('三个命令各自转发到 IPC', async () => {
    const store = useUpdateStore.getState();

    await store.check();
    await store.download();
    await store.install();

    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(updater.installUpdate).toHaveBeenCalledTimes(1);
  });

  it('重试调的是出错的那一步', async () => {
    useUpdateStore.setState({ status: DOWNLOAD_FAILED });
    await useUpdateStore.getState().retry();
    useUpdateStore.setState({ status: CHECK_FAILED });
    await useUpdateStore.getState().retry();

    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(updater.installUpdate).not.toHaveBeenCalled();
  });

  it('不在出错状态时重试不动', async () => {
    useUpdateStore.setState({ status: AVAILABLE });
    await useUpdateStore.getState().retry();

    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updater.installUpdate).not.toHaveBeenCalled();
  });

  it('Release 页面地址是 v 加版本号', () => {
    expect(releasePageUrl('1.21.0')).toBe(
      'https://github.com/Code-MonkeyZhang/persona-agent/releases/tag/v1.21.0'
    );
  });
});
