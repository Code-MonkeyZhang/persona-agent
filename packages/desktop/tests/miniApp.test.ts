// @vitest-environment jsdom
/**
 * @fileoverview 小窗根组件的挂载冒烟测试。
 * 真实的 store 同台，只替换网络与日志。钉住装配完成后气泡里是最后一条回复、输入框在、竖排三个按钮从上到下是头像、聊天、喇叭且底边停在输入框上方 8 像素、
 * 小窗上的右键菜单五项照 MINI_MENU_ITEMS 排、显示主窗口 隐藏小窗 退出和两个设置各做了什么、气泡和输入框上不出它、
 * 连上服务端以后补订阅、换 agent 时两个指针一起换且不碰主窗口的键、按住立绘没挪松开是开关气泡、
 * 展开时小气泡收起、大块头上一行按住挪是拖窗而正文点了不收起也不拖、右键菜单按有没有选中的字出一项还是两项、按钮和链接按下去不拖也不算点击、
 * 鼠标悬停显示的三条规矩、粘贴的文件进附件、粘贴的长文字收成卡片且只有卡也能发、发送的三条路、气泡藏着时发一句自己出来、发不出去的原因弹不弹提示。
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
import { MINI_MENU_ITEMS } from '@shared/mini-window';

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
import {
  listAgents,
  getAgent,
  sendChatMessage,
  uploadAttachment,
} from '@/lib/api';
import { longTextTitle } from '@/lib/longText';
import i18n from '@/i18n';
import { useAgentStore } from '@/stores/agentStore';
import { useChatStore } from '@/stores/chatStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useToastStore } from '@/stores/toastStore';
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
/** 过线的长文字，五十一行日志 */
const LONG_TEXT = Array.from({ length: 51 }, (_, i) => `日志第 ${i} 行`).join(
  '\n'
);
/** 长文本卡的标题，是全文开头的截断。测试里 t 只回 key，兜底文字是 key */
const LONG_TEXT_TITLE = longTextTitle(LONG_TEXT, 'inputBox.pastedTextName');
/** 角色的默认模型，供应商不在凭证表里时发送会放行 */
const MODEL = { provider: 'deepseek', model: 'deepseek-v4-flash' };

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

