// @vitest-environment jsdom
/**
 * @fileoverview 小窗根组件的挂载冒烟测试。
 * 真实的 store 同台，只替换网络与日志。钉住装配完成后气泡里是最后一条回复、输入框在、竖排四个按钮从上到下是头像、聊天、喇叭、关闭且点关闭是让主进程关小窗、
 * 连上服务端以后补订阅、换 agent 时两个指针一起换且不碰主窗口的键、按住立绘没挪松开是开关气泡、
 * 展开时小气泡收起、大块头上一行按住挪是拖窗而正文点了不收起也不拖、右键菜单按有没有选中的字出一项还是两项、按钮和链接按下去不拖也不算点击。
 */
import { createElement } from 'react';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConfig, Session } from '@persona/shared';

/** 假的连接类，记录订阅过的会话，连接状态由测试手动推 */
const fake = vi.hoisted(() => ({
  statusListeners: new Set<(status: string) => void>(),
  subscribed: [] as string[],
  viewed: [] as string[],
}));

vi.mock('@/lib/api', () => ({
  createMessage: (type: 'user' | 'assistant' | 'error', content: string) => ({
    id: crypto.randomUUID(),
    type,
    content,
    timestamp: new Date(),
  }),
  sendChatMessage: vi.fn(() => Promise.resolve()),
  getSession: vi.fn(() => Promise.resolve(null)),
  getAgent: vi.fn(),
  listAgents: vi.fn(),
  getBaseUrl: () => 'http://localhost:3000',
  invalidateBaseUrl: () => Promise.resolve(),
  getTtsConfig: () => Promise.resolve({}),
  uploadAttachment: vi.fn(() => Promise.resolve(null)),
  getAvatarUrl: (source: unknown) =>
    `http://localhost:3000/api/agents/${String(source)}/avatar`,
  resolveTimelineIconUrl: (url?: string) => url,
  listPoses: vi.fn(() => Promise.resolve([])),
  getPoseImageUrl: vi.fn(() => Promise.resolve('')),
  getBackgroundImageUrl: vi.fn(() => Promise.resolve('')),
  WebSocketClient: class {
    onMessage = () => () => undefined;
    onConnectionChange(listener: (status: string) => void) {
      fake.statusListeners.add(listener);
      return () => fake.statusListeners.delete(listener);
    }
    connect() {}
    disconnect() {}
    subscribe(sessionId: string) {
      fake.subscribed.push(sessionId);
    }
    viewed(sessionId: string) {
      fake.viewed.push(sessionId);
    }
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  // i18n 的初始化模块会把它当插件装进 i18next，给一个空的第三方插件就够
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

/** jsdom 没有 PointerEvent，radix 的触发器要读 button，用 MouseEvent 顶上 */
class FakePointerEvent extends MouseEvent {}

import { MiniApp } from '@/mini/MiniApp';
import { listAgents, getAgent } from '@/lib/api';
import { useAgentStore } from '@/stores/agentStore';
import { useChatStore } from '@/stores/chatStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useMiniStore } from '@/mini/miniStore';

const A1 = {
  id: 'a1',
  name: '阿罗拉',
  bubbleOffsetX: 0,
  bubbleOffsetY: 0,
} as AgentConfig;
const A2 = {
  id: 'a2',
  name: '陆衍医生',
  bubbleOffsetX: 0,
  bubbleOffsetY: 0,
} as AgentConfig;
const REPLY = '这是最后一条回复';

/** 镜像里 a1 的常驻聊天，一问一答 */
const SESSION: Session = {
  id: 'chat-a1',
  agentId: 'a1',
  title: '聊天',
  createdAt: 1,
  updatedAt: 2,
  messages: [
    { role: 'user', content: '你好', seq: 1 },
    { role: 'assistant', content: REPLY, seq: 2 },
  ],
} as Session;

/** 带一条链接的常驻聊天，给点链接不展开那条用例 */
const LINK_SESSION = {
  ...SESSION,
  messages: [
    { role: 'user', content: '你好', seq: 1 },
    { role: 'assistant', content: '[看这里](https://example.com)', seq: 2 },
  ],
} as Session;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  fake.statusListeners.clear();
  fake.subscribed = [];
  fake.viewed = [];
  useAgentStore.setState({ agents: [], currentAgent: null });
  useMiniStore.setState({
    agentId: null,
    bubbleVisible: true,
    bubbleExpanded: false,
    bubbleOverflow: false,
  });
  useChatStore.setState({
    sessionStates: new Map(),
    currentSessionId: null,
    agentId: null,
    connectionStatus: 'connecting',
  });
  vi.mocked(listAgents).mockResolvedValue([A1, A2]);
  vi.mocked(getAgent).mockImplementation(async (id: string) =>
    id === 'a1' ? A1 : A2
  );
  window.api = {
    log: vi.fn().mockResolvedValue(undefined),
    miniWindow: {
      getState: vi.fn().mockResolvedValue(true),
      onChanged: vi.fn(() => () => undefined),
      toggle: vi.fn().mockResolvedValue(false),
      close: vi.fn().mockResolvedValue(undefined),
      setScale: vi.fn().mockResolvedValue(undefined),
    },
    windowControls: { dragStart: vi.fn(), dragMove: vi.fn(), dragEnd: vi.fn() },
    cache: {
      getSession: vi.fn(async (id: string) =>
        id === SESSION.id ? SESSION : null
      ),
      // a2 的会话元数据上记着表情，切回它时立绘名从这里来
      getSessions: vi.fn(async (agentId: string) =>
        agentId === 'a2'
          ? [
              {
                id: 'chat-a2',
                agentId: 'a2',
                title: '聊天',
                createdAt: 1,
                updatedAt: 2,
                currentPose: '开心',
              },
            ]
          : []
      ),
      getUnreadAgents: vi.fn(async () => []),
      putAgents: vi.fn(async () => undefined),
      getCursor: vi.fn(async () => 0),
      onChanged: vi.fn(() => () => undefined),
    },
    onConnectionChanged: vi.fn(() => () => undefined),
  } as unknown as Window['api'];
  vi.stubGlobal('PointerEvent', FakePointerEvent);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 在 window 上松开左键，拖窗的 hook 在 window 上听 */
function pointerUp(): void {
  window.dispatchEvent(new FakePointerEvent('pointerup', { bubbles: true }));
}

/** 光标在 window 上挪到一个位置，客户端坐标和屏幕坐标给同一个数 */
function pointerMove(x: number, y: number): void {
  window.dispatchEvent(
    new FakePointerEvent('pointermove', {
      bubbles: true,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
    })
  );
}

/** 按下没挪就松开，走拖窗 hook 里判成点击的那条路 */
function pressAndRelease(el: Element): void {
  fireEvent.pointerDown(el, { button: 0 });
  pointerUp();
}

describe('MiniApp', () => {
  it('挂载后装配到主窗口上次的 agent，气泡里是常驻聊天的最后一条回复，输入框在，竖排四个按钮从上到下是头像、聊天、喇叭、关闭', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    expect(useChatStore.getState().currentSessionId).toBe('chat-a1');
    expect(useAgentStore.getState().currentAgent?.id).toBe('a1');
    expect(localStorage.getItem('mini-last-agent-id')).toBe('a1');
    expect(
      screen.getByPlaceholderText('inputBox.placeholderDisconnected')
    ).toBeTruthy();
    const tools = screen.getByTitle('mini.switchAgent').parentElement!;
    expect(
      Array.from(tools.children, (el) => el.getAttribute('title'))
    ).toEqual([
      'mini.switchAgent',
      'mini.bubbleToggle',
      'header.voice',
      'mini.close',
    ]);
  });

  it('点竖排最下面的关闭是让主进程关小窗，不走切换', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    fireEvent.click(screen.getByTitle('mini.close'));
    expect(window.api?.miniWindow.close).toHaveBeenCalledTimes(1);
    expect(window.api?.miniWindow.toggle).not.toHaveBeenCalled();
  });

  it('连上服务端以后补一次订阅和已读', async () => {
    render(createElement(MiniApp));
    await waitFor(() =>
      expect(useChatStore.getState().currentSessionId).toBe('chat-a1')
    );
    act(() => {
      for (const listener of fake.statusListeners) listener('connected');
    });
    expect(fake.subscribed).toContain('chat-a1');
    expect(fake.viewed).toContain('chat-a1');
    expect(vi.mocked(listAgents)).toHaveBeenCalledTimes(2);
  });

  it('换 agent 时会话和当前 agent 一起换，不写主窗口的键', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    fireEvent.pointerDown(screen.getByTitle('mini.switchAgent'), { button: 0 });
    const item = await screen.findByText('陆衍医生');
    fireEvent.click(item);
    await waitFor(() =>
      expect(useChatStore.getState().currentSessionId).toBe('chat-a2')
    );
    expect(useAgentStore.getState().currentAgent?.id).toBe('a2');
    expect(localStorage.getItem('mini-last-agent-id')).toBe('a2');
    expect(localStorage.getItem('last-agent-id')).toBeNull();
  });

  it('切到已经加载过的会话时也恢复立绘，让引擎按新 agent 重新取图', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    // a2 的会话状态提前放进内存，相当于之前切过去过
    useChatStore.getState().initSessionState('chat-a2', []);
    const restore = vi.spyOn(usePerformanceStore.getState(), 'restore');
    fireEvent.pointerDown(screen.getByTitle('mini.switchAgent'), { button: 0 });
    fireEvent.click(await screen.findByText('陆衍医生'));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('开心'));
    restore.mockRestore();
  });

  it('按住立绘没挪就松开是开关气泡', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    const stage = screen.getByText('companion.poseLoadError').parentElement!;
    pressAndRelease(stage);
    expect(useMiniStore.getState().bubbleVisible).toBe(false);
    expect(window.api?.windowControls.dragStart).not.toHaveBeenCalled();
  });

  it('气泡展开以后那一块挂在缩放的根容器里，按叉收起', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    pressAndRelease(screen.getByText(REPLY));
    const close = await screen.findByTitle('live.collapse');
    expect(close.closest('[style*="scale"]')).not.toBeNull();
    fireEvent.click(close);
    await waitFor(() =>
      expect(useMiniStore.getState().bubbleExpanded).toBe(false)
    );
  });

  it('展开以后小气泡收起，收起大块以后小气泡回来', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    expect(screen.getByText(REPLY).closest('[role="dialog"]')).toBeNull();
    pressAndRelease(screen.getByText(REPLY));
    await screen.findByTitle('live.collapse');
    // 展开以后正文只剩大块里的一份，小气泡淡出完就卸载
    await waitFor(() => expect(screen.getAllByText(REPLY)).toHaveLength(1));
    expect(screen.getByText(REPLY).closest('[role="dialog"]')).not.toBeNull();
    fireEvent.click(screen.getByTitle('live.collapse'));
    // 收起以后大块卸载，小气泡回来，正文回到对话框外面
    await waitFor(() => expect(screen.getAllByText(REPLY)).toHaveLength(1));
    expect(screen.getByText(REPLY).closest('[role="dialog"]')).toBeNull();
  });

  it('点大块的正文不收起，按下也不拦，正文留着选字', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    pressAndRelease(screen.getByText(REPLY));
    const dialog = await screen.findByRole('dialog');
    const body = within(dialog).getByText(REPLY);
    const down = createEvent.pointerDown(body, { button: 0 });
    fireEvent(body, down);
    expect(down.defaultPrevented).toBe(false);
    // 选字这个动作测试环境模拟不了，只钉住放开选字的那一层还在
    expect(body.closest('.select-text')).not.toBeNull();
    pointerUp();
    expect(window.api?.windowControls.dragStart).not.toHaveBeenCalled();
    expect(useMiniStore.getState().bubbleExpanded).toBe(true);
  });

  it('按住大块头上一行挪动是拖窗，按住正文挪动不是，都不收起', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    pressAndRelease(screen.getByText(REPLY));
    const dialog = await screen.findByRole('dialog');
    fireEvent.pointerDown(within(dialog).getByText(REPLY), {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    pointerMove(60, 60);
    pointerUp();
    expect(window.api?.windowControls.dragStart).not.toHaveBeenCalled();
    fireEvent.pointerDown(within(dialog).getByText('live.replyMessage'), {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    pointerMove(60, 60);
    expect(window.api?.windowControls.dragStart).toHaveBeenCalledTimes(1);
    expect(window.api?.windowControls.dragStart).toHaveBeenCalledWith(60, 60);
    pointerUp();
    expect(window.api?.windowControls.dragEnd).toHaveBeenCalledTimes(1);
    expect(useMiniStore.getState().bubbleExpanded).toBe(true);
  });

  it('按住大块里的按钮没挪就松开，不拖窗也不收起', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    pressAndRelease(screen.getByText(REPLY));
    const copy = await screen.findByTitle('live.copy');
    pressAndRelease(copy);
    expect(window.api?.windowControls.dragStart).not.toHaveBeenCalled();
    expect(useMiniStore.getState().bubbleExpanded).toBe(true);
  });

  it('正文里没选中字时右键菜单只有复制回复一项', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    pressAndRelease(screen.getByText(REPLY));
    const dialog = await screen.findByRole('dialog');
    fireEvent.contextMenu(within(dialog).getByText(REPLY));
    await screen.findByRole('menuitem', { name: 'mini.copyReply' });
    expect(screen.queryByRole('menuitem', { name: 'common.copy' })).toBeNull();
  });

  it('正文里有选中的字时右键菜单多一项复制，复制的是选中的那段', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    pressAndRelease(screen.getByText(REPLY));
    const dialog = await screen.findByRole('dialog');
    const selected = '最后一条';
    const getSelection = vi
      .spyOn(window, 'getSelection')
      .mockReturnValue({ toString: () => selected } as Selection);
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    fireEvent.contextMenu(within(dialog).getByText(REPLY));
    const copySelection = await screen.findByRole('menuitem', {
      name: 'common.copy',
    });
    expect(
      screen.getByRole('menuitem', { name: 'mini.copyReply' })
    ).toBeTruthy();
    fireEvent.click(copySelection);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(selected));
    getSelection.mockRestore();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('点小气泡里的链接不拖窗也不展开', async () => {
    vi.mocked(window.api!.cache.getSession).mockResolvedValue(LINK_SESSION);
    render(createElement(MiniApp));
    const link = await screen.findByRole('link', { name: '看这里' });
    pressAndRelease(link);
    expect(window.api?.windowControls.dragStart).not.toHaveBeenCalled();
    expect(useMiniStore.getState().bubbleExpanded).toBe(false);
  });
});
