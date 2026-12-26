/**
 * @fileoverview persona-image 自定义协议的特权声明与请求处理。
 *
 * 协议地址形如 persona-image://{64位哈希}?src={编码后的完整地址}，
 * 主机名承担缓存键，src 只是未命中路径的一次性传输工具。
 * 这里只做格式与来源校验加响应包装，命中与下载由 ImageCache 承担。
 */

import { protocol } from 'electron';
import log from 'electron-log';
import type { ImageCache } from './image-cache';

const SCHEME = 'persona-image';

const HASH_PATTERN = /^[a-f0-9]{64}$/;

/**
 * standard 让协议地址按标准 URL 规则解析出主机名，stream 支持流式回图。
 * 必须在 app ready 前调用，放 whenReady 里会静默失效。
 */
export function registerImageSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, stream: true } },
  ]);
}

/**
 * 哈希格式与 src 来源不过关直接拒掉，协议不做开放代理，src 只认当前连接的主机地址，连接未就绪时同样拒绝。
 * @param getCache - 取当前连接设备对应的图片缓存实例，身份未就位时为 null
 * @param getConnectionAddress - 取当前连接地址的函数，src 前缀校验依据
 */
export function registerImageProtocol(
  getCache: () => ImageCache | null,
  getConnectionAddress: () => string | null
): void {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    const hash = url.hostname;
    const src = url.searchParams.get('src') ?? '';
    const connectionAddress = getConnectionAddress();

    if (!HASH_PATTERN.test(hash) || !src.startsWith(`${connectionAddress}/`)) {
      log.warn(`Rejected persona-image request: ${request.url}`);
      return new Response('Rejected persona-image request', { status: 400 });
    }

    const cache = getCache();
    if (!cache) {
      log.warn(`No image cache for persona-image request: ${request.url}`);
      return new Response('Image unavailable', { status: 502 });
    }
    const image = await cache.resolve(hash, src);
    if (!image) {
      return new Response('Image unavailable', { status: 502 });
    }
    // Node 读文件给出的是 Buffer，lib.dom 的响应体类型只认以 ArrayBuffer 为底的视图，运行时两者都能直接当响应体
    return new Response(image.data as Uint8Array<ArrayBuffer>, {
      headers: {
        'Content-Type': image.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  });
}
