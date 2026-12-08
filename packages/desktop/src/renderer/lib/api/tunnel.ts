/**
 * @file src/renderer/lib/api/tunnel.ts
 * @description 远程隧道接口 - 隧道的启动、停止与状态
 */

import type { DeviceType } from '@persona/shared';
import { getLocalBaseUrl, requestJson } from './client';

interface TunnelStatusResponse {
  status: 'stopped' | 'starting' | 'running' | 'error';
  url: string | null;
  error: string | null;
  health: 'unknown' | 'healthy' | 'unhealthy';
  onlineDevices: Array<{
    deviceId: string;
    deviceType: DeviceType;
    deviceName: string;
  }>;
}

/**
 * 启动远程隧道。
 * @returns 包含状态信息的对象
 */
export async function startTunnel(): Promise<{ status: string }> {
  return requestJson<{ status: string }>('/api/tunnel/start', {
    method: 'POST',
    base: getLocalBaseUrl,
    fallback: 'Failed to start tunnel',
  });
}

/**
 * 停止远程隧道。
 * @returns 是否成功停止
 */
export async function stopTunnel(): Promise<{ success: boolean }> {
  return requestJson<{ success: boolean }>('/api/tunnel/stop', {
    method: 'POST',
    base: getLocalBaseUrl,
    fallback: 'Failed to stop tunnel',
  });
}

/**
 * 获取远程隧道的当前状态。
 * @returns 隧道状态信息
 */
export async function getTunnelStatus(): Promise<TunnelStatusResponse> {
  return requestJson<TunnelStatusResponse>('/api/tunnel/status', {
    base: getLocalBaseUrl,
    fallback: 'Failed to get tunnel status',
  });
}
