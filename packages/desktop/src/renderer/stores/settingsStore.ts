/**
 * @file stores/settingsStore.ts
 * @description 渲染层界面偏好设置，localStorage 持久化，跨重启保留。小窗的开关、悬停显示和小窗置顶除外，它们的事实在主进程，这里只是镜像
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MiniScale } from '@shared/mini-window';
import { logger } from '../lib/logger';
import type { SpriteCrop } from '../lib/spriteCrop';

interface SettingsStore {
  /** 聊天消息里「查看思考过程」入口是否显示，关掉只是不渲染入口，消息数据不动 */
  thoughtProcessVisible: boolean;
  /** 陪伴立绘的呼吸动画开关，默认开启，关闭后立绘完全静止，按设备本地存不进服务端 */
  breathEnabled: boolean;
  /** 思考气泡开关，默认开启，关闭后生成期间头顶不再冒思考气泡，情绪气泡不受影响，按设备本地存不进服务端 */
  thinkingBubbleEnabled: boolean;
  /** 聊天页最后一次点选的模型所在的供应商，模型选择器据此把它排第三段，只在聊天页点选时写入 */
  lastUsedProviderId: string | undefined;
  /** 小窗立绘的截法，默认半身 */
  miniSpriteCrop: SpriteCrop;
  /** 小窗立绘的呼吸，和聊天设置的 breathEnabled 各管各的，默认开 */
  miniBreathEnabled: boolean;
  /** 开着时小窗左边的按钮和输入框鼠标挪上去才出现，关掉就一直在，默认关。事实在主进程，托盘的右键菜单和小窗自己的右键菜单也能改，这里的值由主进程推过来 */
  miniHoverReveal: boolean;
  /** 开着时小窗浮在别的窗口上面，切到别的应用也不退，默认关。事实在主进程，这里的值由主进程推过来 */
  miniAlwaysOnTop: boolean;
  /** 小窗开着没，默认关。事实在主进程，侧边栏的入口和托盘菜单也能改，这里的值由主进程推过来 */
  miniOpen: boolean;
  /** 小窗缩放档位，五档之一，默认 1 */
  miniScale: MiniScale;
  setThoughtProcessVisible: (visible: boolean) => void;
  setBreathEnabled: (enabled: boolean) => void;
  setThinkingBubbleEnabled: (enabled: boolean) => void;
  setLastUsedProviderId: (providerId: string) => void;
  setMiniSpriteCrop: (crop: SpriteCrop) => void;
  setMiniBreathEnabled: (enabled: boolean) => void;
  setMiniHoverReveal: (enabled: boolean) => void;
  setMiniAlwaysOnTop: (enabled: boolean) => void;
  setMiniOpen: (open: boolean) => void;
  setMiniScale: (scale: MiniScale) => void;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      thoughtProcessVisible: true,
      breathEnabled: true,
      thinkingBubbleEnabled: true,
      lastUsedProviderId: undefined,
      miniSpriteCrop: 'half',
      miniBreathEnabled: true,
      miniHoverReveal: false,
      miniAlwaysOnTop: false,
      miniOpen: false,
      miniScale: 1,

      setThoughtProcessVisible: (visible) => {
        set({ thoughtProcessVisible: visible });
        logger.info(`[Settings] thought process visibility: ${visible}`);
      },

      setBreathEnabled: (enabled) => {
        set({ breathEnabled: enabled });
        logger.info(`[Settings] breath animation: ${enabled}`);
      },

      setThinkingBubbleEnabled: (enabled) => {
        set({ thinkingBubbleEnabled: enabled });
        logger.info(`[Settings] thinking bubble: ${enabled}`);
      },

      setLastUsedProviderId: (providerId) => {
        set({ lastUsedProviderId: providerId });
        logger.info(`[Settings] last used provider: ${providerId}`);
      },

      setMiniSpriteCrop: (crop) => {
        set({ miniSpriteCrop: crop });
        logger.info(`[Settings] mini sprite crop: ${crop}`);
      },

      setMiniBreathEnabled: (enabled) => {
        set({ miniBreathEnabled: enabled });
        logger.info(`[Settings] mini breath animation: ${enabled}`);
      },

      /** 悬停显示的事实只在主进程，这里只把新值报过去，值等主进程推回来才变，日志也记在主进程 */
      setMiniHoverReveal: (enabled) => {
        void window.api?.miniWindow.setHoverReveal(enabled);
      },

      /** 小窗置顶的事实只在主进程，这里只把新值报过去，值等主进程推回来才变，日志也记在主进程 */
      setMiniAlwaysOnTop: (enabled) => {
        void window.api?.miniWindow.setAlwaysOnTop(enabled);
      },

      /** 小窗的开关只在主进程，开走切换，关走隐藏，值等主进程推回来才变 */
      setMiniOpen: (open) => {
        const mini = window.api?.miniWindow;
        if (!mini) return;
        void (open ? mini.toggle() : mini.close());
      },

      /** 档位改了顺手告诉主进程，小窗开着时它跟着改窗口大小 */
      setMiniScale: (scale) => {
        set({ miniScale: scale });
        void window.api?.miniWindow.setScale(scale);
        logger.info(`[Settings] mini scale: ${scale}`);
      },
    }),
    {
      name: 'settings-store',
      partialize: (state) => ({
        thoughtProcessVisible: state.thoughtProcessVisible,
        breathEnabled: state.breathEnabled,
        thinkingBubbleEnabled: state.thinkingBubbleEnabled,
        lastUsedProviderId: state.lastUsedProviderId,
        miniSpriteCrop: state.miniSpriteCrop,
        miniBreathEnabled: state.miniBreathEnabled,
        miniScale: state.miniScale,
      }),
    }
  )
);
