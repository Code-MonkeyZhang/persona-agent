/**
 * @file main/updater.ts
 * @description 更新流程的唯一状态源
 * - 持有当前状态，接更新库的事件，经纯状态机推进，每次变化整份广播给所有窗口
 * - 注册 IPC，供渲染层查询状态与发起检查、下载、安装、忽略
 * - 打包以后按节拍自己检查，启动后一次、每隔一段一次、电脑睡醒时补一次
 * - 更新库自己没有超时，检查、下载与安装交接各有一个等待上限，超时后库晚到的事件按当前进行中的那一步拦掉
 */
import { app, ipcMain, powerMonitor } from 'electron';
import pkg from 'electron-updater';
import type {
  AppUpdater,
  CancellationToken,
  ProgressInfo,
  UpdateCheckResult,
  UpdateInfo,
} from 'electron-updater';
import type Store from 'electron-store';
import log from 'electron-log';
import { IPC } from '@shared/channels';
import type { UpdateFailure, UpdateStatus, UpdateStep } from '@shared/api';
import {
  checkStartsFrom,
  reduceUpdateStatus,
  type UpdateEvent,
} from './update-state';

/**
 * electron-updater 是 CommonJS 包，autoUpdater 挂在 exports 的 getter 上。
 * 主进程是 ESM，具名导入要靠 Node 静态分析认出这个名字，认不出时应用在加载阶段就抛错，
 * 所以值一律从默认导出上解构，类型走 import type，构造函数另起一个名字，不和类型重名。
 */
const { CancellationToken: CancellationTokenCtor } = pkg;

/** 启动后等多久查第一次，再加一段随机，不让所有用户同一秒去问 GitHub */
const STARTUP_DELAY_MS = 15_000;
const STARTUP_JITTER_MS = 15_000;
/** 之后每隔多久查一次，电脑睡醒时距上次满这个时长也补查 */
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** 一次检查最多等多久，更新库的检查没有取消接口，超时只是界面不再等它 */
const CHECK_TIMEOUT_MS = 60_000;
/** 下载多久没有新进度算停住，到了就取消这一次下载 */
const DOWNLOAD_STALL_MS = 60_000;
/** 点了重启并安装以后，应用多久还没退出算交接失败 */
const INSTALL_HANDOFF_MS = 30_000;
/** 点过忽略的版本，应用自己查到它不再提 */
const STORE_IGNORED_VERSION = 'updateIgnoredVersion';
/** 下载完成的版本，下次启动检查对上就接着回到下载完成 */
const STORE_DOWNLOADED_VERSION = 'updateDownloadedVersion';

export interface UpdateManagerDeps {
  /** electron-updater 的实例，事件和方法都从这里来 */
  updater: AppUpdater;
  /** electron-store，记忽略过的版本和下载完成的版本 */
  store: Store;
  /** 状态一变推给所有窗口 */
  broadcast: (status: UpdateStatus) => void;
  /** 安装前停掉本机服务 */
  stopLocalServer: () => Promise<void>;
  /** 安装失败以后把本机服务拉回来 */
  restartLocalServer: () => Promise<void>;
}

export class UpdateManager {
  private status: UpdateStatus = { state: 'idle' };
  /** 正在进行的那一步，没有在进行的事时为 null，更新库晚到的事件靠它拦 */
  private activity: UpdateStep | null = null;
  /** 用户是否在等这一次检查的结果，等的话检查中与失败都显示出来 */
  private watched = false;
  /** 最近一次检查查到的新版本号，开始下载时用 */
  private foundVersion: string | null = null;
  /** 这次检查查到的版本上次下载过，检查结束后直接接着下载 */
  private restoreOnCheck = false;
  /** 正在跑的那一次检查，超时以后用户可能已经点了重试，靠它认出还是不是这一次 */
  private checkPromise: Promise<UpdateCheckResult | null> | null = null;
  /** 这一次下载的取消令牌，停住时取消它下载才真的停下 */
  private downloadToken: CancellationToken | null = null;
  /** 检查、下载与安装交接共用一个等待上限，同一时间只有一步在进行 */
  private stepTimer: ReturnType<typeof setTimeout> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  /** 最近一次检查的时刻，睡醒时据此判断要不要补查 */
  private lastCheckedAt = 0;
  private readonly resumeHandler = (): void => {
    if (Date.now() - this.lastCheckedAt >= CHECK_INTERVAL_MS) {
      void this.check(false);
    }
  };

