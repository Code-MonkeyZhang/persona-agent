/**
 * @file src/renderer/lib/api/system.ts
 * @description 系统接口 - 全局配置、环境检测与运行时安装
 */

import type { AppConfig } from '../../stores/configStore';
import type { RuntimeStatus } from '@persona/shared';
import { ApiError, request, requestJson } from './client';

/**
 * 从服务器获取全局 agent 配置。
 * @returns 当前的 agent 配置
 */
export async function getConfig(): Promise<AppConfig> {
  const data = await requestJson<{ config: AppConfig }>('/api/config', {
    fallback: 'Failed to get config',
  });
  return data.config;
}

/**
 * 更新全局 agent 配置。
 * @param config - 新的配置对象
 */
export async function updateConfig(config: AppConfig): Promise<void> {
  await request('/api/config', {
    method: 'PUT',
    body: config,
    fallback: 'Failed to update config',
  });
}

export interface BashStatus {
  ok: boolean;
  path: string | null;
}

/**
 * 查询 server 端 Git Bash 检测结果，通过 /health 端点。
 * 服务端没回 2xx 时按不可用返回，不抛错，服务端连不上才抛。
 * @returns bash 可用性及路径
 */
export async function getBashStatus(): Promise<BashStatus> {
  const unavailable: BashStatus = { ok: false, path: null };
  try {
    const data = await requestJson<{ requirements?: { bash?: BashStatus } }>(
      '/health',
      { fallback: 'Failed to get bash status' }
    );
    return data.requirements?.bash ?? unavailable;
  } catch (error) {
    if (error instanceof ApiError) return unavailable;
    throw error;
  }
}

/** 查询运行时状态，拿回 uv 的检测结果和进行中或刚失败的那一次安装。 */
export async function getRuntimeStatus(): Promise<RuntimeStatus> {
  return requestJson<RuntimeStatus>('/api/runtimes', {
    fallback: 'Failed to get runtime status',
  });
}

/** 发起环境安装。服务端收到就返回 202，不等装完，进度和结果靠 WebSocket 推送。 */
export async function startRuntimeInstall(): Promise<RuntimeStatus> {
  return requestJson<RuntimeStatus>('/api/runtimes/uv/install', {
    method: 'POST',
    fallback: 'Failed to install runtime',
  });
}
