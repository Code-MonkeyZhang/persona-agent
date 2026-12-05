/**
 * @file src/renderer/components/companion/CompanionContent.tsx - AI 陪伴展示 pane
 *
 * 作为聊天视图右侧 pane 渲染背景图、空态与舞台挂载点，舞台本体在 PoseStage。
 * 不包含输入框与回复气泡，那些由外层浮层统一承载。
 * 换脸的门控、竞态保护与回退逻辑都在 performanceStore 的引擎里，舞台 img 的加载失败也回调给引擎处置。
 */
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentConfig } from '@persona/shared';
import { usePerformanceStore } from '../../stores/performanceStore';
import { PoseStage } from './PoseStage';

interface CompanionContentProps {
  agent: AgentConfig | null;
}

const NO_DRAG = { WebkitAppRegion: 'no-drag' } as React.CSSProperties;

/**
 * 陪伴内容展示 pane，渲染背景图、舞台挂载点与空态
 * @param props.agent - 当前 Agent，为 null 时直接返回 null
 */
export function CompanionContent({ agent }: CompanionContentProps) {
  const { t } = useTranslation();
  const assets = usePerformanceStore((s) => s.assets);
  const aspect = usePerformanceStore((s) => s.aspect);
  const failed = usePerformanceStore((s) => s.failed);
  const [bgError, setBgError] = useState(false);

  /** 换 Agent 时背景图的出错状态归零，新背景图重新加载 */
  useEffect(() => {
    setBgError(false);
  }, [agent?.id]);

  // 没有角色时什么都不画，但相位桥接要照常工作，引擎不能和会话的生成态脱节，所以只挂一个不画东西的舞台
  if (!agent) return <PoseStage agent={null} />;

  if (assets?.hasPoses === false) {
    return (
      <div
        className="relative h-full w-full overflow-hidden bg-muted select-none"
        style={NO_DRAG}
      >
        <div className="flex h-full items-center justify-center px-8">
          <div className="text-center">
            <p className="text-title-display font-semibold text-muted-foreground leading-relaxed">
              {t('companion.noAppearance')}
            </p>
            <p className="text-content text-muted-foreground mt-3 leading-relaxed">
              {t('companion.uploadPoseHint')}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative h-full w-full overflow-hidden select-none"
      style={NO_DRAG}
    >
      {assets === null || bgError || !assets.bgUrl ? (
        <div className="absolute inset-0 bg-muted" />
      ) : (
        <img
          src={assets.bgUrl}
          alt=""
          className="absolute inset-0 w-full h-full object-cover"
          onError={() => setBgError(true)}
        />
      )}

      {/* 立绘挂载点：高度 85% 宽度随宽高比，自身即立绘包围盒，气泡锚它的左上角。图层与相位推进都在 PoseStage 里 */}
      <PoseStage
        agent={agent}
        className="absolute bottom-0 left-1/2 -translate-x-1/2 z-[1] h-[85%] max-w-full translate-y-[-8%]"
        style={{ aspectRatio: aspect }}
      />

      {failed && (
        <div className="absolute inset-0 flex items-center justify-center">
          <p className="text-content text-muted-foreground">
            {t('companion.poseLoadError')}
          </p>
        </div>
      )}
    </div>
  );
}
