/**
 * @file src/renderer/stores/updateStore.ts
 * @description 更新流程的渲染层镜像
 * 状态只在主进程一处记，这里只做订阅、查询和命令转发，自己不保存任何进度。
 * 通用设置的卡片和右下角的卡片都只读这里的 status，两处绿点只读同一个判定。
 * 右下角卡片按 Esc 以后暂不查看的标记记在这里，只活在这一次运行里。
 */

import { create } from 'zustand';
import type { UpdateStatus } from '@shared/api';
import { logger } from '../lib/logger';

/** init 只跑一次的守卫，StrictMode 双挂载不产生重复订阅 */
let initialized = false;

/** 更新源所在的仓库，和 electron-builder 的 publish 配置一致，改一处时另一处跟着改 */
const RELEASE_REPO = 'Code-MonkeyZhang/persona-agent';

/** 某个版本的 Release 页面，tag 是 v 加版本号，发版脚本打的就是这个名字 */
export function releasePageUrl(version: string): string {
  return `https://github.com/${RELEASE_REPO}/releases/tag/v${version}`;
}

/** 有事没做完要用户处理，发现新版本和下载完成时为 true，绿点据此亮 */
export function updatePending(status: UpdateStatus): boolean {
  return status.state === 'available' || status.state === 'downloaded';
}

interface UpdateStoreState {
  status: UpdateStatus;
  currentVersion: string;
  /** 按 Esc 暂不查看右下角的卡片。同一个版本这一次运行里一直留着，换了版本、变成不带版本的状态或者用户手动查时清掉 */
  dismissed: boolean;
  /** 先订阅再查询，应用挂载时调用一次 */
  init: () => void;
  dismiss: () => void;
  check: () => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  ignore: () => Promise<void>;
  /** 重试出错的那一步，方法名和 UpdateStep 的取值一致 */
  retry: () => Promise<void>;
}

export const useUpdateStore = create<UpdateStoreState>((set, get) => ({
  status: { state: 'idle' },
  currentVersion: '',
  dismissed: false,

  init: () => {
    if (initialized) return;
    initialized = true;
    const updater = window.api?.updater;
    if (!updater) return;
    logger.info('[Update] subscribing to status changes and querying');
    updater.onStatusChange((status) =>
      set((s) => ({
        status,
        dismissed: staysHidden(status, s.status, s.dismissed),
      }))
    );
    void updater.getStatus().then((status) => set({ status }));
    void updater.getVersion().then((currentVersion) => set({ currentVersion }));
  },

  dismiss: () => {
    logger.info('[Update] notice dismissed for this run');
    set({ dismissed: true });
  },

  check: async () => {
    // 用户自己来问，顺手把收起的卡片重新拿出来
    set({ dismissed: false });
    logger.info('[Update] check requested');
    await window.api?.updater.checkForUpdates();
  },

  download: async () => {
    logger.info('[Update] download requested');
    await window.api?.updater.downloadUpdate();
  },

  install: async () => {
    logger.info('[Update] install requested');
    await window.api?.updater.installUpdate();
  },

  ignore: async () => {
    logger.info('[Update] ignore requested');
    await window.api?.updater.ignoreUpdate();
  },

  retry: async () => {
    const { status } = get();
    if (status.state !== 'error') return;
    await get()[status.step]();
  },
}));

/** 两处绿点共用，亮的规则只写一遍 */
export function useUpdatePending(): boolean {
  return useUpdateStore((s) => updatePending(s.status));
}

/** 状态带着的版本号，未检查、检查中、已是最新和出错没有版本 */
function versionOf(status: UpdateStatus): string | undefined {
  switch (status.state) {
    case 'available':
    case 'downloading':
    case 'downloaded':
    case 'restarting':
      return status.version;
    default:
      return undefined;
  }
}

/**
 * 按 Esc 收起的卡片要不要继续收着。
 * 同一个版本的状态怎么变都收着，正在下载变成下载完成卡片也不出来。
 * 换了版本、变成不带版本号的状态时重新出现，所以正在进行的下载或安装出了错卡片一定出来。
 */
function staysHidden(
  next: UpdateStatus,
  prev: UpdateStatus,
  dismissed: boolean
): boolean {
  if (!dismissed) return false;
  const version = versionOf(next);
  return version !== undefined && version === versionOf(prev);
}
