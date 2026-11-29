/**
 * @file src/renderer/stores/updateStore.ts
 * @description 更新流程的渲染层镜像
 * 状态只在主进程一处记，这里只做订阅、查询和命令转发，自己不保存任何进度。
 * 界面上的更新卡片只读这里的 status。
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

interface UpdateStoreState {
  status: UpdateStatus;
  currentVersion: string;
  /** 先订阅再查询，应用挂载时调用一次 */
  init: () => void;
  check: () => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  /** 重试出错的那一步，方法名和 UpdateStep 的取值一致 */
  retry: () => Promise<void>;
}

export const useUpdateStore = create<UpdateStoreState>((set, get) => ({
  status: { state: 'idle' },
  currentVersion: '',

  init: () => {
    if (initialized) return;
    initialized = true;
    const updater = window.api?.updater;
    if (!updater) return;
    logger.info('[Update] subscribing to status changes and querying');
    updater.onStatusChange((status) => set({ status }));
    void updater.getStatus().then((status) => set({ status }));
    void updater.getVersion().then((currentVersion) => set({ currentVersion }));
  },

  check: async () => {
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

  retry: async () => {
    const { status } = get();
    if (status.state !== 'error') return;
    await get()[status.step]();
  },
}));
