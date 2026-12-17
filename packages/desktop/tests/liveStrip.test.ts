/**
 * @file 顶栏时间线的纯函数与 store 事件测试
 * buildRows 的行推导口径、idleLabel 的成败两态、liveRun 缓冲的事件推进与轮末清空在此锁定
 */
import { describe, expect, it, vi } from 'vitest';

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
  resolveTimelineIconUrl: (iconUrl: string | undefined) => iconUrl,
  listSessions: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  updateSession: vi.fn(),
}));

import { useChatStore } from '@/stores/chatStore';
import { stepPhrase } from '@persona/shared';
import type { CompressionRecord } from '@persona/shared';
import { FileText, Lightbulb, MessageSquare } from 'lucide-react';
import {
  activeToolStep,
  deriveLivePhase,
  liveRunLabel,
  phaseIcon,
  type LiveRunState,
  type LiveStep,
} from '@/components/chat/LiveStripModel';
import {
  buildRows,
  idleLabel,
  type Translate,
} from '@/components/chat/LiveStripTimeline';
import type { UIMessage, Thought } from '@/types/chat';

/** 测试用文案表，插值按 i18n 的 {{name}} 形态替换 */
const dict: Record<string, string> = {
  'live.thinking': '思考中',
  'live.replying': '正在回复',
  'live.read': '正在读取',
  'live.done': '执行了 {{count}} 个步骤',
  'live.doneFail': '执行了 {{count}} 个步骤 · {{fails}} 步失败',
  'live.roundFail': '本轮失败',
  'live.replied': '已回复',
};
const t: Translate = (key, opts) =>
  Object.entries(opts ?? {}).reduce(
    (s, [k, v]) => s.replaceAll(`{{${k}}}`, String(v)),
    dict[key] ?? key
  );

/** 便捷构造一条思考步骤 */
const thought = (partial: Partial<Thought>): Thought => ({
  id: crypto.randomUUID(),
  type: 'tool_use',
  timestamp: new Date(),
  ...partial,
});

/** 便捷构造一条消息 */
const message = (
  partial: Partial<UIMessage> & { type: UIMessage['type'] }
): UIMessage => ({
  id: crypto.randomUUID(),
  content: '',
  timestamp: new Date(),
  ...partial,
});

/** 通过订阅恢复广播把会话切到生成态 */
function enterLoading(sessionId: string): void {
  useChatStore.getState().initSessionState(sessionId, []);
  useChatStore.getState().handleWsMessage({
    type: 'subscribed',
    sessionId,
    isGenerating: true,
  });
}

/** 广播一条带单工具调用的步骤完成 */
function broadcastStep(sessionId: string): void {
  useChatStore.getState().handleWsMessage({
    type: 'step_complete',
    sessionId,
    stepIndex: 0,
    thinking: '先查文件',
    toolCalls: [
      { id: 'tc1', name: 'read_file', arguments: { path: '/a/b/app.ts' } },
    ],
    toolResults: [
      {
        toolCallId: 'tc1',
        toolName: 'read_file',
        result: 'file body',
        success: true,
      },
    ],
  });
}

