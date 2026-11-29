/**
 * @file main/updater.ts
 * @description 更新流程的唯一状态源
 * - 持有当前状态，接更新库的事件，经纯状态机推进，每次变化整份广播给所有窗口
 * - 注册 IPC，供渲染层查询状态与发起检查、下载、安装
 * - 更新库的 error 事件不带发生在哪一步，按当前进行中的那一步归因
 */
import { app, ipcMain } from 'electron';
import type { AppUpdater, ProgressInfo, UpdateInfo } from 'electron-updater';
import log from 'electron-log';
import { IPC } from '@shared/channels';
import type { UpdateFailure, UpdateStatus, UpdateStep } from '@shared/api';
import { reduceUpdateStatus, type UpdateEvent } from './update-state';

export interface UpdateManagerDeps {
  /** electron-updater 的实例，事件和方法都从这里来 */
  updater: AppUpdater;
  /** 状态一变推给所有窗口 */
  broadcast: (status: UpdateStatus) => void;
  /** 安装前停掉本机服务 */
  stopLocalServer: () => Promise<void>;
}

export class UpdateManager {
  private status: UpdateStatus = { state: 'idle' };
  /** 正在进行的那一步，没有在进行的事时为 null，更新库的 error 事件靠它归因 */
  private activity: UpdateStep | null = null;
  /** 最近一次检查查到的新版本号，开始下载时用 */
  private foundVersion: string | null = null;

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
    try {
      await this.deps.updater.checkForUpdates();
    } catch (error) {
      // 失败已经由 error 事件处理过，这里只吞掉同一个错误的 Promise 形态
      log.debug('[updater] check promise rejected after error event', error);
    } finally {
      this.activity = null;
    }
  }

  /** 下载查到的那个版本 */
  async download(): Promise<void> {
    if (this.activity || this.foundVersion === null) return;
    if (!this.apply({ type: 'download', version: this.foundVersion })) return;
    this.activity = 'download';
    try {
      await this.deps.updater.downloadUpdate();
    } catch (error) {
      // 同检查，失败走的是 error 事件
      log.debug('[updater] download promise rejected', error);
    }
  }

  /** 停掉本机服务后重启并安装，应用正常退出就到此为止 */
  async install(): Promise<void> {
    if (this.status.state !== 'downloaded') return;
    log.info('[updater] installing update, stopping local server first');
    await this.deps.stopLocalServer();
    this.deps.updater.quitAndInstall();
  }

  private readonly onAvailable = (info: UpdateInfo): void => {
    this.foundVersion = info.version;
    this.apply({ type: 'available', version: info.version });
  };

  private readonly onUpToDate = (): void => {
    this.foundVersion = null;
    this.apply({ type: 'upToDate' });
  };

  private readonly onProgress = (info: ProgressInfo): void => {
    this.apply({ type: 'progress', percent: info.percent });
  };

  private readonly onDownloaded = (): void => {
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
    this.activity = null;
    this.apply({ type: 'failed', step, failure });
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
      return `${status.state} ${status.version}`;
    case 'downloading':
      return `downloading ${status.version} ${status.progress}%`;
    case 'error':
      return `error ${status.step} ${status.failure.kind}`;
    default:
      return status.state;
  }
}
