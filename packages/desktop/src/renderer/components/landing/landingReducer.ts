/**
 * @file 启动引导的状态机：页序、模型页与声音页的密钥验证状态、按模板名索引的身份草稿、试听状态、台本进度与备忘
 * 外壳用 useReducer 持有，页面只读状态并向它派发动作
 * 角色栏的表情由这里的 step 与两页的密钥状态推导，台词按页序取台本，翻页与换子状态时台本回到第一句，模型页与声音页每次密钥判为无效都用失败句盖在台本上面，点一下就回到台本
 * 音色在身份草稿里按角色各存一份，声音页点块与身份页的选择器改的是同一格
 * 试听状态只表示有样本在播，角色栏出不出声浪由外壳按页序决定
 * 模型页每家供应商在表单里填过的密钥、验证状态、模型与触碰标记记在 keyMemo 里，表单退回网格时记下，再进这家时恢复，换另一家从空开始
 */

import {
  LANDING_STEPS,
  type IdentityDraft,
  type KeyStatus,
  type LandingStep,
} from '../../lib/landing';
import type { InitialAgentTemplate } from '@persona/shared';

/** 一次验证的结果。unreachable 为真表示这次失败是网络原因，只走表单红字 */
interface VerifyResult {
  ok: boolean;
  unreachable?: boolean;
}

export interface LandingState {
  step: LandingStep;
  /** 供应商表单态的 id，null 为网格态 */
  providerId: string | null;
  apiKey: string;
  keyStatus: KeyStatus;
  modelId: string;
  /** 用户在这家表单里真正选过模型或当场验证通过过。主动打开时只有它为真，这一家的选择才会写成主角的默认模型 */
  modelTouched: boolean;
  /** 每家供应商在表单里填过的东西，按供应商 id 索引，退回网格时记下，再进这家时恢复 */
  keyMemo: Record<
    string,
    {
      apiKey: string;
      keyStatus: KeyStatus;
      modelId: string;
      modelTouched: boolean;
    }
  >;
  /** MiniMax 的密钥与验证状态，与模型页的密钥互不相干 */
  voiceApiKey: string;
  voiceKeyStatus: KeyStatus;
  /** 身份页的草稿，按模板名各存一份，音色也在里面。没有条目的角色由页面按底稿预填 */
  drafts: Partial<Record<InitialAgentTemplate, IdentityDraft>>;
  /** 正在试听的音色 id，null 为没有在播 */
  previewingVoiceId: string | null;
  /** 台本读到第几句，翻页、换子状态与换角色时归零，显示时按台本长度取模循环 */
  scriptIndex: number;
  /** 验证失败那句正盖在台本上面，改密钥或点一下立绘收回 */
  failLineShown: boolean;
}

export type LandingAction =
  /** 进某家的密钥表单，prefillModel 是外壳按角色底稿算好的模型预填值，这家在备忘里有记录时以备忘为准 */
  | { type: 'openProvider'; providerId: string; prefillModel: string }
  | { type: 'backToProviders' }
  | { type: 'setApiKey'; value: string }
  | { type: 'verifyStart' }
  | ({ type: 'verifyDone' } & VerifyResult)
  | { type: 'setModel'; modelId: string }
  | { type: 'setVoiceApiKey'; value: string }
  | { type: 'voiceVerifyStart' }
  | ({ type: 'voiceVerifyDone' } & VerifyResult)
  /** 改某个角色的一份草稿，patch 是改过的字段，baseline 是没有草稿时的底稿 */
  | {
      type: 'patchDraft';
      template: InitialAgentTemplate;
      patch: Partial<IdentityDraft>;
      baseline: IdentityDraft;
    }
  | { type: 'switchCharacter' }
  | { type: 'previewStart'; voiceId: string }
  | { type: 'previewStop' }
  | { type: 'scriptNext' }
  | { type: 'next' }
  | { type: 'back' };

/** 首次打开与主动打开都从开场页走完五页 */
export function initialLandingState(): LandingState {
  return {
    step: 'open',
    providerId: null,
    apiKey: '',
    keyStatus: 'idle',
    modelId: '',
    modelTouched: false,
    keyMemo: {},
    voiceApiKey: '',
    voiceKeyStatus: 'idle',
    drafts: {},
    previewingVoiceId: null,
    scriptIndex: 0,
    failLineShown: false,
  };
}

/**
 * 验证结果的落点，模型页与声音页共用。
 * 通过落 saved 并算一次触碰，没应答落 unreachable 且不算失败，其余落 failed。
 */
function settleVerify(result: VerifyResult): {
  status: KeyStatus;
  touched: boolean;
  invalid: boolean;
} {
  if (result.ok) return { status: 'saved', touched: true, invalid: false };
  if (result.unreachable)
    return { status: 'unreachable', touched: false, invalid: false };
  return { status: 'failed', touched: false, invalid: true };
}

