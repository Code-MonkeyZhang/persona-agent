/**
 * @fileoverview 思考选项按 API 通道传递测试：openai-completions 通道须带 reasoningEffort，
 * 否则智谱 GLM 的思考被关闭，草稿会泄漏进正文。
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';
import type { Model, Api } from '@earendil-works/pi-ai';

/** 每次流调用的选项记录 */
const streamCalls: Array<{ options: Record<string, unknown> }> = [];

/** 假流函数，只记录选项并产出一段正文 */
function fakeStream(
  _model: unknown,
  _context: unknown,
  options: Record<string, unknown> = {}
) {
  streamCalls.push({ options });
  return (async function* () {
    yield { type: 'text_delta', delta: '好' };
    yield { type: 'done' };
  })();
}

/** Mock pi-models，替掉真实供应商调用 */
mock.module('../src/agent/pi-models.js', () => ({
  models: { stream: fakeStream },
}));

import { AgentCore } from '../src/agent/agent.js';

describe('Thinking option by API channel', () => {
  beforeEach(() => {
    streamCalls.length = 0;
  });

  /** 测试：openai-completions 通道传 reasoningEffort，不传 thinkingEnabled */
  it('should pass reasoningEffort for openai-completions models', async () => {
    const agent = new AgentCore({
      provider: 'zai',
      modelId: 'glm-5.3',
      model: {
        id: 'glm-5.3',
        api: 'openai-completions',
      } as unknown as Model<Api>,
      apiKey: 'k',
      systemPrompt: 'sys',
      maxSteps: 1,
      tools: [],
    });
    agent.addUserMessage('你好');

    const iterator = agent.runStream();
    let step = await iterator.next();
    while (!step.done) {
      step = await iterator.next();
    }

    expect(streamCalls).toHaveLength(1);
    expect(streamCalls[0].options.reasoningEffort).toBe('high');
    expect(streamCalls[0].options.thinkingEnabled).toBeUndefined();
  });
});