/** 最后一条是 error 的常驻聊天，用来验证镜像里的旧错误不当成新错误提示 */
const ERROR_SESSION = {
  ...SESSION,
  messages: [
    ...SESSION.messages,
    { role: 'error', content: '服务端出了错', seq: 3 },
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
  useToastStore.setState({ toasts: [] });
  useSettingsStore.setState({ miniHoverReveal: true, miniAlwaysOnTop: false });
  // 附件默认上传失败，落定那一步直接抛错，走的是真实的失败路径
  vi.mocked(uploadAttachment).mockReset();
  vi.mocked(uploadAttachment).mockImplementation(() =>
    Promise.reject(new Error('upload failed'))
  );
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
      setHoverReveal: vi.fn().mockResolvedValue(undefined),
      setAlwaysOnTop: vi.fn().mockResolvedValue(undefined),
    },
    windowControls: {
      dragStart: vi.fn(),
      dragMove: vi.fn(),
      dragEnd: vi.fn(),
      showMain: vi.fn().mockResolvedValue(undefined),
    },
    quitApp: vi.fn().mockResolvedValue(undefined),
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

/** 立绘段。测试里立绘清单是空的，段里显示的是取图失败那一句，拿它的父元素就是整段 */
function stage(): HTMLElement {
  return screen.getByText('companion.poseLoadError').parentElement!;
}

/** 在立绘上点右键，等小窗自己的菜单出来 */
async function openWindowMenu(): Promise<HTMLElement> {
  fireEvent.contextMenu(stage());
  return screen.findByRole('menu', { name: 'mini.contextMenu' });
}

/** 按下没挪就松开，走拖窗 hook 里判成点击的那条路 */
function pressAndRelease(el: Element): void {
  fireEvent.pointerDown(el, { button: 0 });
  pointerUp();
}

/** 小窗的输入框 */
function inputBox(): HTMLTextAreaElement {
  return screen.getByRole('textbox') as HTMLTextAreaElement;
}

/** 小窗内容的根节点，就是按档位缩放的那一层，按钮和输入框该出现时它带着 mini-hov 类 */
function contentRoot(): HTMLElement {
  return inputBox().closest<HTMLElement>('[style*="scale"]')!;
}

function reveals(): boolean {
  return contentRoot().classList.contains('mini-hov');
}

/** 让根节点量出来是窗口那么大。jsdom 里任何元素量出来都是 0，悬停判定就分不出里外 */
function stubRootRect(): void {
  vi.spyOn(contentRoot(), 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 250,
    bottom: 440,
    width: 250,
    height: 440,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

/** 光标在页面上挪到一个位置，悬停判定听的是 document 上的移动 */
function movePointer(x: number, y: number): void {
  document.dispatchEvent(
    new FakePointerEvent('pointermove', { clientX: x, clientY: y })
  );
}

/** 把几个文件粘进输入框，剪贴板里没有文字 */
function pasteFiles(names: string[]): void {
  fireEvent.paste(inputBox(), {
    clipboardData: {
      items: names.map((name) => ({
        kind: 'file',
        getAsFile: () => new File(['内容'], name, { type: 'text/plain' }),
      })),
      getData: () => '',
    },
  });
}

/** 往输入框里粘一段纯文字，返回事件，看它有没有被拦下 */
function pasteText(text: string): { defaultPrevented: boolean } {
  const event = createEvent.paste(inputBox(), {
    clipboardData: { items: [], getData: () => text },
  });
  fireEvent(inputBox(), event);
  return event;
}

/** 等长文本卡出来，卡片上写着内容开头的截断，鼠标提示是全文的开头 */
async function findLongTextCard(): Promise<HTMLElement> {
  const label = await screen.findByText(LONG_TEXT_TITLE);
  return label.parentElement!;
}

/** 在输入框里打字并按回车 */
function typeAndSend(text: string): void {
  fireEvent.change(inputBox(), { target: { value: text } });
  fireEvent.keyDown(inputBox(), { key: 'Enter' });
}

/** 此刻屏幕上所有提示的文字 */
function toastMessages(): string[] {
  return useToastStore.getState().toasts.map((item) => item.message);
}

describe('MiniApp', () => {
  it('挂载后装配到主窗口上次的 agent，气泡里是常驻聊天的最后一条回复，输入框在，竖排三个按钮从上到下是头像、聊天、喇叭', async () => {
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
    ).toEqual(['mini.switchAgent', 'mini.bubbleToggle', 'header.voice']);
  });

  it('竖排的底边停在输入框上沿的上方 8 像素，输入框在 373，小窗高 440', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    const tools = screen.getByTitle('mini.switchAgent').parentElement!;
    expect(tools.style.bottom).toBe(`${440 - 373 + 8}px`);
    expect(tools.style.top).toBe('');
  });

  it('在立绘上点右键出小窗自己的菜单，五项照 MINI_MENU_ITEMS 排，两项之间有分隔线', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    const menu = await openWindowMenu();
    const LABELS: Record<(typeof MINI_MENU_ITEMS)[number], string> = {
      showMain: 'mini.showMain',
      hideMini: 'mini.hideMini',
      alwaysOnTop: 'mini.pin',
      hoverReveal: 'mini.stopHoverReveal',
      quit: 'mini.quit',
    };
    expect(
      Array.from(
        menu.querySelectorAll('[role^="menuitem"]'),
        (el) => el.textContent
      )
    ).toEqual(MINI_MENU_ITEMS.map((item) => LABELS[item]));
    expect(within(menu).getAllByRole('separator')).toHaveLength(2);
    expect(menu.querySelector('[role="menuitemcheckbox"]')).toBeNull();
  });

  it('点隐藏小窗是让主进程关小窗，不走切换', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    await openWindowMenu();
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'mini.hideMini' })
    );
    expect(window.api?.miniWindow.close).toHaveBeenCalledTimes(1);
    expect(window.api?.miniWindow.toggle).not.toHaveBeenCalled();
  });

  it('点显示主窗口 是唤回主窗口，点退出是退出应用', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    await openWindowMenu();
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'mini.showMain' })
    );
    expect(window.api?.windowControls.showMain).toHaveBeenCalledTimes(1);
    expect(window.api?.quitApp).not.toHaveBeenCalled();
    // 选了一项菜单自己关，再开一次点退出
    await openWindowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'mini.quit' }));
    expect(window.api?.quitApp).toHaveBeenCalledTimes(1);
    expect(window.api?.windowControls.showMain).toHaveBeenCalledTimes(1);
  });

  it('两个设置的字读的是 settingsStore 里的值，开着时写取消，点了把反过来那个值报给主进程', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    // 测试开头悬停显示开着、置顶关着
    await openWindowMenu();
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'mini.stopHoverReveal' })
    );
    expect(window.api?.miniWindow.setHoverReveal).toHaveBeenCalledWith(false);
    await openWindowMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'mini.pin' }));
    expect(window.api?.miniWindow.setAlwaysOnTop).toHaveBeenCalledWith(true);
    // 主进程把新值推回来，镜像跟着换，再开菜单字也换了
    act(() => {
      useSettingsStore.setState({
        miniHoverReveal: false,
        miniAlwaysOnTop: true,
      });
    });
    await openWindowMenu();
    expect(
      await screen.findByRole('menuitem', { name: 'mini.hoverReveal' })
    ).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'mini.unpin' })).toBeTruthy();
  });

  it('输入框上点右键不出小窗的菜单，默认行为不拦，系统给输入框的文字菜单照旧', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    const event = createEvent.contextMenu(inputBox());
    fireEvent(inputBox(), event);
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByRole('menu')).toBeNull();
    await openWindowMenu();
  });

  it('小气泡上点右键是复制菜单，小窗自己的菜单不出来', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    fireEvent.contextMenu(screen.getByText(REPLY));
    await screen.findByRole('menuitem', { name: 'mini.copyReply' });
    expect(screen.queryByRole('menu', { name: 'mini.contextMenu' })).toBeNull();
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
    pressAndRelease(stage());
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
    expect(screen.queryByRole('menu', { name: 'mini.contextMenu' })).toBeNull();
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

  it('光标落在小窗的方框里按钮和输入框才出现，出了方框或者离开窗口就收起', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    stubRootRect();
    // 一开始光标不在小窗上
    expect(reveals()).toBe(false);
    // 只看光标的坐标，落在方框里就算，透明的地方没有元素也算
    act(() => movePointer(5, 5));
    expect(reveals()).toBe(true);
    act(() => movePointer(260, 100));
    expect(reveals()).toBe(false);
    act(() => movePointer(100, 100));
    expect(reveals()).toBe(true);
    act(() =>
      document.documentElement.dispatchEvent(
        new FakePointerEvent('pointerleave')
      )
    );
    expect(reveals()).toBe(false);
  });

  it('输入框里有字时光标不在小窗上也不收，清空以后才收', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    expect(reveals()).toBe(false);
    fireEvent.change(inputBox(), { target: { value: '打了一半的话' } });
    expect(reveals()).toBe(true);
    fireEvent.change(inputBox(), { target: { value: '' } });
    expect(reveals()).toBe(false);
  });

  it('鼠标悬停显示关掉时按钮和输入框一直在', async () => {
    useSettingsStore.setState({ miniHoverReveal: false });
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    expect(reveals()).toBe(true);
  });

  it('粘贴的文件进附件出卡片，有附件时光标不在小窗上也不收', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    expect(reveals()).toBe(false);
    pasteFiles(['报告.pdf', '截图.png']);
    expect(await screen.findByTitle('报告.pdf')).toBeTruthy();
    expect(screen.getByTitle('截图.png')).toBeTruthy();
    expect(reveals()).toBe(true);
  });

  it('只粘文件时拦下默认的粘贴，文字和文件一起粘时不拦，两次的文件都进附件', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    const file = {
      kind: 'file',
      getAsFile: () => new File(['内容'], '报告.pdf', { type: 'text/plain' }),
    };
    const onlyFiles = createEvent.paste(inputBox(), {
      clipboardData: { items: [file], getData: () => '' },
    });
    fireEvent(inputBox(), onlyFiles);
    // 没有文字才拦，防文件名这类脏内容被浏览器写进输入框
    expect(onlyFiles.defaultPrevented).toBe(true);
    const withText = createEvent.paste(inputBox(), {
      clipboardData: { items: [file], getData: () => '一段文字' },
    });
    fireEvent(inputBox(), withText);
    // 有文字就走默认粘贴，文字和文件两边都拿到
    expect(withText.defaultPrevented).toBe(false);
    expect(await screen.findAllByTitle('报告.pdf')).toHaveLength(2);
  });

  it('粘贴过线的长文字收成一张卡片，文字不进输入框，光标不在小窗上也不收', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    expect(reveals()).toBe(false);
    const event = pasteText(LONG_TEXT);
    expect(event.defaultPrevented).toBe(true);
    const card = await findLongTextCard();
    expect(card.getAttribute('title')).toBe(LONG_TEXT.slice(0, 200));
    expect(inputBox().value).toBe('');
    expect(reveals()).toBe(true);
  });

  it('没过线的长文字不拦也不收卡', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    const event = pasteText(LONG_TEXT.split('\n').slice(0, 50).join('\n'));
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByText(LONG_TEXT_TITLE)).toBeNull();
  });

  it('只有长文本卡时回车也能发，卡片内容作为正文发出去，发完卡清空', async () => {
    useChatStore.setState({ connectionStatus: 'connected' });
    vi.mocked(listAgents).mockResolvedValue([
      { ...A1, defaultModel: MODEL },
      A2,
    ]);
    vi.mocked(getAgent).mockImplementation(async (id: string) =>
      id === 'a1' ? { ...A1, defaultModel: MODEL } : A2
    );
    render(createElement(MiniApp));
    await waitFor(() => expect(fake.viewed).toContain('chat-a1'));
    pasteText(LONG_TEXT);
    await findLongTextCard();
    fireEvent.keyDown(inputBox(), { key: 'Enter' });
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(1));
    expect(vi.mocked(sendChatMessage).mock.calls[0]?.[2]).toBe(LONG_TEXT);
    await waitFor(() => expect(screen.queryByText(LONG_TEXT_TITLE)).toBeNull());
  });

  it('回车把话发出去，输入框清空', async () => {
    // 连上服务端且角色有默认模型才真的发请求，供应商不在凭证表里会放行
    useChatStore.setState({ connectionStatus: 'connected' });
    vi.mocked(listAgents).mockResolvedValue([
      { ...A1, defaultModel: MODEL },
      A2,
    ]);
    vi.mocked(getAgent).mockImplementation(async (id: string) =>
      id === 'a1' ? { ...A1, defaultModel: MODEL } : A2
    );
    render(createElement(MiniApp));
    await waitFor(() => expect(fake.viewed).toContain('chat-a1'));
    typeAndSend('你好');
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(inputBox().value).toBe(''));
  });

  it('气泡藏着的时候发一句它自己出来', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    act(() => useMiniStore.setState({ bubbleVisible: false }));
    await waitFor(() => expect(screen.queryByText(REPLY)).toBeNull());
    typeAndSend('你好');
    await waitFor(() =>
      expect(useMiniStore.getState().bubbleVisible).toBe(true)
    );
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
  });

  it('附件上传失败时不发，提示一句，字和附件都留着', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    pasteFiles(['报告.pdf']);
    await screen.findByTitle('报告.pdf');
    typeAndSend('看看这个');
    await waitFor(() =>
      expect(toastMessages()).toContain('inputBox.sendUploadFailed')
    );
    expect(sendChatMessage).not.toHaveBeenCalled();
    await waitFor(() => expect(inputBox().value).toBe('看看这个'));
    expect(screen.getByTitle('报告.pdf')).toBeTruthy();
  });

  it('附件还在上传时再发一次只提示稍等，不发出去', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    // 第一次上传一直挂着不结束，直到测试最后让它失败
    let failUpload!: (reason: unknown) => void;
    vi.mocked(uploadAttachment).mockImplementation(
      () =>
        new Promise<never>((_, reject) => {
          failUpload = reject;
        })
    );
    try {
      pasteFiles(['报告.pdf']);
      await screen.findByTitle('报告.pdf');
      typeAndSend('看看这个');
      await waitFor(() => expect(uploadAttachment).toHaveBeenCalledTimes(1));
      typeAndSend('再发一次');
      await waitFor(() =>
        expect(toastMessages()).toContain('inputBox.attachmentUploading')
      );
      expect(sendChatMessage).not.toHaveBeenCalled();
    } finally {
      vi.mocked(uploadAttachment).mockImplementation(() =>
        Promise.reject(new Error('upload failed'))
      );
    }
    failUpload(new Error('测试里让它失败'));
    await waitFor(() =>
      expect(toastMessages()).toContain('inputBox.sendUploadFailed')
    );
  });

  it('发不出去的原因以提示弹出来，带角色名', async () => {
    useChatStore.setState({ connectionStatus: 'connected' });
    vi.mocked(listAgents).mockResolvedValue([
      { ...A1, defaultModel: null },
      A2,
    ]);
    vi.mocked(getAgent).mockImplementation(async (id: string) =>
      id === 'a1' ? { ...A1, defaultModel: null } : A2
    );
    render(createElement(MiniApp));
    await waitFor(() => expect(fake.viewed).toContain('chat-a1'));
    await act(async () => {
      await useChatStore.getState().sendMessage('你好', []);
    });
    await waitFor(() =>
      expect(toastMessages()).toEqual([
        i18n.t('inputBox.modelMissing', { name: '阿罗拉' }),
      ])
    );
  });

  it('镜像里原来就有的 error 消息不当成新错误提示', async () => {
    useChatStore.setState({ connectionStatus: 'connected' });
    vi.mocked(window.api!.cache.getSession).mockResolvedValue(ERROR_SESSION);
    render(createElement(MiniApp));
    await waitFor(() => expect(fake.viewed).toContain('chat-a1'));
    expect(
      useChatStore.getState().sessionStates.get('chat-a1')?.messages
    ).toHaveLength(3);
    expect(toastMessages()).toEqual([]);
  });

  it('没连上服务端时点发送只出一条提示', async () => {
    render(createElement(MiniApp));
    await waitFor(() => expect(screen.getByText(REPLY)).toBeTruthy());
    typeAndSend('你好');
    await waitFor(() => expect(toastMessages()).toHaveLength(1));
    expect(toastMessages()).toEqual(['Cannot connect to server']);
  });
});