describe('liveRun 缓冲的事件推进', () => {
  it('run_started 为已加载会话建空时间线', () => {
    const sessionId = 'live-run-started';
    useChatStore.getState().initSessionState(sessionId, []);
    useChatStore.getState().handleWsMessage({
      type: 'run_started',
      sessionId,
      agentId: 'test-agent',
    });
    expect(
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun
    ).toEqual({ steps: [] });
  });

  it('subscribed 恢复生成态时建空时间线', () => {
    const sessionId = 'live-subscribed';
    enterLoading(sessionId);
    const state = useChatStore.getState().sessionStates.get(sessionId);
    expect(state?.isLoading).toBe(true);
    expect(state?.liveRun).toEqual({ steps: [] });
  });

  it('step_complete 推进思考步与工具步且即时闭合', () => {
    const sessionId = 'live-step';
    enterLoading(sessionId);
    broadcastStep(sessionId);
    const steps =
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun?.steps ??
      [];
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({
      tool: '',
      detail: '先查文件',
      endedAt: expect.any(Number),
    });
    expect(steps[1]).toMatchObject({
      tool: 'read_file',
      detail: '/a/b/app.ts',
      input: '{"path":"/a/b/app.ts"}',
      output: 'file body',
      endedAt: expect.any(Number),
    });
    expect(steps[1]?.failed).toBeUndefined();
  });

  it('turn_complete 组装气泡并换空时间线续跑', () => {
    const sessionId = 'live-turn';
    enterLoading(sessionId);
    broadcastStep(sessionId);
    useChatStore.getState().handleWsMessage({
      type: 'turn_complete',
      sessionId,
    });
    const state = useChatStore.getState().sessionStates.get(sessionId);
    expect(state?.liveRun).toEqual({ steps: [] });
    expect(state?.messages.at(-1)?.type).toBe('assistant');
    expect(state?.messages.at(-1)?.thoughts).toHaveLength(2);
  });

  it('turn_complete 轮间保住续轮事件先到的写作标志', () => {
    const sessionId = 'live-turn-race';
    enterLoading(sessionId);
    broadcastStep(sessionId);
    useChatStore.getState().handleWsMessage({
      type: 'content_started',
      sessionId,
      stepIndex: 1,
    });
    useChatStore.getState().handleWsMessage({
      type: 'turn_complete',
      sessionId,
    });
    expect(
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun
    ).toEqual({ steps: [], replying: true });
  });

  it('round_complete 与 error 与 aborted 轮末统一清空时间线', () => {
    for (const [sessionId, end] of [
      ['live-round', 'round_complete'],
      ['live-error', 'error'],
      ['live-abort', 'aborted'],
    ] as const) {
      enterLoading(sessionId);
      broadcastStep(sessionId);
      useChatStore
        .getState()
        .handleWsMessage(
          end === 'error'
            ? { type: 'error', sessionId, message: 'boom' }
            : end === 'aborted'
              ? { type: 'aborted', sessionId, reason: 'user_cancel' }
              : { type: 'round_complete', sessionId }
        );
      expect(
        useChatStore.getState().sessionStates.get(sessionId)?.liveRun
      ).toBeNull();
    }
  });

  it('插话续跑在 turn_complete 轮间由下一条 step_complete 接续时间线', () => {
    const sessionId = 'live-continue';
    enterLoading(sessionId);
    broadcastStep(sessionId);
    useChatStore.getState().handleWsMessage({
      type: 'turn_complete',
      sessionId,
    });
    expect(
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun
    ).toEqual({ steps: [] });
    useChatStore.getState().handleWsMessage({
      type: 'step_complete',
      sessionId,
      stepIndex: 1,
      thinking: '继续处理插话',
    });
    const steps =
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun?.steps ??
      [];
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ tool: '', detail: '继续处理插话' });
  });
});

