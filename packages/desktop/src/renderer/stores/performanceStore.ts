/**
 * @fileoverview 陪伴演出状态库，PerformanceEngine 的 zustand 薄绑定与桌面端的依赖装配
 * 取图走 api 的哈希链路，立绘清单按素材来源缓存，组件的资源就绪态与引擎的取图共用这一份清单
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
  /** 组件在 Agent 变化时调用，拉清单落资源就绪态 */
  bindAgent: (agentId: string | null) => void;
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

/** 立绘清单按素材来源缓存，值是在途或已完成的请求，同一来源只走一次网络 */
const catalogs = new Map<string, Promise<PoseAssets>>();

/** 清单缓存键，模板来源加前缀，与角色编号不会撞键 */
const catalogKey = (source: AssetSource): string =>
  typeof source === 'string' ? source : `template:${source.template}`;

/** 取指定来源的清单，fresh 为真时丢掉缓存重拉，用于清单之后新增的立绘 */
export function loadCatalog(
  source: AssetSource,
  fresh = false
): Promise<PoseAssets> {
  const key = catalogKey(source);
  if (fresh) catalogs.delete(key);
  let request = catalogs.get(key);
  if (!request) {
    request = listPoses(source).catch((error: unknown) => {
      catalogs.delete(key);
      throw error;
    });
    catalogs.set(key, request);
  }
  return request;
}

/** 按立绘名解析带哈希的图片地址，清单里没有这个名字时重拉一次清单再试 */
async function resolvePose(
  source: AssetSource,
  pose: string
): Promise<string | null> {
  const poseUrl = ({ poses }: PoseAssets): string | null => {
    const hash = poses.find((item) => item.name === pose)?.hash;
    return hash ? getPoseImageUrl(source, pose, hash) : null;
  };
  try {
    const url = poseUrl(await loadCatalog(source));
    if (url) return url;
    logger.info('performance', 'pose hash missing, refetch catalog', { pose });
    return poseUrl(await loadCatalog(source, true));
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

export const usePerformanceStore = create<PerformanceStore>((set) => {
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
      set({ assets: null });
      if (!agentId) return;
      void loadCatalog(agentId)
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

    perform: (params) => engine.perform(params),
    restore: (pose) => engine.restore(pose),
    setPhase: (phase) => engine.setPhase(phase),
    setThinkingEnabled: (enabled) => engine.setThinkingEnabled(enabled),
    motionEnded: () => engine.motionEnded(),
    faceLost: (layer) => engine.faceLost(layer),
  };
});
