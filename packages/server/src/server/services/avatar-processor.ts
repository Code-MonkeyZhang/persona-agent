/** @fileoverview 头像图片处理工具，把上传的头像统一成 256x256 的 PNG。 */

import { decodeImage } from './image-decode.js';

const AVATAR_SIZE = 256;

/**
 * 把头像图片字节处理成规范的 256x256 PNG。
 * 解码走共享的解码入口，无效字节以 400 AppError 失败，而不是含义不明的 500。
 * 用 cover 操作居中裁切缩放成正方形，效果等同 CSS 的 object-fit: cover，结果编码成 PNG。
 * @param buffer - 受支持格式的原始图片字节
 * @returns 256x256 头像的 PNG 字节
 */
export async function processAvatar(buffer: Buffer): Promise<Buffer> {
  const image = await decodeImage(buffer, 'avatar', 'AVATAR');
  image.cover({ w: AVATAR_SIZE, h: AVATAR_SIZE });
  return image.getBuffer('image/png');
}
