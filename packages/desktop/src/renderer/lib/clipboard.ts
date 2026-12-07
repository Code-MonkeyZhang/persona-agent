/**
 * @file lib/clipboard.ts
 * @description 把文字写进剪贴板，成没成告诉调用的人
 */

/**
 * 写剪贴板
 * 没有剪贴板对象或者没有权限时 writeText 会拒绝，这里接住返回 false，不让它变成没处理的报错
 * @param text - 要写的文字
 * @returns 写成了没有
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
