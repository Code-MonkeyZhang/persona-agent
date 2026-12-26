/**
 * @fileoverview 浏览器页的状态镜像与遮盖协调。
 *
 * 主进程每次变化把 BrowserUiState 整份推过来，这里只镜像不计算，动作直接调 window.api.browser。
 * 另管两件只在渲染层成立的事。一是整窗图层与对话框的遮盖来源计数，二是遮盖期间顶替原生视图的定帧。
 * 浏览器页在不在屏幕上随分页与所连的主机变，连着别的主机时本机的浏览器页不显示。
 * TitleBar 的浏览器 chip 与 BrowserPage 都订阅它。
 */
import { useEffect, useLayoutEffect } from 'react';
import { create } from 'zustand';
import type {
  BrowserTabInfo,
  BrowserTravel,
  BrowserUiState,
} from '@shared/browser';
import { logger } from '../lib/logger';
import { remoteNow, remoteOf, useConnectionStore } from './connectionStore';
import { shownPhonePanelPage, useViewStore } from './viewStore';

/**
 * 遮盖走到哪一步。
 * - idle 没有图层要盖
 * - covering 已经报了遮盖，主进程还没回话，原生视图还在原位等它截图
 * - covered 定帧到了并且画了上去，原生视图可以撤走
 */
export type BrowserCover = 'idle' | 'covering' | 'covered';

interface BrowserStore {
  tabs: BrowserTabInfo[];
  activeTabId: string | null;
  agentBusy: boolean;
  agentCurrentTabId: string | null;
  lockedTabId: string | null;
  /** 正要盖住页面区的来源数，每个挂载着的整窗图层与对话框各算一个 */
  occluders: number;
  cover: BrowserCover;
  /** 遮盖期间顶替原生视图的定帧，拍不到与不遮盖时都是 null */
  placeholder: string | null;

  /** 应用主进程推来的整份状态 */
  apply: (state: BrowserUiState) => void;
  /**
   * 挂载时调用一次，先订阅变化与定帧再查一次快照，两头之间的变化不会漏，返回退订函数。
   * 同时订阅 viewStore 与所连的主机，浏览器页在不在屏幕上一变，遮盖就重新判定。
   */
  sync: () => () => void;
  createTab: () => void;
  closeTab: (id: string) => void;
  activateTab: (id: string) => void;
  /** 地址栏提交，是不是网址由主进程判断 */
  navigate: (input: string) => void;
  travel: (id: string, action: BrowserTravel) => void;
  /** 一个图层要盖住页面区 */
  addOccluder: () => void;
  /** 一个图层不盖了 */
  removeOccluder: () => void;
  /** 按来源数与浏览器页在不在屏幕上重新判定遮盖，状态变了就通知主进程 */
  syncCover: () => void;
  /** 主进程对遮盖的回话，遮上时是定帧，恢复时是 null */
  receivePlaceholder: (dataUrl: string | null) => void;
}

/** 浏览器页此刻在不在屏幕上，面板展开且显示的是浏览器页才算，连着别的主机时不算 */
function browserPageOnScreen(): boolean {
  const view = useViewStore.getState();
  return (
    shownPhonePanelPage(view.phonePanelPage, remoteNow()) === 'browser' &&
    !view.phonePanelCollapsed
  );
}

/** 用户正在看的那个标签，一个标签都没有时为 null */
export function activeBrowserTab(
  state: Pick<BrowserStore, 'tabs' | 'activeTabId'>
): BrowserTabInfo | null {
  if (state.activeTabId === null) return null;
  return state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
}

export const useBrowserStore = create<BrowserStore>((set, get) => ({
  tabs: [],
  activeTabId: null,
  agentBusy: false,
  agentCurrentTabId: null,
  lockedTabId: null,
  occluders: 0,
  cover: 'idle',
  placeholder: null,

  apply: (state) => {
    logger.info('[BrowserStore] state applied', {
      tabs: state.tabs.length,
      locked: state.lockedTabId !== null,
    });
    set(state);
  },

  sync: () => {
    const api = window.api?.browser;
    if (!api) return () => undefined;
    // 先订阅再查询，两头之间的变化不会漏
    const offState = api.onChanged(get().apply);
    const offPlaceholder = api.onPlaceholder(get().receivePlaceholder);
    void api.getState().then(get().apply);
    // 浏览器页在不在屏幕上随 viewStore 与所连的主机变，遮盖要跟着重新判定
    const offView = useViewStore.subscribe(get().syncCover);
    const offHost = useConnectionStore.subscribe((state, prev) => {
      const remote = remoteOf(state.snapshot);
      // 连接状态的抖动不改变所连的是哪一台，只有本机与别的主机之间切换才重新判定
      if (remote === remoteOf(prev.snapshot)) return;
      logger.info(
        `[BrowserStore] host switched to ${remote ? 'remote' : 'local'}, browser page ${
          browserPageOnScreen() ? 'on' : 'off'
        } screen`
      );
      get().syncCover();
    });
    return () => {
      offState();
      offPlaceholder();
      offView();
      offHost();
    };
  },

  createTab: () => void window.api?.browser.createTab(),
  closeTab: (id) => void window.api?.browser.closeTab(id),
  activateTab: (id) => void window.api?.browser.activateTab(id),
  navigate: (input) => void window.api?.browser.navigate(input),
  travel: (id, action) => void window.api?.browser.travel(id, action),

  addOccluder: () => {
    set((s) => ({ occluders: s.occluders + 1 }));
    get().syncCover();
  },

  removeOccluder: () => {
    set((s) => ({ occluders: Math.max(0, s.occluders - 1) }));
    get().syncCover();
  },

  syncCover: () => {
    const api = window.api?.browser;
    // 没有主进程可问时不进入等待，否则图层永远等不到回话
    if (!api) return;
    const { occluders, cover } = get();
    const wanted = occluders > 0 && browserPageOnScreen();
    if (!wanted) {
      if (cover === 'idle') return;
      logger.info('[BrowserStore] occlusion ended');
      api.setOccluded(false);
      set({ cover: 'idle', placeholder: null });
      return;
    }
    if (cover !== 'idle') return;
    logger.info('[BrowserStore] occlusion reported, waiting for the still');
    api.setOccluded(true);
    set({ cover: 'covering' });
  },

  receivePlaceholder: (dataUrl) =>
    set((s) => {
      // 回话到时已经不想遮了，这条回话只用来把等待清掉，定帧不收
      if (s.cover === 'idle') return { placeholder: null };
      logger.info('[BrowserStore] placeholder received', {
        captured: dataUrl !== null,
      });
      return { cover: 'covered', placeholder: dataUrl };
    }),
}));

/** 应用挂载时调用一次，把浏览器页接到主进程的状态上 */
export function useBrowserSync(): void {
  useEffect(() => useBrowserStore.getState().sync(), []);
}

/**
 * 挂载期间向 browserStore 报一次遮盖，卸载时解除，整窗图层与对话框共用。
 * 原生页面视图盖在渲染层之上，图层要等主进程用定帧把它换下来才显示得出来。
 * 用 layout effect，图层第一次上屏前遮盖就已经报出去了。
 */
export function useBrowserOcclusion(): void {
  useLayoutEffect(() => {
    useBrowserStore.getState().addOccluder();
    return () => useBrowserStore.getState().removeOccluder();
  }, []);
}
