/**
 * @fileoverview 小窗位置算式的测试：首次打开的三种摆法与贴底、完全在外面才夹回、多显示器时在不在屏幕上的判断、档位变了底边中点不动且不出工作区。
 */

import { describe, it, expect } from 'vitest';
import {
  clampToWorkArea,
  initialMiniBounds,
  isOnAnyWorkArea,
  miniWindowSize,
  rescaleKeepingBottomCenter,
} from '../src/main/mini-window-layout';

const WORK_AREA = { x: 0, y: 0, width: 1440, height: 900 };
const SIZE = { width: 250, height: 440 };

describe('miniWindowSize', () => {
  it('档位为 1 时就是常量本身', () => {
    expect(miniWindowSize(1)).toEqual({ width: 250, height: 440 });
  });

  it('半像素进位到整数', () => {
    expect(miniWindowSize(0.85)).toEqual({ width: 213, height: 374 });
    expect(miniWindowSize(1.15)).toEqual({ width: 288, height: 506 });
    expect(miniWindowSize(1.3)).toEqual({ width: 325, height: 572 });
  });
});

describe('initialMiniBounds', () => {
  it('右侧放得下时摆在主窗口右侧，x 是主窗口右沿加 40，底边对齐', () => {
    const main = { x: 100, y: 100, width: 1000, height: 800 };
    expect(initialMiniBounds(main, WORK_AREA, SIZE)).toEqual({
      x: 1140,
      y: 460,
      width: 250,
      height: 440,
    });
  });

  it('右侧放不下左侧放得下时，x 是主窗口左沿减窗宽减 40', () => {
    const main = { x: 400, y: 100, width: 1100, height: 800 };
    expect(initialMiniBounds(main, WORK_AREA, SIZE)).toEqual({
      x: 110,
      y: 460,
      width: 250,
      height: 440,
    });
  });

  it('两边都放不下时贴工作区右沿', () => {
    const main = { x: 200, y: 100, width: 1100, height: 800 };
    expect(initialMiniBounds(main, WORK_AREA, SIZE)).toEqual({
      x: 1190,
      y: 460,
      width: 250,
      height: 440,
    });
  });

  it('主窗口底边在工作区之下时 y 贴工作区底边', () => {
    const main = { x: 100, y: 200, width: 1000, height: 900 };
    expect(initialMiniBounds(main, WORK_AREA, SIZE).y).toBe(460);
  });

  it('主窗口底边按出来的 y 在工作区之上时也贴工作区底边', () => {
    const main = { x: 100, y: -400, width: 1000, height: 500 };
    expect(initialMiniBounds(main, WORK_AREA, SIZE).y).toBe(460);
  });

  it('没有主窗口时把工作区当主窗口传进来，小窗落在右下角', () => {
    expect(initialMiniBounds(WORK_AREA, WORK_AREA, SIZE)).toEqual({
      x: 1190,
      y: 460,
      width: 250,
      height: 440,
    });
  });
});

describe('clampToWorkArea', () => {
  it('完全在外面时 x 和 y 都夹进来', () => {
    expect(
      clampToWorkArea({ x: -300, y: 1000, width: 250, height: 440 }, WORK_AREA)
    ).toEqual({ x: 0, y: 460, width: 250, height: 440 });
  });

  it('只在 x 方向完全在外面时只夹 x', () => {
    expect(
      clampToWorkArea({ x: 1500, y: 100, width: 250, height: 440 }, WORK_AREA)
    ).toEqual({ x: 1190, y: 100, width: 250, height: 440 });
  });

  it('露出一部分时不动', () => {
    const bounds = { x: 1390, y: 700, width: 250, height: 440 };
    expect(clampToWorkArea(bounds, WORK_AREA)).toBe(bounds);
  });

  it('刚好贴着工作区的边算在里面，不动', () => {
    const bounds = { x: 1190, y: 460, width: 250, height: 440 };
    expect(clampToWorkArea(bounds, WORK_AREA)).toBe(bounds);
  });
});

describe('isOnAnyWorkArea', () => {
  const SECOND = { x: 1440, y: 0, width: 1920, height: 1080 };
  const BOTH = [WORK_AREA, SECOND];

  it('落在第二块显示器上时算在屏幕上', () => {
    expect(isOnAnyWorkArea({ x: 1600, y: 300, ...SIZE }, BOTH)).toBe(true);
  });

  it('两块显示器都不沾边时不在屏幕上', () => {
    expect(isOnAnyWorkArea({ x: 5000, y: 5000, ...SIZE }, BOTH)).toBe(false);
  });

  it('跨在两块显示器的接缝上露出一部分，算在屏幕上', () => {
    expect(isOnAnyWorkArea({ x: 1320, y: 300, ...SIZE }, BOTH)).toBe(true);
  });
});

describe('rescaleKeepingBottomCenter', () => {
  const BIG_WORK_AREA = { x: -2000, y: -2000, width: 6000, height: 6000 };

  it('从 1 放大到 1.3 时向上和左右两边长，底边中点不动', () => {
    const before = { x: 0, y: 0, ...SIZE };
    const after = rescaleKeepingBottomCenter(
      before,
      miniWindowSize(1.3),
      BIG_WORK_AREA
    );
    expect(after).toEqual({ x: -37.5, y: -132, width: 325, height: 572 });
    expect(centerX(after)).toBe(centerX(before));
    expect(bottom(after)).toBe(bottom(before));
  });

  it('从 1.3 缩到 0.7 时向中间收，底边中点不动', () => {
    const before = { x: -37.5, y: -132, width: 325, height: 572 };
    const after = rescaleKeepingBottomCenter(
      before,
      miniWindowSize(0.7),
      BIG_WORK_AREA
    );
    expect(after).toEqual({ x: 37.5, y: 132, width: 175, height: 308 });
    expect(centerX(after)).toBe(centerX(before));
    expect(bottom(after)).toBe(bottom(before));
  });

  it('放大以后顶上出了工作区就夹回工作区里面', () => {
    const after = rescaleKeepingBottomCenter(
      { x: 100, y: 0, ...SIZE },
      miniWindowSize(1.3),
      WORK_AREA
    );
    expect(after).toEqual({ x: 62.5, y: 0, width: 325, height: 572 });
  });

  it('放大以后右边出了工作区就夹回工作区里面', () => {
    const after = rescaleKeepingBottomCenter(
      { x: 1190, y: 460, ...SIZE },
      miniWindowSize(1.3),
      WORK_AREA
    );
    expect(after.x + after.width).toBe(WORK_AREA.width);
  });
});

function centerX(bounds: { x: number; width: number }): number {
  return bounds.x + bounds.width / 2;
}

function bottom(bounds: { y: number; height: number }): number {
  return bounds.y + bounds.height;
}
