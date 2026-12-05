/**
 * @file mini/MiniStage.tsx
 * @description 小窗的立绘段。按截法算出立绘的盒子，把陪伴界面的舞台摆进去，呼吸开关传小窗自己的
 */

import { useTranslation } from 'react-i18next';
import { useAgentStore } from '../stores/agentStore';
import { usePerformanceStore } from '../stores/performanceStore';
import { useSettingsStore } from '../stores/settingsStore';
import { PoseStage } from '../components/companion/PoseStage';
import { spriteBox } from '../lib/spriteCrop';
import { BAND, SPRITE_VIEWPORT } from './geometry';

interface MiniStageProps {
  /** 按下立绘段时的处理器，拖窗和点击的分流在 useWindowDrag 里 */
  onPointerDown: (e: React.PointerEvent) => void;
}

export function MiniStage({ onPointerDown }: MiniStageProps) {
  const { t } = useTranslation();
  const agent = useAgentStore((s) => s.currentAgent);
  const aspect = usePerformanceStore((s) => s.aspect);
  const assets = usePerformanceStore((s) => s.assets);
  const failed = usePerformanceStore((s) => s.failed);
  const crop = useSettingsStore((s) => s.miniSpriteCrop);
  const breathEnabled = useSettingsStore((s) => s.miniBreathEnabled);
  // 首图解码完成前没有宽高比，盒子是全 0，这时不挂舞台，免得闪一个错位的框
  const box = spriteBox(crop, aspect, SPRITE_VIEWPORT);

  return (
    <div
      className="absolute inset-x-0 overflow-hidden"
      style={{ top: BAND.spriteTop, height: BAND.spriteH }}
      onPointerDown={onPointerDown}
    >
      {box.width > 0 && (
        <PoseStage
          agent={agent}
          className="absolute"
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
          breathEnabled={breathEnabled}
        />
      )}
      {assets?.hasPoses === false && (
        <p className="absolute inset-0 flex items-center justify-center text-caption text-white/70">
          {t('companion.noAppearance')}
        </p>
      )}
      {failed && (
        <p className="absolute inset-0 flex items-center justify-center text-caption text-white/70">
          {t('companion.poseLoadError')}
        </p>
      )}
    </div>
  );
}
