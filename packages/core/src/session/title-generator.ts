/**
 * @fileoverview 从首条用户消息自动生成会话标题。
 *
 * 用专用系统提示词调一次模型产出短标题，再清洗原始输出。
 */

import { Logger } from '../util/logger.js';
import { errorMessage } from '../util/errors.js';
import { streamSingleStep } from '../agent/llm-single-call.js';
import TITLE_SYSTEM_PROMPT from '../agent/prompt/title.txt';

/**
 * 把模型原始输出清洗成标题字符串。
 *
 * 剥掉 think 标签，取首个非空行，超 100 字符截断加省略号。没有可用内容返回空串。
 */
function cleanTitle(raw: string): string {
  const withoutThink = raw.replace(/<think[\s\S]*?<\/think>/g, '');
  const firstLine = withoutThink.split('\n').find((l) => l.trim().length > 0);
  if (!firstLine) return '';
  const trimmed = firstLine.trim();
  return trimmed.length > 100 ? `${trimmed.slice(0, 100)}...` : trimmed;
}

/**
 * 生成会话标题，复用会话配置的 provider、model 与凭据。
 *
 * @returns 生成的标题，失败返回空串
 */
export async function generateTitle(
  userMessage: string,
  provider: string,
  modelId: string
): Promise<string> {
  try {
    const raw = await streamSingleStep(
      userMessage,
      TITLE_SYSTEM_PROMPT,
      provider,
      modelId
    );
    return cleanTitle(raw);
  } catch (err) {
    Logger.log('TITLE', 'Generation failed', { error: errorMessage(err) });
    return '';
  }
}
