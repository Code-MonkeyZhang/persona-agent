/**
 * @fileoverview MiniMax 音色克隆接口的封装。
 *
 * 三个函数都在调用时从 store.ts 读 apiKey。
 */

import { loadTtsConfig } from './store.js';

const BASE_URL = 'https://api.minimaxi.com';

function authHeaders(): Record<string, string> {
  const { apiKey } = loadTtsConfig();
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

/**
 * 上传音频文件到 MiniMax 供克隆音色使用。
 * @returns MiniMax 分配的 file_id
 */
export async function uploadAudio(
  fileBuffer: Buffer,
  filename: string
): Promise<number> {
  const { apiKey } = loadTtsConfig();

  const formData = new FormData();
  formData.append('purpose', 'voice_clone');
  formData.append('file', new Blob([fileBuffer]), filename);

  const resp = await fetch(`${BASE_URL}/v1/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: formData,
  });

  const data = (await resp.json()) as {
    base_resp: { status_code: number; status_msg?: string };
    file: { file_id: number };
  };

  if (data.base_resp.status_code !== 0) {
    throw new Error(
      `MiniMax upload failed: ${data.base_resp.status_msg ?? JSON.stringify(data)}`
    );
  }

  return data.file.file_id;
}

/**
 * 用已上传的音频克隆音色。
 * @param fileId - uploadAudio 返回的 file_id
 * @param voiceId - 用户自定义的音色 ID，字母开头，长度 8 到 256
 */
export async function cloneVoice(
  fileId: number,
  voiceId: string
): Promise<void> {
  const resp = await fetch(`${BASE_URL}/v1/voice_clone`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      file_id: fileId,
      voice_id: voiceId,
      model: 'speech-2.8-hd',
    }),
  });

  const data = (await resp.json()) as {
    base_resp: { status_code: number; status_msg?: string };
  };

  if (data.base_resp.status_code !== 0) {
    throw new Error(
      `MiniMax clone failed: ${data.base_resp.status_msg ?? JSON.stringify(data)}`
    );
  }
}

/**
 * 合成一小段文本验证克隆音色，用 speech-2.8-turbo 模型，只看成败，不返回音频。
 */
export async function verifyVoice(voiceId: string): Promise<void> {
  const resp = await fetch(`${BASE_URL}/v1/t2a_v2`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      model: 'speech-2.8-turbo',
      text: '你好',
      stream: false,
      voice_setting: { voice_id: voiceId, speed: 1, vol: 1, pitch: 0 },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: 'mp3',
        channel: 1,
      },
    }),
  });

  const data = (await resp.json()) as {
    base_resp: { status_code: number; status_msg?: string };
  };

  if (data.base_resp.status_code !== 0) {
    throw new Error(
      `Voice verification failed: ${data.base_resp.status_msg ?? JSON.stringify(data)}`
    );
  }
}
