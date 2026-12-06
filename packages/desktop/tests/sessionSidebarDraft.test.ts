// @vitest-environment jsdom
/**
 * @fileoverview 会话侧栏跟随 Agent 草稿的渲染测试。
 * 真实的 viewStore、agentStore 与 sessionStore 同台，只替换翻译、日志、滚动渐隐 hook 与三个无关的子组件。
 * 会话列表的拉取替换成空函数，本测试不发请求。
 * 钉住头部在三种模式下的数据源、新建态四区置灰与列表提示，以及编辑态导航经离开守卫。
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConfig } from '@/types/agent';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

vi.mock('@/hooks/useScrollFade', () => ({
  useScrollFade: () => ({ scrollRef: () => {}, maskImage: undefined }),
}));

vi.mock('@/components/shell/ConnectionStrip', () => ({
  ConnectionStrip: () => null,
}));
vi.mock('@/components/shell/SignalSlot', () => ({
  SignalSlot: () => null,
}));
vi.mock('@/components/shell/SessionItem', () => ({
  SessionItem: () => null,
}));

import { SessionSidebar } from '@/components/shell/SessionSidebar';
import { useViewStore } from '@/stores/viewStore';
import { useAgentStore } from '@/stores/agentStore';
import { useSessionStore } from '@/stores/sessionStore';

const agent: AgentConfig = {
  id: 'a1',
  name: '薇薇',
  description: '温柔耐心的大学生',
  avatarHash: 'h1',
  systemPrompt: 'prompt',
  defaultModel: { provider: 'openai', model: 'gpt-4' },
  maxSteps: 12,
  skillNames: [],
  defaultWorkspacePath: '/workspace',
  voiceId: 'voice-1',
  voiceLanguage: 'zh',
  createdAt: 0,
  updatedAt: 0,
};

function renderSidebar() {
  return render(createElement(SessionSidebar, { onNewChat: vi.fn() }));
}

/** 头部容器，高度类名是它唯一的稳定标识 */
function headerOf(container: HTMLElement) {
  return container.querySelector('.h-\\[65px\\]');
}

const disabledCount = (container: HTMLElement) =>
  container.querySelectorAll('button[disabled]').length;

beforeEach(() => {
  useViewStore.setState({ agentDraft: null, activeNav: 'chat' });
  useAgentStore.setState({ agents: [agent], currentAgent: agent });
  useSessionStore.setState({
    sessions: [],
    currentSession: null,
    sessionPreviews: {},
    loadSessions: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('会话侧栏跟随草稿', () => {
  it('浏览态头部读 currentAgent，整块可点进入编辑', () => {
    const { getByText, container } = renderSidebar();
    expect(getByText('薇薇')).toBeTruthy();
    expect(getByText('温柔耐心的大学生')).toBeTruthy();
    expect(headerOf(container)?.querySelector('button')).not.toBeNull();
  });

  it('新建态头部读草稿，空名显示占位且不可点', () => {
    useViewStore.getState().openAgentEditor(null);
    const { getByText, container } = renderSidebar();
    expect(getByText('agentEditor.newAgentPlaceholder')).toBeTruthy();
    expect(headerOf(container)?.querySelector('button')).toBeNull();
    expect(container.textContent).not.toContain('薇薇');
  });

  it('草稿改名实时到达头部', () => {
    useViewStore.getState().openAgentEditor(null);
    const { getByText } = renderSidebar();
    act(() => useViewStore.getState().patchAgentDraft({ name: '小满' }));
    expect(getByText('小满')).toBeTruthy();
  });

  it('新建态五个入口与新会话按钮禁用，列表区只显示提示', () => {
    useViewStore.getState().openAgentEditor(null);
    const { getByText, container } = renderSidebar();
    expect(disabledCount(container)).toBe(6);
    expect(getByText('sessionSidebar.saveToStart')).toBeTruthy();
    expect(container.textContent).not.toContain(
      'sessionSidebar.noTaskSessions'
    );
  });

  it('编辑态头部读草稿，正文保持可用', () => {
    useViewStore.getState().openAgentEditor(agent);
    const { getByText, container } = renderSidebar();
    act(() => useViewStore.getState().patchAgentDraft({ name: '小满' }));
    expect(getByText('小满')).toBeTruthy();
    expect(disabledCount(container)).toBe(0);
    expect(getByText('sessionSidebar.noTaskSessions')).toBeTruthy();
  });

  it('编辑态有改动时点导航先确认，取消则留在编辑页', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    useViewStore.getState().openAgentEditor(agent);
    useViewStore.getState().patchAgentDraft({ name: '小满' });
    const { getByText } = renderSidebar();
    fireEvent.click(getByText('sessionSidebar.memory'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(useViewStore.getState().activeNav).toBe('agent-settings');
    expect(useViewStore.getState().agentDraft?.name).toBe('小满');
  });

  it('编辑态点导航确认后切到目标页并清空草稿', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    useViewStore.getState().openAgentEditor(agent);
    useViewStore.getState().patchAgentDraft({ name: '小满' });
    const { getByText } = renderSidebar();
    fireEvent.click(getByText('sessionSidebar.memory'));
    expect(useViewStore.getState().activeNav).toBe('memory');
    expect(useViewStore.getState().agentDraft).toBeNull();
  });
});
