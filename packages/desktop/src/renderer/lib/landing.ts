/**
 * @file src/renderer/lib/landing.ts
 * @description 启动引导的纯逻辑规则，供落地视图、App 门控与设置页入口共用
 */

import {
  INITIAL_AGENT_TEMPLATES,
  type AgentConfig,
  type AgentSeedStatus,
  type InitialAgentTemplate,
  type LandingCommit,
  type LandingProfile,
  type LandingTemplateProfile,
  type ModelConfig,
} from '@persona/shared';
import type { AssetSource } from './api';

/** 引导模式：首次打开由门控自动弹出且不可跳过，重放由设置页入口打开且可关闭 */
export type LandingMode = 'first-run' | 'replay';

/** 落地视图的五页，数组顺序即走向，首次打开与主动打开都从开场页走，开场页不设跳过 */
export const LANDING_STEPS = [
  'open',
  'model',
  'voice',
  'identity',
  'highlights',
] as const;
export type LandingStep = (typeof LANDING_STEPS)[number];

/**
 * 密钥验证的状态。
 * unreachable 是本机 server 或 MiniMax 没应答，这类失败用户看不出原因，只走表单红字不换表情不说台词。
 */
export type KeyStatus =
  | 'idle'
  | 'verifying'
  | 'saved'
  | 'failed'
  | 'unreachable';

/** 台本的作用域，页序加上模型页的两个子状态，grid 是供应商网格，form 是选中一家后的密钥表单 */
export type LandingScriptScope =
  | 'open'
  | 'model.grid'
  | 'model.form'
  | 'voice'
  | 'identity'
  | 'highlights';

/** 台本每个作用域下有几句，两个角色共用同一套，文案在 i18n，key 由作用域与序号拼出 */
const LANDING_SCRIPT_LINES: Record<LandingScriptScope, number> = {
  open: 1,
  'model.grid': 2,
  'model.form': 2,
  voice: 4,
  identity: 4,
  highlights: 2,
};

/** 当前页的台本 key 列表。进页说第一句，点立绘或气泡切下一句，末句之后回到第一句 */
export function landingScriptKeys(
  step: LandingStep,
  providerId: string | null
): string[] {
  const scope: LandingScriptScope =
    step === 'model' ? (providerId ? 'model.form' : 'model.grid') : step;
  return Array.from(
    { length: LANDING_SCRIPT_LINES[scope] },
    (_, i) => `landing.script.${scope}.${i + 1}`
  );
}

/**
 * 当前页的表情。
 * 模型页与声音页的密钥判为无效时换失败表情，最后一页换开心，其余停在 default。
 * unreachable 不算失败，不换表情。
 */
export function resolveLandingPose(
  step: LandingStep,
  keyStatus: KeyStatus,
  voiceKeyStatus: KeyStatus,
  failPose: string
): string {
  if (step === 'model' && keyStatus === 'failed') return failPose;
  if (step === 'voice' && voiceKeyStatus === 'failed') return failPose;
  if (step === 'highlights') return '开心';
  return 'default';
}

/** 模板的固定档案。取景的 top 与 height 都是栏高的百分比，failPose 是密钥验证失败时换的表情 */
const LANDING_TEMPLATE_PROFILES: Record<
  InitialAgentTemplate,
  { frame: { top: number; height: number }; failPose: string }
> = {
  'whale-girl': { frame: { top: 10.25, height: 155.6 }, failPose: '蒙圈' },
  'deepseek-d': { frame: { top: 9, height: 168.5 }, failPose: '无奈' },
};

/** 模板的固定档案，角色栏取景与失败表情都从这里取，以 InitialAgentTemplate 为键所以不存在未知模板的分支 */
export function landingTemplateProfile(template: InitialAgentTemplate) {
  return LANDING_TEMPLATE_PROFILES[template];
}

