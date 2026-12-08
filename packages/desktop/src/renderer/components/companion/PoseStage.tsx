/**
 * @file src/renderer/components/companion/PoseStage.tsx - 立绘舞台，陪伴界面与小窗共用
 *
 * 渲染三层。外层身体动作，中层呼吸包着内层双图层换脸，两层都在 PoseLayers 里，最外面是独立的气泡层。
 * 气泡层不挂在动作层里，立绘跳的时候气泡不动。
 * 换脸的门控、竞态保护与回退逻辑都在 performanceStore 的引擎里，本组件只按 state 渲染，舞台 img 的加载失败也回调给引擎处置。
 * 气泡层的思考气泡由生成相位驱动，本组件订阅当前会话的实时状态与思考气泡开关推进引擎，是相位进入引擎的唯一桥接。
 * 挂载点始终渲染，图层按 showStage 条件渲染。首张脸落地之前相位就要推进到引擎，所以挂载点不能按 showStage 条件渲染。
 */
import { useLayoutEffect, useEffect, useRef } from 'react';
import { MOTION_NAMES, type AgentConfig } from '@persona/shared';
import { cn } from '../../lib/utils';
import { EFFECT_URLS } from '../../assets/effects';
import { usePerformanceStore } from '../../stores/performanceStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useChatStore } from '../../stores/chatStore';
import { deriveLivePhase } from '../chat/LiveStripModel';
import { PoseLayers } from './PoseLayers';

/** 动作层的类名清单，重播前整体摘掉 */
const MOTION_CLASSES = MOTION_NAMES.map((name) => `perf-run-${name}`);

interface PoseStageProps {
  /** 当前 Agent，为 null 时返回 null。拉清单和情绪气泡的偏移都用它 */
  agent: AgentConfig | null;
  /** 挂载点的定位，陪伴界面给底部居中那一组，小窗给 absolute */
  className?: string;
  /** 挂载点的尺寸与宽高比，两边都靠它定宽 */
  style?: React.CSSProperties;
  /** 呼吸开关。不传时 PoseLayers 自己读聊天设置，小窗传自己的那一项 */
  breathEnabled?: boolean;
}

export function PoseStage({
  agent,
  className,
  style,
  breathEnabled,
}: PoseStageProps) {
  const layers = usePerformanceStore((s) => s.layers);
  const active = usePerformanceStore((s) => s.active);
  const instant = usePerformanceStore((s) => s.instant);
  const failed = usePerformanceStore((s) => s.failed);
  const shownPose = usePerformanceStore((s) => s.shownPose);
  const motion = usePerformanceStore((s) => s.motion);
  const bubble = usePerformanceStore((s) => s.bubble);
  const bindAgent = usePerformanceStore((s) => s.bindAgent);
  const motionEnded = usePerformanceStore((s) => s.motionEnded);
  const faceLost = usePerformanceStore((s) => s.faceLost);
  const setPhase = usePerformanceStore((s) => s.setPhase);
  const setThinkingEnabled = usePerformanceStore((s) => s.setThinkingEnabled);
  const thinkingEnabled = useSettingsStore((s) => s.thinkingBubbleEnabled);
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const liveRun = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.liveRun ?? null)
      : null
  );
  const motionRef = useRef<HTMLDivElement>(null);

  /** 挂载或换 Agent 时拉清单，assets 决定外面显示资源态还是空态 */
  useEffect(() => {
    bindAgent(agent?.id ?? null);
  }, [agent?.id, bindAgent]);

  /** 相位推进引擎，思考气泡随之出入场，用 layout effect 是切会话时它要赶在绘制前与瞬切对齐 */
  useLayoutEffect(() => {
    setPhase(deriveLivePhase(liveRun));
  }, [liveRun, setPhase]);

  /** 思考气泡开关注入引擎，运行中拨动立即生效 */
  useLayoutEffect(() => {
    setThinkingEnabled(thinkingEnabled);
  }, [thinkingEnabled, setThinkingEnabled]);

  /** 舞台卸载时相位归空闲，思考气泡随之收起，清理函数只在卸载时运行，不随相位变化触发 */
  useLayoutEffect(() => () => setPhase('idle'), [setPhase]);

  /** 动作重播：清类强制 reflow 再上类，同一动作连点从头播，归位时清干净命令式类 */
  useEffect(() => {
    const el = motionRef.current;
    if (!el) return;
    el.classList.remove(...MOTION_CLASSES);
    if (!motion.name) return;
    void el.offsetWidth;
    el.classList.add(`perf-run-${motion.name}`);
  }, [motion.key, motion.name]);

  if (!agent) return null;

  /** 舞台只在有过落图后挂载，首张脸必然落在 b 层，判断只问有没有脸，不问脸在哪一层 */
  const showStage = !failed && shownPose !== '';

  return (
    <div className={cn('relative', className)} style={style}>
      {showStage && (
        <>
          {/* 外层身体动作，one-shot 播完归位 */}
          <div
            ref={motionRef}
            className="perf-motion absolute inset-0"
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget) motionEnded();
            }}
          >
            {/* 中层呼吸包着内层换脸，两层都在 PoseLayers 里 */}
            <PoseLayers
              layers={layers}
              active={active}
              instant={instant}
              onFaceLost={faceLost}
              breathEnabled={breathEnabled}
            />
          </div>
          {/* 气泡独立一层，不挂动作层里，立绘跳的时候气泡不动，偏移是挂载点宽高的百分比 */}
          {bubble.name && (
            <div
              className={cn('perf-bubble', bubble.shown && 'perf-bubble-show')}
              style={{
                left: `${agent.bubbleOffsetX ?? 0}%`,
                top: `${agent.bubbleOffsetY ?? 0}%`,
              }}
            >
              {/* 地址拼上 key 让每次出泡是一份新的地址，同一地址的动态图重挂后停在上一轮末帧不再播 */}
              <img
                key={bubble.key}
                src={`${EFFECT_URLS[bubble.name]}?k=${bubble.key}`}
                alt=""
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
