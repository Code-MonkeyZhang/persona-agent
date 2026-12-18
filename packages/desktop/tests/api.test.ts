// @vitest-environment jsdom
/**
 * @fileoverview 接口层的纯函数与请求通道
 * 纯函数直接断言。请求通道把全局 fetch 换成假实现，钉住地址拼接、请求头、错误对象的形状，以及唯一不抛错的例外。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ApiError,
  createMessage,
  getAvatarUrl,
  getPoseImageUrl,
  getBackgroundImageUrl,
  getAgent,
  getBashStatus,
  setTaskEnabled,
  uploadAvatar,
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

/** 没连过服务端时 getBaseUrl 回落的本机地址 */
const BASE = 'http://localhost:3847';

/** 假 fetch 记下的一次调用，第一个是地址，第二个是请求参数 */
type FetchCall = [url: RequestInfo, init: RequestInit | undefined];

/**
 * 把全局 fetch 换成回指定状态码与正文的假实现，返回它记下的调用列表。
 */
function respondWith(status: number, body: unknown): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    'fetch',
    async (url: RequestInfo, init?: RequestInit): Promise<object> => {
      calls.push([url, init]);
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
      };
    }
  );
  return calls;
}

/** 把全局 fetch 换成直接抛错的假实现，相当于服务端连不上 */
function failWith(error: Error): void {
  vi.stubGlobal('fetch', async () => {
    throw error;
  });
}

/** 取一个 promise 抛出的错误，没抛时返回 undefined 让断言失败 */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.catch((error: unknown) => error);
}

describe('api requests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('joins the path onto the base url and asks for json', async () => {
    const agent = { id: 'agent-1', name: 'Ada' };
    const calls = respondWith(200, { agent });

    await expect(getAgent('agent-1')).resolves.toEqual(agent);
    expect(calls).toEqual([
      [
        `${BASE}/api/agents/agent-1`,
        { method: 'GET', headers: { Accept: 'application/json' } },
      ],
    ]);
  });

  it('sends a json body with the content type header', async () => {
    const calls = respondWith(200, { task: { id: 7 } });

    await expect(setTaskEnabled('agent-1', 7, true)).resolves.toEqual({
      id: 7,
    });
    expect(calls).toEqual([
      [
        `${BASE}/api/agents/agent-1/tasks/7/enabled`,
        {
          method: 'PUT',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ enabled: true }),
        },
      ],
    ]);
  });

  it('throws ApiError carrying the server text, status and code', async () => {
    respondWith(400, {
      error: 'That time is already in the past',
      code: 'task_time_in_past',
    });

    const error = await rejectionOf(setTaskEnabled('agent-1', 7, true));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: 'task_time_in_past',
      message: 'That time is already in the past',
    });
  });

  it('falls back to the action and the status when the body is not json', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    }));

    const error = await rejectionOf(getAgent('agent-1'));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      message: 'Failed to get agent: 502',
    });
  });

  it('lets an unreachable server fail with the original error', async () => {
    const unreachable = new TypeError('Failed to fetch');
    failWith(unreachable);

    await expect(rejectionOf(getAgent('agent-1'))).resolves.toBe(unreachable);
  });

  it('uploads a multipart body without setting a content type', async () => {
    const calls = respondWith(200, { success: true });
    const file = new File(['bytes'], 'avatar.png', { type: 'image/png' });

    await uploadAvatar('agent-1', file);

    const [url, init] = calls[0];
    expect(url).toBe(`${BASE}/api/agents/agent-1/avatar`);
    expect(init?.headers).toEqual({ Accept: 'application/json' });
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get('avatar')).toBe(file);
  });

  it('treats a non ok health response as unavailable but throws when the server is down', async () => {
    respondWith(503, { error: 'starting' });
    await expect(getBashStatus()).resolves.toEqual({ ok: false, path: null });

    failWith(new TypeError('Failed to fetch'));
    await expect(rejectionOf(getBashStatus())).resolves.toBeInstanceOf(
      TypeError
    );
  });
});