describe('buildRows 行推导', () => {
  const messages: UIMessage[] = [
    message({ type: 'user', content: '帮我查一下' }),
    message({
      type: 'assistant',
      content: '查完了',
      thoughts: [
        thought({ type: 'thinking', content: '先看目录' }),
        thought({ type: 'text', content: '查完了' }),
        thought({
          toolName: 'bash',
          toolInput: { command: 'ls -la' },
          toolResult: { output: 'a b c', isError: false },
        }),
      ],
    }),
  ];

  it('从消息流摊平四类行且 text 步骤过滤，正文落回复内容行', () => {
    const rows = buildRows(messages, null);
    expect(rows.map((r) => r.kind)).toEqual(['user', 'think', 'tool', 'reply']);
    expect(rows[2]).toMatchObject({
      tool: 'bash',
      detail: 'ls -la',
      input: '{"command":"ls -la"}',
      output: 'a b c',
    });
    expect(rows[3]).toMatchObject({ kind: 'reply', text: '查完了' });
  });

  it('文字步按后面跟不跟工具定性，跟了出解说行没跟出回复行', () => {
    const rows = buildRows([], {
      steps: [
        { tool: '', detail: '先查日志', startedAt: 1, endedAt: 1, text: true },
        { tool: 'bash', detail: 'cat build.log', startedAt: 2, endedAt: 2 },
        { tool: '', detail: '修好了', startedAt: 3, endedAt: 3, text: true },
      ],
    });
    expect(rows.map((r) => r.kind)).toEqual(['note', 'tool', 'reply', 'think']);
    expect(rows[0]).toMatchObject({ kind: 'note', text: '先查日志' });
    expect(rows[2]).toMatchObject({ kind: 'reply', text: '修好了' });
  });

  it('写作期补正在回复标记行，间隙维持思考中行', () => {
    const replying = buildRows([], { steps: [], replying: true });
    expect(replying).toEqual([
      { kind: 'reply', text: '', live: true, synthetic: true },
    ]);

    const gap = buildRows([], { steps: [] });
    expect(gap).toEqual([
      { kind: 'think', text: '', live: true, synthetic: true },
    ]);
  });

  it('失败判定读 isError 与 toolResult 的 isError', () => {
    const failed = buildRows(
      [
        message({
          type: 'assistant',
          thoughts: [
            thought({
              toolName: 'bash',
              toolInput: { command: 'boom' },
              toolResult: { output: 'Error: x', isError: true },
            }),
          ],
        }),
      ],
      null
    );
    expect(failed[0]).toMatchObject({ kind: 'tool', failed: true });
  });

  it('liveRun 步骤作活动尾巴且思考间隙补思考中行', () => {
    const rows = buildRows([], {
      steps: [{ tool: '', detail: '想着', startedAt: 1, endedAt: 1 }],
    });
    // 步骤全闭合，处于思考间隙，末尾补一条活动思考行
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: 'think', live: false });
    expect(rows[1]).toMatchObject({
      kind: 'think',
      live: true,
      synthetic: true,
    });

    const withActiveTool = buildRows([], {
      steps: [
        {
          tool: 'bash',
          detail: 'npm test',
          startedAt: 1,
          input: '{"command":"npm test"}',
        },
      ],
    });
    expect(withActiveTool).toHaveLength(1);
    expect(withActiveTool[0]).toMatchObject({ kind: 'tool', live: true });
  });
});

