/**
 * @fileoverview UpdateManager 的行为测试
 * 假的更新库用 EventEmitter 充，IPC handler 收进 Map 里直接调，store 用 Map 充，等待上限与节拍用假定时器推进。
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
import type Store from 'electron-store';
import type { UpdateStatus } from '@shared/api';

const electron = vi.hoisted(() => ({
  packaged: true,
  powerMonitor: { on: vi.fn(), off: vi.fn() },
}));

const handlers = vi.hoisted(
  () => new Map<string, (...args: unknown[]) => unknown>()
);

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.20.1',
    get isPackaged() {
      return electron.packaged;
    },
  },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    },
  },
  powerMonitor: electron.powerMonitor,
}));

import { UpdateManager } from '../src/main/updater';
import { IPC } from '@shared/channels';

const VERSION = '1.21.0';
const OFFLINE = new Error('net::ERR_INTERNET_DISCONNECTED');
const LIBRARY_FAILURE = { kind: 'library', message: OFFLINE.message };
const TIMEOUT = { kind: 'timeout' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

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

/** 假的 electron-store，三个方法是探针 */
function makeStore() {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn((key: string) => data.get(key)),
    set: vi.fn((key: string, value: unknown) => {
      data.set(key, value);
    }),
    delete: vi.fn((key: string) => data.delete(key)),
  };
}

type FakeStore = ReturnType<typeof makeStore>;

let updater: FakeUpdater;
let store: FakeStore;
let stopLocalServer: Mock<[], Promise<void>>;
let restartLocalServer: Mock<[], Promise<void>>;
let manager: UpdateManager;
let statuses: UpdateStatus[];

/** 让库下一次查到新版本 */
function willFind(version = VERSION): void {
  updater.checkForUpdates.mockImplementationOnce(async () => {
    updater.emit('update-available', { version });
    return {};
  });
}

/** 让库下一次查不到新版本 */
function willBeUpToDate(): void {
  updater.checkForUpdates.mockImplementationOnce(async () => {
    updater.emit('update-not-available', { version: '1.20.1' });
    return {};
  });
}

