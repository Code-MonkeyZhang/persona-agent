// @vitest-environment jsdom
/**
 * @fileoverview Agent 编辑草稿与离开守卫的 store 层测试。
 * 钉住两种打开模式的初值、patch 与 hydrate 对 dirty 的影响、离开编辑页清草稿，以及守卫的各个分支。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConfig } from '@/types/agent';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

import { useViewStore } from '@/stores/viewStore';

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

/** 每例前清掉草稿与导航并还原 confirm 间谍，避免 zustand 单例状态串例 */
beforeEach(() => {
  useViewStore.setState({ agentDraft: null, activeNav: 'chat' });
  vi.restoreAllMocks();
});

describe('Agent 编辑草稿', () => {
  it('openAgentEditor(null) 进入新建态，初值全空且 dirty 为 false', () => {
    useViewStore.getState().openAgentEditor(null);
    const { activeNav, agentDraft } = useViewStore.getState();
    expect(activeNav).toBe('agent-settings');
    expect(agentDraft).toMatchObject({
      agentId: null,
      avatarHash: undefined,
      name: '',
      description: '',
      provider: 'deepseek',
      modelId: '',
      dirty: false,
      saving: false,
    });
  });

  it('openAgentEditor(agent) 用 Agent 字段铺草稿', () => {
    useViewStore.getState().openAgentEditor(agent);
    expect(useViewStore.getState().agentDraft).toMatchObject({
      agentId: 'a1',
      avatarHash: 'h1',
      name: '薇薇',
      description: '温柔耐心的大学生',
      provider: 'openai',
      modelId: 'gpt-4',
      maxSteps: '12',
      defaultWorkspacePath: '/workspace',
      voiceId: 'voice-1',
      voiceLanguage: 'zh',
      poseImages: [],
      dirty: false,
    });
  });

  it('patchAgentDraft 标记 dirty，hydrateAgentDraft 保留 dirty', () => {
    const store = useViewStore.getState();
    store.openAgentEditor(null);
    store.hydrateAgentDraft({ modelId: 'm' });
    expect(useViewStore.getState().agentDraft).toMatchObject({
      modelId: 'm',
      dirty: false,
    });
    store.patchAgentDraft({ name: '小满' });
    store.hydrateAgentDraft({ saving: true });
    expect(useViewStore.getState().agentDraft).toMatchObject({
      name: '小满',
      modelId: 'm',
      saving: true,
      dirty: true,
    });
  });

  it('草稿为空时 hydrateAgentDraft 不写入', () => {
    useViewStore.getState().hydrateAgentDraft({ name: 'late' });
    expect(useViewStore.getState().agentDraft).toBeNull();
  });

  it('setActiveNav 离开编辑页清空草稿，留在编辑页时保留', () => {
    const store = useViewStore.getState();
    store.openAgentEditor(agent);
    store.setActiveNav('agent-settings');
    expect(useViewStore.getState().agentDraft?.agentId).toBe('a1');
    store.setActiveNav('memory');
    expect(useViewStore.getState().agentDraft).toBeNull();
  });

  it('closeAgentEditor 回到聊天并清空草稿', () => {
    useViewStore.getState().openAgentEditor(agent);
    useViewStore.getState().closeAgentEditor();
    const { activeNav, agentDraft } = useViewStore.getState();
    expect(activeNav).toBe('chat');
    expect(agentDraft).toBeNull();
  });
});

describe('离开守卫', () => {
  it('无草稿时直接执行 next', () => {
    const next = vi.fn();
    useViewStore.getState().requestLeaveAgentEditor(next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('草稿无改动时直接放行并关闭编辑器，不弹确认', () => {
    const confirm = vi.spyOn(window, 'confirm');
    useViewStore.getState().openAgentEditor(agent);
    const next = vi.fn();
    useViewStore.getState().requestLeaveAgentEditor(next);
    expect(confirm).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(useViewStore.getState().agentDraft).toBeNull();
    expect(useViewStore.getState().activeNav).toBe('chat');
  });

  it('有改动且用户确认后关闭并执行 next', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const store = useViewStore.getState();
    store.openAgentEditor(null);
    store.patchAgentDraft({ name: 'x' });
    const next = vi.fn();
    useViewStore.getState().requestLeaveAgentEditor(next);
    expect(confirm).toHaveBeenCalledWith('agentEditor.discardConfirm');
    expect(next).toHaveBeenCalledTimes(1);
    expect(useViewStore.getState().agentDraft).toBeNull();
  });

  it('有改动且用户取消时保留草稿，next 不执行', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const store = useViewStore.getState();
    store.openAgentEditor(null);
    store.patchAgentDraft({ name: 'x' });
    const next = vi.fn();
    useViewStore.getState().requestLeaveAgentEditor(next);
    expect(next).not.toHaveBeenCalled();
    expect(useViewStore.getState().agentDraft?.name).toBe('x');
    expect(useViewStore.getState().activeNav).toBe('agent-settings');
  });

  it('保存进行中拒绝离开，不弹确认', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const store = useViewStore.getState();
    store.openAgentEditor(null);
    store.patchAgentDraft({ name: 'x' });
    store.hydrateAgentDraft({ saving: true });
    const next = vi.fn();
    useViewStore.getState().requestLeaveAgentEditor(next);
    expect(confirm).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(useViewStore.getState().agentDraft?.saving).toBe(true);
  });

  it('next 重新打开编辑器时草稿换新', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const store = useViewStore.getState();
    store.openAgentEditor(null);
    store.patchAgentDraft({ name: 'x' });
    useViewStore
      .getState()
      .requestLeaveAgentEditor(() => store.openAgentEditor(agent));
    expect(useViewStore.getState().agentDraft).toMatchObject({
      agentId: 'a1',
      name: '薇薇',
      dirty: false,
    });
    expect(useViewStore.getState().activeNav).toBe('agent-settings');
  });
});