describe('tool_started 与相位恢复', () => {
  it('tool_started 开活动步且不闭合，空闲时丢弃', () => {
    const sessionId = 'live-tool-open';
    enterLoading(sessionId);
    useChatStore.getState().handleWsMessage({
      type: 'tool_started',
      sessionId,
      stepIndex: 0,
      toolName: 'bash',
      paramSummary: 'npm test',
    });
    const steps =
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun?.steps ??
      [];
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ tool: 'bash', detail: 'npm test' });
    expect(steps[0]?.endedAt).toBeUndefined();

    const idleId = 'live-tool-idle';
    useChatStore.getState().initSessionState(idleId, []);
    useChatStore.getState().handleWsMessage({
      type: 'tool_started',
      sessionId: idleId,
      stepIndex: 0,
      toolName: 'bash',
      paramSummary: 'npm test',
    });
    expect(
      useChatStore.getState().sessionStates.get(idleId)?.liveRun
    ).toBeNull();
  });

  it('step_complete 按序闭合并补全失败态与输入输出，思考段插在工具步之前', () => {
    const sessionId = 'live-tool-close';
    enterLoading(sessionId);
    useChatStore.getState().handleWsMessage({
      type: 'tool_started',
      sessionId,
      stepIndex: 0,
      toolName: 'read_file',
      paramSummary: '/a/b/app.ts',
    });
    useChatStore.getState().handleWsMessage({
      type: 'step_complete',
      sessionId,
      stepIndex: 0,
      thinking: '先读文件',
      toolCalls: [
        {
          id: 'tc1',
          name: 'read_file',
          arguments: { path: '/a/b/app.ts' },
        },
      ],
      toolResults: [
        {
          toolCallId: 'tc1',
          toolName: 'read_file',
          result: 'Error: missing',
          success: false,
        },
      ],
    });
    const state = useChatStore.getState().sessionStates.get(sessionId);
    const steps = state?.liveRun?.steps ?? [];
    // 思考段插在工具步之前还原叙述顺序，工具步闭合并带失败态
    expect(steps.map((s) => s.tool)).toEqual(['', 'read_file']);
    expect(steps[0]).toMatchObject({ detail: '先读文件' });
    expect(steps[1]).toMatchObject({
      input: '{"path":"/a/b/app.ts"}',
      output: 'Error: missing',
      failed: true,
      endedAt: expect.any(Number),
    });
    // 气泡缓冲不受时间线影响
    expect(state?.pendingThoughts).toHaveLength(2);
  });

  it('tool_started 漏收时 step_complete 兜底补已完成步', () => {
    const sessionId = 'live-tool-missed';
    enterLoading(sessionId);
    useChatStore.getState().handleWsMessage({
      type: 'step_complete',
      sessionId,
      stepIndex: 0,
      toolCalls: [{ id: 'tc1', name: 'bash', arguments: { command: 'ls' } }],
      toolResults: [
        { toolCallId: 'tc1', toolName: 'bash', result: 'a b', success: true },
      ],
    });
    const steps =
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun?.steps ??
      [];
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      tool: 'bash',
      detail: 'ls',
      endedAt: expect.any(Number),
    });
  });

  it('subscribed 带 currentActivity 三态恢复', () => {
    const toolId = 'live-restore-tool';
    useChatStore.getState().initSessionState(toolId, []);
    useChatStore.getState().handleWsMessage({
      type: 'subscribed',
      sessionId: toolId,
      isGenerating: true,
      currentActivity: {
        kind: 'tool',
        stepIndex: 1,
        toolName: 'bash',
        paramSummary: 'npm run dev',
      },
    });
    const toolSteps =
      useChatStore.getState().sessionStates.get(toolId)?.liveRun?.steps ?? [];
    expect(toolSteps).toHaveLength(1);
    expect(toolSteps[0]).toMatchObject({
      tool: 'bash',
      detail: 'npm run dev',
    });
    expect(toolSteps[0]?.endedAt).toBeUndefined();

    const thinkId = 'live-restore-think';
    useChatStore.getState().initSessionState(thinkId, []);
    useChatStore.getState().handleWsMessage({
      type: 'subscribed',
      sessionId: thinkId,
      isGenerating: true,
      currentActivity: { kind: 'thinking' },
    });
    expect(useChatStore.getState().sessionStates.get(thinkId)?.liveRun).toEqual(
      { steps: [] }
    );

    const replyingId = 'live-restore-replying';
    useChatStore.getState().initSessionState(replyingId, []);
    useChatStore.getState().handleWsMessage({
      type: 'subscribed',
      sessionId: replyingId,
      isGenerating: true,
      currentActivity: { kind: 'replying' },
    });
    expect(
      useChatStore.getState().sessionStates.get(replyingId)?.liveRun
    ).toEqual({ steps: [], replying: true });
  });

  it('content_started 置写作标志，step_complete 落行后复位，空闲时丢弃', () => {
    const sessionId = 'live-content-started';
    enterLoading(sessionId);
    useChatStore.getState().handleWsMessage({
      type: 'content_started',
      sessionId,
      stepIndex: 0,
    });
    expect(
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun
    ).toEqual({ steps: [], replying: true });

    broadcastStep(sessionId);
    expect(
      useChatStore.getState().sessionStates.get(sessionId)?.liveRun?.replying
    ).toBe(false);

    const idleId = 'live-content-idle';
    useChatStore.getState().initSessionState(idleId, []);
    useChatStore.getState().handleWsMessage({
      type: 'content_started',
      sessionId: idleId,
      stepIndex: 0,
    });
    expect(
      useChatStore.getState().sessionStates.get(idleId)?.liveRun
    ).toBeNull();
  });
});

describe('stepPhrase 三级取值', () => {
  it('模型短标题优先，缺失走查表翻译', () => {
    expect(
      stepPhrase(t, {
        tool: 'read_file',
        detail: '/a/b/app.ts',
        toolTitle: '读配置确认端口',
        startedAt: 0,
        endedAt: 1,
      })
    ).toBe('读配置确认端口');
    expect(
      stepPhrase(t, {
        tool: 'read_file',
        detail: '/a/b/app.ts',
        startedAt: 0,
        endedAt: 1,
      })
    ).toBe('正在读取 app.ts');
  });
});

