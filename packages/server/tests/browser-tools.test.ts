/**
 * @fileoverview 浏览器工具层的测试，能力桥用应答可预设的替身，不依赖引擎。
 *
 * 覆盖：八件工具的定义快照，请求形状，入参校验，守卫拦截 file 与内网地址，
 * 七个错误码到固定文案的映射，标签回执的格式，正文截断落盘，截图进附件仓，
 * 四件交互工具的三层返回，编号表的缓存与清理。
 * 运行：`bun test ./tests/browser-tools.test.ts`
 */

import { describe, it, expect, beforeAll, afterAll, mock } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { rmTempDir } from './temp-cleanup.js';

/** 临时数据目录与工作区，附件仓与全文落盘都写在这里 */
let tempDir: string;
let workspaceDir: string;

mock.module('../src/util/paths.js', () => ({
  getDbPath: () => path.join(tempDir, 'persona.db'),
  getAttachmentsDir: () => path.join(tempDir, 'attachments'),
}));

/** 替身记下的一次请求 */
interface Sent {
  capability: string;
  method: string;
  params: Record<string, unknown>;
  budgetMs: number;
  graceMs: number;
}

/** 发出的全部请求，断言请求形状与有没有发请求都看它 */
let sent: Sent[] = [];
/** 应答的预设，测试逐例改写，返回值就是桥 resolve 给工具的结果 */
let respond: (request: Sent) => Promise<unknown>;

/** 与真实桥同形状的错误类，替身模块要自带，工具层的 instanceof 才对得上 */
class CapabilityBridgeError extends Error {
  constructor(
    readonly failure: 'unavailable' | 'timeout' | 'disconnected',
    readonly capability: string
  ) {
    super(`Capability ${capability} ${failure}`);
    this.name = 'CapabilityBridgeError';
  }
}

class CapabilityReplyError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly result?: unknown
  ) {
    super(message);
    this.name = 'CapabilityReplyError';
  }
}

mock.module('../src/server/services/capability-bridge.js', () => ({
  CapabilityBridgeError,
  CapabilityReplyError,
  requestClientCapability: (
    capability: string,
    method: string,
    params: Record<string, unknown>,
    budgetMs: number,
    graceMs: number
  ) => {
    const request = { capability, method, params, budgetMs, graceMs };
    sent.push(request);
    return respond(request);
  },
}));

import {
  BUILTIN_TOOLSETS,
  BROWSER_TOOLSET_ID,
} from '../src/tools/builtin-toolsets.js';
import type { BuiltinToolDeps } from '../src/tools/builtin-toolsets.js';
import {
  BrowserClickTool,
  BrowserNavigateTool,
  BrowserReadTool,
  BrowserScreenshotTool,
  BrowserScrollTool,
  BrowserSnapshotTool,
  BrowserTypeTool,
  BrowserWaitTool,
  clearBrowserRefs,
  resolveBrowserRef,
} from '../src/tools/browser/browser-tools.js';
import {
  BROWSER_ERROR_PHRASES,
  BROWSER_READ_MAX_CHARS,
  type BrowserErrorCode,
} from '../src/tools/browser/browser-result.js';
import { EXTERNAL_CONTENT_PREFIX } from '../src/tools/webfetch/external-content.js';
import { getAttachment } from '../src/server/services/attachment-store.js';
import { closeDb } from '../src/db/index.js';

const RECEIPT = {
  current: 't1',
  opened: 1,
  limit: 8,
  list: [{ id: 't1', title: 'Example Domain' }],
};

/** 一份什么都没发生的现场变化 */
const CHANGES = {
  navigated: false,
  newTabs: [],
  dialogs: [],
  failedLoad: false,
};

