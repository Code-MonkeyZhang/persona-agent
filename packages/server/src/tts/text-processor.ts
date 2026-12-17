/**
 * @fileoverview TTS 文本处理，规则清洗加可选的 LLM 压缩与翻译。
 * 流水线是 cleanText 清洗、阈值与语言判断、至多一次 LLM 调用，失败回落到清洗后的文本。
 * 固定指令放在 agent/prompt/tts-*.txt 当系统提示词，动态的压缩阈值指令和清洗后的文本组成用户消息，提示词文件全部用英文写，模型理解最准。
 */

import { Logger } from '../util/logger.js';
import { errorMessage } from '../util/errors.js';
import { streamSingleStep } from '../agent/llm-single-call.js';
import { loadTtsConfig } from './store.js';
import TTS_COMPRESS_PROMPT from '../agent/prompt/tts-compress.txt';
import TTS_ZH_PROMPT from '../agent/prompt/tts-zh.txt';
import TTS_EN_PROMPT from '../agent/prompt/tts-en.txt';
import TTS_JA_PROMPT from '../agent/prompt/tts-ja.txt';
import TTS_GENERIC_PROMPT from '../agent/prompt/tts-generic.txt';

/** 按规则清洗文本，去掉 Markdown、代码块、HTML 标签和 emoji，规范空白字符。 */
export function cleanText(text: string): string {
  let out = text;

  out = out.replace(/```[\s\S]*?```/g, '');
  out = out.replace(/`([^`]+)`/g, '$1');

  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  out = out.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

  out = out.replace(/#{1,6}\s+/g, '');
  out = out.replace(/(\*{1,3}|_{1,3})(.+?)\1/g, '$2');

  out = out.replace(/<[^>]+>/g, '');

  out = out.replace(
    // eslint-disable-next-line no-misleading-character-class -- 刻意匹配 ZWJ 与 keycap 组合字符本身
    /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu,
    ''
  );

  out = out.replace(/---+/g, '');
  out = out.replace(/\n{2,}/g, '\n');
  out = out.replace(/[ \t]+/g, ' ');

  return out.trim();
}

/**
 * 处理文本供 TTS 播放，先做规则清洗。
 * - 清洗后不超阈值且没有目标语言时直接返回清洗结果
 * - 否则调用一次 LLM，按需压缩到阈值内并翻译，失败回落到清洗后的文本
 * @param text - 助手消息的原文
 * @returns 可直接送 TTS 合成的文本
 */
export async function processTextForTTS(
  text: string,
  options: {
    language?: string;
    provider: string;
    modelId: string;
  }
): Promise<string> {
  const cleaned = cleanText(text);

  const threshold = loadTtsConfig().summaryThreshold;

  const needCompress = cleaned.length > threshold;
  const needTranslate = !!options.language && options.language !== 'default';

  Logger.log('TTS', 'Processing text', {
    originalText: text,
    originalLength: text.length,
    cleanedText: cleaned,
    cleanedLength: cleaned.length,
    threshold,
    language: options.language,
    needCompress,
    needTranslate,
  });

  if (!needCompress && !needTranslate) {
    Logger.log('TTS', 'Text within threshold, no LLM needed', {
      method: 'cleaned',
      resultText: cleaned,
      resultLength: cleaned.length,
    });
    return cleaned;
  }

  const systemPrompt = selectSystemPrompt(
    needTranslate ? options.language : undefined
  );
  const userMessage = buildUserMessage(cleaned, threshold, needCompress);

  let result = '';
  try {
    result = await streamSingleStep(
      userMessage,
      systemPrompt,
      options.provider,
      options.modelId
    );
  } catch (err) {
    Logger.log('TTS', 'LLM generation failed', { error: errorMessage(err) });
  }

  if (!result) {
    Logger.log('TTS', 'LLM failed, using cleaned text as fallback', {
      method: 'fallback',
      resultText: cleaned,
      resultLength: cleaned.length,
    });
    return cleaned;
  }

  const final = stripThink(result);
  Logger.log('TTS', 'Text processed by LLM', {
    method: 'llm',
    originalText: cleaned,
    resultText: final,
    originalLength: cleaned.length,
    resultLength: final.length,
    compressionRatio:
      cleaned.length > 0
        ? `${Math.round((final.length / cleaned.length) * 100)}%`
        : 'N/A',
  });

  return final;
}

/** 已知语言各自的专用翻译提示词 */
const TRANSLATE_PROMPTS: Record<string, string> = {
  zh: TTS_ZH_PROMPT,
  en: TTS_EN_PROMPT,
  ja: TTS_JA_PROMPT,
};

/**
 * 选系统提示词，没有目标语言时用只压缩的模板，已知语言用专用模板，其余用填入语言名的通用模板。
 * @param language - 目标语言，undefined 或 default 表示不翻译
 */
function selectSystemPrompt(language?: string): string {
  if (!language || language === 'default') return TTS_COMPRESS_PROMPT;
  return (
    TRANSLATE_PROMPTS[language] ??
    TTS_GENERIC_PROMPT.replace('{{language}}', language)
  );
}

/**
 * 拼用户消息，超阈值时先带一句动态的压缩阈值指令，后面接待处理文本。
 * @param text - 清洗后的文本
 * @param threshold - 触发压缩的字符数
 */
function buildUserMessage(
  text: string,
  threshold: number,
  needCompress: boolean
): string {
  const parts: string[] = [];
  if (needCompress) {
    parts.push(
      `Compress the content to under ${threshold} characters while preserving key information.`
    );
  }
  parts.push('Original text:', text);
  return parts.join('\n');
}

function stripThink(raw: string): string {
  return raw.replace(/<think[\s\S]*?<\/think>/g, '').trim();
}
