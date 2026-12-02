/**
 * @file 启动引导数据规则测试：自动弹出的门控、档案语言、角色解析、
 * 草稿差异与提交请求的拼装，以及模型页的两条既有规则
 */
import { describe, it, expect } from 'vitest';
import {
  shouldAutoShowWizard,
  resolveLandingLang,
  resolveLandingCharacters,
  landingCharacterAgentId,
  hasMissingLandingCharacter,
  diffLandingProfile,
  buildLandingCommit,
  isCredentialTrusted,
  resolveModelPrefill,
  landingScriptKeys,
  resolveLandingPose,
  landingTemplateProfile,
  landingFrameHeightCap,
  type IdentityDraft,
  type KeyStatus,
  type LandingCharacter,
} from '@/lib/landing';
import type {
  AgentConfig,
  AgentSeedStatus,
  LandingTemplateProfile,
} from '@persona/shared';

const pending: AgentSeedStatus = {
  onboarded: false,
  templates: ['whale-girl', 'deepseek-d'],
  agentIds: [null, null],
};

const done: AgentSeedStatus = {
  onboarded: true,
  templates: ['whale-girl', 'deepseek-d'],
  agentIds: ['wg-1', null],
};

function makeAgent(id: string, name: string): AgentConfig {
  return {
    id,
    name,
    description: `${name} 的简介`,
    systemPrompt: `${name} 的提示词`,
    defaultModel: { provider: 'minimax-cn', model: 'MiniMax-M3' },
    maxSteps: 30,
    skillNames: [],
    voiceId: 'female-shaonv-jingpin',
    voiceLanguage: 'zh',
    avatarHash: `${id}-hash`,
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeTemplate(name: string, voiceId: string): LandingTemplateProfile {
  return {
    name,
    description: `${name} 的模板简介`,
    systemPrompt: `${name} 的模板提示词`,
    voiceId,
    voiceLanguage: 'zh',
    defaultModel: null,
    avatarHash: `${name}-template-hash`,
  };
}

const whaleGirlAgent = makeAgent('wg-1', '大肥鱼');
const templates = {
  'whale-girl': makeTemplate('大肥鱼', 'female-shaonv-jingpin'),
  'deepseek-d': makeTemplate('D老师', 'Chinese (Mandarin)_Reliable_Executive'),
};

describe('shouldAutoShowWizard', () => {
  it('shows for a local connection whose onboarding is pending', () => {
    expect(
      shouldAutoShowWizard({ isLocalConnection: true, seed: pending })
    ).toBe(true);
  });

  it('does not show once onboarded', () => {
    expect(shouldAutoShowWizard({ isLocalConnection: true, seed: done })).toBe(
      false
    );
  });

  it('never shows on a remote connection', () => {
    expect(
      shouldAutoShowWizard({ isLocalConnection: false, seed: pending })
    ).toBe(false);
  });
});

describe('resolveLandingLang', () => {
  it('maps English variants to en', () => {
    expect(resolveLandingLang('en')).toBe('en');
    expect(resolveLandingLang('en-US')).toBe('en');
  });

  it('maps Chinese and everything else to zh-CN', () => {
    expect(resolveLandingLang('zh')).toBe('zh-CN');
    expect(resolveLandingLang('zh-TW')).toBe('zh-CN');
    expect(resolveLandingLang('ja')).toBe('zh-CN');
    expect(resolveLandingLang('')).toBe('zh-CN');
  });
});

describe('resolveLandingCharacters', () => {
  it('takes everything from the agents themselves when both exist', () => {
    const agents = [whaleGirlAgent, makeAgent('ds-1', 'D老师')];
    const characters = resolveLandingCharacters(
      { ...done, agentIds: ['wg-1', 'ds-1'] },
      agents,
      {}
    );

    expect(characters.map((c) => c.template)).toEqual([
      'whale-girl',
      'deepseek-d',
    ]);
    expect(characters.map((c) => c.source)).toEqual(['wg-1', 'ds-1']);
    expect(characters.map((c) => c.agent?.id)).toEqual(['wg-1', 'ds-1']);
    expect(characters[0]!.profile).toEqual({
      name: '大肥鱼',
      description: '大肥鱼 的简介',
      systemPrompt: '大肥鱼 的提示词',
      voiceId: 'female-shaonv-jingpin',
      voiceLanguage: 'zh',
    });
    expect(characters[0]!.avatarHash).toBe('wg-1-hash');
  });

  it('uses the template for a missing character and the agent for the present one', () => {
    const characters = resolveLandingCharacters(
      done,
      [whaleGirlAgent],
      templates
    );

    expect(characters[0]!.source).toBe('wg-1');
    expect(characters[1]!.source).toEqual({ template: 'deepseek-d' });
    expect(characters[1]!.agent).toBeNull();
    expect(characters[1]!.profile).toEqual({
      name: 'D老师',
      description: 'D老师 的模板简介',
      systemPrompt: 'D老师 的模板提示词',
      voiceId: 'Chinese (Mandarin)_Reliable_Executive',
      voiceLanguage: 'zh',
    });
    expect(characters[1]!.avatarHash).toBe('D老师-template-hash');
  });

  it('uses templates for both when neither exists', () => {
    const characters = resolveLandingCharacters(pending, [], templates);

    expect(characters.map((c) => c.source)).toEqual([
      { template: 'whale-girl' },
      { template: 'deepseek-d' },
    ]);
    expect(characters.map((c) => c.profile?.name)).toEqual([
      '大肥鱼',
      'D老师',
    ]);
  });

  it('leaves profile and defaultModel null while the template profile has not arrived', () => {
    const characters = resolveLandingCharacters(pending, [], {});

    expect(characters[0]!.profile).toBeNull();
    expect(characters[0]!.defaultModel).toBeNull();
    expect(characters[0]!.avatarHash).toBe('');
  });

  it('always returns whale-girl first regardless of record order', () => {
    const characters = resolveLandingCharacters(
      {
        onboarded: false,
        templates: ['deepseek-d', 'whale-girl'],
        agentIds: [null, null],
      },
      [],
      templates
    );

    expect(characters.map((c) => c.template)).toEqual([
      'whale-girl',
      'deepseek-d',
    ]);
  });
});

describe('landingCharacterAgentId and hasMissingLandingCharacter', () => {
  it('reads the slot by fixed template order', () => {
    expect(landingCharacterAgentId(done, 'whale-girl')).toBe('wg-1');
    expect(landingCharacterAgentId(done, 'deepseek-d')).toBeNull();
  });

  it('reports missing when a slot is null or its agent is gone from the list', () => {
    expect(hasMissingLandingCharacter(pending, [])).toBe(true);
    expect(hasMissingLandingCharacter(done, [whaleGirlAgent])).toBe(true);
    expect(hasMissingLandingCharacter(done, [])).toBe(true);
    expect(
      hasMissingLandingCharacter({ ...done, agentIds: ['wg-1', 'ds-1'] }, [
        whaleGirlAgent,
        makeAgent('ds-1', 'D老师'),
      ])
    ).toBe(false);
  });
});

describe('diffLandingProfile', () => {
  const baseline: IdentityDraft = {
    name: '大肥鱼',
    description: '简介',
    systemPrompt: '提示词',
    voiceId: 'voice-a',
    voiceLanguage: 'zh',
  };

  it('returns undefined without a draft', () => {
    expect(diffLandingProfile(undefined, baseline)).toBeUndefined();
  });

  it('returns undefined when nothing changed', () => {
    expect(diffLandingProfile({ ...baseline }, baseline)).toBeUndefined();
  });

  it('returns only the changed field', () => {
    expect(
      diffLandingProfile({ ...baseline, name: '小鲸鱼' }, baseline)
    ).toEqual({
      name: '小鲸鱼',
    });
  });

  it('treats a change reverted to the baseline as unchanged', () => {
    const draft = { ...baseline, voiceId: 'voice-b', voiceLanguage: 'en' };
    const reverted = { ...draft, voiceId: 'voice-a', voiceLanguage: 'zh' };
    expect(diffLandingProfile(reverted, baseline)).toBeUndefined();
  });
});

describe('buildLandingCommit', () => {
  const characters: LandingCharacter[] = resolveLandingCharacters(
    pending,
    [],
    templates
  );
  const model = {
    providerId: 'openai',
    modelId: 'gpt-4',
    trusted: true,
    touched: false,
  };

  it('writes the model to both characters on first-run', () => {
    const commit = buildLandingCommit({
      mode: 'first-run',
      lang: 'zh-CN',
      characters,
      drafts: {},
      model,
    });

    expect(commit.lang).toBe('zh-CN');
    expect(commit.characters.map((c) => c.agentId)).toEqual([null, null]);
    expect(commit.characters.map((c) => c.defaultModel)).toEqual([
      { provider: 'openai', model: 'gpt-4' },
      { provider: 'openai', model: 'gpt-4' },
    ]);
    expect(commit.characters.map((c) => c.profile)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('writes the model to both characters on replay once the user touched it', () => {
    const commit = buildLandingCommit({
      mode: 'replay',
      lang: 'en',
      characters,
      drafts: {},
      model: { ...model, touched: true },
    });

    expect(commit.characters.map((c) => c.defaultModel)).toEqual([
      { provider: 'openai', model: 'gpt-4' },
      { provider: 'openai', model: 'gpt-4' },
    ]);
  });

  it('omits the model on replay when the user never touched it', () => {
    const commit = buildLandingCommit({
      mode: 'replay',
      lang: 'zh-CN',
      characters,
      drafts: {},
      model,
    });

    expect(commit.characters.every((c) => c.defaultModel === undefined)).toBe(
      true
    );
  });

  it('omits the model when the credential is not trusted or no provider is chosen', () => {
    const base = {
      mode: 'first-run' as const,
      lang: 'zh-CN' as const,
      characters,
      drafts: {},
    };
    expect(
      buildLandingCommit({
        ...base,
        model: { ...model, trusted: false },
      }).characters.every((c) => c.defaultModel === undefined)
    ).toBe(true);
    expect(
      buildLandingCommit({
        ...base,
        model: { ...model, providerId: null },
      }).characters.every((c) => c.defaultModel === undefined)
    ).toBe(true);
  });

  it('carries only the changed draft fields and the existing ids', () => {
    const withAgents = resolveLandingCharacters(
      { ...done, agentIds: ['wg-1', null] },
      [whaleGirlAgent],
      templates
    );
    const baseline = withAgents[0]!.profile!;
    const commit = buildLandingCommit({
      mode: 'replay',
      lang: 'zh-CN',
      characters: withAgents,
      drafts: { 'whale-girl': { ...baseline, name: '小鲸鱼' } },
      model: { ...model, touched: true },
    });

    expect(commit.characters.map((c) => c.agentId)).toEqual(['wg-1', null]);
    expect(commit.characters[0]!.profile).toEqual({ name: '小鲸鱼' });
    expect(commit.characters[1]!.profile).toBeUndefined();
    expect(commit.characters[0]!.defaultModel).toEqual({
      provider: 'openai',
      model: 'gpt-4',
    });
  });
});

describe('isCredentialTrusted', () => {
  it('trusts the current session verification regardless of stored auth', () => {
    expect(isCredentialTrusted(true, false)).toBe(true);
    expect(isCredentialTrusted(true, undefined)).toBe(true);
  });

  it('trusts a provider that already has a stored credential', () => {
    expect(isCredentialTrusted(false, true)).toBe(true);
  });

  it('does not trust when nothing is verified or stored', () => {
    expect(isCredentialTrusted(false, false)).toBe(false);
    expect(isCredentialTrusted(false, undefined)).toBe(false);
  });
});

describe('resolveModelPrefill', () => {
  const current = { provider: 'openai', model: 'gpt-4o' };

  it('prefers the agent default on replay when it is in the provider list', () => {
    expect(
      resolveModelPrefill('replay', 'openai', ['gpt-4', 'gpt-4o'], current)
    ).toBe('gpt-4o');
  });

  it('falls back to the first model on first-run or when the default does not match', () => {
    expect(
      resolveModelPrefill('first-run', 'openai', ['gpt-4', 'gpt-4o'], current)
    ).toBe('gpt-4');
    expect(
      resolveModelPrefill('replay', 'anthropic', ['claude'], current)
    ).toBe('claude');
    expect(resolveModelPrefill('replay', 'openai', ['gpt-4'], current)).toBe(
      'gpt-4'
    );
    expect(resolveModelPrefill('replay', 'openai', [], null)).toBe('');
  });
});

describe('landingScriptKeys', () => {
  it('lists the keys for each scope, splitting the model page by grid and form', () => {
    expect(landingScriptKeys('open', null)).toEqual(['landing.script.open.1']);
    expect(landingScriptKeys('model', null)).toEqual([
      'landing.script.model.grid.1',
      'landing.script.model.grid.2',
    ]);
    expect(landingScriptKeys('model', 'openai')).toEqual([
      'landing.script.model.form.1',
      'landing.script.model.form.2',
    ]);
    expect(landingScriptKeys('voice', null)).toEqual([
      'landing.script.voice.1',
      'landing.script.voice.2',
      'landing.script.voice.3',
      'landing.script.voice.4',
    ]);
    expect(landingScriptKeys('identity', null)).toHaveLength(4);
    expect(landingScriptKeys('highlights', null)).toEqual([
      'landing.script.highlights.1',
      'landing.script.highlights.2',
    ]);
  });

  it('adds up to the fifteen lines of the script across the whole walk', () => {
    const keys = [
      ...landingScriptKeys('open', null),
      ...landingScriptKeys('model', null),
      ...landingScriptKeys('model', 'openai'),
      ...landingScriptKeys('voice', null),
      ...landingScriptKeys('identity', null),
      ...landingScriptKeys('highlights', null),
    ];
    expect(keys).toHaveLength(15);
    expect(new Set(keys).size).toBe(15);
  });
});

describe('resolveLandingPose', () => {
  const idle: KeyStatus = 'idle';

  it('stays on default when nothing failed', () => {
    expect(resolveLandingPose('open', idle, idle, '蒙圈')).toBe('default');
    expect(resolveLandingPose('model', 'saved', idle, '蒙圈')).toBe('default');
    expect(resolveLandingPose('voice', idle, 'saved', '蒙圈')).toBe('default');
    expect(resolveLandingPose('identity', idle, idle, '蒙圈')).toBe('default');
  });

  it('swaps to the fail pose only on the page whose key was judged invalid', () => {
    expect(resolveLandingPose('model', 'failed', idle, '蒙圈')).toBe('蒙圈');
    expect(resolveLandingPose('voice', idle, 'failed', '无奈')).toBe('无奈');
    expect(resolveLandingPose('model', idle, 'failed', '蒙圈')).toBe('default');
    expect(resolveLandingPose('voice', 'failed', idle, '无奈')).toBe('default');
  });

  it('does not swap when nobody answered', () => {
    expect(resolveLandingPose('model', 'unreachable', idle, '蒙圈')).toBe(
      'default'
    );
    expect(resolveLandingPose('voice', idle, 'unreachable', '无奈')).toBe(
      'default'
    );
  });

  it('is happy on the last page', () => {
    expect(resolveLandingPose('highlights', idle, idle, '蒙圈')).toBe('开心');
  });
});

describe('landingTemplateProfile', () => {
  it('gives each template its own frame and fail pose', () => {
    expect(landingTemplateProfile('whale-girl')).toEqual({
      frame: { top: 10.25, height: 155.6 },
      failPose: '蒙圈',
    });
    expect(landingTemplateProfile('deepseek-d')).toEqual({
      frame: { top: 9, height: 168.5 },
      failPose: '无奈',
    });
  });
});

describe('landingFrameHeightCap', () => {
  it('matches the height-based frame at the default window so both rules meet there', () => {
    for (const template of ['whale-girl', 'deepseek-d'] as const) {
      const { frame } = landingTemplateProfile(template);
      const byHeight = (frame.height / 100) * 764;
      const byWidth = landingFrameHeightCap(frame.height) * 360;

      expect(Math.abs(byHeight - byWidth)).toBeLessThan(1);
    }
  });
});