/** 每个动作一份成功应答，形状照引擎的约定 */
const ENGINE_REPLIES: Record<string, Record<string, unknown>> = {
  navigate: {
    tabId: 't1',
    url: 'https://example.com/',
    title: 'Example Domain',
    loaded: true,
    canGoBack: false,
    urlChanged: true,
    tabs: RECEIPT,
  },
  snapshot: {
    tabId: 't1',
    snapshot: '- heading "Example Domain" [ref=e1]:\n  - link "More" [ref=e2]',
    url: 'https://example.com/',
    title: 'Example Domain',
    truncated: false,
    refs: { e1: 'heading', e2: 'link' },
    tabs: RECEIPT,
  },
  read: {
    tabId: 't1',
    html: '<article><p>Hello <a href="/more">more</a></p></article>',
    url: 'https://example.com/page',
    title: 'Example Domain',
    tabs: RECEIPT,
  },
  screenshot: {
    tabId: 't1',
    url: 'https://example.com/',
    pngBase64: Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]).toString('base64'),
    mimeType: 'image/png',
    width: 1280,
    height: 800,
    tabs: RECEIPT,
  },
  click: {
    tabId: 't1',
    ref: 'e5',
    role: 'button',
    name: 'Search',
    changes: CHANGES,
    tabs: RECEIPT,
  },
  type: {
    tabId: 't1',
    ref: 'e7',
    role: 'textbox',
    name: 'Query',
    expected: 'hello',
    actual: 'hello',
    submitted: true,
    changes: CHANGES,
    tabs: RECEIPT,
  },
  wait: {
    tabId: 't1',
    appeared: true,
    waitedMs: 120,
    changes: CHANGES,
    tabs: RECEIPT,
  },
  scroll: {
    tabId: 't1',
    direction: 'down',
    pixels: 600,
    changes: CHANGES,
    tabs: RECEIPT,
  },
};

/** 让引擎对某个动作回成功应答，没指定动作时按请求的方法取 */
function engineReplies(method: string): void {
  respond = (request) =>
    Promise.resolve(ENGINE_REPLIES[method === '*' ? request.method : method]);
}