/** 退回供应商网格：这家填过的密钥、验证状态、模型与触碰标记记进备忘，进行中的验证作废，台本回到第一句，再进这家时从备忘恢复 */
function toProviders(state: LandingState): LandingState {
  const { providerId, apiKey, keyStatus, modelId, modelTouched, keyMemo } =
    state;
  const memo =
    providerId && apiKey
      ? {
          ...keyMemo,
          [providerId]: {
            apiKey,
            keyStatus: keyStatus === 'verifying' ? 'idle' : keyStatus,
            modelId,
            modelTouched,
          },
        }
      : keyMemo;
  return {
    ...state,
    keyMemo: memo,
    providerId: null,
    apiKey: '',
    keyStatus: 'idle',
    scriptIndex: 0,
    failLineShown: false,
  };
}

/** 翻页的收尾：换页并停掉试听，台本回到第一句，其余状态原样留着，退回再前进不丢输入 */
function turnTo(state: LandingState, step: LandingStep): LandingState {
  return {
    ...state,
    step,
    previewingVoiceId: null,
    scriptIndex: 0,
    failLineShown: false,
  };
}

export function landingReducer(
  state: LandingState,
  action: LandingAction
): LandingState {
  switch (action.type) {
    case 'openProvider': {
      // 这家在备忘里有记录就恢复密钥、状态、模型与触碰标记，没填过的从空开始，模型用外壳算好的预填
      const memo = state.keyMemo[action.providerId];
      return {
        ...state,
        providerId: action.providerId,
        apiKey: memo?.apiKey ?? '',
        keyStatus: memo?.keyStatus ?? 'idle',
        modelId: memo?.modelId ?? action.prefillModel,
        modelTouched: memo?.modelTouched ?? false,
        scriptIndex: 0,
        failLineShown: false,
      };
    }
    case 'backToProviders':
      return toProviders(state);
    case 'setApiKey':
      // 改密钥即回到待验证，进行中的那次验证结果作废，失败句也随之收起
      return {
        ...state,
        apiKey: action.value,
        keyStatus: 'idle',
        failLineShown: false,
      };
    case 'verifyStart':
      return { ...state, keyStatus: 'verifying', failLineShown: false };
    case 'verifyDone': {
      if (state.keyStatus !== 'verifying') return state;
      const settled = settleVerify(action);
      return {
        ...state,
        keyStatus: settled.status,
        modelTouched: state.modelTouched || settled.touched,
        failLineShown: settled.invalid,
      };
    }
    case 'setModel':
      return { ...state, modelId: action.modelId, modelTouched: true };
    case 'setVoiceApiKey':
      return {
        ...state,
        voiceApiKey: action.value,
        voiceKeyStatus: 'idle',
        failLineShown: false,
      };
    case 'voiceVerifyStart':
      return { ...state, voiceKeyStatus: 'verifying', failLineShown: false };
    case 'voiceVerifyDone': {
      if (state.voiceKeyStatus !== 'verifying') return state;
      const settled = settleVerify(action);
      return {
        ...state,
        voiceKeyStatus: settled.status,
        failLineShown: settled.invalid,
      };
    }
    case 'patchDraft': {
      // 以现有草稿为底，没有草稿时以底稿为底，其余角色的草稿不动
      const base = state.drafts[action.template] ?? action.baseline;
      return {
        ...state,
        drafts: {
          ...state.drafts,
          [action.template]: { ...base, ...action.patch },
        },
      };
    }
    case 'switchCharacter':
      // 主角换了，还在响的样本属于上一个主角
      return {
        ...state,
        previewingVoiceId: null,
        scriptIndex: 0,
        failLineShown: false,
      };
    case 'previewStart':
      return { ...state, previewingVoiceId: action.voiceId };
    case 'previewStop':
      return state.previewingVoiceId
        ? { ...state, previewingVoiceId: null }
        : state;
    case 'scriptNext':
      // 失败句盖着的那一下只收回失败句，台本进度不动
      if (state.failLineShown) return { ...state, failLineShown: false };
      return { ...state, scriptIndex: state.scriptIndex + 1 };
    case 'next': {
      const index = LANDING_STEPS.indexOf(state.step);
      return index < LANDING_STEPS.length - 1
        ? turnTo(state, LANDING_STEPS[index + 1])
        : state;
    }
    case 'back': {
      // 表单态的上一步就是退回供应商网格
      if (state.step === 'model' && state.providerId) return toProviders(state);
      const index = LANDING_STEPS.indexOf(state.step);
      return index > 0 ? turnTo(state, LANDING_STEPS[index - 1]) : state;
    }
  }
}
