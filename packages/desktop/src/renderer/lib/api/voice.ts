/**
 * @file src/renderer/lib/api/voice.ts
 * @description 语音接口 - TTS 配置与模型、音色清单与克隆音色
 */

import type { TtsConfig, TtsModel, VoiceOption } from '@persona/shared';
import { request, requestJson } from './client';

export async function getTtsConfig(): Promise<TtsConfig> {
  const data = await requestJson<{ config: TtsConfig }>('/api/tts/config', {
    fallback: 'Failed to get TTS config',
  });
  return data.config;
}

export async function updateTtsConfig(
  updates: Partial<Pick<TtsConfig, 'apiKey' | 'model' | 'summaryThreshold'>>
): Promise<void> {
  await request('/api/tts/config', {
    method: 'PUT',
    body: updates,
    fallback: 'Failed to update TTS config',
  });
}

export async function getTtsModels(): Promise<TtsModel[]> {
  const data = await requestJson<{ models: TtsModel[] }>('/api/tts/models', {
    fallback: 'Failed to get TTS models',
  });
  return data.models;
}

export async function getVoices(): Promise<VoiceOption[]> {
  const data = await requestJson<{ voices: VoiceOption[] }>('/api/voices', {
    fallback: 'Failed to get voices',
  });
  return data.voices;
}

export async function cloneVoice(
  file: File,
  voiceId: string,
  name: string
): Promise<void> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('voice_id', voiceId);
  formData.append('name', name);
  await request('/api/voices/clone', {
    method: 'POST',
    formData,
    fallback: 'Failed to clone voice',
  });
}

export async function deleteClonedVoice(voiceId: string): Promise<void> {
  await request(`/api/voices/clone/${encodeURIComponent(voiceId)}`, {
    method: 'DELETE',
    fallback: 'Failed to delete cloned voice',
  });
}

/** 重命名克隆音色，只改服务端本地配置不调 MiniMax 接口 */
export async function renameClonedVoice(
  voiceId: string,
  name: string
): Promise<void> {
  await request(`/api/voices/clone/${encodeURIComponent(voiceId)}`, {
    method: 'PUT',
    body: { name },
    fallback: 'Failed to rename cloned voice',
  });
}
