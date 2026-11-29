/**
 * @file main/updater.ts
 * @description 更新流程的唯一状态源
 * - 持有当前状态，接更新库的事件，经纯状态机推进，每次变化整份广播给所有窗口
 * - 注册 IPC，供渲染层查询状态与发起检查、下载、安装
 * - 更新库自己没有超时，检查、下载与安装交接各有一个等待上限，超时后库晚到的事件按当前进行中的那一步拦掉
 */
import { app, ipcMain } from 'electron';
import {
  CancellationToken,
  type AppUpdater,
  type ProgressInfo,
  type UpdateCheckResult,
  type UpdateInfo,
} from 'electron-updater';
import log from 'electron-log';
import { IPC } from '@shared/channels';
import type { UpdateFailure, UpdateStatus, UpdateStep } from '@shared/api';
import { reduceUpdateStatus, type UpdateEvent } from './update-state';

/** 一次检查最多等多久，更新库的检查没有取消接口，超时只是界面不再等它 */
const CHECK_TIMEOUT_MS = 60_000;
/** 下载多久没有新进度算停住，到了就取消这一次下载 */
const DOWNLOAD_STALL_MS = 60_000;
/** 点了重启并安装以后，应用多久还没退出算交接失败 */
const INSTALL_HANDOFF_MS = 30_000;

export interface UpdateManagerDeps {
  /** electron-updater 的实例，事件和方法都从这里来 */
  updater: AppUpdater;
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
  /** 最近一次检查查到的新版本号，开始下载时用 */
  private foundVersion: string | null = null;
  /** 正在跑的那一次检查，超时以后用户可能已经点了重试，靠它认出还是不是这一次 */
  private checkPromise: Promise<UpdateCheckResult | null> | null = null;
  /** 这一次下载的取消令牌，停住时取消它下载才真的停下 */
  private downloadToken: CancellationToken | null = null;
  /** 检查、下载与安装交接共用一个等待上限，同一时间只有一步在进行 */
  private stepTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: UpdateManagerDeps) {}

  /** 接上更新库并注册 IPC，在 app ready 后调用一次 */
  start(): void {
    const { updater } = this.deps;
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
    ipcMain.handle(IPC.UPDATER_CHECK_FOR_UPDATES, () => this.check());
    ipcMain.handle(IPC.UPDATER_DOWNLOAD_UPDATE, () => this.download());
    ipcMain.handle(IPC.UPDATER_INSTALL_UPDATE, () => this.install());
  }

  /** 取当前状态，给窗口刚挂载时的查询用 */
  getStatus(): UpdateStatus {
    return this.status;
  }

  /** 查一次更新 */
  async check(): Promise<void> {
    if (this.activity) return;
    if (!this.apply({ type: 'check' })) return;
    this.activity = 'check';
    this.armStep(CHECK_TIMEOUT_MS);
    const pending = this.deps.updater.checkForUpdates();
    this.checkPromise = pending;
    try {
      const result = await pending;
      // 没打包时库不发任何事件，直接给 null
      if (result === null) this.fail('check', { kind: 'unsupported' });
    } catch (error) {
      // 失败已经由 error 事件处理过，这里只吞掉同一个错误的 Promise 形态
      log.debug('[updater] check promise rejected after error event', error);
    } finally {
      // 超时以后用户可能已经点了重试，只有还是这一次在跑才收拾
      if (this.checkPromise === pending) {
        this.clearStepTimer();
        this.activity = null;
        this.checkPromise = null;
      }
    }
  }

  /** 下载查到的那个版本 */
  async download(): Promise<void> {
    if (this.activity || this.foundVersion === null) return;
    if (!this.apply({ type: 'download', version: this.foundVersion })) return;
    this.activity = 'download';
    const token = new CancellationToken();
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
    this.activity = 'install';
    log.info('[updater] installing update, stopping local server first');
    await this.deps.stopLocalServer();
    this.armStep(INSTALL_HANDOFF_MS);
    this.deps.updater.quitAndInstall();
  }

  private readonly onAvailable = (info: UpdateInfo): void => {
    if (this.activity !== 'check') {
      this.discard('update-available');
      return;
    }
    this.foundVersion = info.version;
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
    this.apply({ type: 'downloaded' });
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
    this.apply({ type: 'failed', step, failure });
    // 安装前已经停掉本机服务，没装成应用还要继续用
    if (step === 'install') void this.deps.restartLocalServer();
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

  /** 唯一改状态和广播的地方，事件被状态机拦下时记一条日志返回 false */
  private apply(event: UpdateEvent): boolean {
    const next = reduceUpdateStatus(this.status, event);
    if (next === this.status) {
      log.info(`[updater] event ${event.type} ignored in ${this.status.state}`);
      return false;
    }
    log.info(
      `[updater] ${describeStatus(this.status)} -> ${describeStatus(next)}`
    );
    this.status = next;
    this.deps.broadcast(next);
    return true;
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
