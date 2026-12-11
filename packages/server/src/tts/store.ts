/** @fileoverview TTS 配置 minimax-tts.json 的读写。 */

import * as fs from 'node:fs';
import * as yaml from 'yaml';
import { getTtsConfigPath, getConfigPath } from '../util/paths.js';
import { readJsonFile, writeJsonFile } from '../util/fs-helpers.js';
import type { TtsConfig } from './types.js';
import { TTS_MODELS } from './types.js';

const DEFAULT_TTS_CONFIG: TtsConfig = {
  apiKey: '',
  model: 'speech-2.8-hd',
  clonedVoices: [],
  summaryThreshold: 200,
};

const VALID_MODEL_IDS = new Set(TTS_MODELS.map((m) => m.id));

/**
 * 一次性迁移：从旧版 config.yaml 读取 summaryThreshold。
 * summaryThreshold 原存于 config.yaml 的 tts 段，现已搬到 minimax-tts.json。
 * @returns 旧值；config.yaml 无 tts 段时返回 undefined
 */
function readLegacySummaryThreshold(): number | undefined {
  try {
    const content = fs.readFileSync(getConfigPath(), 'utf-8');
    const parsed = yaml.parse(content) as {
      tts?: { summaryThreshold?: number };
    };
    return parsed.tts?.summaryThreshold;
  } catch {
    return undefined;
  }
}

/**
 * 从 minimax-tts.json 读 TTS 配置，缺失的字段取默认值。
 * 若 json 中无 summaryThreshold，自动从旧版 config.yaml 迁移并持久化。
 */
export function loadTtsConfig(): TtsConfig {
  const configPath = getTtsConfigPath();
  const parsed = readJsonFile<Partial<TtsConfig>>(configPath, {});
  const model = parsed.model ?? DEFAULT_TTS_CONFIG.model;

  let summaryThreshold = parsed.summaryThreshold;
  if (summaryThreshold === undefined) {
    summaryThreshold =
      readLegacySummaryThreshold() ?? DEFAULT_TTS_CONFIG.summaryThreshold;
    saveTtsConfig({
      apiKey: parsed.apiKey ?? DEFAULT_TTS_CONFIG.apiKey,
      model: VALID_MODEL_IDS.has(model) ? model : DEFAULT_TTS_CONFIG.model,
      clonedVoices: parsed.clonedVoices ?? DEFAULT_TTS_CONFIG.clonedVoices,
      summaryThreshold,
    });
  }

  return {
    apiKey: parsed.apiKey ?? DEFAULT_TTS_CONFIG.apiKey,
    model: VALID_MODEL_IDS.has(model) ? model : DEFAULT_TTS_CONFIG.model,
    clonedVoices: parsed.clonedVoices ?? DEFAULT_TTS_CONFIG.clonedVoices,
    summaryThreshold,
  };
}

export function saveTtsConfig(config: TtsConfig): void {
  writeJsonFile(getTtsConfigPath(), config, { trailingNewline: true });
}
