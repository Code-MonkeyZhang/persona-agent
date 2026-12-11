/**
 * @fileoverview 音色管理，列出全部音色与克隆。
 * 编排 minimax-api.ts 和 store.ts，让路由处理函数保持轻量。
 */

import { loadTtsConfig, saveTtsConfig } from './store.js';
import { uploadAudio, cloneVoice, verifyVoice } from './minimax-api.js';
import { PRESET_VOICES } from './types.js';
import type { VoiceOption, ClonedVoice } from './types.js';

/** 返回预设与克隆的音色，克隆的排在前面。 */
export function getAllVoices(): VoiceOption[] {
  const { clonedVoices } = loadTtsConfig();

  const cloned: VoiceOption[] = clonedVoices.map((v: ClonedVoice) => ({
    id: v.voice_id,
    name: v.name,
    gender: 'neutral',
    group: 'cloned',
  }));

  return [...cloned, ...PRESET_VOICES];
}

/**
 * 一步到位的音色克隆，依次上传、克隆、校验、落盘。
 * 全部 MiniMax 调用成功后才写配置。
 */
export async function addClonedVoice(
  fileBuffer: Buffer,
  filename: string,
  voiceId: string,
  name: string
): Promise<void> {
  const fileId = await uploadAudio(fileBuffer, filename);
  await cloneVoice(fileId, voiceId);
  await verifyVoice(voiceId);

  const config = loadTtsConfig();
  config.clonedVoices.push({ voice_id: voiceId, name });
  saveTtsConfig(config);
}

/**
 * 只从本地配置里移除一个克隆音色。
 * 不调用 MiniMax 的删除接口，避免每次克隆 ¥9.9 的费用。
 */
export async function removeClonedVoice(voiceId: string): Promise<void> {
  const config = loadTtsConfig();
  config.clonedVoices = config.clonedVoices.filter(
    (v) => v.voice_id !== voiceId
  );
  saveTtsConfig(config);
}

/**
 * 只在本地配置里给克隆音色改名。
 * 不调用任何 MiniMax 接口，克隆音色的名字只是本地元数据。
 * @returns 音色存在且改名成功时返回 true
 */
export function renameClonedVoice(voiceId: string, name: string): boolean {
  const config = loadTtsConfig();
  const voice = config.clonedVoices.find((v) => v.voice_id === voiceId);
  if (!voice) return false;
  voice.name = name;
  saveTtsConfig(config);
  return true;
}
