/**
 * @file shared/mini-window.ts
 * @description 小窗的尺寸事实，主进程建窗和渲染层布局共用这一处，另有缩放档位表、地址里的窗口身份标记和两份菜单共用的项目清单
 */

/** 档位为 1 时的小窗大小，单位是没有缩放时的像素 */
export const MINI_WINDOW = { width: 250, height: 440 } as const;

/** 缩放的五个档位，设置卡片从这里取 */
export const MINI_SCALE_OPTIONS = [0.7, 0.85, 1, 1.15, 1.3] as const;

/**
 * 小窗的右键菜单和托盘菜单共用的项目清单，顺序也是共用的
 * 托盘那份是系统的菜单，小窗右键那份是页面画的，两处只能各画各的，测试拿这份清单核对两边没有各排各的
 * 两个设置不打勾，字跟着开没开换，写的都是点了以后发生的事
 */
export const MINI_MENU_ITEMS = [
  'showMain',
  'hideMini',
  'alwaysOnTop',
  'hoverReveal',
  'quit',
] as const;

/** 缩放档位，五档之一 */
export type MiniScale = (typeof MINI_SCALE_OPTIONS)[number];

/** 判断任意值是不是合法档位，IPC 收到的数进主进程前先过这一道 */
export function isMiniScale(value: unknown): value is MiniScale {
  return MINI_SCALE_OPTIONS.some((option) => option === value);
}

/** 地址里标记窗口身份的参数名和它的值，主进程拼地址和渲染层分流用的是同一份 */
export const MINI_WINDOW_PARAM = 'window';
export const MINI_WINDOW_KIND = 'mini';
