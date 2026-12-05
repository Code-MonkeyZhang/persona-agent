/**
 * @file lib/spriteCrop.ts
 * @description 小窗立绘的截取算式，只用原图的宽高比算，不看人画在图的哪个位置
 */

/** 立绘的截法。half 是半身，按立绘段的宽铺满只露最上面一段。contain 是全身，整张缩进立绘段 */
export type SpriteCrop = 'half' | 'contain';

/** 截取结果，位置都相对立绘段的左上角 */
export interface SpriteBox {
  width: number;
  height: number;
  left: number;
  top: number;
}

type Size = { width: number; height: number };

/**
 * 按截法算立绘在立绘段里的盒子
 * - 半身。宽等于立绘段的宽，高等于宽除以宽高比，顶边贴上沿，左右顶满，多出来的由立绘段裁掉
 * - 全身。高等于立绘段的高，宽等于高乘宽高比，左右居中，底边贴下沿
 * - 原图比立绘段还宽时的全身，按高算出来的宽超了，改成按宽缩，底边仍然贴着下沿
 * - 宽高比拿不到或者是 0 时返回全 0 的盒子，调用方据此不挂舞台
 * @param crop - 截法
 * @param aspect - 立绘原图的宽高比，宽除以高
 * @param viewport - 立绘段的大小
 */
export function spriteBox(
  crop: SpriteCrop,
  aspect: number,
  viewport: Size
): SpriteBox {
  if (!(aspect > 0)) return { width: 0, height: 0, left: 0, top: 0 };
  if (crop === 'half') {
    return {
      width: viewport.width,
      height: viewport.width / aspect,
      left: 0,
      top: 0,
    };
  }
  const fit = Math.min(viewport.width / (viewport.height * aspect), 1);
  const width = viewport.height * aspect * fit;
  const height = viewport.height * fit;
  return {
    width,
    height,
    left: (viewport.width - width) / 2,
    top: viewport.height - height,
  };
}