/** 让库下一次报错并拒绝 */
function willFail(mock: {
  mockImplementationOnce: (impl: () => Promise<any>) => unknown;
}): void {
  mock.mockImplementationOnce(async () => {
    updater.emit('error', OFFLINE);
    throw OFFLINE;
  });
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

/** 把状态推到发现新版本 */
async function reachAvailable(): Promise<void> {
  willFind();
  await manager.check(true);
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

/** 把状态推到正在重启，库的退出安装被探针截住，应用不会真的退出 */
async function reachRestarting(): Promise<void> {
  await reachDownloaded();
  await manager.install();
}

/** 睡醒监听的回调，start 以后才有 */
function resume(): () => void {
  return electron.powerMonitor.on.mock.calls.find(
    ([event]) => event === 'resume'
  )![1];
}

const states = () => statuses.map((s) => s.state);
const last = () => statuses.at(-1);

/** 用当前这套假的依赖造一个管理器 */
function makeManager(): UpdateManager {
  return new UpdateManager({
    updater: updater as unknown as AppUpdater,
    store: store as unknown as Store,
    broadcast: (status) => statuses.push(status),
    stopLocalServer,
    restartLocalServer,
  });
}

/**
 * 丢掉 beforeEach 里那个管理器，换一套启动配置重新起一个。
 * 它的定时器与唤醒监听一并清掉，不然两套节拍会叠在一起。
 */
function restartWith(packaged: boolean, random: number): UpdateManager {
  vi.clearAllTimers();
  electron.powerMonitor.on.mockReset();
  electron.powerMonitor.off.mockReset();
  electron.packaged = packaged;
  vi.spyOn(Math, 'random').mockReturnValue(random);
  manager = makeManager();
  manager.start();
  return manager;
}

beforeEach(() => {
  vi.useFakeTimers();
  // 启动延迟的随机部分固定成零，第一次检查正好落在 15 秒
  vi.spyOn(Math, 'random').mockReturnValue(0);
  electron.packaged = true;
  electron.powerMonitor.on.mockReset();
  electron.powerMonitor.off.mockReset();
  updater = makeUpdater();
  store = makeStore();
  stopLocalServer = vi.fn<[], Promise<void>>().mockResolvedValue(undefined);
  restartLocalServer = vi.fn<[], Promise<void>>().mockResolvedValue(undefined);
  statuses = [];
  manager = makeManager();
  manager.start();
});

afterEach(() => {
  vi.restoreAllMocks();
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
      IPC.UPDATER_IGNORE_UPDATE,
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

  describe('启动与节拍', () => {
    it('打包后 15 秒查第一次，之后每 6 小时查一次', async () => {
      await vi.advanceTimersByTimeAsync(15_000 - 1);
      expect(updater.checkForUpdates).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(6 * HOUR - 15_000);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(6 * HOUR);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(3);
    });

    it('启动延迟带随机，随机取一半时落在 22.5 秒', async () => {
      restartWith(true, 0.5);

      await vi.advanceTimersByTimeAsync(22_500 - 1);
      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    });

    it('睡醒时距上次不满 6 小时不查，满了查', async () => {
      await vi.advanceTimersByTimeAsync(15_000);
      const checkedAt = Date.now();
      updater.checkForUpdates.mockClear();

      // 合盖期间只有墙上时钟在走，定时器不跑，所以只拨系统时间不推进定时器
      vi.setSystemTime(checkedAt + HOUR);
      resume()();
      expect(updater.checkForUpdates).not.toHaveBeenCalled();

      vi.setSystemTime(checkedAt + 6 * HOUR);
      resume()();
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    });

    it('没打包时不起定时器也不听睡醒，手动检查直接得到 unsupported', async () => {
      restartWith(false, 0);

      await vi.advanceTimersByTimeAsync(12 * HOUR);
      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      expect(electron.powerMonitor.on).not.toHaveBeenCalled();

      updater.checkForUpdates.mockResolvedValueOnce(null);
      await manager.check(true);
      expect(last()).toEqual({
        state: 'error',
        step: 'check',
        failure: { kind: 'unsupported' },
      });
    });

    it('start 清掉和当前版本号相同的两条记录', () => {
      store.data.set('updateIgnoredVersion', '1.20.1');
      store.data.set('updateDownloadedVersion', '1.19.0');

      restartWith(true, 0);

      expect(store.data.get('updateIgnoredVersion')).toBeUndefined();
      expect(store.data.get('updateDownloadedVersion')).toBe('1.19.0');
    });

    it('安装时停掉定时器与唤醒监听，之后不再有检查进来', async () => {
      await reachRestarting();
      updater.checkForUpdates.mockClear();

      await vi.advanceTimersByTimeAsync(12 * HOUR);
      resume()();

      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      expect(electron.powerMonitor.off).toHaveBeenCalledWith(
        'resume',
        resume()
      );
    });
  });

  describe('应用自己查与手动查', () => {
    it('应用自己查不广播检查中，查到新版本广播', async () => {
      willFind();
      await manager.check(false);

      expect(states()).toEqual(['available']);
    });

    it('应用自己查到已是最新，下一次再查到没有变化就不广播', async () => {
      willBeUpToDate();
      await manager.check(false);
      willBeUpToDate();
      await manager.check(false);

      expect(states()).toEqual(['upToDate']);
    });

    it('应用自己查失败不广播，状态留在原处', async () => {
      willFail(updater.checkForUpdates);
      await manager.check(false);

      expect(statuses).toHaveLength(0);
      expect(manager.getStatus()).toEqual({ state: 'idle' });
    });

    it('手动查广播检查中，失败也广播', async () => {
      willBeUpToDate();
      await manager.check(true);
      expect(states()).toEqual(['checking', 'upToDate']);

      willFail(updater.checkForUpdates);
      await manager.check(true);
      expect(states()).toEqual(['checking', 'upToDate', 'checking', 'error']);
    });

    it('自动检查在跑时用户点，并入那一次并广播检查中', async () => {
      const finish = hold(updater.checkForUpdates);
      const first = manager.check(false);

      await manager.check(true);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(states()).toEqual(['checking']);

      updater.emit('update-available', { version: VERSION });
      finish();
      await first;
      expect(last()).toEqual({ state: 'available', version: VERSION });
    });

    it('并入的那一次失败时用户看得到', async () => {
      const finish = hold(updater.checkForUpdates);
      const first = manager.check(false);
      await manager.check(true);

      updater.emit('error', OFFLINE);
      finish();
      await first;

      expect(last()).toEqual({
        state: 'error',
        step: 'check',
        failure: LIBRARY_FAILURE,
      });
    });

    it.each([
      ['发现新版本', reachAvailable],
      ['下载完成', reachDownloaded],
      [
        '下载失败后',
        async () => {
          await reachAvailable();
          willFail(updater.downloadUpdate);
          await manager.download();
        },
      ],
      ['正在重启', reachRestarting],
    ])('应用自己在%s时不再查', async (_, arrange) => {
      await arrange();
      updater.checkForUpdates.mockClear();

      await manager.check(false);

      expect(updater.checkForUpdates).not.toHaveBeenCalled();
    });

    it('应用自己在检查失败后会接手再查', async () => {
      willFail(updater.checkForUpdates);
      await manager.check(true);
      updater.checkForUpdates.mockClear();

      willBeUpToDate();
      await manager.check(false);

      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(last()).toEqual({ state: 'upToDate' });
    });
  });

  describe('检查', () => {
    it('先广播检查中，查到新版本广播版本号', async () => {
      await reachAvailable();

      expect(states()).toEqual(['checking', 'available']);
      expect(last()).toEqual({ state: 'available', version: VERSION });
    });

    it('查不到新版本广播已是最新', async () => {
      willBeUpToDate();
      await manager.check(true);

      expect(states()).toEqual(['checking', 'upToDate']);
    });

    it('更新库报错落到检查失败并带上原文', async () => {
      willFail(updater.checkForUpdates);
      await manager.check(true);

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
      const first = manager.check(true);
      await manager.check(true);

      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(states()).toEqual(['checking']);

      finish();
      await first;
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
      expect(store.data.get('updateDownloadedVersion')).toBe(VERSION);
    });

    it('下载失败带原文，重试重新调库', async () => {
      await reachAvailable();
      willFail(updater.downloadUpdate);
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
      const pending = manager.check(true);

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

    it('应用自己查超时只记日志不广播', async () => {
      const finish = hold(updater.checkForUpdates);
      const pending = manager.check(false);

      await vi.advanceTimersByTimeAsync(60_000);
      finish();
      await pending;

      expect(statuses).toHaveLength(0);
    });

    it('检查超时后重试能重新进入检查中', async () => {
      const finish = hold(updater.checkForUpdates);
      const first = manager.check(true);
      await vi.advanceTimersByTimeAsync(60_000);

      updater.checkForUpdates.mockResolvedValueOnce({});
      await manager.check(true);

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

  describe('忽略', () => {
    it('发现新版本时忽略写 store 并回到未检查，自动查到同一版本不出声，手动查会再提', async () => {
      await reachAvailable();

      manager.ignore();

      expect(last()).toEqual({ state: 'idle' });
      expect(store.data.get('updateIgnoredVersion')).toBe(VERSION);

      willFind();
      await manager.check(false);
      expect(states()).toHaveLength(3);

      willFind();
      await manager.check(true);
      expect(states()).toEqual([
        'checking',
        'available',
        'idle',
        'checking',
        'available',
      ]);
    });

    it('正在下载时忽略取消令牌，晚到的进度和下载完成都不广播', async () => {
      await reachAvailable();
      const finish = hold(updater.downloadUpdate);
      const pending = manager.download();
      const token = updater.downloadUpdate.mock.calls[0][0];

      manager.ignore();

      expect(last()).toEqual({ state: 'idle' });
      expect(token.cancelled).toBe(true);

      updater.emit('download-progress', { percent: 20 });
      updater.emit('update-downloaded', {});
      finish();
      await pending;

      expect(states()).toEqual([
        'checking',
        'available',
        'downloading',
        'idle',
      ]);
      expect(store.data.has('updateDownloadedVersion')).toBe(false);
    });

    it('下载完成时忽略连下载完成的记录一起删掉', async () => {
      await reachDownloaded();
      expect(store.data.get('updateDownloadedVersion')).toBe(VERSION);

      manager.ignore();

      expect(last()).toEqual({ state: 'idle' });
      expect(store.data.has('updateDownloadedVersion')).toBe(false);
      expect(store.data.get('updateIgnoredVersion')).toBe(VERSION);
    });

    it.each([
      ['正在重启', reachRestarting],
      [
        '检查出错',
        async () => {
          willFail(updater.checkForUpdates);
          await manager.check(true);
        },
      ],
    ])('%s时忽略被拦下', async (_, arrange) => {
      await arrange();
      const before = manager.getStatus();

      manager.ignore();

      expect(manager.getStatus()).toBe(before);
      expect(store.data.has('updateIgnoredVersion')).toBe(false);
    });

    it('IPC 的忽略接到管理器上', async () => {
      await reachAvailable();

      handlers.get(IPC.UPDATER_IGNORE_UPDATE)!();

      expect(manager.getStatus()).toEqual({ state: 'idle' });
    });
  });

  describe('接上下载完成', () => {
    it('store 里有同版本号时，检查结束后直接接着下载到下载完成', async () => {
      store.data.set('updateDownloadedVersion', VERSION);
      updater.downloadUpdate.mockImplementationOnce(async () => {
        updater.emit('update-downloaded', {});
        return [];
      });

      willFind();
      await manager.check(false);

      expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
      expect(states()).toEqual(['available', 'downloading', 'downloaded']);
    });

    it('缓存被清掉时走真正的下载进度', async () => {
      store.data.set('updateDownloadedVersion', VERSION);
      updater.downloadUpdate.mockImplementationOnce(async () => {
        updater.emit('download-progress', { percent: 50 });
        updater.emit('update-downloaded', {});
        return [];
      });

      willFind();
      await manager.check(false);

      expect(states()).toEqual([
        'available',
        'downloading',
        'downloading',
        'downloaded',
      ]);
    });

    it('查到的不是记着的版本时不接', async () => {
      store.data.set('updateDownloadedVersion', '1.20.0');

      willFind();
      await manager.check(false);

      expect(updater.downloadUpdate).not.toHaveBeenCalled();
      expect(states()).toEqual(['available']);
    });

    it('手动查对上版本也会接上', async () => {
      store.data.set('updateDownloadedVersion', VERSION);
      updater.downloadUpdate.mockImplementationOnce(async () => {
        updater.emit('update-downloaded', {});
        return [];
      });

      willFind();
      await manager.check(true);

      expect(states()).toEqual([
        'checking',
        'available',
        'downloading',
        'downloaded',
      ]);
    });
  });

  describe('安装', () => {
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

      await manager.check(true);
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
          willFail(updater.downloadUpdate);
          await manager.download();
        },
      ],
    ])('%s不动', async (_, arrange) => {
      await arrange();

      await manager.install();

      expect(stopLocalServer).not.toHaveBeenCalled();
      expect(updater.quitAndInstall).not.toHaveBeenCalled();
      expect(states()).not.toContain('restarting');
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

      await manager.check(true);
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

    willBeUpToDate();
    await handlers.get(IPC.UPDATER_CHECK_FOR_UPDATES)!();

    expect(manager.getStatus()).toEqual({ state: 'upToDate' });
  });
});
