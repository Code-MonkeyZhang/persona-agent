/**
 * @file lib/window-kind.ts
 * @description 渲染层里唯一一处判断窗口身份的地方，地址里带 window 参数且值为 mini 就是小窗，其余一律是主窗口
 */

import { MINI_WINDOW_KIND, MINI_WINDOW_PARAM } from '@shared/mini-window';

/** 地址里的查询串，没有浏览器环境时为空，测试里导入链经过这里不会报错 */
const SEARCH =
  typeof globalThis.location === 'undefined' ? '' : globalThis.location.search;

/** 本窗口的身份，模块加载时算一次，别的代码都读这个常量 */
export const WINDOW_KIND: 'main' | 'mini' =
  new URLSearchParams(SEARCH).get(MINI_WINDOW_PARAM) === MINI_WINDOW_KIND
    ? 'mini'
    : 'main';
