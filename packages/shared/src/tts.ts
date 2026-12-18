export interface TtsModel {
  id: string;
  name: string;
}

/** 存于 minimax-tts.json */
export interface ClonedVoice {
  voice_id: string;
  name: string;
}

/** API 返回的音色候选 */
export interface VoiceOption {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'neutral';
  group: 'preset' | 'cloned';
}

/**
 * GET 与 PUT /api/tts/config 的形状，存储落在 minimax-tts.json。
 * summaryThreshold 在本形状内，config.yaml 的 tts 段不含它。
 */
export interface TtsConfig {
  apiKey: string;
  model: string;
  clonedVoices: ClonedVoice[];
  summaryThreshold: number;
}

/**
 * Agent 的语音语言选项。
 * value 存进 Agent 配置的 voiceLanguage 字段，labelKey 是选项名的桌面端 i18n 键，boost 是 MiniMax 的 language_boost 参数，default 档不带 boost。
 */
export const VOICE_LANGUAGES = [
  { value: 'default', labelKey: 'agentEditor.langDefault', boost: undefined },
  { value: 'zh', labelKey: 'agentEditor.langZh', boost: 'Chinese' },
  { value: 'en', labelKey: 'agentEditor.langEn', boost: 'English' },
  { value: 'ja', labelKey: 'agentEditor.langJa', boost: 'Japanese' },
] as const;

export type VoiceLanguageValue = (typeof VOICE_LANGUAGES)[number]['value'];

export function getLanguageBoost(voiceLanguage?: string): string | undefined {
  return VOICE_LANGUAGES.find((l) => l.value === voiceLanguage)?.boost;
}

/**
 * 音色选择器的分组。
 * key 在日志里标识分组，labelKey 是分组标题的桌面端 i18n 键，items 是标题下的音色。
 */
export interface VoiceGroup {
  key: 'cloned' | 'female' | 'male' | 'other';
  labelKey: string;
  items: VoiceOption[];
}

/**
 * 把音色按展示顺序分成选择器分组，克隆组在前，预设按性别分女、男、其他，空组不返回。
 * 服务端存克隆音色时性别一律 neutral，所以克隆组按来源划分，只有预设的 neutral 音色落进其他组。
 * @param voices GET /api/voices 返回的音色
 * @returns 按展示顺序排列的分组，每组至少一条
 */
export function groupVoices(voices: VoiceOption[]): VoiceGroup[] {
  const presets = voices.filter((v) => v.group === 'preset');
  const groups: VoiceGroup[] = [
    {
      key: 'cloned',
      labelKey: 'agentEditor.clonedVoices',
      items: voices.filter((v) => v.group === 'cloned'),
    },
    {
      key: 'female',
      labelKey: 'agentEditor.femaleVoices',
      items: presets.filter((v) => v.gender === 'female'),
    },
    {
      key: 'male',
      labelKey: 'agentEditor.maleVoices',
      items: presets.filter((v) => v.gender === 'male'),
    },
    {
      key: 'other',
      labelKey: 'agentEditor.otherVoices',
      items: presets.filter((v) => v.gender === 'neutral'),
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}
