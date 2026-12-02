/**
 * @file 启动引导状态机测试，每个用例从 initialLandingState 起步
 */
import { describe, it, expect } from 'vitest';
import {
  initialLandingState,
  landingReducer,
  type LandingAction,
  type LandingState,
} from '@/components/landing/landingReducer';
import type { IdentityDraft } from '@/lib/landing';

type Reduce = (actions: LandingAction[]) => LandingState;

const reduce: Reduce = (actions) =>
  actions.reduce(landingReducer, initialLandingState());

const baseline: IdentityDraft = {
  name: '大肥鱼',
  description: '简介',
  systemPrompt: '提示词',
  voiceId: 'voice-a',
  voiceLanguage: 'zh',
};

const openProvider: LandingAction = {
  type: 'openProvider',
  providerId: 'openai',
  prefillModel: 'gpt-4',
};

describe('initial state', () => {
  it('starts on the open page with both keys idle, nothing touched and no drafts', () => {
    const state = initialLandingState();

    expect(state.step).toBe('open');
    expect(state.keyStatus).toBe('idle');
    expect(state.voiceKeyStatus).toBe('idle');
    expect(state.modelTouched).toBe(false);
    expect(state.drafts).toEqual({});
    expect(state.providerId).toBeNull();
    expect(state.previewingVoiceId).toBeNull();
  });
});

describe('page order', () => {
  it('walks the five pages in order and stops on the last one', () => {
    const steps = [1, 2, 3, 4, 5, 6].map(
      (n) =>
        reduce(
          Array.from({ length: n }, () => ({ type: 'next' }) as LandingAction)
        ).step
    );

    expect(steps).toEqual([
      'model',
      'voice',
      'identity',
      'highlights',
      'highlights',
      'highlights',
    ]);
  });

  it('does nothing on back from the open page', () => {
    expect(reduce([{ type: 'back' }]).step).toBe('open');
  });

  it('back on the model form returns to the grid first, grid returns to open, other pages go one step back', () => {
    const onForm = reduce([{ type: 'next' }, openProvider]);
    const onGrid = reduce([{ type: 'next' }]);

    expect(landingReducer(onForm, { type: 'back' }).providerId).toBeNull();
    expect(landingReducer(onForm, { type: 'back' }).step).toBe('model');
    expect(landingReducer(onGrid, { type: 'back' }).step).toBe('open');
    expect(
      reduce([{ type: 'next' }, { type: 'next' }, { type: 'back' }]).step
    ).toBe('model');
  });

  it('turning a page stops the preview and resets the script but keeps other input', () => {
    const onIdentity = reduce([
      { type: 'next' },
      openProvider,
      { type: 'setApiKey', value: 'sk-1' },
      { type: 'next' },
      { type: 'next' },
      { type: 'previewStart', voiceId: 'voice-a' },
    ]);
    expect(onIdentity.previewingVoiceId).toBe('voice-a');

    const onHighlights = landingReducer(onIdentity, { type: 'next' });

    expect(onHighlights.previewingVoiceId).toBeNull();
    expect(onHighlights.scriptIndex).toBe(0);
    expect(onHighlights.apiKey).toBe('sk-1');
  });
});