  constructor(private readonly deps: UpdateManagerDeps) {}

  /** 接上更新库、注册 IPC 并起定时器，在 app ready 后调用一次 */
  start(): void {
    const { updater, store } = this.deps;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.logger = log;
    updater.on('update-available', this.onAvailable);
    updater.on('update-not-available', this.onUpToDate);
    updater.on('download-progress', this.onProgress);
    updater.on('update-downloaded', this.onDownloaded);
    updater.on('error', this.onError);

    ipcMain.handle(IPC.UPDATER_GET_VERSION, () => app.getVersion());
    ipcMain.handle(IPC.UPDATER_GET_STATUS, () => this.status);
    ipcMain.handle(IPC.UPDATER_CHECK_FOR_UPDATES, () => this.check(true));
    ipcMain.handle(IPC.UPDATER_DOWNLOAD_UPDATE, () => this.download());
    ipcMain.handle(IPC.UPDATER_INSTALL_UPDATE, () => this.install());
    ipcMain.handle(IPC.UPDATER_IGNORE_UPDATE, () => this.ignore());

    // 装好以后记录不该留着，和当前版本号相同的两条记录清掉
    const current = app.getVersion();
    for (const key of [STORE_IGNORED_VERSION, STORE_DOWNLOADED_VERSION]) {
      if (store.get(key) === current) store.delete(key);
    }
    if (!app.isPackaged) {
      log.info('[updater] not packaged, scheduled checks disabled');
      return;
    }
    // 节拍从现在起算，刚启动就合盖再打开不会和启动那一次撞车
    this.lastCheckedAt = Date.now();
    this.startupTimer = setTimeout(
      () => void this.check(false),
      STARTUP_DELAY_MS + Math.random() * STARTUP_JITTER_MS
    );
    this.intervalTimer = setInterval(
      () => void this.check(false),
      CHECK_INTERVAL_MS
    );
    powerMonitor.on('resume', this.resumeHandler);
    log.info('[updater] scheduled checks enabled');
  }

  /** 取当前状态，给窗口刚挂载时的查询用 */
  getStatus(): UpdateStatus {
    return this.status;
  }

  /**
   * 查一次更新。
   * watched 为 true 是用户点的，界面显示检查中，失败也显示出来。
   * 为 false 是应用自己查，检查中不发布，失败只写日志，等下一个节拍。
   */
  async check(watched: boolean): Promise<void> {
    if (this.checkPromise) {
      // 已经有一次在跑，库会把后一次并到前一次上，这里只把用户是否在等结果记下
      this.watched ||= watched;
      if (this.watched && this.status.state !== 'checking') {
        this.apply({ type: 'check' });
      }
      return;
    }
    if (!this.canStartCheck(watched)) return;
    this.activity = 'check';
    this.watched = watched;
    this.lastCheckedAt = Date.now();
    this.armStep(CHECK_TIMEOUT_MS);
    const pending = this.deps.updater.checkForUpdates();
    this.checkPromise = pending;
    try {
      const result = await pending;
      // 没打包时库不发任何事件，直接给 null
      if (result === null) {
        this.fail('check', { kind: 'unsupported' });
      } else if (this.restoreOnCheck) {
        // 上次下好的正是这个版本，安装包多半还在缓存里，接着下载会直接拿到下载完成
        this.restoreOnCheck = false;
        this.activity = null;
        await this.download();
      }
    } catch (error) {
      // 失败已经由 error 事件处理过，这里只吞掉同一个错误的 Promise 形态
      log.debug('[updater] check promise rejected after error event', error);
    } finally {
      // 超时以后用户可能已经点了重试，只有还是这一次在跑才收拾
      if (this.checkPromise === pending) {
        this.clearStepTimer();
        if (this.activity === 'check') this.activity = null;
        this.checkPromise = null;
      }
    }
  }

