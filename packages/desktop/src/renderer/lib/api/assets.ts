/**
 * @file src/renderer/lib/api/assets.ts
 * @description 素材接口 - 头像、立绘与背景的地址换算与上传删除
 */

import type { InitialAgentTemplate } from '@persona/shared';
import { syncBaseUrl, toProtocolUrl, request, requestJson } from './client';

/**
 * 素材来源。字符串是 Agent id，对象是随包模板名。
 * 引导期间角色还没建时按模板读安装目录里的原件，角色存在后按编号读它自己的。
 */
export type AssetSource = string | { template: InitialAgentTemplate };

/** 素材路由的路径段，两种来源只差这一段，与主机地址无关 */
function assetPath(source: AssetSource): string {
  return typeof source === 'string'
    ? `/api/agents/${source}`
    : `/api/templates/${source.template}`;
}

/**
 * 获取素材来源的头像地址，内容哈希承担缓存身份。
 * 哈希存在时产出协议地址，未命中由主进程下载校验落盘后本地命中，
 * 缺失时退回 http 地址，由服务端 no-cache 防御兜底。
 * @param source - 素材来源
 * @param hash - 头像内容哈希
 * @returns 头像图片地址
 */
export function getAvatarUrl(source: AssetSource, hash?: string): string {
  const base = syncBaseUrl();
  const httpUrl = `${base}${assetPath(source)}/avatar`;
  return hash ? toProtocolUrl(hash, `${httpUrl}?h=${hash}`) : httpUrl;
}

/**
 * 获取素材来源的姿态图片地址，内容哈希承担缓存身份。
 * 哈希存在时产出协议地址，未命中由主进程下载校验落盘后本地命中，
 * 缺失时退回 http 地址，由服务端 no-cache 防御兜底。
 * @param source - 素材来源
 * @param poseName - 姿态名称
 * @param hash - 姿态图片内容哈希
 * @returns 姿态图片地址
 */
export function getPoseImageUrl(
  source: AssetSource,
  poseName: string,
  hash?: string
): string {
  const base = syncBaseUrl();
  const httpUrl = `${base}${assetPath(source)}/assets/pose/${encodeURIComponent(poseName)}`;
  return hash ? toProtocolUrl(hash, `${httpUrl}?h=${hash}`) : httpUrl;
}

/**
 * 获取素材来源的背景图片地址，内容哈希承担缓存身份。
 * 哈希存在时产出协议地址，未命中由主进程下载校验落盘后本地命中，
 * 缺失时退回 http 地址，由服务端 no-cache 防御兜底。
 * @param source - 素材来源
 * @param hash - 背景内容哈希
 * @returns 背景图片地址
 */
export function getBackgroundImageUrl(
  source: AssetSource,
  hash?: string
): string {
  const base = syncBaseUrl();
  const httpUrl = `${base}${assetPath(source)}/assets/background`;
  return hash ? toProtocolUrl(hash, `${httpUrl}?h=${hash}`) : httpUrl;
}

/** 立绘素材条目，name 承担业务查找，hash 承担缓存身份 */
export interface PoseAsset {
  name: string;
  hash: string;
}

/** 素材列表响应，poses 为立绘哈希清单，backgroundHash 为背景哈希 */
export interface PoseAssets {
  poses: PoseAsset[];
  backgroundHash: string;
}

/**
 * 获取素材来源的立绘清单与背景哈希。
 * @param source - 素材来源
 * @returns 立绘哈希清单与背景哈希，背景不存在时哈希为空串
 */
export async function listPoses(source: AssetSource): Promise<PoseAssets> {
  return requestJson<PoseAssets>(`${assetPath(source)}/assets/pose`, {
    fallback: 'Failed to list poses',
  });
}

interface AvatarResponse {
  success: boolean;
}

/**
 * 上传指定 agent 的头像图片。
 * @param agentId - Agent ID
 * @param file - 图片文件
 * @returns 上传结果
 */
export async function uploadAvatar(
  agentId: string,
  file: File
): Promise<AvatarResponse> {
  const formData = new FormData();
  formData.append('avatar', file);
  return requestJson<AvatarResponse>(`/api/agents/${agentId}/avatar`, {
    method: 'POST',
    formData,
    fallback: 'Failed to upload avatar',
  });
}

/**
 * 上传立绘图片。以 poseName 作为文件名，扩展名取自上传文件。
 */
export async function uploadPoseImage(
  agentId: string,
  poseName: string,
  file: File
): Promise<{ success: boolean }> {
  const formData = new FormData();
  formData.append('pose', file);
  return requestJson<{ success: boolean }>(
    `/api/agents/${agentId}/assets/pose/${encodeURIComponent(poseName)}`,
    { method: 'POST', formData, fallback: 'Failed to upload pose image' }
  );
}

/**
 * 删除指定名称的立绘图片。
 */
export async function deletePoseImage(
  agentId: string,
  poseName: string
): Promise<void> {
  await request(
    `/api/agents/${agentId}/assets/pose/${encodeURIComponent(poseName)}`,
    { method: 'DELETE', fallback: 'Failed to delete pose image' }
  );
}

/**
 * 重命名立绘图片。服务端执行 fs.rename，比重新上传更轻量。
 */
export async function renamePoseImage(
  agentId: string,
  oldName: string,
  newName: string
): Promise<void> {
  await request(
    `/api/agents/${agentId}/assets/pose/${encodeURIComponent(oldName)}/rename`,
    {
      method: 'PUT',
      body: { name: newName },
      fallback: 'Failed to rename pose image',
    }
  );
}

/**
 * 上传背景图。背景图只保留一张，服务端上传前会自动清理已有图片。
 */
export async function uploadBackgroundImage(
  agentId: string,
  file: File
): Promise<{ success: boolean }> {
  const formData = new FormData();
  formData.append('background', file);
  return requestJson<{ success: boolean }>(
    `/api/agents/${agentId}/assets/background`,
    { method: 'POST', formData, fallback: 'Failed to upload background image' }
  );
}

/**
 * 删除背景图。
 */
export async function deleteBackgroundImage(agentId: string): Promise<void> {
  await request(`/api/agents/${agentId}/assets/background`, {
    method: 'DELETE',
    fallback: 'Failed to delete background image',
  });
}
