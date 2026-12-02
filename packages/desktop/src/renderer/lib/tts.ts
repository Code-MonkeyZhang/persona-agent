/**
 * @file lib/tts.ts
 * @description MiniMax TTS API 封装，通过 Electron proxyFetch 调用语音合成接口
 * 网络没应答与密钥无效是两类失败，前者抛 TtsNetworkError，后者抛普通 Error，引导按这个区分红字与表情
 */

import { logger } from './logger';
import { getErrorMessage } from './utils';
import i18n from '../i18n';

const TTS_API_URL = 'https://api.minimaxi.com/v1/t2a_v2';
const DEFAULT_MODEL = 'speech-2.8-hd';

/** MiniMax 官方文档地址，设置页语音面板与引导声音页共用 */
export const MINIMAX_DOCS_URL =
  'https://platform.minimaxi.com/docs/guides/quickstart';

/** 验证 Key 用的合成参数：短文本加预设音色，合成结果丢弃 */
const VERIFY_TEXT = '测试语音功能连接';
const VERIFY_VOICE = 'male-qn-qingse';

/**
 * 网络原因的失败：主进程代理没发出去，或 MiniMax 回 429 与 5xx。
 * 这类失败用户看不出原因，调用方据此只走表单红字，不换表情不说台词。
 */
export class TtsNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TtsNetworkError';
  }
}

/** 判断一个错误是不是网络原因，用 instanceof 判定，不依赖带界面语言的文案 */
export function isTtsNetworkError(err: unknown): boolean {
  return err instanceof TtsNetworkError;
}

/**
 * 将 MiniMax 返回的 hex 编码音频解码为 ArrayBuffer
 * @param hex - hex 编码的音频字符串
 * @returns 解码后的音频 ArrayBuffer
 */
function hexToArrayBuffer(hex: string): ArrayBuffer {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes.buffer;
}

/**
 * 调用 MiniMax TTS 将文本合成为音频的主要函数
 * @param text - 要合成的文本
 * @param voiceId - 音色 ID
 * @param apiKey - MiniMax API Key
 * @param model - TTS 模型 ID，默认 speech-2.8-hd
 * @param languageBoost - 语言增强参数
 * @returns MP3 格式的音频 ArrayBuffer
 */
export async function synthesize(
  text: string,
  voiceId: string,
  apiKey: string,
  model: string = DEFAULT_MODEL,
  languageBoost?: string
): Promise<ArrayBuffer> {
  // 构造请求体：使用指定模型，非流式一次性返回完整音频
  const body = JSON.stringify({
    model,
    text,
    stream: false,
    voice_setting: {
      voice_id: voiceId,
      speed: 1,
      vol: 1,
      pitch: 0,
    },
    audio_setting: {
      sample_rate: 32000,
      format: 'mp3',
    },
    ...(languageBoost ? { language_boost: languageBoost } : {}),
  });

  logger.info('[TTS] Request:', JSON.stringify(JSON.parse(body), null, 2));

  // 通过 Electron 主进程代理发起请求，避免浏览器 CORS 限制
  let resp: {
    ok: boolean;
    status: number;
    headers: Record<string, string>;
    body: ArrayBuffer;
  };
  try {
    resp = await window.api!.proxyFetch(TTS_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body,
    });
  } catch (err) {
    logger.error('[TTS] proxyFetch network error:', getErrorMessage(err));
    throw new TtsNetworkError(
      `${i18n.t('tts.networkError')}: ${getErrorMessage(err)}`
    );
  }

  // 将响应体从 ArrayBuffer 解码为 JSON 文本
  const jsonText = new TextDecoder().decode(resp.body);
  logger.info(
    '[TTS] Response status:',
    resp.status,
    'body length:',
    jsonText.length
  );

  // 网络层 HTTP 错误处理，429 与 5xx 是服务端没应答，其余是密钥或请求本身的问题
  if (!resp.ok) {
    logger.error(
      '[TTS] API HTTP error, status:',
      resp.status,
      'body:',
      jsonText.substring(0, 500)
    );
    const message = `TTS API request failed: ${resp.status} - ${jsonText.substring(0, 200)}`;
    if (resp.status === 429 || resp.status >= 500) {
      throw new TtsNetworkError(message);
    }
    throw new Error(message);
  }

  // 解析 JSON，MiniMax 同步接口返回 { base_resp, data: { audio } } 结构
  let data: {
    base_resp: { status_code: number; status_msg: string };
    data: { audio: string };
  };
  try {
    data = JSON.parse(jsonText);
  } catch {
    logger.error(
      '[TTS] JSON parse failed, raw body:',
      jsonText.substring(0, 500)
    );
    throw new Error(i18n.t('tts.invalidJson'));
  }

  // 业务层错误：status_code 非 0 表示合成失败
  if (data.base_resp.status_code !== 0) {
    logger.error(
      '[TTS] API business error:',
      data.base_resp.status_msg,
      '(code:',
      data.base_resp.status_code,
      ')'
    );
    throw new Error(
      `TTS API error: ${data.base_resp.status_msg} (code: ${data.base_resp.status_code})`
    );
  }

  // MiniMax 返回的音频为 hex 编码字符串，解码为 ArrayBuffer 返回
  return hexToArrayBuffer(data.data.audio);
}

/**
 * 用给定 Key 试合成一段测试音频，验证 Key 可用性，不落盘任何配置。
 * @param apiKey - 待验证的 MiniMax API Key
 * @param model - 可选的 TTS 模型 ID，缺省用默认模型
 */
export async function verifyTtsApiKey(
  apiKey: string,
  model?: string
): Promise<void> {
  await synthesize(VERIFY_TEXT, VERIFY_VOICE, apiKey, model ?? DEFAULT_MODEL);
}
