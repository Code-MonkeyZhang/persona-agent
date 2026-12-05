/**
 * @file mini/geometry.ts
 * @description 小窗渲染层自己的几何常量。宽高不在这里，在 @shared/mini-window，主进程建窗也用那份
 */

import { MINI_WINDOW } from '@shared/mini-window';

/**
 * 从上到下三段，值是每段的上沿与高度，单位是没有缩放时的像素
 * 输入框段记的是文字一行时的高度，文字多了输入框自己往上长，长到多少由输入框管
 */
export const BAND = {
  bubbleTop: 0,
  bubbleH: 134,
  spriteTop: 134,
  spriteH: 262,
  inputTop: 373,
  inputH: 59,
  padBottom: 8,
} as const;

/** 立绘段的大小，截取算式的入参 */
export const SPRITE_VIEWPORT = {
  width: MINI_WINDOW.width,
  height: BAND.spriteH,
} as const;

/** 渐隐区高度，回复气泡、展开的那一块和输入框共用，照陪伴界面的回复气泡 */
export const FADE_SIZE = 24;

/** 输入框放字的那一层长到这个数就不再长，以后在里面滚，照主窗口输入框 */
export const INPUT_MAX_H = 200;

/** 点击和拖动的分界，按下后挪动不到这个数松开算点击 */
export const DRAG_THRESHOLD_PX = 5;

/** 小窗圆角，面和输入框都比它小 2 */
export const MINI_RADIUS = 20;