describe('browser tools', () => {
  let deps: BuiltinToolDeps;
  let navigate: BrowserNavigateTool;
  let snapshot: BrowserSnapshotTool;
  let read: BrowserReadTool;
  let screenshot: BrowserScreenshotTool;
  let click: BrowserClickTool;
  let type: BrowserTypeTool;
  let wait: BrowserWaitTool;
  let scroll: BrowserScrollTool;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-tools-test-'));
    workspaceDir = path.join(tempDir, 'workspace');
    fs.mkdirSync(workspaceDir);
    deps = {
      workspaceDir,
      bashPath: undefined,
      agentId: 'agent-x',
      sessionId: 'session-x',
      sessionManager: {} as never,
    };
    const definition = BUILTIN_TOOLSETS.find(
      (def) => def.id === BROWSER_TOOLSET_ID
    )!;
    [navigate, snapshot, read, screenshot, click, type, wait, scroll] =
      definition.create(deps) as [
        BrowserNavigateTool,
        BrowserSnapshotTool,
        BrowserReadTool,
        BrowserScreenshotTool,
        BrowserClickTool,
        BrowserTypeTool,
        BrowserWaitTool,
        BrowserScrollTool,
      ];
    engineReplies('*');
  });

  afterAll(() => {
    closeDb();
    rmTempDir(tempDir);
  });

  /** 工具失败时 error 的各行 */
  function errorLines(result: {
    success: boolean;
    error?: string | null;
  }): string[] {
    expect(result.success).toBe(false);
    return (result.error ?? '').split('\n');
  }

  it('八件工具登记在浏览器分组下，名字、说明与参数结构锁定为快照', () => {
    const definition = BUILTIN_TOOLSETS.find(
      (def) => def.id === BROWSER_TOOLSET_ID
    )!;
    expect(definition.name).toBe('浏览器');
    expect(definition.nameEn).toBe('Browser');
    expect(
      definition.functions.map((fn) => [
        fn.shortName,
        fn.description,
        fn.descriptionEn,
      ])
    ).toMatchSnapshot();
    expect(
      [navigate, snapshot, read, screenshot, click, type, wait, scroll].map(
        (tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })
      )
    ).toMatchSnapshot();
  });

  it('click 回三层 JSON，弹出新标签时提示模型带上编号', async () => {
    engineReplies('click');

    const result = await click.execute({ ref: 'e5' });
    expect(JSON.parse(result.content)).toEqual({
      result: { ref: 'e5', role: 'button', name: 'Search' },
      changes: CHANGES,
      tabs: RECEIPT,
    });

    respond = () =>
      Promise.resolve({
        ...ENGINE_REPLIES['click'],
        changes: { ...CHANGES, newTabs: ['t2'] },
      });
    const popup = JSON.parse((await click.execute({ ref: 'e5' })).content);
    expect(popup['changes']).toEqual({ ...CHANGES, newTabs: ['t2'] });
    expect(popup['notes']).toEqual(['弹出了新标签 t2，操作它时要带上 tabId']);
  });

  it('type 的实际值与要填的不一致时 notes 如实说明输入框现在是什么，一致时没有 notes', async () => {
    engineReplies('type');

    const matched = JSON.parse(
      (await type.execute({ ref: 'e7', text: 'hello', submit: true })).content
    );
    expect(matched).toEqual({
      result: {
        ref: 'e7',
        role: 'textbox',
        name: 'Query',
        expected: 'hello',
        actual: 'hello',
        submitted: true,
      },
      changes: CHANGES,
      tabs: RECEIPT,
    });

    // 引擎会把入参里的 submit 原样带回，这里模拟没传 submit 的一次填写
    respond = () =>
      Promise.resolve({
        ...ENGINE_REPLIES['type'],
        actual: 'hel',
        submitted: false,
      });
    const mismatched = JSON.parse(
      (await type.execute({ ref: 'e7', text: 'hello' })).content
    );
    expect(mismatched['result']).toMatchObject({
      expected: 'hello',
      actual: 'hel',
      submitted: false,
    });
    expect(mismatched['notes']).toEqual([
      '输入框里的实际值与要填的不一致，现在是 "hel"',
    ]);
  });

  it('wait 没等到也是成功返回，appeared 如实报告', async () => {
    respond = () =>
      Promise.resolve({
        ...ENGINE_REPLIES['wait'],
        appeared: false,
        waitedMs: 10_000,
      });

    const result = await wait.execute({ text: '结果' });
    expect(result.success).toBe(true);
    const payload = JSON.parse(result.content);
    expect(payload['result']).toEqual({ appeared: false, waitedMs: 10_000 });
    expect(payload['notes']).toEqual([
      '等的内容在时限内没有出现，这是正常返回',
    ]);
  });

  it('wait 的文字与编号必须二选一，缺了或多了都不入引擎', async () => {
    sent = [];

    for (const input of [{}, { text: 'a', ref: 'e1' }]) {
      expect(errorLines(await wait.execute(input))[1]).toContain(
        'exactly one of text or ref is required'
      );
    }
    expect(sent).toHaveLength(0);
  });

  it('scroll 默认向下滚 600 像素，方向与像素原样送到引擎', async () => {
    sent = [];
    engineReplies('scroll');

    const result = await scroll.execute({});
    await scroll.execute({ direction: 'up', pixels: 300 });

    expect(sent.map((request) => request.params)).toEqual([
      { sessionId: 'session-x', direction: 'down', pixels: 600 },
      { sessionId: 'session-x', direction: 'up', pixels: 300 },
    ]);
    expect(JSON.parse(result.content)).toEqual({
      result: { direction: 'down', pixels: 600 },
      changes: CHANGES,
      tabs: RECEIPT,
    });
  });

  it('snapshot 的编号表按会话缓存，能把编号换成元素名，运行结束后清掉', async () => {
    respond = () =>
      Promise.resolve({
        ...ENGINE_REPLIES['snapshot'],
        refs: {
          e1: '- heading "Example Domain" [ref=e1]:',
          e2: '  - link "More" [ref=e2]',
        },
      });
    await snapshot.execute({});

    expect(resolveBrowserRef('session-x', 'e2')).toBe('More');
    // 不在表里的编号换不到，别的会话也换不到
    expect(resolveBrowserRef('session-x', 'e9')).toBeUndefined();
    expect(resolveBrowserRef('session-y', 'e2')).toBeUndefined();

    clearBrowserRefs('session-x');
    expect(resolveBrowserRef('session-x', 'e2')).toBeUndefined();
  });

  it('请求带会话标识与预算，方法名等于工具短名，模型多交的键不送到引擎', async () => {
    sent = [];
    await snapshot.execute({ tabId: 't2', junk: 'x', _title: '看页面' });

    expect(sent).toEqual([
      {
        capability: 'browser',
        method: 'snapshot',
        params: { sessionId: 'session-x', tabId: 't2' },
        budgetMs: 60_000,
        graceMs: 5_000,
      },
    ]);
  });

  it('navigate 缺网址又不后退时拒绝，不入引擎', async () => {
    sent = [];
    const lines = errorLines(await navigate.execute({ newTab: true }));

    expect(lines[0]).toBe('[failed] 操作失败，原因见后文');
    expect(lines[1]).toContain('url is required unless back is true');
    expect(sent).toHaveLength(0);
  });

  it('navigate 后退时不把网址送到引擎', async () => {
    sent = [];
    await navigate.execute({ back: true, url: 'https://example.com/' });

    expect(sent[0]!.method).toBe('navigate');
    expect(sent[0]!.params).toEqual({ sessionId: 'session-x', back: true });
  });

  it('navigate 守卫拦截 file 协议、内网地址与本机主机名，都不入引擎', async () => {
    sent = [];
    const blocked = [
      'file:///etc/passwd',
      'http://127.0.0.1:1/admin',
      'http://localhost:3000/',
      'chrome://settings',
    ];
    for (const url of blocked) {
      const lines = errorLines(await navigate.execute({ url }));
      expect(lines[0]).toBe('[failed] 操作失败，原因见后文');
      expect(lines[1]).toMatch(/^Blocked: (?!Blocked: )/);
    }
    expect(sent).toHaveLength(0);
  });

  it('引擎的失败应答映射到固定文案，原因与标签回执各占一行', async () => {
    for (const [code, phrase] of Object.entries(BROWSER_ERROR_PHRASES)) {
      respond = () =>
        Promise.reject(
          new CapabilityReplyError(code, `why ${code}`, { tabs: RECEIPT })
        );
      const lines = errorLines(await snapshot.execute({}));
      expect(lines).toEqual([
        `[${code}] ${phrase}`,
        `why ${code}`,
        JSON.stringify({ tabs: RECEIPT }),
      ]);
    }
  });

  it('通道失败映射到 unavailable 与 outcome_unknown，应答码不认识时落 failed', async () => {
    respond = () =>
      Promise.reject(new CapabilityBridgeError('unavailable', 'browser'));
    expect(errorLines(await snapshot.execute({}))).toEqual([
      `[unavailable] ${BROWSER_ERROR_PHRASES['unavailable']}`,
    ]);

    for (const failure of ['timeout', 'disconnected'] as const) {
      respond = () =>
        Promise.reject(new CapabilityBridgeError(failure, 'browser'));
      expect(errorLines(await snapshot.execute({}))).toEqual([
        `[outcome_unknown] ${BROWSER_ERROR_PHRASES['outcome_unknown']}`,
      ]);
    }

    respond = () => Promise.reject(new CapabilityReplyError('mystery', 'boom'));
    expect(errorLines(await snapshot.execute({}))).toEqual([
      `[failed] ${BROWSER_ERROR_PHRASES['failed']}`,
      'boom',
    ]);
  });

  it('引擎应答不符合约定时落 failed 并说明是哪个字段', async () => {
    respond = () =>
      Promise.resolve({ url: 'https://example.com/', tabs: RECEIPT });

    const lines = errorLines(
      await navigate.execute({ url: 'https://example.com/' })
    );
    expect(lines[0]).toBe('[failed] 操作失败，原因见后文');
    expect(lines[1]).toMatch(/^Invalid reply from engine/);
  });

  it('navigate 回三层 JSON，结果本体之外是标签回执', async () => {
    engineReplies('navigate');

    const result = await navigate.execute({ url: 'https://example.com/' });
    expect(result.success).toBe(true);
    expect(result.images).toBeUndefined();
    expect(JSON.parse(result.content)).toEqual({
      result: {
        tabId: 't1',
        url: 'https://example.com/',
        title: 'Example Domain',
        loaded: true,
        canGoBack: false,
        urlChanged: true,
      },
      tabs: RECEIPT,
    });
  });

  it('navigate 等满限时网址一步没动时，返回里带一句叫模型换来源', async () => {
    respond = () =>
      Promise.resolve({
        ...ENGINE_REPLIES['navigate'],
        url: 'about:blank',
        title: 'about:blank',
        loaded: false,
        canGoBack: false,
        urlChanged: false,
      });

    // 网址要能解析过守卫，应不应答由测试替身决定
    const result = await navigate.execute({
      url: 'https://example.com/unreachable',
    });
    const parsed = JSON.parse(result.content) as {
      notes?: string[];
      result: { loaded: boolean };
    };
    expect(parsed.result.loaded).toBe(false);
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.notes![0]).toMatch(/换一个来源/);
  });

  it('snapshot 回纯文本，首行是外部内容前缀，末行是标签回执', async () => {
    engineReplies('snapshot');

    const result = await snapshot.execute({});
    const lines = result.content.split('\n');
    expect(lines[0]).toBe(EXTERNAL_CONTENT_PREFIX);
    expect(lines[1]).toBe('');
    expect(lines.slice(2, -1).join('\n')).toBe(
      ENGINE_REPLIES['snapshot']!['snapshot']
    );
    expect(lines.at(-1)).toBe(`Tabs: ${JSON.stringify(RECEIPT)}`);
  });

  it('read 回清洗后的正文与来源网址，正文不长时不落盘', async () => {
    engineReplies('read');

    const result = await read.execute({});
    expect(result.content).toBe(
      [
        `${EXTERNAL_CONTENT_PREFIX}\n\nHello [more](/more)`,
        'URL: https://example.com/page',
        `Tabs: ${JSON.stringify(RECEIPT)}`,
      ].join('\n\n')
    );
    expect(fs.existsSync(path.join(workspaceDir, '.persona'))).toBe(false);
  });

  it('read 正文过长时截断，全文落盘并在返回里给出路径', async () => {
    const paragraph = 'x'.repeat(BROWSER_READ_MAX_CHARS);
    respond = () =>
      Promise.resolve({
        ...ENGINE_REPLIES['read'],
        html: `<article><p>${paragraph}</p></article>`,
      });

    const result = await read.execute({});
    const lines = result.content.split('\n');
    const notice = lines.find((line) => line.includes('全文已存到'))!;
    const savedPath = /全文已存到 (.+?)，可用/.exec(notice)![1]!;

    expect(result.content.length).toBeLessThan(BROWSER_READ_MAX_CHARS + 400);
    expect(fs.readFileSync(savedPath, 'utf-8')).toBe(paragraph);
    expect(path.basename(savedPath)).toMatch(/^\d+-example\.com\.md$/);
    expect(lines.at(-1)).toBe(`Tabs: ${JSON.stringify(RECEIPT)}`);
  });

  it('screenshot 把图存进附件仓，结果带路径、展示地址与图片引用', async () => {
    engineReplies('screenshot');

    const result = await screenshot.execute({});
    const payload = JSON.parse(result.content);
    const hash = path.basename(payload['result']['path'] as string);

    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(payload).toEqual({
      result: {
        path: `${path.join(tempDir, 'attachments')}/${hash}`,
        address: `/api/attachments/${hash}`,
        width: 1280,
        height: 800,
      },
      tabs: RECEIPT,
    });
    expect(result.images).toEqual([{ type: 'image', hash }]);
    expect(getAttachment(hash)?.format).toBe('image/png');
    expect(result.content).not.toContain('pngBase64');
  });

  it('七个错误码各有且仅有一句固定的话', () => {
    const codes: BrowserErrorCode[] = [
      'unavailable',
      'stale_ref',
      'element_not_ready',
      'tab_closed',
      'outcome_unknown',
      'busy',
      'failed',
    ];
    expect(Object.keys(BROWSER_ERROR_PHRASES).sort()).toEqual(codes.sort());
    expect(new Set(Object.values(BROWSER_ERROR_PHRASES)).size).toBe(
      codes.length
    );
  });
});
