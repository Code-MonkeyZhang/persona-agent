/**
 * @fileoverview 外部地址的放行判定，不依赖 Electron，供主进程打开外部链接与单测共用
 */

/**
 * 判定一个地址能否交给系统默认程序打开
 * - 只放行 http 与 https，file 与自定义协议的地址能直接拉起本机程序
 * - 解析不出协议的地址一律视为不可放行
 */
export function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
