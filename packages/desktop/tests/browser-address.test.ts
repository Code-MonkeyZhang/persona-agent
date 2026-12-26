/**
 * @fileoverview 地址栏输入解析的纯函数测试。
 * 钉住带协议的输入原样打开，本机地址补 http，裸主机名补 https，关键词交给搜索，空输入不打开，
 * 以及 IPC 载荷的两道形状校验。
 */
import { describe, expect, it } from 'vitest';
import {
  BROWSER_SEARCH_URL,
  isBrowserTravel,
  isBrowserViewport,
  toBrowserUrl,
} from '../src/shared/browser';

describe('toBrowserUrl', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['http://127.0.0.1:8080/', 'http://127.0.0.1:8080/'],
    ['ftp://files.example.com', 'ftp://files.example.com'],
  ])('带协议的输入 %s 原样打开', (input, expected) => {
    expect(toBrowserUrl(input)).toBe(expected);
  });

  it.each([
    ['localhost:3000', 'http://localhost:3000'],
    ['127.0.0.1:5173/app', 'http://127.0.0.1:5173/app'],
    ['192.168.1.2', 'http://192.168.1.2'],
  ])('本机地址 %s 补 http', (input, expected) => {
    expect(toBrowserUrl(input)).toBe(expected);
  });

  it.each([
    [' example.com/docs ', 'https://example.com/docs'],
    ['bigmodel.cn/pricing#cache', 'https://bigmodel.cn/pricing#cache'],
    ['a.b.example.com', 'https://a.b.example.com'],
    ['example.com:8080/x', 'https://example.com:8080/x'],
  ])('裸主机名 %s 补 https', (input, expected) => {
    expect(toBrowserUrl(input)).toBe(expected);
  });

  it.each([
    ['  hello world  ', `${BROWSER_SEARCH_URL}hello%20world`],
    [
      '大模型 测评',
      `${BROWSER_SEARCH_URL}${encodeURIComponent('大模型 测评')}`,
    ],
    ['what.is this', `${BROWSER_SEARCH_URL}what.is%20this`],
    ['node server', `${BROWSER_SEARCH_URL}node%20server`],
  ])('关键词 %s 交给搜索', (input, expected) => {
    expect(toBrowserUrl(input)).toBe(expected);
  });

  it.each(['', '   ', '\t\n'])('空输入 %j 不打开', (input) => {
    expect(toBrowserUrl(input)).toBeNull();
  });
});

describe('IPC 载荷校验', () => {
  it('四个字段都是有限数字才算一份页面区位置', () => {
    expect(isBrowserViewport({ x: 0, y: 0, width: 400, height: 300 })).toBe(
      true
    );
    expect(
      isBrowserViewport({ x: 0, y: 0, width: Number.NaN, height: 300 })
    ).toBe(false);
    expect(isBrowserViewport({ x: 0, y: 0, width: '400', height: 300 })).toBe(
      false
    );
    expect(isBrowserViewport({ x: 0, y: 0 })).toBe(false);
    expect(isBrowserViewport(null)).toBe(false);
    expect(isBrowserViewport('400x300')).toBe(false);
  });

  it('只认三个导航动作', () => {
    expect(isBrowserTravel('back')).toBe(true);
    expect(isBrowserTravel('forward')).toBe(true);
    expect(isBrowserTravel('reload')).toBe(true);
    expect(isBrowserTravel('home')).toBe(false);
    expect(isBrowserTravel(undefined)).toBe(false);
  });
});
