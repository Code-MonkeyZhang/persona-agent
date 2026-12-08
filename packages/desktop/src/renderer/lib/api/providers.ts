/**
 * @file src/renderer/lib/api/providers.ts
 * @description 模型提供商接口 - 提供商清单与 API 密钥的设置、验证与删除
 */

import type { ProviderStatus } from '@persona/shared';
import { requestJson } from './client';

interface ListProvidersResponse {
  providers: ProviderStatus[];
}

/**
 * 获取所有可用的模型提供商信息。
 * @returns 提供商信息数组
 */
export async function listProviders(): Promise<ProviderStatus[]> {
  const data = await requestJson<ListProvidersResponse>('/api/providers', {
    fallback: 'Failed to list providers',
  });
  return data.providers;
}

export interface VerifyResult {
  valid: boolean;
  models?: string[];
  error?: string;
}

interface CredentialResponse {
  provider: string;
  apiKey: string;
}

/**
 * 为指定提供商设置 API 密钥。
 * @param provider - 提供商名称
 * @param apiKey - API 密钥
 * @returns 包含提供商和密钥的确认信息
 */
export async function setCredential(
  provider: string,
  apiKey: string
): Promise<CredentialResponse> {
  return requestJson<CredentialResponse>(`/api/auth/${provider}`, {
    method: 'PUT',
    body: { apiKey },
    fallback: 'Failed to set credential',
  });
}

/**
 * 验证指定提供商的 API 密钥是否有效。
 * @param provider - 提供商名称
 * @param apiKey - 可选的 API 密钥，不传则验证已存储的密钥
 * @returns 验证结果，包含有效性标志和可选的错误信息
 */
export async function verifyCredential(
  provider: string,
  apiKey?: string
): Promise<VerifyResult> {
  return requestJson<VerifyResult>(`/api/auth/${provider}/verify`, {
    method: 'POST',
    body: { apiKey },
    fallback: 'Failed to verify credential',
  });
}

/**
 * 删除指定提供商的已存储凭据。
 * @param provider - 提供商名称
 * @returns 是否删除成功
 */
export async function deleteCredential(
  provider: string
): Promise<{ success: boolean }> {
  return requestJson<{ success: boolean }>(`/api/auth/${provider}`, {
    method: 'DELETE',
    fallback: 'Failed to delete credential',
  });
}
