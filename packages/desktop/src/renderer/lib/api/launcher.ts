/**
 * @file src/renderer/lib/api/launcher.ts
 * @description 小手机桌面接口 - 应用排列与壁纸的读写
 */

import type {
  LauncherOrderDoc,
  LauncherPrefEntry,
  WallpaperDoc,
} from '@persona/shared';
import type { WallpaperImagePair } from '../wallpaper-image';
import { syncBaseUrl, requestJson } from './client';

/**
 * 提交小手机排列文档，返回带服务端时间戳的信封。
 * 服务端落库后经变更流回推，缓存与界面据此追平。
 */
export async function putLauncherOrder(
  appOrder: (string | null)[]
): Promise<LauncherPrefEntry<LauncherOrderDoc>> {
  return requestJson<LauncherPrefEntry<LauncherOrderDoc>>(
    '/api/launcher/order',
    {
      method: 'PUT',
      body: { appOrder },
      fallback: 'Failed to save launcher order',
    }
  );
}

/**
 * 提交壁纸当前选择，返回带服务端时间戳的信封。
 */
export async function putLauncherWallpaperCurrent(
  currentId: string | null
): Promise<LauncherPrefEntry<WallpaperDoc>> {
  return requestJson<LauncherPrefEntry<WallpaperDoc>>(
    '/api/launcher/wallpaper',
    {
      method: 'PUT',
      body: { currentId },
      fallback: 'Failed to save wallpaper choice',
    }
  );
}

/**
 * 上传自定义壁纸，主图与缩略图两个 JPEG Blob 随表单提交。
 */
export async function uploadLauncherWallpaper(
  pair: WallpaperImagePair
): Promise<LauncherPrefEntry<WallpaperDoc>> {
  const formData = new FormData();
  formData.append('image', pair.image, 'wallpaper.jpg');
  formData.append('thumb', pair.thumb, 'thumb.jpg');
  return requestJson<LauncherPrefEntry<WallpaperDoc>>(
    '/api/launcher/wallpaper/image',
    { method: 'POST', formData, fallback: 'Failed to upload wallpaper' }
  );
}

/**
 * 删除一条自定义壁纸，正使用时服务端把当前选择置回默认。
 */
export async function deleteLauncherWallpaperImage(
  id: string
): Promise<LauncherPrefEntry<WallpaperDoc>> {
  return requestJson<LauncherPrefEntry<WallpaperDoc>>(
    `/api/launcher/wallpaper/image/${encodeURIComponent(id)}`,
    { method: 'DELETE', fallback: 'Failed to delete wallpaper' }
  );
}

/**
 * 按内容哈希取壁纸文件地址，服务端 immutable 强缓存兜底。
 */
export function getWallpaperFileUrl(hash: string): string {
  const base = syncBaseUrl();
  return `${base}/api/launcher/wallpaper/file/${hash}`;
}
