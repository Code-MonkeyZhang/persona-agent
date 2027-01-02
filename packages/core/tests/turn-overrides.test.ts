/**
 * @fileoverview 回合级覆盖的单元测试，直接调 assembleAgentParts。
 *
 * Mock 策略：照 runtime-context.test 的方式隔离 skill、mcp、git-bash、config、memory-store 五个模块，
 * 工具注册表用真实的，内置工具集随模块装载登记。
 * 覆盖：不传覆盖时行为和原来一样、model 覆盖替换会话模型并让没有模型的会话也能装配、
 * withheldTools 摘掉指定全名且别的工具不受影响。
 * 运行：`bun test ./tests/turn-overrides.test.ts`
 */

import { describe, it, expect, mock } from 'bun:test';

mock.module('../src/skill/index.js', () => ({
  getSkills: () => [],
}));

mock.module('../src/mcp/index.js', () => ({
  getMcpToolsForServer: () => [],
}));

mock.module('../src/util/git-bash-detector.js', () => ({
  findGitBash: () => null,
}));

mock.module('../src/config.js', () => ({
  isToolNarrationEnabled: () => false,
}));

mock.module('../src/agent/memory/memory-store.js', () => ({
  MemoryStore: class {
    listPinnedEnabled() {
      return [];
    }
  },
  buildPinnedSegment: () => '',
}));

mock.module('../src/util/paths.js', () => ({
  getAgentAssetsPoseDir: () => '/nonexistent-pose-dir',
  getDbPath: () => '/nonexistent-persona.db',
}));

import { assembleAgentParts } from '../src/agent/run-config-factory.js';
import { TASK_RUN_WITHHELD_TOOLS } from '../src/tools/builtin-toolsets.js';
import type { AgentConfig } from '../src/agent/types.js';
import type { Session } from '../src/session/types.js';

const GLM = { provider: 'zhipu', model: 'glm-4.6' };
const OTHER = { provider: 'openai', model: 'gpt-4o' };

const agentConfig: AgentConfig = {
  id: 'a1',
  name: 'A1',
  systemPrompt: 'p',
  defaultModel: GLM,
  maxSteps: 5,
  skillNames: [],
  createdAt: 0,
  updatedAt: 0,
} as AgentConfig;

/** 造一个会话，model 传 undefined 表示还没选过模型 */
function sessionWith(model?: typeof GLM): Session {
  return {
    id: 's1',
    agentId: 'a1',
    title: 'T',
    createdAt: 0,
    updatedAt: 0,
    messages: [],
    ...(model ? { model } : {}),
  } as Session;
}

/** 不存在的 SessionManager 替身，装配阶段不会被调用 */
const sessionManager = {} as never;

describe('assembleAgentParts overrides', () => {
  it('不传覆盖时用会话模型，任务工具四个都在', () => {
    const parts = assembleAgentParts(
      agentConfig,
      sessionWith(GLM),
      '/ws',
      sessionManager
    );
    expect(parts.provider).toBe('zhipu');
    expect(parts.modelId).toBe('glm-4.6');
    expect(parts.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'built_in_task__create',
        'built_in_task__list',
        'built_in_task__update',
        'built_in_task__delete',
        'built_in_memory__write',
      ])
    );
  });

  it('model 覆盖替换会话模型，会话和角色都没有模型时也能装配', () => {
    const overridden = assembleAgentParts(
      agentConfig,
      sessionWith(GLM),
      '/ws',
      sessionManager,
      {
        model: OTHER,
      }
    );
    expect(overridden.provider).toBe('openai');
    expect(overridden.modelId).toBe('gpt-4o');

    const noDefault: AgentConfig = { ...agentConfig, defaultModel: null };
    const bare = assembleAgentParts(
      noDefault,
      sessionWith(undefined),
      '/ws',
      sessionManager,
      {
        model: OTHER,
      }
    );
    expect(bare.modelId).toBe('gpt-4o');
    expect(() =>
      assembleAgentParts(
        noDefault,
        sessionWith(undefined),
        '/ws',
        sessionManager
      )
    ).toThrow('No model configured');
  });

  it('withheldTools 摘掉指定全名，其余工具不受影响', () => {
    const parts = assembleAgentParts(
      agentConfig,
      sessionWith(GLM),
      '/ws',
      sessionManager,
      {
        withheldTools: TASK_RUN_WITHHELD_TOOLS,
      }
    );
    const names = parts.tools.map((t) => t.name);
    expect(names).toContain('built_in_task__list');
    expect(names).not.toContain('built_in_task__create');
    expect(names).not.toContain('built_in_task__update');
    expect(names).not.toContain('built_in_task__delete');
    expect(names).toContain('built_in_memory__write');
    expect(names).toContain('built_in_terminal__bash');
  });
});
