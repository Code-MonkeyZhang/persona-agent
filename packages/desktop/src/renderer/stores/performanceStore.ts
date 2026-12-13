/**
 * @fileoverview 陪伴演出状态库，PerformanceEngine 的 zustand 薄绑定与桌面端的依赖装配
 * 取图走 api 的哈希链路，立绘清单由挂载槽位持有，挂载与刷新时重拉，组件的资源就绪态与引擎的取图共用这一份清单
 * 门控用离屏 Image 的 decode，气泡是渲染层包内资源按名直取，不碰网络
 * 陪伴舞台与引导角色栏各建一个引擎实例，依赖装配在 createPerformanceDeps 里，素材来源由各自的工厂函数现取
 */
import { create } from 'zustand';
import type { BubbleName, ShowPoseParams } from '@persona/shared';
import {
  getBackgroundImageUrl,
  getPoseImageUrl,
  listPoses,
  type AssetSource,
  type PoseAssets,
} from '../lib/api';
import { logger } from '../lib/logger';
import { EFFECT_URLS } from '../assets/effects';
import {
  INITIAL_STATE,
  PerformanceEngine,
  type GeneratingPhase,
  type PerformanceDeps,
  type PerformanceState,
  type PoseLayer,
} from './performanceEngine';
import { useAgentStore } from './agentStore';

/** 当前 Agent 的陪伴资源就绪态，null 表示清单在路上 */
interface CompanionAssets {
  hasPoses: boolean;
  bgUrl: string;
}

interface PerformanceStore extends PerformanceState {
  assets: CompanionAssets | null;
  /** 组件在挂载与 Agent 变化时调用，拉清单落资源就绪态 */
  bindAgent: (agentId: string | null) => void;
  /** 服务端通知素材变更时调用，仅当它是当前挂载的 Agent 才重拉 */
  refresh: (agentId: string) => void;
  /** pose_changed 事件的入口，带门控淡化 */
  perform: (params: ShowPoseParams) => void;
  /** 会话恢复的瞬切，跳过淡化 */
  restore: (pose: string) => void;
  /** 生成相位的入口，思考气泡随之出入场 */
  setPhase: (phase: GeneratingPhase) => void;
  /** 思考气泡开关的入口，引擎不读设置库，由舞台的桥接注入 */
  setThinkingEnabled: (enabled: boolean) => void;
  motionEnded: () => void;
  /** 舞台上的立绘 img 加载失败时由渲染层回调，着色层失败时舞台改显失败文案 */
  faceLost: (layer: PoseLayer) => void;
}

/**
 * 挂载槽位：当前挂载中的 Agent 与它的清单请求。
 * 清单不设永久缓存，挂载与素材变更时重拉，换脸沿用槽位里的请求，挂载期间不再请求清单。
 */
let mounted: { agentId: string; catalog: Promise<PoseAssets> } | null = null;

/** 取指定来源的清单，每次向服务端现拉，只有模板来源在落地页用它，不经槽位 */
export function loadCatalog(source: AssetSource): Promise<PoseAssets> {
  return listPoses(source);
}

/** 按立绘名解析带哈希的图片地址，挂载中的 Agent 走槽位里的清单 */
async function resolvePose(
  source: AssetSource,
  pose: string
): Promise<string | null> {
  try {
    const catalog =
      typeof source === 'string' && mounted?.agentId === source
        ? mounted.catalog
        : loadCatalog(source);
    const hash = (await catalog).poses.find((item) => item.name === pose)?.hash;
    return hash ? getPoseImageUrl(source, pose, hash) : null;
  } catch (error) {
    logger.warn('performance', 'catalog load failed', {
      pose,
      error: String(error),
    });
    return null;
  }
}

/** 离屏 Image 的解码门控，解码完成才返回自然尺寸 */
async function decodeImage(
  url: string
): Promise<{ width: number; height: number }> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return { width: img.naturalWidth, height: img.naturalHeight };
}

/** 预解码一张气泡图，失败不阻断出泡 */
async function preloadBubble(name: BubbleName): Promise<void> {
  const img = new Image();
  img.src = EFFECT_URLS[name];
  await img.decode().catch(() => undefined);
}

/**
 * 装配一份引擎依赖，素材来源由 source 现取，实例生命周期内来源可以变。
 * 陪伴舞台传当前 Agent 的编号，引导角色栏传当前主角的素材来源。
 * 来源为 null 时取不到图，引擎走没有脸的分支。
 */
export function createPerformanceDeps(
  source: () => AssetSource | null
): PerformanceDeps<ReturnType<typeof setTimeout>> {
  return {
    resolvePose: (pose) => {
      const current = source();
      return current ? resolvePose(current, pose) : Promise.resolve(null);
    },
    decodeImage,
    preloadBubble,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle),
    now: Date.now,
    log: {
      info: (message, detail) => logger.info('performance', message, detail),
      warn: (message, detail) => logger.warn('performance', message, detail),
    },
  };
}

/** bindAgent 的次序护栏，Agent 快速连切时过期响应不落状态 */
let bindSeq = 0;

export const usePerformanceStore = create<PerformanceStore>((set, get) => {
  const engine = new PerformanceEngine(
    createPerformanceDeps(
      () => useAgentStore.getState().currentAgent?.id ?? null
    ),
    set
  );

  return {
    ...INITIAL_STATE,
    assets: null,

    bindAgent: (agentId) => {
      const seq = ++bindSeq;
      const previous = mounted?.agentId;
      if (!agentId) {
        mounted = null;
        set({ assets: null });
        return;
      }
      const catalog = listPoses(agentId);
      mounted = { agentId, catalog };
      // 同一 Agent 的重新挂载或刷新保留旧资源态到新清单落地，换 Agent 立即清空
      if (previous !== agentId) set({ assets: null });
      void catalog
        .then(({ poses, backgroundHash }) => {
          if (seq !== bindSeq) return;
          set({
            assets: {
              hasPoses: poses.length > 0,
              bgUrl: backgroundHash
                ? getBackgroundImageUrl(agentId, backgroundHash)
                : '',
            },
          });
          // 同一 Agent 重新落清单时引擎持有的立绘地址可能已过期，按当前立绘瞬切重显
          const { shownPose } = get();
          if (previous === agentId && shownPose) get().restore(shownPose);
        })
        .catch((error: unknown) => {
          if (seq !== bindSeq) return;
          logger.warn('performance', 'catalog load failed, empty state shown', {
            agentId,
            error: String(error),
          });
          set({ assets: { hasPoses: false, bgUrl: '' } });
        });
    },

    refresh: (agentId) => {
      if (mounted?.agentId !== agentId) return;
      get().bindAgent(agentId);
    },

    perform: (params) => engine.perform(params),
    restore: (pose) => engine.restore(pose),
    setPhase: (phase) => engine.setPhase(phase),
    setThinkingEnabled: (enabled) => engine.setThinkingEnabled(enabled),
    motionEnded: () => engine.motionEnded(),
    faceLost: (layer) => engine.faceLost(layer),
  };
});
