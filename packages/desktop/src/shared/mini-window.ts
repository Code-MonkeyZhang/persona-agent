/**
 * @file shared/mini-window.ts
 * @description 小窗的尺寸事实，主进程建窗和渲染层布局共用这一处，另有缩放档位表与地址里的窗口身份标记
 */

/** 档位为 1 时的小窗大小，单位是没有缩放时的像素 */
export const MINI_WINDOW = { width: 250, height: 440 } as const;

/** 缩放的五个档位，设置卡片从这里取 */
export const MINI_SCALE_OPTIONS = [0.7, 0.85, 1, 1.15, 1.3] as const;

/** 缩放档位，五档之一 */
export type MiniScale = (typeof MINI_SCALE_OPTIONS)[number];

/** 判断任意值是不是合法档位，IPC 收到的数进主进程前先过这一道 */
export function isMiniScale(value: unknown): value is MiniScale {
  return MINI_SCALE_OPTIONS.some((option) => option === value);
}

/** 地址里标记窗口身份的参数名和它的值，主进程拼地址和渲染层分流用的是同一份 */
export const MINI_WINDOW_PARAM = 'window';
export const MINI_WINDOW_KIND = 'mini';