describe('provider memo', () => {
  it('opens with the prefill model and nothing touched when there is no memo', () => {
    const state = reduce([openProvider]);

    expect(state.providerId).toBe('openai');
    expect(state.apiKey).toBe('');
    expect(state.keyStatus).toBe('idle');
    expect(state.modelId).toBe('gpt-4');
    expect(state.modelTouched).toBe(false);
  });

  it('restores key, status, model and touch from the memo', () => {
    const memoized = reduce([
      openProvider,
      { type: 'setApiKey', value: 'sk-1' },
      { type: 'verifyStart' },
      { type: 'verifyDone', ok: true },
      { type: 'backToProviders' },
      { type: 'openProvider', providerId: 'anthropic', prefillModel: 'claude' },
    ]);
    expect(memoized.apiKey).toBe('');
    expect(memoized.modelTouched).toBe(false);

    const restored = landingReducer(memoized, openProvider);

    expect(restored.apiKey).toBe('sk-1');
    expect(restored.keyStatus).toBe('saved');
    expect(restored.modelTouched).toBe(true);
  });

  it('does not memo an empty key and records an in-flight verification as idle', () => {
    const noKey = reduce([openProvider, { type: 'backToProviders' }]);
    expect(noKey.keyMemo).toEqual({});

    const verifying = reduce([
      openProvider,
      { type: 'setApiKey', value: 'sk-1' },
      { type: 'verifyStart' },
      { type: 'backToProviders' },
    ]);
    expect(verifying.keyMemo).toEqual({
      openai: {
        apiKey: 'sk-1',
        keyStatus: 'idle',
        modelId: 'gpt-4',
        modelTouched: false,
      },
    });
  });

  it('memo carries the model the user picked once a key is present', () => {
    const state = reduce([
      openProvider,
      { type: 'setApiKey', value: 'sk-1' },
      { type: 'setModel', modelId: 'gpt-4o' },
      { type: 'backToProviders' },
    ]);

    expect(state.keyMemo.openai!.modelId).toBe('gpt-4o');
    expect(state.keyMemo.openai!.modelTouched).toBe(true);
  });
});

describe('model key verification', () => {
  it('ignores a result that lands after the key was edited mid-flight', () => {
    const state = reduce([
      openProvider,
      { type: 'setApiKey', value: 'sk-1' },
      { type: 'verifyStart' },
      { type: 'setApiKey', value: 'sk-2' },
      { type: 'verifyDone', ok: true },
    ]);

    expect(state.keyStatus).toBe('idle');
    expect(state.modelTouched).toBe(false);
  });

  it('lands on saved and touches the model on success', () => {
    const state = reduce([
      openProvider,
      { type: 'setApiKey', value: 'sk-1' },
      { type: 'verifyStart' },
      { type: 'verifyDone', ok: true },
    ]);

    expect(state.keyStatus).toBe('saved');
    expect(state.modelTouched).toBe(true);
    expect(state.failLineShown).toBe(false);
  });

  it('lands on failed and shows the fail line on an invalid key', () => {
    const state = reduce([
      openProvider,
      { type: 'setApiKey', value: 'bad' },
      { type: 'verifyStart' },
      { type: 'verifyDone', ok: false },
    ]);

    expect(state.keyStatus).toBe('failed');
    expect(state.failLineShown).toBe(true);
    expect(state.modelTouched).toBe(false);
  });

  it('lands on unreachable without the fail line or touch when nobody answered', () => {
    const state = reduce([
      openProvider,
      { type: 'setApiKey', value: 'sk-1' },
      { type: 'verifyStart' },
      { type: 'verifyDone', ok: false, unreachable: true },
    ]);

    expect(state.keyStatus).toBe('unreachable');
    expect(state.failLineShown).toBe(false);
    expect(state.modelTouched).toBe(false);
  });

  it('clears the fail line when the key is edited', () => {
    const failed = reduce([
      openProvider,
      { type: 'setApiKey', value: 'bad' },
      { type: 'verifyStart' },
      { type: 'verifyDone', ok: false },
    ]);

    const edited = landingReducer(failed, {
      type: 'setApiKey',
      value: 'bad-2',
    });

    expect(edited.failLineShown).toBe(false);
    expect(edited.keyStatus).toBe('idle');
  });

  it('sets the touch flag when a model is picked', () => {
    expect(
      reduce([openProvider, { type: 'setModel', modelId: 'gpt-4o' }])
        .modelTouched
    ).toBe(true);
  });
});