/** 默认窗口下角色栏的尺寸，窗口默认 800 高减去 36 的标题栏。取景框按栏高封顶时以这组尺寸为基准 */
const STAGE_REFERENCE = { width: 360, height: 764 } as const;

/**
 * 取景框高度上限的栏宽倍数。
 * 取景框平时按栏高的百分比定高，窗口比默认窄时栏宽跟着容器收窄，框高改按这个倍数乘栏宽算，
 * 人物随栏宽等比缩小而不是被左右裁掉更多。倍数由该角色的 height 百分比在默认窗口下的取景反推，
 * 所以默认窗口下上限与按栏高算出的高度相等，两套算法在基准处接上。
 */
export function landingFrameHeightCap(frameHeight: number): number {
  const scale = STAGE_REFERENCE.height / STAGE_REFERENCE.width;
  return Number(((frameHeight / 100) * scale).toFixed(3));
}

/**
 * 判断凭据是否可信，决定提交时是否把选中的模型写成角色的默认模型。
 * 当次验证通过，或该供应商已配置过密钥，都视为可信。
 * 首次打开与重放共用同一规则，已配置密钥与设置页同一信任级别。
 * 密钥不是翻页的条件，模型页不配置也能继续，没有密钥的约束由聊天页在发消息时把关。
 */
export function isCredentialTrusted(
  keyVerified: boolean,
  providerHasAuth: boolean | undefined
): boolean {
  return keyVerified || !!providerHasAuth;
}

/**
 * 计算进入供应商表单时的默认模型预填值。
 * 重放时角色现值在这家供应商的列表里就取它，否则取列表第一项。
 */
export function resolveModelPrefill(
  mode: LandingMode,
  providerId: string,
  models: string[],
  agentDefault: ModelConfig | null
): string {
  if (
    mode === 'replay' &&
    agentDefault &&
    agentDefault.provider === providerId &&
    models.includes(agentDefault.model)
  ) {
    return agentDefault.model;
  }
  return models[0] ?? '';
}

/** 引导创建角色时用哪套档案，界面是英文就建英文档案 */
export function resolveLandingLang(uiLanguage: string): 'zh-CN' | 'en' {
  return uiLanguage.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
}

/** 首次打开要不要自动弹，只看本机连接与记录文件的 onboarded */
export function shouldAutoShowWizard(input: {
  isLocalConnection: boolean;
  seed: AgentSeedStatus;
}): boolean {
  return input.isLocalConnection && !input.seed.onboarded;
}

/** 身份页的草稿是一份完整档案，按模板名各存一份 */
export type IdentityDraft = Omit<
  LandingTemplateProfile,
  'defaultModel' | 'avatarHash'
>;

export interface LandingCharacter {
  template: InitialAgentTemplate;
  /** 真实角色，还没建时为 null */
  agent: AgentConfig | null;
  /** 素材来源，角色存在是它的编号，否则是模板名 */
  source: AssetSource;
  /** 预填与比对的底稿，角色存在取它自己的，否则取模板的，模板档案还没到时为 null */
  profile: IdentityDraft | null;
  /** 默认模型，角色存在取它自己的，否则取模板的 */
  defaultModel: ModelConfig | null;
  /** 头像哈希，角色存在取它的，否则取模板的，缺失为空串 */
  avatarHash: string;
}

/** 记录文件里某个模板对应的编号，按固定的模板顺序取位置，没有角色时为 null */
export function landingCharacterAgentId(
  status: AgentSeedStatus,
  template: InitialAgentTemplate
): string | null {
  return status.agentIds[INITIAL_AGENT_TEMPLATES.indexOf(template)] ?? null;
}

/** 投影出身份页的五个字段，缺省值与角色编辑器的默认值一致，角色与模板档案共用 */
function toIdentity(source: {
  name: string;
  description?: string;
  systemPrompt: string;
  voiceId?: string;
  voiceLanguage?: string;
}): IdentityDraft {
  return {
    name: source.name,
    description: source.description ?? '',
    systemPrompt: source.systemPrompt,
    voiceId: source.voiceId ?? '',
    voiceLanguage: source.voiceLanguage ?? 'default',
  };
}

