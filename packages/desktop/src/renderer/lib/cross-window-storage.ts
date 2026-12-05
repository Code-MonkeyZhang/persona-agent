/**
 * @file lib/cross-window-storage.ts
 * @description 设置的跨窗口同步。主窗口和小窗同源，共用同一份 localStorage，但 zustand 的 persist 只在启动时读一次，一边改了另一边的内存状态不会变，靠 storage 事件补上
 * 悬停显示不走这条路，它的事实在主进程，托盘菜单也能改，两个窗口都从主进程推来的消息里跟上
 */

import { useSettingsStore } from '../stores/settingsStore';
import { useVoiceStore } from '../stores/voiceStore';
import { logger } from './logger';

/** 两边都读的持久化 store，改了要通知另一个窗口 */
const SHARED_STORES = [useSettingsStore, useVoiceStore] as const;

/**
 * 监听 storage 事件，key 对得上的 store 就重新读一遍 localStorage
 * - storage 事件只发给同源的其它文档，改动的那个窗口自己收不到，不用防自己触发自己
 * - 两个窗口都在入口绑一次
 * @returns 退订函数
 */
export function bindCrossWindowStorageSync(): () => void {
  const handleStorage = (event: StorageEvent): void => {
    for (const store of SHARED_STORES) {
      const name = store.persist.getOptions().name;
      // key 为空是整个 localStorage 被清了，所有 store 都重读
      if (event.key !== null && event.key !== name) continue;
      logger.info('storage-sync', `rehydrating ${name}`);
      void store.persist.rehydrate();
    }
  };
  window.addEventListener('storage', handleStorage);
  return () => window.removeEventListener('storage', handleStorage);
}

/**
 * 让 settingsStore 跟上主进程里的悬停显示，两个窗口都在入口绑一次
 * - 先订阅再查当前值。主进程发来的消息按发的顺序到达，这样查回来的值盖不掉之后推来的新值。反过来先查的话，查和订阅之间那一段的变化会漏掉
 * - 没有 window.api 时什么都不做
 */
export function bindHoverRevealSync(): void {
  const api = window.api?.miniWindow;
  if (!api) return;
  const apply = (enabled: boolean): void =>
    useSettingsStore.setState({ miniHoverReveal: enabled });
  api.onHoverRevealChanged(apply);
  void api.getHoverReveal().then(apply);
}
