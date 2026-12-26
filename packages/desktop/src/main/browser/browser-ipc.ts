/**
 * @fileoverview 浏览器页的 IPC 注册与状态推送。
 *
 * 注册一次不随窗口重建。渲染层的动作转给引擎，界面状态与遮盖期间的定帧推给主窗口。
 * 页面区位置与遮盖通知是渲染层主动上报的两条单向消息，每秒可能来上百次，载荷形状不对时记一条 warn 后丢弃。
 */

import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import log from 'electron-log';
import { IPC } from '@shared/channels';
import { isBrowserTravel, isBrowserViewport } from '@shared/browser';
import type { BrowserEngine } from './engine';

/**
 * 注册浏览器页的全部通道。
 * @param engine - 浏览器引擎，状态的事实在它那里
 * @param getMainWindow - 取主窗口，状态只推给它，窗口不在时丢弃
 */
export function registerBrowserIpc(
  engine: BrowserEngine,
  getMainWindow: () => BrowserWindow | null
): void {
  /** 向主窗口推一条消息，主窗口真关闭后没有收件人 */
  const push = (channel: string, ...args: unknown[]): void => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
  };

  ipcMain.handle(IPC.BROWSER_GET_STATE, () => engine.uiState());
  ipcMain.handle(IPC.BROWSER_CREATE_TAB, () => engine.createUserTab());

  ipcMain.handle(IPC.BROWSER_CLOSE_TAB, (_event, id: unknown) => {
    if (typeof id === 'string') engine.closeTab(id);
  });
  ipcMain.handle(IPC.BROWSER_ACTIVATE_TAB, (_event, id: unknown) => {
    if (typeof id === 'string') engine.activateTab(id);
  });
  ipcMain.handle(IPC.BROWSER_NAVIGATE, (_event, input: unknown) => {
    if (typeof input === 'string') return engine.navigate(input);
  });
  ipcMain.handle(IPC.BROWSER_TRAVEL, (_event, id: unknown, action: unknown) => {
    if (typeof id === 'string' && isBrowserTravel(action)) {
      engine.travel(id, action);
    }
  });

  ipcMain.on(IPC.BROWSER_SET_VIEWPORT, (_event, viewport: unknown) => {
    if (viewport !== null && !isBrowserViewport(viewport)) {
      log.warn(`[browser-ipc] dropped a viewport of wrong shape`, { viewport });
      return;
    }
    engine.setViewport(viewport);
  });
  ipcMain.on(IPC.BROWSER_SET_OCCLUDED, (_event, occluded: unknown) => {
    if (typeof occluded !== 'boolean') {
      log.warn(`[browser-ipc] dropped an occlusion notice of wrong type`, {
        occluded,
      });
      return;
    }
    engine.setOccluded(occluded);
  });

  engine.onStateChange((state) => push(IPC.BROWSER_CHANGED, state));
  engine.onPlaceholder((dataUrl) => push(IPC.BROWSER_PLACEHOLDER, dataUrl));
}
