/**
 * @fileoverview 供应商没有密钥或角色没有默认模型时 sendMessage 的拦截行为：本地落提示、不发起回合、有密钥、会话自带模型或未知供应商放行、小窗里缺模型时用给小窗的那条文案
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AgentConfig, ProviderStatus, SessionMeta } from '@persona/shared';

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
}));

import { useChatStore } from '@/stores/chatStore';
import { useAgentStore } from '@/stores/agentStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useProviderStore } from '@/stores/providerStore';
import { sendChatMessage } from '@/lib/api';
import i18n from '@/i18n';

const SESSION_ID = 'no-key';

/** 角色默认落在 deepseek，会话不自带模型，回合就用角色的默认 */
const AGENT = {
  id: 'agent-1',
  name: '大肥鱼',
  defaultModel: { provider: 'deepseek', model: 'deepseek-v4-flash' },
} as AgentConfig;

function provider(overrides: Partial<ProviderStatus>): ProviderStatus {
  return {
    id: 'deepseek',
    name: 'DeepSeek',
    models: [],
    hasAuth: false,
    docUrl: '',
    ...overrides,
  };
}

/** 会话自带的模型优先于角色默认 */
function sessionWithModel(model: SessionMeta['model']): SessionMeta {
  return { id: SESSION_ID, agentId: 'agent-1', model } as SessionMeta;
}

function timeline(): string[] {
  return useChatStore
    .getState()
    .sessionStates.get(SESSION_ID)!
    .messages.map((m) => `${m.type}:${m.content}`);
}

beforeEach(() => {
  useChatStore.getState().initSessionState(SESSION_ID, []);
  useChatStore.getState().setCurrentSessionId(SESSION_ID);
  useChatStore.getState().setAgentId('agent-1');
  useChatStore.getState().setConnectionStatus('connected');
  useAgentStore.setState({ agents: [AGENT] });
  useSessionStore.setState({ sessions: [] });
  useProviderStore.setState({ providers: [] });
  vi.mocked(sendChatMessage).mockReset();
  vi.mocked(sendChatMessage).mockResolvedValue({ success: true });
});

describe('供应商没有密钥或角色没有默认模型时的发送', () => {
  it('本地落一条提示，用户消息保留，不发起回合', async () => {
    useProviderStore.setState({ providers: [provider({ hasAuth: false })] });

    await useChatStore.getState().sendMessage('你好', []);

    expect(sendChatMessage).not.toHaveBeenCalled();
    expect(
      useChatStore.getState().sessionStates.get(SESSION_ID)!.isLoading
    ).toBe(false);
    expect(timeline()).toEqual([
      'user:你好',
      `error:${i18n.t('inputBox.providerKeyMissing', { provider: 'DeepSeek' })}`,
    ]);
  });

  it('供应商有密钥时照常发起回合', async () => {
    useProviderStore.setState({ providers: [provider({ hasAuth: true })] });

    await useChatStore.getState().sendMessage('你好', []);

    expect(sendChatMessage).toHaveBeenCalledTimes(1);
    expect(timeline()).toEqual(['user:你好']);
  });

  it('回合用的供应商按会话自带模型取，不看角色默认', async () => {
    useProviderStore.setState({
      providers: [
        provider({ id: 'deepseek', hasAuth: true }),
        provider({ id: 'openai', name: 'OpenAI', hasAuth: false }),
      ],
    });
    useSessionStore.setState({
      sessions: [sessionWithModel({ provider: 'openai', model: 'gpt-4' })],
    });

    await useChatStore.getState().sendMessage('你好', []);

    expect(sendChatMessage).not.toHaveBeenCalled();
    expect(timeline()[1]).toBe(
      `error:${i18n.t('inputBox.providerKeyMissing', { provider: 'OpenAI' })}`
    );
  });

  it('供应商不在凭证表里时放行，交给服务端判断', async () => {
    await useChatStore.getState().sendMessage('你好', []);

    expect(sendChatMessage).toHaveBeenCalledTimes(1);
  });

  it('角色没有默认模型时本地落一条带角色名的提示，不发起回合', async () => {
    useAgentStore.setState({
      agents: [{ ...AGENT, defaultModel: null }],
    });

    await useChatStore.getState().sendMessage('你好', []);

    expect(sendChatMessage).not.toHaveBeenCalled();
    expect(timeline()).toEqual([
      'user:你好',
      `error:${i18n.t('inputBox.modelMissing', { name: '大肥鱼' })}`,
    ]);
  });

  it('角色没有默认模型但会话自带模型时照常发起回合', async () => {
    useAgentStore.setState({
      agents: [{ ...AGENT, defaultModel: null }],
    });
    useProviderStore.setState({ providers: [provider({ hasAuth: true })] });
    useSessionStore.setState({
      sessions: [
        sessionWithModel({ provider: 'deepseek', model: 'deepseek-v4-flash' }),
      ],
    });

    await useChatStore.getState().sendMessage('你好', []);

    expect(sendChatMessage).toHaveBeenCalledTimes(1);
    expect(timeline()).toEqual(['user:你好']);
  });

  it('小窗里角色没有默认模型时落的是给小窗的那条文案，让它去主窗口选', async () => {
    // 窗口身份是模块加载时按地址算的。把地址换成小窗再重新加载一遍，小窗这一套 store 是另一批实例
    vi.stubGlobal('location', { search: '?window=mini' });
    vi.resetModules();
    try {
      const [miniChat, miniAgents, miniApi] = await Promise.all([
        import('@/stores/chatStore'),
        import('@/stores/agentStore'),
        import('@/lib/api'),
      ]);
      miniChat.useChatStore.getState().initSessionState(SESSION_ID, []);
      miniChat.useChatStore.getState().setCurrentSessionId(SESSION_ID);
      miniChat.useChatStore.getState().setAgentId('agent-1');
      miniChat.useChatStore.getState().setConnectionStatus('connected');
      miniAgents.useAgentStore.setState({
        agents: [{ ...AGENT, defaultModel: null }],
      });

      await miniChat.useChatStore.getState().sendMessage('你好', []);

      expect(miniApi.sendChatMessage).not.toHaveBeenCalled();
      expect(
        miniChat.useChatStore
          .getState()
          .sessionStates.get(SESSION_ID)!
          .messages.map((m) => `${m.type}:${m.content}`)
      ).toEqual([
        'user:你好',
        `error:${i18n.t('mini.modelMissing', { name: '大肥鱼' })}`,
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