describe('idleLabel 空闲摘要', () => {
  it('成功轮优先显示模型意图，未写走步数兜底，失败轮红字整句', () => {
    const withIntent = message({
      type: 'assistant',
      content: '修好了',
      thoughts: [
        thought({
          toolName: 'bash',
          toolInput: { command: 'cat build.log' },
          toolIntent: '定位构建失败原因',
        }),
        thought({
          toolName: 'edit_file',
          toolInput: { path: '/a/config.ts' },
          toolIntent: '修复 CI 配置',
        }),
      ],
    });
    expect(idleLabel(t, [withIntent])).toEqual({
      text: '修复 CI 配置',
      failed: false,
    });

    const noIntent = message({
      type: 'assistant',
      thoughts: [
        thought({ toolName: 'bash', toolInput: { command: 'ls' } }),
        thought({ toolName: 'bash', toolInput: { command: 'pwd' } }),
      ],
    });
    expect(idleLabel(t, [noIntent])).toEqual({
      text: '执行了 2 个步骤',
      failed: false,
    });

    const bad = message({
      type: 'assistant',
      thoughts: [
        thought({ toolName: 'bash', toolInput: { command: 'ls' } }),
        thought({
          toolName: 'bash',
          toolInput: { command: 'boom' },
          toolResult: { output: 'Error', isError: true },
        }),
      ],
    });
    expect(idleLabel(t, [bad])).toEqual({
      text: '执行了 2 个步骤 · 1 步失败',
      failed: true,
    });
  });

  it('用户消息原文不上单行，回退链落已回复', () => {
    const long = 'a'.repeat(40);
    expect(idleLabel(t, [message({ type: 'user', content: long })])).toEqual({
      text: '已回复',
      failed: false,
    });
    expect(idleLabel(t, [])).toEqual({ text: '已回复', failed: false });
  });

  it('零工具步的轮显示已回复不穿透到更早轮', () => {
    const pureText = message({
      type: 'assistant',
      content: '直接回答了',
      thoughts: [thought({ type: 'text', content: '先想了想' })],
    });
    const earlier = message({
      type: 'assistant',
      thoughts: [thought({ toolName: 'bash', toolInput: { command: 'ls' } })],
    });
    expect(idleLabel(t, [earlier, pureText])).toEqual({
      text: '已回复',
      failed: false,
    });
  });

  it('只认最后一条带工具步的 assistant 消息', () => {
    const earlier = message({
      type: 'assistant',
      thoughts: [thought({ toolName: 'bash', toolInput: { command: 'ls' } })],
    });
    const user = message({ type: 'user', content: '再来一轮' });
    expect(idleLabel(t, [earlier, user])).toEqual({
      text: '执行了 1 个步骤',
      failed: false,
    });
  });
});

describe('buildRows 的附件占位', () => {
  it('用户行的文案带上附件占位，图片占 Image.ext 文件占真名', () => {
    const rows = buildRows(
      [
        message({
          type: 'user',
          content: '帮我核对',
          attachments: [
            {
              id: 'a1',
              kind: 'image',
              name: '照片.jpeg',
              bytes: 10,
              status: 'uploaded',
              mimeType: 'image/jpeg',
            },
            {
              id: 'a2',
              kind: 'file',
              name: '需求规格.pdf',
              bytes: 20,
              status: 'uploaded',
            },
          ],
        }),
      ],
      null
    );
    expect(rows[0]).toEqual({
      kind: 'user',
      text: '帮我核对 Image.jpg 需求规格.pdf',
    });
  });
});