/**
 * 按固定的模板顺序解析两个角色。
 * 记录文件里有编号且在列表里找到的，档案与素材全取角色自己的，
 * 否则取模板档案并按模板读素材，模板档案还没到时 profile 与 defaultModel 为 null。永远返回两项。
 */
export function resolveLandingCharacters(
  status: AgentSeedStatus,
  agents: AgentConfig[],
  templates: Partial<Record<InitialAgentTemplate, LandingTemplateProfile>>
): LandingCharacter[] {
  return INITIAL_AGENT_TEMPLATES.map((template) => {
    const agentId = landingCharacterAgentId(status, template);
    const agent = agentId
      ? (agents.find((candidate) => candidate.id === agentId) ?? null)
      : null;
    if (agent) {
      return {
        template,
        agent,
        source: agent.id,
        profile: toIdentity(agent),
        defaultModel: agent.defaultModel,
        avatarHash: agent.avatarHash ?? '',
      };
    }
    const templateProfile = templates[template] ?? null;
    return {
      template,
      agent: null,
      source: { template },
      profile: templateProfile ? toIdentity(templateProfile) : null,
      defaultModel: templateProfile?.defaultModel ?? null,
      avatarHash: templateProfile?.avatarHash ?? '',
    };
  });
}

/** 是否有初始角色缺失，驱动设置页按钮下方的说明 */
export function hasMissingLandingCharacter(
  status: AgentSeedStatus,
  agents: AgentConfig[]
): boolean {
  return resolveLandingCharacters(status, agents, {}).some(
    (character) => character.agent === null
  );
}

/** 草稿与底稿逐字段比对，只返回不相同的字段，没有草稿或全部相同返回 undefined */
export function diffLandingProfile(
  draft: IdentityDraft | undefined,
  baseline: IdentityDraft
): LandingProfile | undefined {
  if (!draft) return undefined;
  const changed: LandingProfile = {};
  for (const key of Object.keys(baseline) as Array<keyof IdentityDraft>) {
    if (draft[key] !== baseline[key]) changed[key] = draft[key];
  }
  return Object.keys(changed).length > 0 ? changed : undefined;
}

export interface LandingModelChoice {
  providerId: string | null;
  modelId: string;
  /** 凭据可信，当次验证通过或这家已配过密钥 */
  trusted: boolean;
  /** 用户在这家表单里真正选过模型或当场验证通过过 */
  touched: boolean;
}

/**
 * 把两个角色的模板、编号、草稿与模型选择拼成一次提交。
 * 模型页的选择是给两个初始角色一起设的，首次打开凭据可信就写两个角色，主动打开只在用户真正选过时写，也写两个。
 * 草稿只带与底稿不同的字段，没有草稿的角色不带档案字段。
 */
export function buildLandingCommit(input: {
  mode: LandingMode;
  lang: 'zh-CN' | 'en';
  characters: LandingCharacter[];
  drafts: Partial<Record<InitialAgentTemplate, IdentityDraft>>;
  model: LandingModelChoice;
}): LandingCommit {
  const { mode, lang, characters, drafts, model } = input;
  const modelChosen =
    model.trusted &&
    model.providerId !== null &&
    (mode === 'first-run' || model.touched);
  return {
    lang,
    characters: characters.map((character) => {
      const writeModel = modelChosen && model.providerId !== null;
      return {
        template: character.template,
        agentId: character.agent?.id ?? null,
        profile: character.profile
          ? diffLandingProfile(drafts[character.template], character.profile)
          : undefined,
        defaultModel:
          writeModel && model.providerId
            ? { provider: model.providerId, model: model.modelId }
            : undefined,
      };
    }),
  };
}
