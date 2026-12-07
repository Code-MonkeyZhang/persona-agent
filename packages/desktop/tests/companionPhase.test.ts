// @vitest-environment jsdom
/**
 * @file 陪伴舞台相位桥接与渲染门的集成测试
 * 真实的 chatStore、settingsStore 与 performanceStore 同台上场，只替换网络与日志
 * ws 事件经 liveRun 推出相位推进引擎，思考气泡随之出入场，开关拨动、舞台卸载的归位与气泡地址拼 key 一并锁定
 * 落图经真实的 restore 走引擎，舞台只在有过落图后挂载这一渲染门由此锁定
 */
import { StrictMode, createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/api', () => ({
  createMessage: (
    type: 'user' | 'assistant' | 'error',
    content: string,
    extra: Record<string, unknown> = {}
  ) => ({
    id: crypto.randomUUID(),
    type,
    content,
    timestamp: new Date(),
    ...extra,
  }),
  sendChatMessage: vi.fn(),
  getSession: vi.fn(),
  WebSocketClient: vi.fn(),
  listAgents: vi.fn(),
  getAgent: vi.fn(),
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  deleteAgent: vi.fn(),
  listSessions: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  updateSession: vi.fn(),
  resolveTimelineIconUrl: (url?: string) => url,
  listPoses: vi.fn(),
  getPoseImageUrl: vi.fn(),
  getBackgroundImageUrl: vi.fn(),
}));

import { THINKING_BUBBLE, type AgentConfig } from '@persona/shared';
import { EFFECT_URLS } from '@/assets/effects';
import { CompanionContent } from '@/components/companion/CompanionContent';
import i18n from '@/i18n';
import { getPoseImageUrl, listPoses } from '@/lib/api';
import { logger } from '@/lib/logger';
import { useAgentStore } from '@/stores/agentStore';
import { useChatStore } from '@/stores/chatStore';
import { BUBBLE_FADE_MS, INITIAL_STATE } from '@/stores/performanceEngine';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useSettingsStore } from '@/stores/settingsStore';

const SESSION = 'bridge-session';

/** 有 id 的 Agent，清单拉取与地址解析都按它走 */
const AGENT = { id: 'bridge-agent' } as AgentConfig;

/** 通过订阅恢复广播把会话切到生成态并设为当前会话 */
function startRun(): void {
  const store = useChatStore.getState();
  store.initSessionState(SESSION, []);
  store.setCurrentSessionId(SESSION);
  store.handleWsMessage({
    type: 'subscribed',
    sessionId: SESSION,
    isGenerating: true,
  });
}

/** 广播一条工具步开始 */
function startTool(): void {
  useChatStore.getState().handleWsMessage({
    type: 'tool_started',
    sessionId: SESSION,
    stepIndex: 0,
    toolName: 'read_file',
    paramSummary: '/a/b/app.ts',
  });
}

/** 广播一条带该工具调用的步骤完成，未闭合的工具步随之闭合 */
function finishStep(): void {
  useChatStore.getState().handleWsMessage({
    type: 'step_complete',
    sessionId: SESSION,
    stepIndex: 0,
    toolCalls: [
      { id: 'tc1', name: 'read_file', arguments: { path: '/a/b/app.ts' } },
    ],
    toolResults: [
      {
        toolCallId: 'tc1',
        toolName: 'read_file',
        result: 'body',
        success: true,
      },
    ],
  });
}

/** 广播回合结束，liveRun 随之清空 */
function finishRound(): void {
  useChatStore.getState().handleWsMessage({
    type: 'round_complete',
    sessionId: SESSION,
  });
}

/** 挂载陪伴舞台，agent 传 null 时舞台不渲染但桥接照常工作 */
function mountStage(agent: AgentConfig | null = null) {
  return render(createElement(CompanionContent, { agent }));
}

/** 推进假定时器，引擎的淡出定时器由此走到头 */
function elapse(ms: number): void {
  vi.advanceTimersByTime(ms);
}

/** 挂一个带 Agent 的舞台并等清单落地，返回视图供后续落图与断言 */
async function mountAgentStage() {
  const view = mountStage(AGENT);
  await act(() => vi.advanceTimersByTimeAsync(0));
  return view;
}

/** 经真实的 restore 落一张脸，图层由引擎决定，测试没有机会把地址放进某一层绕开渲染门，返回着色层的 img */
async function landFace(
  view: ReturnType<typeof mountStage>
): Promise<HTMLImageElement> {
  await act(() => {
    usePerformanceStore.getState().restore('default');
    return vi.advanceTimersByTimeAsync(0);
  });
  const img = view.container.querySelector<HTMLImageElement>(
    '.perf-pose-on img'
  );
  if (!img) throw new Error('lit layer has no img');
  return img;
}

const bubble = () => usePerformanceStore.getState().bubble;

beforeEach(() => {
  vi.useFakeTimers();
  useSettingsStore.getState().setThinkingBubbleEnabled(true);
});

afterEach(() => {
  // 引擎是模块级单例，卸载舞台会留下在途的淡出定时器，切回真实定时器前先把它跑完，不然句柄失效气泡层卡住
  cleanup();
  act(() => vi.runAllTimers());
  vi.useRealTimers();
});

