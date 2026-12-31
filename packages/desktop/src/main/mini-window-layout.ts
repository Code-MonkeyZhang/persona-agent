/**
 * @fileoverview 小窗的位置算式和日志用的位置写法，全是纯函数，不碰 electron 的运行时，方便单测
 * 主窗口恢复位置时也从这里取多显示器的判断和位置的写法
 */

import type { Rectangle } from 'electron';
import { MINI_WINDOW } from '@shared/mini-window';

type Size = Pick<Rectangle, 'width' | 'height'>;

/** 首次打开时小窗和主窗口之间留的空隙 */
const GAP = 40;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 位置的日志写法，小窗和主窗口共用，和主进程其它日志一样用等号 */
export function describeBounds(bounds: Rectangle): string {
  return `x=${bounds.x} y=${bounds.y} w=${bounds.width} h=${bounds.height}`;
}

/** 档位对应的小窗大小，半像素进位，窗口坐标在 Windows 上只能是整数 */
export function miniWindowSize(scale: number): Size {
  return {
    width: Math.round(MINI_WINDOW.width * scale),
    height: Math.round(MINI_WINDOW.height * scale),
  };
}

/**
 * 首次打开摆在主窗口右侧贴底
 * - 右侧放不下就摆左侧，都放不下就贴工作区右沿
 * - y 让两者的底边对齐，超出工作区就贴工作区底边
 * @param main - 主窗口的位置，没有主窗口时传工作区本身，小窗落在右下角
 */
export function initialMiniBounds(
  main: Rectangle,
  workArea: Rectangle,
  size: Size
): Rectangle {
  const workAreaRight = workArea.x + workArea.width;
  const rightSide = main.x + main.width + GAP;
  const leftSide = main.x - size.width - GAP;
  const fitsRight = rightSide + size.width <= workAreaRight;
  const fitsLeft = leftSide >= workArea.x;
  const x = fitsRight
    ? rightSide
    : fitsLeft
      ? leftSide
      : workAreaRight - size.width;

  const workAreaBottom = workArea.y + workArea.height;
  let y = main.y + main.height - size.height;
  if (y < workArea.y || y + size.height > workAreaBottom) {
    y = workAreaBottom - size.height;
  }
  return { x, y, ...size };
}

/**
 * 窗口完全在工作区之外时才夹回来，露出一部分也算在里面，不动
 * 用户故意把小窗拖到屏幕边缘露一半是允许的，这条只在启动时恢复位置用
 */
export function clampToWorkArea(
  bounds: Rectangle,
  workArea: Rectangle
): Rectangle {
  const outsideX =
    bounds.x + bounds.width <= workArea.x ||
    bounds.x >= workArea.x + workArea.width;
  const outsideY =
    bounds.y + bounds.height <= workArea.y ||
    bounds.y >= workArea.y + workArea.height;
  if (!outsideX && !outsideY) return bounds;
  return {
    x: outsideX
      ? clamp(bounds.x, workArea.x, workArea.x + workArea.width - bounds.width)
      : bounds.x,
    y: outsideY
      ? clamp(
          bounds.y,
          workArea.y,
          workArea.y + workArea.height - bounds.height
        )
      : bounds.y,
    width: bounds.width,
    height: bounds.height,
  };
}

/**
 * 窗口落在任一工作区里就算在屏幕上，露出一部分也算，判断的口径和 clampToWorkArea 一样
 * 多显示器时逐块问一遍。小窗都不在里面才夹回，主窗口存的位子都不在里面就只能退回默认
 */
export function isOnAnyWorkArea(
  bounds: Rectangle,
  workAreas: readonly Rectangle[]
): boolean {
  return workAreas.some((area) => clampToWorkArea(bounds, area) === bounds);
}

/**
 * 档位变了以后的新位置，底边中点留在原地，向上和左右两边长
 * 长出工作区的部分夹回来，所以底边中点只在放得下时才真的不动
 * @param size - 新档位对应的小窗大小
 */
export function rescaleKeepingBottomCenter(
  bounds: Rectangle,
  size: Size,
  workArea: Rectangle
): Rectangle {
  const grownX = bounds.x + (bounds.width - size.width) / 2;
  const grownY = bounds.y + bounds.height - size.height;
  return {
    x: clamp(grownX, workArea.x, workArea.x + workArea.width - size.width),
    y: clamp(grownY, workArea.y, workArea.y + workArea.height - size.height),
    ...size,
  };
}
