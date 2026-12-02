/**
 * @file 引导左侧的角色栏：背景图铺满，整张立绘按半身取景，台词气泡浮在栏顶
 * 表情与台词由外壳按页序与验证结果推导后传入，本组件只负责渲染
 * 立绘走演出引擎，与陪伴舞台同一个 PerformanceEngine，这里自建第二个实例并自持状态，不进 zustand
 * 换素材来源走 restore 瞬切，同一来源换表情走 perform 交叉淡化，解码门控与回退 default 都是引擎现成的
 * 整栏可点，点立绘或气泡都切到台本的下一句，键盘的 Enter 与空格等价
 * 身份页试听期间 speaking 为真，栏顶的气泡换成声浪，没有台词
 * 立绘只要在场就一直呼吸，与陪伴舞台同一组 perf-breath 关键帧，跟聊天设置里的呼吸开关走
 * 宽度按容器的三档收放，窗口 1000 以上 360px，760 到 1000 收到 240px，760 以下整栏收起但组件仍挂载
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '../../lib/utils';
import { getBackgroundImageUrl } from '../../lib/api';
import { logger } from '../../lib/logger';
import {
  landingTemplateProfile,
  type LandingCharacter,
} from '../../lib/landing';
import { PoseLayers } from '../companion/PoseLayers';
import {
  INITIAL_STATE,
  PerformanceEngine,
  type PerformanceState,
} from '../../stores/performanceEngine';
import {
  createPerformanceDeps,
  loadCatalog,
} from '../../stores/performanceStore';

interface LandingStageProps {
  character: LandingCharacter;
  /** 立绘表情名，就是素材文件的主干名 */
  pose: string;
  /** 栏顶气泡里的台词，为 null 时不渲染台词气泡 */
  line: string | null;
  /** 身份页正在试听音色，栏顶显示声浪气泡 */
  speaking?: boolean;
  /** 点立绘或气泡时切到台本的下一句 */
  onAdvance?: () => void;
  /** 整栏作为按钮时的无障碍名字 */
  nextLabel?: string;
}

/** 声浪的根数与每根的起始延迟，错开之后才有波动感，声音页音色块里的小声浪也用它 */
export const WAVE_BARS = [0, 0.15, 0.3, 0.45];

/** 素材来源的稳定键，模板对象每次渲染都是新引用，effect 的依赖与引擎的来源比对都用它 */
const sourceKey = (source: LandingCharacter['source']): string =>
  typeof source === 'string' ? source : `template:${source.template}`;

/** 交叉淡化的一层，id 变化时旧层淡出新层淡入，两层叠放不挤占布局 */
function Fade({
  id,
  className,
  children,
}: {
  id: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      <motion.div
        key={id}
        className={className}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.3, ease: 'linear' }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** 栏顶气泡的外壳，尾巴朝下指向角色，内容是台词或声浪 */
function Bubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative rounded-[18px] border border-white/90 bg-white/85 px-4 py-3 shadow-[0_2px_14px_rgba(30,70,130,0.1)] backdrop-blur-xl">
      {children}
      <span className="absolute -bottom-[7px] left-1/2 -ml-[7px] h-[14px] w-[14px] rotate-45 rounded-[2px] border-b border-r border-white/90 bg-white/85" />
    </div>
  );
}

export function LandingStage({
  character,
  pose,
  line,
  speaking = false,
  onAdvance,
  nextLabel,
}: LandingStageProps) {
  const { source, template } = character;
  const { frame } = landingTemplateProfile(template);
  const key = sourceKey(source);
  /** 引擎取图时现取来源，实例生命周期内来源可以从模板换成建好的角色 */
  const sourceRef = useRef(source);
  const [perf, setPerf] = useState<PerformanceState>(INITIAL_STATE);
  const [engine] = useState(
    () =>
      new PerformanceEngine(
        createPerformanceDeps(() => sourceRef.current),
        setPerf
      )
  );
  const lastSourceKeyRef = useRef<string | null>(null);
  const [bgUrl, setBgUrl] = useState('');

  /** 来源变了走瞬切，同一来源只是表情变了走交叉淡化。引擎对同名立绘会保持脸不动，所以换来源必须走 restore */
  useEffect(() => {
    sourceRef.current = source;
    if (lastSourceKeyRef.current !== key) {
      lastSourceKeyRef.current = key;
      engine.restore(pose);
    } else {
      engine.perform({ pose });
    }
  }, [key, source, pose, engine]);

  /** 背景与引擎共用同一份清单缓存，取背景哈希拼地址，失败时留纯色底 */
  useEffect(() => {
    let cancelled = false;
    loadCatalog(source)
      .then(({ backgroundHash }) => {
        if (cancelled) return;
        setBgUrl(
          backgroundHash ? getBackgroundImageUrl(source, backgroundHash) : ''
        );
      })
      .catch((error: unknown) => {
        logger.warn('[Landing] stage background load failed', {
          template,
          error: String(error),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [key, source, template]);

  return (
    <div
      className={cn(
        'relative hidden w-[240px] shrink-0 overflow-hidden border-r border-border bg-[#EAF3FC] [@container(min-width:688px)]:block [@container(min-width:928px)]:w-[360px]',
        onAdvance && 'cursor-pointer select-none'
      )}
      data-testid="landing-stage"
      role={onAdvance ? 'button' : undefined}
      tabIndex={onAdvance ? 0 : undefined}
      aria-label={onAdvance ? nextLabel : undefined}
      onClick={onAdvance}
      onKeyDown={(e) => {
        if (onAdvance && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onAdvance();
        }
      }}
    >
      {bgUrl && (
        <Fade id={bgUrl} className="absolute inset-0">
          <img src={bgUrl} alt="" className="h-full w-full object-cover" />
        </Fade>
      )}
      {/* 取景框按栏高的百分比定高，宽度随引擎发布的宽高比自算，再位移居中，下沿被栏底切掉不裁图。呼吸层与双图层都在 PoseLayers 里，呼吸作用于框内的整张立绘 */}
      <div
        className="pointer-events-none absolute left-1/2 -translate-x-1/2"
        style={{
          top: `${frame.top}%`,
          height: `${frame.height}%`,
          aspectRatio: perf.aspect,
        }}
      >
        {!perf.failed && (
          <PoseLayers
            layers={perf.layers}
            active={perf.active}
            instant={perf.instant}
            onFaceLost={(layer) => engine.faceLost(layer)}
          />
        )}
      </div>
      {/* 试听期间声浪优先于台词，试听结束台词回来；台词变了按文案交叉淡化 */}
      {speaking ? (
        <Fade id="speaking" className="absolute inset-x-4 top-4 z-10">
          <Bubble>
            <div
              className="flex h-5 items-center justify-center gap-[3px]"
              data-testid="landing-wave"
            >
              {WAVE_BARS.map((delay) => (
                <span
                  key={delay}
                  className="h-3 w-1 origin-center rounded-full bg-primary animate-[landing-wave_1s_ease-in-out_infinite]"
                  style={{ animationDelay: `${delay}s` }}
                />
              ))}
            </div>
          </Bubble>
        </Fade>
      ) : (
        line && (
          <Fade id={line} className="absolute inset-x-4 top-4 z-10">
            <Bubble>
              <p className="text-[15px] leading-relaxed text-foreground">
                {line}
              </p>
            </Bubble>
          </Fade>
        )
      )}
    </div>
  );
}
