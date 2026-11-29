/**
 * @fileoverview UpdateManager 的行为测试，假的更新库用 EventEmitter 充，IPC handler 收进 Map 里直接调，等待上限用假定时器推进。
 */

import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from 'vitest';
import { EventEmitter } from 'node:events';
import { CancellationToken, type AppUpdater } from 'electron-updater';
import type { UpdateStatus } from '@shared/api';

const handlers = vi.hoisted(
  () => new Map<string, (...args: unknown[]) => unknown>()
);

vi.mock('electron', () => ({
  app: { getVersion: () => '1.20.1' },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    },
  },
}));

import { UpdateManager } from '../src/main/updater';
import { IPC } from '@shared/channels';

const VERSION = '1.21.0';
const OFFLINE = new Error('net::ERR_INTERNET_DISCONNECTED');
const LIBRARY_FAILURE = { kind: 'library', message: OFFLINE.message };
const TIMEOUT = { kind: 'timeout' };

/** 假的更新库，事件走 EventEmitter，三个动作是探针，两个开关的初值和库的默认值一致 */
function makeUpdater() {
  return Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn<[CancellationToken], Promise<string[]>>(),
    quitAndInstall: vi.fn<[], void>(),
  });
}

type FakeUpdater = ReturnType<typeof makeUpdater>;

let updater: FakeUpdater;
let stopLocalServer: Mock<[], Promise<void>>;
let restartLocalServer: Mock<[], Promise<void>>;
let manager: UpdateManager;
let statuses: UpdateStatus[];

/** 把状态推到发现新版本 */
async function reachAvailable(): Promise<void> {
  updater.checkForUpdates.mockImplementationOnce(async () => {
    updater.emit('update-available', { version: VERSION });
    return {};
  });
  await manager.check();
}

/** 把状态推到下载完成 */
async function reachDownloaded(): Promise<void> {
  await reachAvailable();
  updater.downloadUpdate.mockImplementationOnce(async () => {
    updater.emit('update-downloaded', {});
    return [];
  });
  await manager.download();
}

/** 让下一次库动作悬着，返回让它结束的函数 */
function hold(mock: {
  mockImplementationOnce: (impl: () => Promise<any>) => unknown;
}): () => void {
  let finish!: () => void;
  mock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve([]);
      })
  );
  return () => finish();
}

const states = () => statuses.map((s) => s.state);
const last = () => statuses.at(-1);

