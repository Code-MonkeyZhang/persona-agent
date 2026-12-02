/**
 * @file src/renderer/hooks/useVoicePreview.ts
 * @description 语音试听 hook，封装 TTS 配置检查、按朗读语言取样、合成、播放和状态管理
 */

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLanguageBoost } from '@persona/shared';
import { getTtsConfig } from '../lib/api';
import { synthesize } from '../lib/tts';
import { audioPlayer } from '../lib/audio-player';
import { toast } from '../stores/toastStore';
import { logger } from '../lib/logger';
import { getErrorMessage } from '../lib/utils';
import { pickPreviewSample } from '../lib/voice-preview-samples';

interface PreviewLabels {
  noKey: string;
  failed: string;
}

/**
 * 语音试听 hook，管理试听状态并提供 preview 方法。
 * 每次试听取一个递增令牌，只认最新一次的收尾。被新试听替换的那次在等配置或等合成期间发现自己过期就放弃，不再复位状态也不再播。
 * @param onPreviewingChange - 试听开始与结束时回传正在试听的音色 id，结束时为 null，不传则不回调
 * @returns playingId - 正在试听的音色 ID
 * @returns preview - 试听指定音色
 */
export function useVoicePreview(
  onPreviewingChange?: (voiceId: string | null) => void
) {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const { i18n } = useTranslation();
  const tokenRef = useRef(0);
  /** 回调经 ref 现取，异步收尾时拿到的是调用方最新的一次，不是启动试听那一刻的旧闭包 */
  const onPreviewingChangeRef = useRef(onPreviewingChange);
  useEffect(() => {
    onPreviewingChangeRef.current = onPreviewingChange;
  }, [onPreviewingChange]);

  /**
   * 试听指定音色：检查 API Key → 按朗读语言取样本 → 合成 → 播放，这段音频播完或被替换时重置状态
   * @param voiceId - 试听的音色 ID
   * @param labels - 缺 Key 与试听失败时的提示文案
   * @param voiceLanguage - 朗读语言，缺省时样本随界面语言且不带语言增强
   */
  const preview = async (
    voiceId: string,
    labels: PreviewLabels,
    voiceLanguage?: string
  ) => {
    const token = ++tokenRef.current;
    const isLatest = () => tokenRef.current === token;
    /** 只有真正开播过的那次才在收尾时回调 null，缺 Key 这类没开播的路径不回调 */
    let started = false;
    const start = () => {
      started = true;
      setPlayingId(voiceId);
      onPreviewingChangeRef.current?.(voiceId);
    };
    const stop = () => {
      setPlayingId(null);
      onPreviewingChangeRef.current?.(null);
    };
    try {
      const config = await getTtsConfig();
      // 等配置期间来了新试听就放弃旧的
      if (!isLatest()) return;
      if (!config.apiKey) {
        toast.warning(labels.noKey);
        return;
      }
      const { language, text } = pickPreviewSample(
        voiceLanguage,
        i18n.language
      );
      const languageBoost = getLanguageBoost(voiceLanguage);
      start();
      logger.info('[VoicePreview] start', {
        voiceId,
        voiceLanguage,
        language,
        languageBoost,
      });
      const audio = await synthesize(
        text,
        voiceId,
        config.apiKey,
        config.model,
        languageBoost
      );
      // 等合成期间来了新试听就放弃旧的，不让迟到的音频顶掉新的播放
      if (!isLatest()) return;
      await audioPlayer.play(audio);
      logger.info('[VoicePreview] end', { voiceId });
    } catch (err) {
      const message = getErrorMessage(err, labels.failed);
      logger.error('[VoicePreview] failed:', message);
      toast.error(message);
    } finally {
      // 只清掉自己这次试听的状态，被新的试听替换时留给新试听收尾
      if (started && isLatest()) stop();
    }
  };

  return { playingId, preview };
}