describe('buildRows 的压缩行插入', () => {
  /** 便捷构造一条压缩记录 */
  const record = (
    partial: Partial<CompressionRecord> & { id: string; at: number }
  ): CompressionRecord => ({
    state: 'complete',
    trigger: 'manual',
    attempt: 1,
    before: 1000,
    after: 200,
    ...partial,
  });

  it('历史记录按落库时刻插进消息序列，晚于全部消息的接在尾部', () => {
    const messages = [
      message({ type: 'user', content: '早', timestamp: new Date(1000) }),
      message({ type: 'user', content: '晚', timestamp: new Date(3000) }),
    ];
    const rows = buildRows(messages, null, [
      record({ id: 'r0', at: 500 }),
      record({ id: 'r1', at: 2000 }),
      record({ id: 'r2', at: 9000 }),
    ]);
    expect(rows.map((r) => r.kind)).toEqual([
      'compress',
      'user',
      'compress',
      'user',
      'compress',
    ]);
  });

  it('运行中记录固定在尾，meta 已带同 id 记录时运行态不再合成', () => {
    const running = record({
      id: 'r-run',
      at: 100,
      state: 'running',
      before: null,
      after: null,
    });
    const runtime = {
      recordId: 'r-run',
      phase: 'running' as const,
      attempt: 1,
      lastLanded: null,
      failReason: null,
      failedAt: null,
    };
    const rows = buildRows([], null, [running], runtime);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'compress' });

    // meta 未带到记录时由运行态合成一行补位
    const synthetic = buildRows([], null, [], {
      ...runtime,
      recordId: 'r-syn',
    });
    expect(synthetic).toHaveLength(1);
    expect(synthetic[0]).toMatchObject({
      kind: 'compress',
      record: { id: 'r-syn', state: 'running' },
    });
  });

  it('运行态空闲时不追加压缩行', () => {
    const rows = buildRows([], null, [], {
      recordId: 'r-idle',
      phase: 'idle',
      attempt: 1,
      lastLanded: null,
      failReason: null,
      failedAt: null,
    });
    expect(rows).toEqual([]);
  });
});

describe('idleLabel 感知失败轮', () => {
  it('尾部 error 消息且无失败工具步时本轮失败红字', () => {
    const clean = message({
      type: 'assistant',
      content: '',
      thoughts: [
        thought({
          toolName: 'bash',
          toolInput: { command: 'ls' },
        }),
      ],
    });
    expect(
      idleLabel(t, [clean, message({ type: 'error', content: 'boom' })])
    ).toEqual({ text: '本轮失败', failed: true });
  });

  it('有失败工具步的轮仍走既有步骤统计句式', () => {
    const withFail = message({
      type: 'assistant',
      content: '',
      thoughts: [
        thought({
          toolName: 'bash',
          toolInput: { command: 'boom' },
          toolResult: { output: 'Error', isError: true },
        }),
      ],
    });
    expect(
      idleLabel(t, [withFail, message({ type: 'error', content: 'x' })])
    ).toEqual({ text: '执行了 1 个步骤 · 1 步失败', failed: true });
  });

  it('零输出失败轮回退链上仍优先本轮失败', () => {
    expect(
      idleLabel(t, [
        message({ type: 'user', content: '你好' }),
        message({ type: 'error', content: 'boom' }),
      ])
    ).toEqual({ text: '本轮失败', failed: true });
  });
});

describe('生成相位推导', () => {
  /** 一条未闭合的工具步 */
  const openTool: LiveStep = {
    tool: 'read_file',
    detail: '/a/b/app.ts',
    startedAt: 1,
  };

  it('空闲是 idle，空时间线是 thinking，带写作标志是 replying', () => {
    expect(deriveLivePhase(null)).toBe('idle');
    expect(deriveLivePhase({ steps: [] })).toBe('thinking');
    expect(deriveLivePhase({ steps: [], replying: true })).toBe('replying');
  });

  it('有未闭合的工具步是 tool，写作标志与已闭合的工具步都不改相位', () => {
    const closedTool: LiveStep = { ...openTool, endedAt: 2 };
    expect(deriveLivePhase({ steps: [openTool] })).toBe('tool');
    expect(deriveLivePhase({ steps: [openTool], replying: true })).toBe('tool');
    expect(deriveLivePhase({ steps: [closedTool] })).toBe('thinking');
    expect(activeToolStep({ steps: [closedTool, openTool] })).toBe(openTool);
    expect(activeToolStep({ steps: [closedTool] })).toBeUndefined();
  });

  it('顶条的文案与图标和气泡同出一份推导，时间线说在思考时相位一定是思考', () => {
    const thinking: LiveRunState = { steps: [] };
    const tooling: LiveRunState = { steps: [openTool] };
    const replying: LiveRunState = { steps: [], replying: true };
    expect(liveRunLabel(t, thinking)).toBe('思考中');
    expect(phaseIcon(thinking)).toBe(Lightbulb);
    expect(liveRunLabel(t, tooling)).toBe('正在读取 app.ts');
    expect(phaseIcon(tooling)).toBe(FileText);
    expect(liveRunLabel(t, replying)).toBe('正在回复');
    expect(phaseIcon(replying)).toBe(MessageSquare);
  });
});
