/**
 * @fileoverview 写剪贴板函数的测试：成功、被拒绝、没有剪贴板对象。
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { copyText } from '../src/renderer/lib/clipboard';

function stubClipboard(writeText: () => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn(writeText) },
    configurable: true,
  });
}

afterEach(() => {
  Object.defineProperty(navigator, 'clipboard', {
    value: undefined,
    configurable: true,
  });
});

describe('copyText', () => {
  it('writeText 正常时返回 true', async () => {
    stubClipboard(() => Promise.resolve());
    expect(await copyText('hello')).toBe(true);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('hello');
  });

  it('writeText 拒绝时返回 false，不抛', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')));
    expect(await copyText('hello')).toBe(false);
  });

  it('没有剪贴板对象时返回 false，不抛', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });
    expect(await copyText('hello')).toBe(false);
  });
});
