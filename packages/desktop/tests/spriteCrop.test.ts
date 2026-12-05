/**
 * @fileoverview 小窗立绘截取算式的测试：两个角色两档，宽图例外，宽高比为 0。
 * 数取自预览页「立绘截取的规则」一节，容差 0.1。
 */
import { describe, it, expect } from 'vitest';
import { spriteBox } from '../src/renderer/lib/spriteCrop';

const VIEWPORT = { width: 250, height: 262 };
/** 阿罗娜的原图比例 */
const ARONA = 1011 / 2128;
/** 鲸鱼娘的原图比例 */
const WHALE = 1664 / 2592;

describe('spriteBox', () => {
  it('阿罗娜半身，宽铺满，高按比例，贴左上', () => {
    const box = spriteBox('half', ARONA, VIEWPORT);
    expect(box.width).toBeCloseTo(250, 1);
    expect(box.height).toBeCloseTo(526.2, 0);
    expect(box.left).toBeCloseTo(0, 1);
    expect(box.top).toBeCloseTo(0, 1);
  });

  it('阿罗娜全身，高缩到立绘段，左右居中，贴底', () => {
    const box = spriteBox('contain', ARONA, VIEWPORT);
    expect(box.width).toBeCloseTo(124.5, 0);
    expect(box.height).toBeCloseTo(262, 1);
    expect(box.left).toBeCloseTo(62.8, 0);
    expect(box.top).toBeCloseTo(0, 1);
  });

  it('鲸鱼娘半身', () => {
    expect(spriteBox('half', WHALE, VIEWPORT).height).toBeCloseTo(389.4, 0);
  });

  it('鲸鱼娘全身', () => {
    const box = spriteBox('contain', WHALE, VIEWPORT);
    expect(box.width).toBeCloseTo(168.2, 0);
    expect(box.left).toBeCloseTo(40.9, 0);
    expect(box.top).toBeCloseTo(0, 1);
  });

  it('原图比立绘段还宽时全身按宽缩，底边贴着下沿', () => {
    const box = spriteBox('contain', 2, VIEWPORT);
    expect(box.width).toBeCloseTo(250, 1);
    expect(box.height).toBeCloseTo(125, 1);
    expect(box.left).toBeCloseTo(0, 1);
    expect(box.top).toBeCloseTo(137, 1);
  });

  it('宽高比为 0 时两种截法都返回全 0', () => {
    expect(spriteBox('half', 0, VIEWPORT)).toEqual({
      width: 0,
      height: 0,
      left: 0,
      top: 0,
    });
    expect(spriteBox('contain', 0, VIEWPORT)).toEqual({
      width: 0,
      height: 0,
      left: 0,
      top: 0,
    });
  });
});