  /** 下载查到的那个版本 */
  async download(): Promise<void> {
    if (this.activity || this.foundVersion === null) return;
    if (!this.apply({ type: 'download', version: this.foundVersion })) return;
    this.activity = 'download';
    const token = new CancellationTokenCtor();
    this.downloadToken = token;
    this.armStep(DOWNLOAD_STALL_MS);
    try {
      await this.deps.updater.downloadUpdate(token);
    } catch (error) {
      // 失败走的是 error 事件，取消是我们自己发起的，状态都已经处理过
      log.debug('[updater] download promise rejected', error);
    }
  }

  /**
   * 停掉本机服务后重启并安装，应用正常退出就到此为止。
   * 库在 mac 上先让 Squirrel 从本机代理取包再退出，在 Windows 上拉起安装器再退出，两边的失败都经 error 事件回来。
   */
  async install(): Promise<void> {
    if (this.activity || this.foundVersion === null) return;
    if (!this.apply({ type: 'restart', version: this.foundVersion })) return;
    this.stopScheduling();
    this.activity = 'install';
    log.info('[updater] installing update, stopping local server first');
    await this.deps.stopLocalServer();
    this.armStep(INSTALL_HANDOFF_MS);
    this.deps.updater.quitAndInstall();
  }

  /**
   * 忽略当前查到的版本，发现新版本、正在下载、下载完成三种状态下接。
   * 正在重启时不接，安装已经在进行，出错时也不接，那里只有重试。
   */
  ignore(): void {
    const version = this.foundVersion;
    // 只有查到过版本才会落在能忽略的三种状态里
    if (version === null) return;
    const wasDownloading = this.status.state === 'downloading';
    if (!this.apply({ type: 'ignored' })) return;
    this.deps.store.set(STORE_IGNORED_VERSION, version);
    log.info(`[updater] version ${version} ignored`);
    // 下载完成以后忽略，记下的下载完成版本一起删掉，否则下次启动又接回下载完成
    if (this.deps.store.get(STORE_DOWNLOADED_VERSION) === version) {
      this.deps.store.delete(STORE_DOWNLOADED_VERSION);
    }
    // 正在下载时忽略，把这一次下载真正停下，晚到的进度靠 activity 拦掉
    if (wasDownloading) {
      this.clearStepTimer();
      this.downloadToken?.cancel();
      this.activity = null;
    }
  }

  private readonly onAvailable = (info: UpdateInfo): void => {
    if (this.activity !== 'check') {
      this.discard('update-available');
      return;
    }
    const { store } = this.deps;
    this.foundVersion = info.version;
    this.restoreOnCheck = info.version === store.get(STORE_DOWNLOADED_VERSION);
    // 应用自己查到的正好是忽略过的版本不出声，用户手动查照常提，接上下载完成的那一次不在此列
    const silent =
      !this.watched &&
      !this.restoreOnCheck &&
      info.version === store.get(STORE_IGNORED_VERSION);
    if (silent) {
      log.info(`[updater] auto check found ignored version ${info.version}`);
      return;
    }
    this.apply({ type: 'available', version: info.version });
  };

  private readonly onUpToDate = (): void => {
    if (this.activity !== 'check') {
      this.discard('update-not-available');
      return;
    }
    this.foundVersion = null;
    this.apply({ type: 'upToDate' });
  };

  private readonly onProgress = (info: ProgressInfo): void => {
    if (this.activity !== 'download') {
      this.discard('download-progress');
      return;
    }
    // 有新进度就把停表重拨
    this.armStep(DOWNLOAD_STALL_MS);
    this.apply({ type: 'progress', percent: info.percent });
  };