beforeEach(() => {
  vi.useFakeTimers();
  updater = makeUpdater();
  stopLocalServer = vi.fn<[], Promise<void>>().mockResolvedValue(undefined);
  restartLocalServer = vi.fn<[], Promise<void>>().mockResolvedValue(undefined);
  statuses = [];
  manager = new UpdateManager({
    updater: updater as unknown as AppUpdater,
    broadcast: (status) => statuses.push(status),
    stopLocalServer,
    restartLocalServer,
  });
  manager.start();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('UpdateManager', () => {
  it('start 关掉自动下载与退出时安装，并注册全部 IPC', () => {
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    for (const channel of [
      IPC.UPDATER_GET_VERSION,
      IPC.UPDATER_GET_STATUS,
      IPC.UPDATER_CHECK_FOR_UPDATES,
      IPC.UPDATER_DOWNLOAD_UPDATE,
      IPC.UPDATER_INSTALL_UPDATE,
    ]) {
      expect(handlers.has(channel)).toBe(true);
    }
    expect(handlers.get(IPC.UPDATER_GET_VERSION)!()).toBe('1.20.1');
  });

  it('getStatus 返回当前状态', async () => {
    expect(manager.getStatus()).toEqual({ state: 'idle' });
    await reachAvailable();
    expect(manager.getStatus()).toEqual({
      state: 'available',
      version: VERSION,
    });
  });

  describe('检查', () => {
    it('先广播检查中，查到新版本广播版本号', async () => {
      await reachAvailable();

      expect(states()).toEqual(['checking', 'available']);
      expect(last()).toEqual({ state: 'available', version: VERSION });
    });

    it('查不到新版本广播已是最新', async () => {
      updater.checkForUpdates.mockImplementationOnce(async () => {
        updater.emit('update-not-available', { version: '1.20.1' });
        return {};
      });
      await manager.check();

      expect(states()).toEqual(['checking', 'upToDate']);
    });

    it('没打包时库直接给 null，落到检查失败 unsupported', async () => {
      updater.checkForUpdates.mockResolvedValueOnce(null);
      await manager.check();

      expect(states()).toEqual(['checking', 'error']);
      expect(last()).toEqual({
        state: 'error',
        step: 'check',
        failure: { kind: 'unsupported' },
      });
    });

    it('更新库报错落到检查失败并带上原文', async () => {
      updater.checkForUpdates.mockImplementationOnce(async () => {
        updater.emit('error', OFFLINE);
        throw OFFLINE;
      });
      await manager.check();

      expect(last()).toEqual({
        state: 'error',
        step: 'check',
        failure: LIBRARY_FAILURE,
      });
      // 失败之后的晚到错误不知道错在哪一步，不再广播
      updater.emit('error', OFFLINE);
      expect(states()).toHaveLength(2);
    });

    it('检查进行中再点不重复调库', async () => {
      const finish = hold(updater.checkForUpdates);
      const first = manager.check();
      await manager.check();

      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(states()).toEqual(['checking']);

      finish();
      await first;
    });

    it('检查失败后再查能重新进入检查中', async () => {
      updater.checkForUpdates.mockImplementationOnce(async () => {
        updater.emit('error', OFFLINE);
        throw OFFLINE;
      });
      await manager.check();
      updater.checkForUpdates.mockResolvedValueOnce({});
      await manager.check();

      expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
      expect(states()).toEqual(['checking', 'error', 'checking']);
    });
  });

  describe('下载', () => {
    it('从发现新版本进入下载，进度和下载完成依次广播', async () => {
      await reachAvailable();
      updater.downloadUpdate.mockImplementationOnce(async () => {
        updater.emit('download-progress', { percent: 42.4 });
        updater.emit('update-downloaded', {});
        return [];
      });
      await manager.download();

      expect(states()).toEqual([
        'checking',
        'available',
        'downloading',
        'downloading',
        'downloaded',
      ]);
      expect(statuses.at(-2)).toEqual({
        state: 'downloading',
        version: VERSION,
        progress: 42,
      });
      expect(last()).toEqual({ state: 'downloaded', version: VERSION });
    });

    it('下载失败带原文，重试重新调库', async () => {
      await reachAvailable();
      updater.downloadUpdate.mockImplementationOnce(async () => {
        updater.emit('error', OFFLINE);
        throw OFFLINE;
      });
      await manager.download();

      expect(last()).toEqual({
        state: 'error',
        step: 'download',
        failure: LIBRARY_FAILURE,
      });

      updater.downloadUpdate.mockImplementationOnce(async () => {
        updater.emit('update-downloaded', {});
        return [];
      });
      await manager.download();

      expect(updater.downloadUpdate).toHaveBeenCalledTimes(2);
      expect(last()).toEqual({ state: 'downloaded', version: VERSION });
    });

    it('下载完成后库再报错不归到下载', async () => {
      await reachDownloaded();

      updater.emit('error', OFFLINE);
      expect(last()).toEqual({ state: 'downloaded', version: VERSION });
    });
  });

  describe('等待上限', () => {
    it('检查 60 秒没结果落到检查失败 timeout，之后库的晚到结果不广播', async () => {
      const finish = hold(updater.checkForUpdates);
      const pending = manager.check();

      await vi.advanceTimersByTimeAsync(60_000);
      expect(last()).toEqual({
        state: 'error',
        step: 'check',
        failure: TIMEOUT,
      });

      updater.emit('update-available', { version: VERSION });
      finish();
      await pending;

      expect(states()).toEqual(['checking', 'error']);
    });

    it('检查超时后重试能重新进入检查中', async () => {
      const finish = hold(updater.checkForUpdates);
      const first = manager.check();
      await vi.advanceTimersByTimeAsync(60_000);

      updater.checkForUpdates.mockResolvedValueOnce({});
      await manager.check();

      expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
      expect(states()).toEqual(['checking', 'error', 'checking']);

      finish();
      await first;
    });

    it('下载 60 秒没有新进度就取消令牌并落到下载失败 timeout', async () => {
      await reachAvailable();
      const finish = hold(updater.downloadUpdate);
      const pending = manager.download();
      const token = updater.downloadUpdate.mock.calls[0][0];

      await vi.advanceTimersByTimeAsync(59_000);
      expect(manager.getStatus().state).toBe('downloading');
      await vi.advanceTimersByTimeAsync(1_000);

      expect(token.cancelled).toBe(true);
      expect(last()).toEqual({
        state: 'error',
        step: 'download',
        failure: TIMEOUT,
      });

      // 取消以后库晚到的进度和下载完成都不广播
      updater.emit('download-progress', { percent: 20 });
      updater.emit('update-downloaded', {});
      finish();
      await pending;

      expect(last()?.state).toBe('error');
    });

    it('有新进度就把停表重拨', async () => {
      await reachAvailable();
      const finish = hold(updater.downloadUpdate);
      const pending = manager.download();

      for (let round = 1; round <= 3; round++) {
        await vi.advanceTimersByTimeAsync(30_000);
        updater.emit('download-progress', { percent: round * 10 });
      }
      expect(manager.getStatus()).toEqual({
        state: 'downloading',
        version: VERSION,
        progress: 30,
      });

      finish();
      await pending;
    });

    it('下载停住后重试用的是新的令牌', async () => {
      await reachAvailable();
      const finish = hold(updater.downloadUpdate);
      const pending = manager.download();
      await vi.advanceTimersByTimeAsync(60_000);
      finish();
      await pending;

      updater.downloadUpdate.mockImplementationOnce(async () => {
        updater.emit('update-downloaded', {});
        return [];
      });
      await manager.download();

      const [first, second] = updater.downloadUpdate.mock.calls.map(
        ([token]) => token
      );
      expect(first.cancelled).toBe(true);
      expect(second).not.toBe(first);
      expect(second.cancelled).toBe(false);
      expect(last()?.state).toBe('downloaded');
    });
  });

  describe('安装', () => {
    /** 把状态推到正在重启，库的退出安装被探针截住，应用不会真的退出 */
    async function reachRestarting(): Promise<void> {
      await reachDownloaded();
      await manager.install();
    }

    it('发布正在重启，先停本机服务再调库退出安装', async () => {
      await reachRestarting();

      expect(last()).toEqual({ state: 'restarting', version: VERSION });
      expect(stopLocalServer).toHaveBeenCalledTimes(1);
      expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
      expect(stopLocalServer.mock.invocationCallOrder[0]).toBeLessThan(
        updater.quitAndInstall.mock.invocationCallOrder[0]
      );
    });

    it('30 秒应用还没退出落到安装失败 timeout，并把本机服务拉回来', async () => {
      await reachRestarting();

      await vi.advanceTimersByTimeAsync(29_999);
      expect(manager.getStatus().state).toBe('restarting');
      await vi.advanceTimersByTimeAsync(1);

      expect(last()).toEqual({
        state: 'error',
        step: 'install',
        failure: TIMEOUT,
      });
      expect(restartLocalServer).toHaveBeenCalledTimes(1);
    });

    it('库报错落到安装失败并带上原文，本机服务同样拉回来', async () => {
      await reachRestarting();

      updater.emit('error', OFFLINE);

      expect(last()).toEqual({
        state: 'error',
        step: 'install',
        failure: LIBRARY_FAILURE,
      });
      expect(restartLocalServer).toHaveBeenCalledTimes(1);
    });

    it('安装失败后重试再次进入正在重启并再次调库', async () => {
      await reachRestarting();
      updater.emit('error', OFFLINE);

      await manager.install();

      expect(updater.quitAndInstall).toHaveBeenCalledTimes(2);
      expect(last()).toEqual({ state: 'restarting', version: VERSION });
    });

    it('正在重启时检查、下载、安装都不再调库', async () => {
      await reachRestarting();
      updater.checkForUpdates.mockClear();
      updater.downloadUpdate.mockClear();
      updater.quitAndInstall.mockClear();

      await manager.check();
      await manager.download();
      await manager.install();

      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      expect(updater.downloadUpdate).not.toHaveBeenCalled();
      expect(updater.quitAndInstall).not.toHaveBeenCalled();
    });

    it.each([
      ['未检查时', async () => {}],
      ['发现新版本时', reachAvailable],
      [
        '下载中',
        async () => {
          await reachAvailable();
          hold(updater.downloadUpdate);
          void manager.download();
        },
      ],
      [
        '下载失败后',
        async () => {
          await reachAvailable();
          updater.downloadUpdate.mockImplementationOnce(async () => {
            updater.emit('error', OFFLINE);
            throw OFFLINE;
          });
          await manager.download();
        },
      ],
    ])('%s不动', async (_, arrange) => {
      await arrange();

      await manager.install();

      expect(stopLocalServer).not.toHaveBeenCalled();
      expect(updater.quitAndInstall).not.toHaveBeenCalled();
      expect(statuses.map((s) => s.state)).not.toContain('restarting');
    });
  });

  describe('命令被拦', () => {
    it('还没查到版本时下载不调库也不广播', async () => {
      await manager.download();

      expect(updater.downloadUpdate).not.toHaveBeenCalled();
      expect(statuses).toHaveLength(0);
    });

    it('下载进行中再点检查、下载、安装都不动', async () => {
      await reachAvailable();
      const finish = hold(updater.downloadUpdate);
      const pending = manager.download();
      updater.checkForUpdates.mockClear();

      await manager.check();
      await manager.download();
      await manager.install();

      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
      expect(updater.quitAndInstall).not.toHaveBeenCalled();

      finish();
      await pending;
    });
  });

  it('IPC 的查询与命令都接到管理器上', async () => {
    expect(handlers.get(IPC.UPDATER_GET_STATUS)!()).toEqual({ state: 'idle' });

    updater.checkForUpdates.mockImplementationOnce(async () => {
      updater.emit('update-not-available', { version: '1.20.1' });
      return {};
    });
    await handlers.get(IPC.UPDATER_CHECK_FOR_UPDATES)!();

    expect(manager.getStatus()).toEqual({ state: 'upToDate' });
  });
});
