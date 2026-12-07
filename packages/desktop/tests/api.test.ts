import { describe, it, expect } from 'vitest';
import {
  createMessage,
  getAvatarUrl,
  getPoseImageUrl,
  getBackgroundImageUrl,
} from '@/lib/api';

describe('API Utilities', () => {
  it('should create a user message', () => {
    const message = createMessage('user', 'Hello, world!');

    expect(message.type).toBe('user');
    expect(message.content).toBe('Hello, world!');
    expect(message.id).toBeDefined();
    expect(message.timestamp).toBeInstanceOf(Date);
  });

  it('should create an assistant message', () => {
    const message = createMessage('assistant', 'Hi there!');

    expect(message.type).toBe('assistant');
    expect(message.content).toBe('Hi there!');
  });

  it('should create an error message', () => {
    const message = createMessage('error', 'Something went wrong');

    expect(message.type).toBe('error');
    expect(message.content).toBe('Something went wrong');
  });
});

/** 主进程图片协议地址的形状，哈希在前，http 原地址在 src 参数里 */
const protocolUrl = (hash: string, httpUrl: string): string =>
  `persona-image://${hash}?src=${encodeURIComponent(httpUrl)}`;

const AGENT_BASE = 'http://localhost:3847/api/agents/agent-1';
const TEMPLATE_BASE = 'http://localhost:3847/api/templates/whale-girl';

describe('asset urls', () => {
  it('keeps agent urls byte-identical with and without a hash', () => {
    expect(getAvatarUrl('agent-1', 'abc')).toBe(
      protocolUrl('abc', `${AGENT_BASE}/avatar?h=abc`)
    );
    expect(getAvatarUrl('agent-1')).toBe(`${AGENT_BASE}/avatar`);

    expect(getPoseImageUrl('agent-1', '开心', 'h1')).toBe(
      protocolUrl(
        'h1',
        `${AGENT_BASE}/assets/pose/${encodeURIComponent('开心')}?h=h1`
      )
    );
    expect(getPoseImageUrl('agent-1', '开心')).toBe(
      `${AGENT_BASE}/assets/pose/${encodeURIComponent('开心')}`
    );

    expect(getBackgroundImageUrl('agent-1', 'h2')).toBe(
      protocolUrl('h2', `${AGENT_BASE}/assets/background?h=h2`)
    );
    expect(getBackgroundImageUrl('agent-1')).toBe(
      `${AGENT_BASE}/assets/background`
    );
  });

  it('swaps only the path segment for a template source', () => {
    expect(getAvatarUrl({ template: 'whale-girl' }, 'abc')).toBe(
      protocolUrl('abc', `${TEMPLATE_BASE}/avatar?h=abc`)
    );
    expect(getPoseImageUrl({ template: 'whale-girl' }, 'default', 'h1')).toBe(
      protocolUrl('h1', `${TEMPLATE_BASE}/assets/pose/default?h=h1`)
    );
    expect(getBackgroundImageUrl({ template: 'whale-girl' }, 'h2')).toBe(
      protocolUrl('h2', `${TEMPLATE_BASE}/assets/background?h=h2`)
    );
  });
});
