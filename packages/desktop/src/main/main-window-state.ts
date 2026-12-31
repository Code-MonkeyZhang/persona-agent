/**
 * @fileoverview 主窗口记住的状态，位置、大小、是否最大化和界面缩放倍数。默认值和校验是纯函数，MainWindowState 负责读写 electron-store
 * 校验规则照搬 VS Code 1.151.1 的 validateWindowState，见其源码 src/vs/platform/windows/electron-main/windows.ts
 */

import { screen } from 'electron';
import type { BrowserWindow, Display, Rectangle } from 'electron';
import type Store from 'electron-store';
import log from 'electron-log';
import { describeBounds, isOnAnyWorkArea } from './mini-window-layout';

/**
 * 主窗口的尺寸，单位是没有缩放时的像素
 * - 默认大小和 VS Code 的空窗口一样
 * - 最小大小和 VS Code 一致。屏幕比窗口小时系统会把窗口压进可用区域，前提是最小大小允许
 */
export const MAIN_WINDOW = {
  defaultWidth: 1200,
  defaultHeight: 800,
  minWidth: 400,
  minHeight: 270,
} as const;

/** 状态记在 store 里的键，整条状态存成一个对象 */
const STATE_KEY = 'mainWindowState';

/** 单显示器时窗口的右沿或者底沿至少要露出的像素，露着这么多用户才抓得回来 */
const MIN_VISIBLE = 128;

/** 主窗口记住的状态。最大化、最小化或者全屏时记的是还原以后的位置和大小 */
export interface WindowState {
  x: number;
  y: number;
  width: number;
  height: number;
  /** 上次存的时候窗口是不是最大化 */
  maximized: boolean;
  /**
   * 界面缩放倍数的原值
   * - Chromium 自己按页面地址记住缩放，Electron 自带菜单的放大缩小改的就是它那份，它有记录时以它为准
   * - 这里存的值只在它没有记录时用上，比如程序换了安装路径
   */
  zoomFactor: number;
}

/** 默认状态：默认大小摆在给定显示器的正中，不最大化，不缩放 */
export function defaultWindowState(display: Display): WindowState {
  const { x, y, width, height } = display.bounds;
  return {
    // 坐标取整，Electron 不喜欢带小数的坐标
    x: Math.round(x + width / 2 - MAIN_WINDOW.defaultWidth / 2),
    y: Math.round(y + height / 2 - MAIN_WINDOW.defaultHeight / 2),
    width: MAIN_WINDOW.defaultWidth,
    height: MAIN_WINDOW.defaultHeight,
    maximized: false,
    zoomFactor: 1,
  };
}

/**
 * 校验一条状态，能用就返回修正后的，不能用返回 undefined
 * - 宽高或者缩放倍数不是正数，不能用
 * - 单显示器时收进工作区
 * - 多显示器时只要求落在某一块的工作区上，露出一部分也算，不动数值
 */
export function validateWindowState(
  state: WindowState,
  displays: readonly Display[]
): WindowState | undefined {
  if (state.width <= 0 || state.height <= 0 || state.zoomFactor <= 0) {
    return undefined;
  }
  const areas = workingAreas(displays);
  if (displays.length > 1) {
    return isOnAnyWorkArea(state, areas) ? state : undefined;
  }
  const [area] = areas;
  return area ? fitToWorkingArea(state, area) : state;
}

/** 存下来的值是不是一条完整的状态。x y width height zoomFactor 都得是数，maximized 得是布尔，缺一个都算不是 */
function isWindowState(value: unknown): value is WindowState {
  if (typeof value !== 'object' || value === null) return false;
  const { x, y, width, height, maximized, zoomFactor } = value as Record<
    string,
    unknown
  >;
  return (
    [x, y, width, height, zoomFactor].every(
      (field) => typeof field === 'number'
    ) && typeof maximized === 'boolean'
  );
}

/**
 * 单显示器上的修正，规则照搬 VS Code
 * - 宽高不超过工作区
 * - 左沿和上沿不出工作区
 * - 右沿和底沿至少露出 MIN_VISIBLE，不够就贴到工作区的右边或者底下
 * 宽高先收过，贴边以后左沿和上沿仍在工作区里，不用再查一遍
 */
function fitToWorkingArea(state: WindowState, area: Rectangle): WindowState {
  const width = Math.min(state.width, area.width);
  const height = Math.min(state.height, area.height);
  let x = Math.max(state.x, area.x);
  let y = Math.max(state.y, area.y);
  if (x > area.x + area.width - MIN_VISIBLE) x = area.x + area.width - width;
  if (y > area.y + area.height - MIN_VISIBLE) y = area.y + area.height - height;
  return { ...state, x, y, width, height };
}

/**
 * 每块显示器的工作区
 * - 优先用工作区，任务栏可能停在任何一边
 * - 数值不是正的就退回整块屏幕，Linux 的 X11 会话偶尔报出错误的大小
 * - 两样都报不出数的显示器不进列表
 */
function workingAreas(displays: readonly Display[]): Rectangle[] {
  return displays.flatMap(({ workArea, bounds }) => {
    if (workArea.width > 0 && workArea.height > 0) return [workArea];
    return bounds.width > 0 && bounds.height > 0 ? [bounds] : [];
  });
}

/**
 * 主窗口状态的存取
 * - 整条状态在 electron-store 里只存一份
 * - 读的时候校验，存的不完整或者不能用就退回默认状态
 * - 写在窗口失焦和关闭时各来一次，事件由入口挂
 */
export class MainWindowState {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  /**
   * 读上次存的状态，校验以后交给建窗
   * - 没存过或者存的不是一条完整的状态，从默认状态出发
   * - 校验不过，比如存的位子落在所有显示器之外，退回默认状态
   * - 收进工作区时记一条修正前后的值
   */
  load(): WindowState {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const stored: unknown = this.store.get(STATE_KEY);
    const candidate = isWindowState(stored)
      ? stored
      : defaultWindowState(primary);
    const state = validateWindowState(candidate, displays);
    if (!state) {
      log.info(
        `[main-window] using default state, stored=${JSON.stringify(stored) ?? 'none'}`
      );
      return defaultWindowState(primary);
    }
    if (
      candidate.x !== state.x ||
      candidate.y !== state.y ||
      candidate.width !== state.width ||
      candidate.height !== state.height
    ) {
      log.info(
        `[main-window] bounds fitted to working area, before=${describeBounds(candidate)}, after=${describeBounds(state)}`
      );
    }
    log.info(
      `[main-window] state ready, bounds=${describeBounds(state)}, maximized=${state.maximized}, zoomFactor=${state.zoomFactor}`
    );
    return state;
  }

  /**
   * 把窗口此刻的状态写进 store
   * - 位置和大小取还原以后的值，最大化、最小化或者全屏时存下来的才是下次该恢复的样子
   * - 缩放倍数取 Electron 当前的值，Electron 自带菜单的放大缩小改的就是它
   * - 关闭时记一条日志。失焦很频繁，不记
   */
  save(win: BrowserWindow, reason: 'blur' | 'close'): void {
    const state: WindowState = {
      ...win.getNormalBounds(),
      maximized: win.isMaximized(),
      zoomFactor: win.webContents.getZoomFactor(),
    };
    this.store.set(STATE_KEY, state);
    if (reason === 'close') {
      log.info(
        `[main-window] state saved on close, bounds=${describeBounds(state)}, maximized=${state.maximized}, zoomFactor=${state.zoomFactor}`
      );
    }
  }
}