describe('CompanionContent 舞台渲染门', () => {
  beforeEach(() => {
    useChatStore.getState().setCurrentSessionId(null);
    useAgentStore.setState({ currentAgent: AGENT });
    usePerformanceStore.setState({ ...INITIAL_STATE, assets: null });
    vi.mocked(listPoses).mockResolvedValue({
      poses: [{ name: 'default', hash: 'face' }],
      backgroundHash: '',
    });
    vi.mocked(getPoseImageUrl).mockReturnValue('persona-image://face');
    // jsdom 没有实现 decode，离屏门控在测试里直接放行
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      value: () => Promise.resolve(),
      configurable: true,
    });
  });

  afterEach(() => {
    useAgentStore.setState({ currentAgent: null });
  });

  it('落图前舞台不存在，只落图一次后脸在 b 层，舞台照常渲染', async () => {
    const view = await mountAgentStage();
    expect(view.container.querySelector('.perf-pose')).toBeNull();

    const img = await landFace(view);
    // 引擎是模块级单例，这是文件里第一次落图，从初态出发必然写进 b 层，正是旧判断漏掉的情形
    const { layers, active } = usePerformanceStore.getState();
    expect(active).toBe('b');
    expect(layers).toEqual({ a: '', b: 'persona-image://face' });
    expect(img.getAttribute('src')).toBe('persona-image://face');
    view.unmount();
  });

  it('着色层的 img 加载失败后舞台改显失败文案并落日志', async () => {
    const view = await mountAgentStage();
    const img = await landFace(view);
    const { active } = usePerformanceStore.getState();

    fireEvent.error(img);
    expect(view.container.querySelector('.perf-pose')).toBeNull();
    expect(view.container.textContent).toContain(
      i18n.t('companion.poseLoadError')
    );
    expect(logger.warn).toHaveBeenCalledWith('performance', 'face lost', {
      pose: 'default',
      layer: active,
    });
    view.unmount();
  });
});

describe('CompanionContent 相位桥接', () => {
  it('会话进入生成态即挂上思考气泡，工具步让位，步落行回场，回合结束收起', () => {
    startRun();
    const view = mountStage();
    expect(bubble()).toMatchObject({ name: THINKING_BUBBLE, shown: true });

    act(() => startTool());
    expect(bubble()).toMatchObject({ name: THINKING_BUBBLE, shown: false });
    act(() => elapse(BUBBLE_FADE_MS));
    expect(bubble().name).toBeNull();

    act(() => finishStep());
    expect(bubble()).toMatchObject({ name: THINKING_BUBBLE, shown: true });

    act(() => finishRound());
    expect(bubble().shown).toBe(false);
    act(() => elapse(BUBBLE_FADE_MS));
    expect(bubble().name).toBeNull();
    view.unmount();
  });

  it('运行中关闭开关立即收起且不再回场，打开后按当前相位接上', () => {
    startRun();
    const view = mountStage();

    act(() => useSettingsStore.getState().setThinkingBubbleEnabled(false));
    expect(bubble().shown).toBe(false);
    act(() => {
      startTool();
      finishStep();
      elapse(BUBBLE_FADE_MS);
    });
    expect(bubble().name).toBeNull();

    act(() => useSettingsStore.getState().setThinkingBubbleEnabled(true));
    expect(bubble()).toMatchObject({ name: THINKING_BUBBLE, shown: true });
    view.unmount();
  });

  it('切换到空闲会话时思考气泡收起', () => {
    startRun();
    const view = mountStage();

    act(() => {
      useChatStore.getState().initSessionState('bridge-idle', []);
      useChatStore.getState().setCurrentSessionId('bridge-idle');
    });
    expect(bubble().shown).toBe(false);
    view.unmount();
  });

  it('舞台卸载时相位归空闲，思考气泡收起', () => {
    startRun();
    const view = mountStage();

    view.unmount();
    expect(bubble().shown).toBe(false);
    act(() => elapse(BUBBLE_FADE_MS));
    expect(bubble().name).toBeNull();
  });

  it('StrictMode 双挂载后思考气泡仍在场，节点不被卸载', () => {
    startRun();
    const view = render(
      createElement(
        StrictMode,
        null,
        createElement(CompanionContent, { agent: null })
      )
    );
    const key = bubble().key;

    act(() => elapse(BUBBLE_FADE_MS));
    expect(bubble()).toMatchObject({ name: THINKING_BUBBLE, shown: true });
    expect(bubble().key).toBe(key);
    view.unmount();
  });

  it('气泡图的地址拼上 key，同一张动态图每次出泡都是新的地址', () => {
    // 引擎是演出状态的唯一写入方，当前会话置空让挂载时不发生发布，注入的舞台状态才得以原样渲染
    useChatStore.getState().setCurrentSessionId(null);
    act(() => {
      usePerformanceStore.setState({
        ...INITIAL_STATE,
        layers: { a: 'persona-image://face', b: '' },
        shownPose: 'default',
        bubble: { name: 'sigh', shown: true, key: 4242 },
      });
    });
    const view = mountStage({
      bubbleOffsetX: 0,
      bubbleOffsetY: 0,
    } as AgentConfig);

    const src = view.container
      .querySelector('.perf-bubble img')
      ?.getAttribute('src');
    expect(src).toBe(`${EFFECT_URLS.sigh}?k=4242`);
    view.unmount();
  });
});
