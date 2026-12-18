/**
 * @fileoverview 外部地址放行判定测试：网页地址放行，本机文件、自定义协议与解析不了的地址拒绝。
 */

import { describe, it, expect } from 'vitest';
import { isHttpUrl } from '../src/main/external-url';

describe('isHttpUrl', () => {
  it.each([
    'https://github.com/Code-MonkeyZhang/persona-agent',
    'http://127.0.0.1:51415/apps/boards/?agentId=a1&sessionId=s1',
    'HTTPS://example.com/board',
  ])('放行网页地址 %s', (url) => {
    expect(isHttpUrl(url)).toBe(true);
  });

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'mailto:someone@example.com',
    '/apps/boards/',
    'not a url',
    '',
  ])('拒绝其余地址 %s', (url) => {
    expect(isHttpUrl(url)).toBe(false);
  });
});