  private readonly onDownloaded = (): void => {
    if (this.activity !== 'download') {
      this.discard('update-downloaded');
      return;
    }
    this.clearStepTimer();
    this.activity = null;
    const next = this.apply({ type: 'downloaded' });
    // 记下版本号，没点重启并安装就退出的话下次启动能接上
    if (next?.state === 'downloaded') {
      this.deps.store.set(STORE_DOWNLOADED_VERSION, next.version);
      log.info(`[updater] version ${next.version} downloaded`);
    }
  };

  /** 没有进行中的事时不知道错的是哪一步，只记日志 */
  private readonly onError = (error: Error): void => {
    log.error(`[updater] library error: ${error.message}`);
    if (this.activity === null) return;
    this.fail(this.activity, { kind: 'library', message: error.message });
  };

  /** 所有出错的汇合点 */
  private fail(step: UpdateStep, failure: UpdateFailure): void {
    this.clearStepTimer();
    this.activity = null;
    if (step === 'download') this.downloadToken?.cancel();
    if (step === 'check') this.checkPromise = null;
    // 应用自己查的失败只写日志，界面上不出
    if (step === 'check' && !this.watched) {
      log.warn(`[updater] auto check failed, ${failure.kind}`);
      return;
    }
    this.apply({ type: 'failed', step, failure });
    // 安装前已经停掉本机服务，没装成应用还要继续用
    if (step === 'install') void this.deps.restartLocalServer();
  }

  /** 一步没完不接下一步。能不能查由状态机答，用户点的时候顺带把检查中发布出去 */
  private canStartCheck(watched: boolean): boolean {
    if (this.activity) return false;
    return watched
      ? this.apply({ type: 'check' }) !== null
      : checkStartsFrom(this.status);
  }

  /** 停掉启动与间隔两个定时器和唤醒监听，重启期间不再有检查进来 */
  private stopScheduling(): void {
    if (this.startupTimer !== null) clearTimeout(this.startupTimer);
    if (this.intervalTimer !== null) clearInterval(this.intervalTimer);
    this.startupTimer = null;
    this.intervalTimer = null;
    powerMonitor.off('resume', this.resumeHandler);
  }

  /** 起这一步的等待上限，到点了按当前进行中的那一步落到对应的失败 */
  private armStep(ms: number): void {
    this.clearStepTimer();
    this.stepTimer = setTimeout(() => {
      this.stepTimer = null;
      const step = this.activity;
      if (step === null) return;
      log.warn(`[updater] ${step} timed out after ${ms} ms`);
      this.fail(step, { kind: 'timeout' });
    }, ms);
  }

  private clearStepTimer(): void {
    if (this.stepTimer === null) return;
    clearTimeout(this.stepTimer);
    this.stepTimer = null;
  }

  /** 更新库晚到的事件，当前进行中的不是它那一步时丢掉 */
  private discard(event: string): void {
    log.debug(
      `[updater] ${event} dropped, activity is ${this.activity ?? 'none'}`
    );
  }

  /** 唯一改状态和广播的地方，事件被状态机拦下时记一条日志返回 null */
  private apply(event: UpdateEvent): UpdateStatus | null {
    const next = reduceUpdateStatus(this.status, event);
    if (next === this.status) {
      log.info(`[updater] event ${event.type} ignored in ${this.status.state}`);
      return null;
    }
    log.info(
      `[updater] ${describeStatus(this.status)} -> ${describeStatus(next)}`
    );
    this.status = next;
    this.deps.broadcast(next);
    return next;
  }
}

/** 日志用的状态摘要，带上该状态携带的版本号、进度或原因 */
function describeStatus(status: UpdateStatus): string {
  switch (status.state) {
    case 'available':
    case 'downloaded':
    case 'restarting':
      return `${status.state} ${status.version}`;
    case 'downloading':
      return `downloading ${status.version} ${status.progress}%`;
    case 'error':
      return `error ${status.step} ${status.failure.kind}`;
    default:
      return status.state;
  }
}
