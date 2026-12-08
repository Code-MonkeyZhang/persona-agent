/**
 * @file src/renderer/lib/api/client.ts
 * @description 接口层公共底座 - 服务端地址、握手探测、统一请求与错误对象、协议地址与图标地址的换算
 */

import type { HandshakeInfo } from '@persona/shared';
import { logger } from '../logger';

/**
 * 接口回了非 2xx。
 * status 是状态码，code 是服务端给的错误码，没有时为 undefined，表单拿它查语言文件。
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** request 的可选项，fallback 必填 */
export interface RequestOptions {
  method?: HttpMethod;
  /** 请求体，按 JSON 发送 */
  body?: unknown;
  /** multipart 表单体，边界由浏览器补，不能再设 Content-Type */
  formData?: FormData;
  signal?: AbortSignal;
  /** 服务端地址的来源，默认当前连接 */
  base?: () => Promise<string>;
  /** 服务端没回错误文案时用的那句话 */
  fallback: string;
}

/**
 * 向服务端发一次请求，路径接在服务端地址后面，非 2xx 抛 ApiError。
 * 错误文案取服务端回的 error，没回就用 fallback 加状态码，状态码与错误码挂在错误对象上。
 * 网络不通时 fetch 自己的错误原样抛出，这里不包也不记，连接状态归连接层管。
 * 请求体与响应体都不进日志，里面可能有密钥。
 */
export async function request(
  path: string,
  options: RequestOptions
): Promise<Response> {
  const {
    method = 'GET',
    body,
    formData,
    signal,
    base = getBaseUrl,
    fallback,
  } = options;
  const url = `${await base()}${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? formData : JSON.stringify(body),
    signal,
  });
  if (response.ok) return response;

  const data = (await response.json().catch(() => null)) as {
    error?: string;
    code?: string;
  } | null;
  const error = new ApiError(
    response.status,
    data?.error ?? `${fallback}: ${response.status}`,
    data?.code
  );
  const detail = error.code
    ? `${response.status} ${error.code}`
    : response.status;
  logger.warn('API', `${method} ${url} failed`, detail, error.message);
  throw error;
}

/** request 加一步解析 JSON 响应体 */
export async function requestJson<T>(
  path: string,
  options: RequestOptions
): Promise<T> {
  return (await request(path, options)).json() as Promise<T>;
}

const DEFAULT_PORT = 3847;

let cachedBaseUrl: string | null = null;

let cachedLocalBaseUrl: string | null = null;

/**
 * 同步取当前连接地址，冷缓存回退 localhost。
 * 头像、素材与壁纸这类同步读者用它，ws 消息分发不能引入异步。
 */
export function syncBaseUrl(): string {
  return cachedBaseUrl || `http://localhost:${DEFAULT_PORT}`;
}

/**
 * 把带内容哈希的图片绝对地址转成协议地址。
 * 主机名是内容哈希，承担缓存键，src 只是未命中路径的一次性传输工具，
 * 命中与网络地址无关，换隧道地址不失效。
 */
export function toProtocolUrl(hash: string, httpUrl: string): string {
  return `persona-image://${hash}?src=${encodeURIComponent(httpUrl)}`;
}

/**
 * 获取 API 请求的基础 URL。通过 Electron IPC 查询主进程当前连接并缓存结果。
 */
export async function getBaseUrl(): Promise<string> {
  if (cachedBaseUrl) {
    return cachedBaseUrl;
  }

  if (window.api?.getConnection) {
    const address = (await window.api.getConnection()).current.address;
    if (address) {
      cachedBaseUrl = address;
      return address;
    }
  }

  return `http://localhost:${DEFAULT_PORT}`;
}

/**
 * 失效地址缓存并以当前连接立即回填。
 * 切换连接后调用，头像与素材地址这类同步读者不留 localhost 空窗。
 */
export async function invalidateBaseUrl(): Promise<string> {
  cachedBaseUrl = null;
  return getBaseUrl();
}

/**
 * 取本机常驻服务端地址。
 * 隧道控制这类被人连的方向专用，不随连接切换漂移。
 */
export async function getLocalBaseUrl(): Promise<string> {
  if (cachedLocalBaseUrl) {
    return cachedLocalBaseUrl;
  }
  const snapshot = await window.api?.getConnection();
  if (snapshot?.local.address) {
    cachedLocalBaseUrl = snapshot.local.address;
    return snapshot.local.address;
  }
  return `http://localhost:${DEFAULT_PORT}`;
}

/**
 * 取目标地址的握手信息。
 * 地址不可达或响应异常时抛错，调用方据此给出明确提示。
 * timeoutMs 限定等待上限，探测场景用它裁掉挂死的地址。
 */
export async function fetchHandshake(
  address: string,
  timeoutMs?: number
): Promise<HandshakeInfo> {
  const base = address.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer =
    timeoutMs === undefined
      ? null
      : setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${base}/api/handshake`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`handshake failed with status ${response.status}`);
    }
    const info = (await response.json()) as HandshakeInfo;
    if (!info.hostId || !info.hostName || !info.version) {
      throw new Error('handshake response missing fields');
    }
    return info;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 把后端下发的相对图标地址补全并转成协议地址。
 * 已安装商品的图标由服务端下发挂内容哈希的本地路由相对路径，补全 baseUrl
 * 后经 toProtocolUrl 转协议地址，命中走本地缓存。远程回退网址原样保留。
 */
export function withAbsoluteLogoUrl<T extends { logoUrl?: string }>(
  item: T,
  baseUrl: string
): T {
  if (item.logoUrl && item.logoUrl.startsWith('/')) {
    const absolute = baseUrl + item.logoUrl;
    const hash = new URL(absolute).searchParams.get('h');
    return {
      ...item,
      logoUrl: hash ? toProtocolUrl(hash, absolute) : absolute,
    };
  }
  return item;
}
