/** @fileoverview 鉴权管理的类型定义。 */

import type { KnownProvider, ProviderId } from '@earendil-works/pi-ai';

export type { KnownProvider };

/**
 * 提供商标识字符串。
 * pi-ai 的 Provider 是运行时接口，ProviderId 才是标识类型，本项目只处理标识，沿用 Provider 这个名字让调用点保持稳定。
 */
export type Provider = ProviderId;

export interface Auth {
  apiKey: string;
}

export type AuthStore = Record<ProviderId, Auth>;