describe('voice key verification', () => {
  const start: LandingAction[] = [
    { type: 'setVoiceApiKey', value: 'tts-1' },
    { type: 'voiceVerifyStart' },
  ];

  it('lands on the same three outcomes without touching the model page', () => {
    const saved = reduce([...start, { type: 'voiceVerifyDone', ok: true }]);
    const failed = reduce([...start, { type: 'voiceVerifyDone', ok: false }]);
    const unreachable = reduce([
      ...start,
      { type: 'voiceVerifyDone', ok: false, unreachable: true },
    ]);

    expect(saved.voiceKeyStatus).toBe('saved');
    expect(failed.voiceKeyStatus).toBe('failed');
    expect(failed.failLineShown).toBe(true);
    expect(unreachable.voiceKeyStatus).toBe('unreachable');
    expect(unreachable.failLineShown).toBe(false);
    for (const state of [saved, failed, unreachable]) {
      expect(state.keyStatus).toBe('idle');
      expect(state.modelTouched).toBe(false);
    }
  });

  it('ignores a result that lands after the voice key was edited mid-flight', () => {
    const state = reduce([
      ...start,
      { type: 'setVoiceApiKey', value: 'tts-2' },
      { type: 'voiceVerifyDone', ok: true },
    ]);

    expect(state.voiceKeyStatus).toBe('idle');
  });
});

describe('identity drafts', () => {
  it('starts from the baseline when there is no draft', () => {
    const state = reduce([
      {
        type: 'patchDraft',
        template: 'whale-girl',
        patch: { name: '小鲸鱼' },
        baseline,
      },
    ]);

    expect(state.drafts['whale-girl']).toEqual({ ...baseline, name: '小鲸鱼' });
  });

  it('stacks patches on the existing draft and keeps the two characters apart', () => {
    const state = reduce([
      {
        type: 'patchDraft',
        template: 'whale-girl',
        patch: { name: '小鲸鱼' },
        baseline,
      },
      {
        type: 'patchDraft',
        template: 'whale-girl',
        patch: { voiceId: 'voice-b' },
        baseline,
      },
      {
        type: 'patchDraft',
        template: 'deepseek-d',
        patch: { voiceLanguage: 'en' },
        baseline: { ...baseline, name: 'D老师' },
      },
    ]);

    expect(state.drafts['whale-girl']).toEqual({
      ...baseline,
      name: '小鲸鱼',
      voiceId: 'voice-b',
    });
    expect(state.drafts['deepseek-d']).toEqual({
      ...baseline,
      name: 'D老师',
      voiceLanguage: 'en',
    });
  });
});

describe('character switch, preview and script', () => {
  it('switching the character stops the preview and resets the script but keeps drafts', () => {
    const state = landingReducer(
      reduce([
        {
          type: 'patchDraft',
          template: 'whale-girl',
          patch: { name: '小鲸鱼' },
          baseline,
        },
        { type: 'previewStart', voiceId: 'voice-a' },
        { type: 'scriptNext' },
        { type: 'scriptNext' },
      ]),
      { type: 'switchCharacter' }
    );

    expect(state.previewingVoiceId).toBeNull();
    expect(state.scriptIndex).toBe(0);
    expect(state.drafts['whale-girl']!.name).toBe('小鲸鱼');
  });

  it('previewStart and previewStop only mirror whether a sample is playing', () => {
    const playing = reduce([{ type: 'previewStart', voiceId: 'voice-a' }]);
    expect(playing.previewingVoiceId).toBe('voice-a');
    expect(
      landingReducer(playing, { type: 'previewStop' }).previewingVoiceId
    ).toBeNull();
    const idle = initialLandingState();
    expect(landingReducer(idle, { type: 'previewStop' })).toBe(idle);
  });

  it('scriptNext only dismisses the fail line while it covers the script', () => {
    const failed = reduce([
      openProvider,
      { type: 'setApiKey', value: 'bad' },
      { type: 'verifyStart' },
      { type: 'verifyDone', ok: false },
    ]);

    const dismissed = landingReducer(failed, { type: 'scriptNext' });

    expect(dismissed.failLineShown).toBe(false);
    expect(dismissed.scriptIndex).toBe(failed.scriptIndex);
    expect(landingReducer(dismissed, { type: 'scriptNext' }).scriptIndex).toBe(
      1
    );
  });
});
