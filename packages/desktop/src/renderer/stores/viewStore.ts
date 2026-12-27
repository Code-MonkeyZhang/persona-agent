/**
 * @fileoverview 主窗口视图状态管理，控制全局视图切换以及主内容区的内部导航、侧边栏折叠、舞台面板的分页、收起与盖住，并持有 Agent 编辑器的表单草稿
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { INITIAL_AGENT_TEMPLATES } from '@persona/shared';
import type { AgentSeedStatus, InitialAgentTemplate } from '@persona/shared';
import { logger } from '../lib/logger';
import type { LandingMode } from '../lib/landing';
import i18n from '../i18n';
import type { AgentConfig, PoseImage } from '../types/agent';
import { remoteNow, remoteOf, useConnectionStore } from './connectionStore';

/** 会话侧边栏最小宽度，单位为 Group 宽度百分比，下限随窗口宽度等比缩放 */
export const SESSION_SIDEBAR_MIN_PERCENT = 20;

export const SESSION_SIDEBAR_MAX_PX = 340;

const SESSION_SIDEBAR_DEFAULT_PX = 280;

/**
 * 手机预览屏默认宽度，单位为舞台宽度百分比，舞台是会话栏以右的区域。
 * 默认窗口宽度下折合约 399px，与改成舞台百分比之前的默认观感一致。
 */
const PHONE_PANEL_DEFAULT_PERCENT = 47;

/** 全局视图：设置页、商城与聊天页互斥切换 */
type ViewType = 'chat' | 'settings' | 'marketplace';

/** 主内容区的内部导航，在 chat 视图下按 activeNav 切换右侧内容区 */
export type MainNav =
  | 'chat'
  | 'agent-settings'
  | 'memory'
  | 'tasks'
  | 'tools'
  | 'skills';

/** 设置页左侧导航 tab */
export type SettingsTab =
  | 'general'
  | 'chat'
  | 'providers'
  | 'voice'
  | 'mcp'
  | 'skills';

/** 手机预览屏的形态：与聊天并排，或盖住聊天 */
export type PhonePanelMode = 'side' | 'cover';

/** 舞台面板停的那一页。面板沿用 phonePanel 的前缀，页不止小手机一个 */
export type PhonePanelPage = 'phone' | 'browser';

/**
 * 引导打开状态，不进 partialize，跨应用重启保持关闭。
 * mode 为 null 表示没打开。
 * status 是记录文件的内容，本机连接后读一次，远程连接为 null。
 * character 是引导当前的主角，按模板名标识。
 */
interface LandingState {
  mode: LandingMode | null;
  status: AgentSeedStatus | null;
  character: InitialAgentTemplate | null;
}

/**
 * Agent 编辑器的表单草稿，新建与编辑共用一份结构。
 * 保存前它是侧栏头部与离开守卫的唯一数据源，agentStore 的 currentAgent 全程不动。
 * 不进 partialize，重启后为空。
 */
export interface AgentDraft {
  /** 正在编辑的 Agent ID，null 表示新建 */
  agentId: string | null;
  /** 打开时的头像哈希，未选新图时侧栏回落到它 */
  avatarHash: string | undefined;
  name: string;
  description: string;
  /** 新选头像的 base64 预览，侧栏与编辑器共用 */
  avatarPreviewUrl: string | undefined;
  pendingAvatarFile: File | null;
  provider: string;
  modelId: string;
  systemPrompt: string;
  maxSteps: string;
  defaultWorkspacePath: string | undefined;
  voiceId: string;
  voiceLanguage: string;
  poseImages: PoseImage[];
  pendingBgFile: File | null;
  bgPreviewUrl: string | undefined;
  bgDeleted: boolean;
  /** 用户是否改过表单，离开守卫据此决定是否询问，程序化补入初值不改它 */
  dirty: boolean;
  /** 保存请求进行中，离开守卫在此期间一律拒绝 */
  saving: boolean;
}

/**
 * 由打开时的 Agent 拼出草稿初值，null 走新建默认值。
 * 角色没有默认模型时供应商与模型都留空，新建时供应商预选 deepseek。
 * 立绘清单与背景哈希异步到达，这里先置空，编辑器挂载后补入。
 */
function createAgentDraft(agent: AgentConfig | null): AgentDraft {
  return {
    agentId: agent?.id ?? null,
    avatarHash: agent?.avatarHash,
    name: agent?.name ?? '',
    description: agent?.description ?? '',
    avatarPreviewUrl: undefined,
    pendingAvatarFile: null,
    provider: agent?.defaultModel?.provider ?? (agent ? '' : 'deepseek'),
    modelId: agent?.defaultModel?.model ?? '',
    systemPrompt: agent?.systemPrompt ?? '',
    maxSteps: String(agent?.maxSteps ?? 50),
    defaultWorkspacePath: agent?.defaultWorkspacePath,
    voiceId: agent?.voiceId ?? '',
    voiceLanguage: agent?.voiceLanguage ?? 'default',
    poseImages: [],
    pendingBgFile: null,
    bgPreviewUrl: undefined,
    bgDeleted: false,
    dirty: false,
    saving: false,
  };
}

interface ViewStore {
  currentView: ViewType;
  activeNav: MainNav;
  /**
   * 设置页当前 tab，离开设置页再回来时保持在原 tab。
   * 不进 partialize，跨应用重启回落 general。
   */
  settingsTab: SettingsTab;
  sessionSidebarCollapsed: boolean;
  /**
   * 会话侧边栏宽度，单位像素，取值区间见常量 MIN 到 MAX。
   * Panel 声明为 preserve-pixel-size，窗口缩放不改变此值。
   */
  sessionSidebarWidth: number;
  /**
   * 手机预览屏收起态，收起时面板归零宽度但保持挂载，
   * 展开恢复最近一次拖拽比例。
   */
  phonePanelCollapsed: boolean;
  /**
   * 手机预览屏宽度，单位为舞台宽度百分比，舞台是会话栏以右的区域。
   * 取值下限见 PHONE_PANEL_MIN_PX，上限由聊天下限守着。
   * 面板按比例随舞台伸缩，窗口缩放与会话栏收放不改变此值。
   */
  phonePanelSize: number;
  /**
   * 舞台面板停的那一页。
   * 盖住属于面板的形态，不属于显示哪一页，换页时保持。进 partialize，存量数据缺这一项时回落小手机。
   * 界面此刻显示的是哪一页由 shownPhonePanelPage 换算，连着别的主机时两者不同，这里不改写。
   */
  phonePanelPage: PhonePanelPage;
  /**
   * 手机预览屏盖住主内容区的状态。
   * 盖住属于手机预览屏不属于主内容区显示哪一页，盖住时换页仍然盖住，收起时清掉。
   * 不进 partialize，重启后回到并排。
   */
  phonePanelCover: boolean;
  /**
   * 按钮触发的盖住与让位正在进行，舞台内面板的宽度用过渡走完。
   * 拖拽与键盘造成的折叠不走这里。不进 partialize。
   */
  phonePanelCoverTransition: boolean;
  landing: LandingState;
  /** 非空当且仅当 activeNav 为 agent-settings */
  agentDraft: AgentDraft | null;

  setView: (view: ViewType) => void;
  setActiveNav: (nav: MainNav) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  toggleSessionSidebar: () => void;
  /**
   * 幂等写入会话侧边栏收起态。
   * 拖拽分隔条触发库自动收起时由 App 反向同步，TitleBar 图标随之翻转。
   */
  setSessionSidebarCollapsed: (collapsed: boolean) => void;
  setSessionSidebarWidth: (width: number) => void;
  /**
   * 切到舞台面板的某一页，小手机与浏览器两个入口按钮共用。
   * 面板收起时展开并切到该页，已经停在该页时收起，停在别的页时只换页。
   * 停在哪一页按界面此刻显示的那一页算，连着别的主机时显示的是小手机页。
   */
  selectPhonePanelPage: (page: PhonePanelPage) => void;
  /**
   * 幂等写入手机预览屏收起态。
   * 拖拽分隔条触发库自动收起时由布局接线反向同步，TitleBar 图标随之翻转。
   * 收起时顺带退出盖住态，再打开回到并排。
   */
  setPhonePanelCollapsed: (collapsed: boolean) => void;
  setPhonePanelSize: (size: number) => void;
  /**
   * 在并排与盖住之间切换，两者互切时面板宽度用过渡走完。
   * 标题栏按钮与主内容区的入口走这里，只在该面板展开时调用。
   */
  setPhonePanelMode: (mode: PhonePanelMode) => void;
  /**
   * 幂等写入盖住态，不走过渡。
   * 拖拽与键盘把聊天折叠后由布局定稿走这里，手机预览屏收起时不生效。
   */
  setPhonePanelCover: (covered: boolean) => void;
  setPhonePanelCoverTransition: (transitioning: boolean) => void;
  /**
   * 手机预览屏盖着时让主内容区露出来，回到并排并保留手机预览屏。
   * 主内容区的内容被换掉时调用，包括换页、打开编辑器与切换 Agent。
   */
  revealMainContent: () => void;
  openAgentEditor: (agent: AgentConfig | null) => void;
  closeAgentEditor: () => void;
  /** 用户在表单里的改动，写入即标记 dirty */
  patchAgentDraft: (patch: Partial<AgentDraft>) => void;
  /** 不算用户改动的写入，保留 dirty 原值，供异步到达的初值与保存态使用 */
  hydrateAgentDraft: (patch: Partial<AgentDraft>) => void;
  requestLeaveAgentEditor: (next?: () => void) => void;
  setLandingStatus: (status: AgentSeedStatus) => void;
  openLanding: (mode: LandingMode) => void;
  selectLandingCharacter: (template: InitialAgentTemplate) => void;
  closeLanding: () => void;
}

export const useViewStore = create<ViewStore>()(
  persist(
    (set, get) => ({
      currentView: 'chat',
      activeNav: 'chat',
      settingsTab: 'general',
      sessionSidebarCollapsed: false,
      sessionSidebarWidth: SESSION_SIDEBAR_DEFAULT_PX,
      phonePanelCollapsed: true,
      phonePanelSize: PHONE_PANEL_DEFAULT_PERCENT,
      phonePanelPage: 'phone',
      phonePanelCover: false,
      phonePanelCoverTransition: false,
      landing: { mode: null, status: null, character: null },
      agentDraft: null,

      setView: (view) => set({ currentView: view }),
      /**
       * 切换主内容区的导航。
       * - 离开编辑页时顺带清空草稿，草稿与导航由此不允许脱节，侧栏只看草稿一个信号
       * - 手机预览屏盖着时主内容区的任何一页都看不见，换页顺带让它回来
       */
      setActiveNav: (nav) => {
        set((s) => ({
          activeNav: nav,
          agentDraft: nav === 'agent-settings' ? s.agentDraft : null,
        }));
        get().revealMainContent();
      },
      setSettingsTab: (tab) => set({ settingsTab: tab }),
      toggleSessionSidebar: () =>
        set((s) => ({ sessionSidebarCollapsed: !s.sessionSidebarCollapsed })),
      setSessionSidebarCollapsed: (collapsed) =>
        set({ sessionSidebarCollapsed: collapsed }),
      setSessionSidebarWidth: (width) => set({ sessionSidebarWidth: width }),
      selectPhonePanelPage: (page) =>
        set((s) => {
          if (s.phonePanelCollapsed) {
            return { phonePanelCollapsed: false, phonePanelPage: page };
          }
          // 收起时顺带退出盖住态，再打开回到并排
          if (shownPhonePanelPage(s.phonePanelPage, remoteNow()) === page) {
            return { phonePanelCollapsed: true, phonePanelCover: false };
          }
          return { phonePanelPage: page };
        }),
      setPhonePanelCollapsed: (collapsed) =>
        set(
          collapsed
            ? { phonePanelCollapsed: true, phonePanelCover: false }
            : { phonePanelCollapsed: false }
        ),
      setPhonePanelSize: (size) => set({ phonePanelSize: size }),
      setPhonePanelMode: (mode) =>
        set((s) => ({
          phonePanelCover: mode === 'cover',
          // 已经是目标形态时没有布局变化，不过渡
          phonePanelCoverTransition: (mode === 'cover') !== s.phonePanelCover,
        })),
      setPhonePanelCover: (covered) =>
        set((s) => ({
          phonePanelCover: s.phonePanelCollapsed ? false : covered,
        })),
      setPhonePanelCoverTransition: (transitioning) =>
        set({ phonePanelCoverTransition: transitioning }),
      revealMainContent: () => {
        if (!get().phonePanelCover) return;
        logger.info(
          '[ViewStore] phone panel cover released by main content change'
        );
        get().setPhonePanelMode('side');
      },

      /**
       * 打开 Agent 编辑器，仅切换 activeNav。
       * currentView 不变，始终是 'chat'。
       * 收 AgentConfig 而不是 id，初值在此一次拼出，store 不必依赖 agentStore。
       * 手机预览屏盖着时编辑器同样看不见，打开顺带让它回来。
       */
      openAgentEditor: (agent) => {
        logger.info(
          `[AgentEditor] opened: ${agent ? `edit ${agent.id}` : 'create'}`
        );
        set({
          agentDraft: createAgentDraft(agent),
          activeNav: 'agent-settings',
        });
        get().revealMainContent();
      },
      /** 关闭编辑器回到聊天，草稿随 setActiveNav 清空 */
      closeAgentEditor: () => {
        logger.info('[AgentEditor] closed');
        get().setActiveNav('chat');
      },

      patchAgentDraft: (patch) => {
        const draft = get().agentDraft;
        if (!draft) return;
        set({ agentDraft: { ...draft, ...patch, dirty: true } });
      },
      /** 草稿为空时忽略，异步到达的初值可能晚于编辑器关闭 */
      hydrateAgentDraft: (patch) => {
        const draft = get().agentDraft;
        if (!draft) return;
        set({ agentDraft: { ...draft, ...patch } });
      },
      /**
       * 离开编辑器的统一出口。
       * - 无草稿直接执行 next
       * - 保存进行中拒绝离开
       * - 有改动先 window.confirm，用户取消则保留草稿
       * - 放行后先关闭编辑器再执行 next，两次写入由 React 批成一次渲染
       */
      requestLeaveAgentEditor: (next) => {
        const draft = get().agentDraft;
        if (!draft) {
          next?.();
          return;
        }
        if (draft.saving) {
          logger.info('[AgentEditor] leave blocked while saving');
          return;
        }
        if (
          draft.dirty &&
          !window.confirm(i18n.t('agentEditor.discardConfirm'))
        ) {
          logger.info('[AgentEditor] leave cancelled, draft kept');
          return;
        }
        logger.info(
          `[AgentEditor] leave: ${draft.agentId ? `edit ${draft.agentId}` : 'create'}, dirty=${draft.dirty}`
        );
        get().closeAgentEditor();
        next?.();
      },

      /** 写入记录文件的内容，本机连接后由 App 的门控读一次 */
      setLandingStatus: (status) =>
        set({ landing: { ...get().landing, status } }),
      /**
       * 打开引导，主角落在第一个角色。首次打开由 App 的门控触发，重放由设置页入口触发，共用此 action。
       */
      openLanding: (mode) => {
        logger.info(`[Landing] opened: mode=${mode}`);
        set({
          landing: {
            ...get().landing,
            mode,
            character: INITIAL_AGENT_TEMPLATES[0],
          },
        });
      },
      /** 换主角，只在开场页发生 */
      selectLandingCharacter: (template) => {
        logger.info(`[Landing] character selected: ${template}`);
        set({ landing: { ...get().landing, character: template } });
      },
      /**
       * 关闭引导且不发任何请求，mode 与主角清回 null，记录文件内容保留给设置页的说明行。
       */
      closeLanding: () => {
        logger.info('[Landing] closed');
        set({ landing: { ...get().landing, mode: null, character: null } });
      },
    }),
    {
      name: 'view-store',
      version: 3,
      /**
       * 旧版把宽度存成 Group 百分比，百分比依赖当时的窗口尺寸，无法无损换算像素。
       * 版本低于 1 的存量数据直接重置为像素默认值，收起态原样保留。
       * 版本低于 2 的手机屏宽度重置为默认百分比，让调宽后的默认值对存量记忆也生效。
       * 版本低于 3 的手机屏宽度同样重置，旧值是整行的百分比，面板搬进舞台后单位变了。
       */
      migrate: (persisted, version) => {
        const state = persisted as ViewStore;
        let next = state;
        if (version < 1) {
          logger.info(
            `[ViewStore] sidebar width migrated: ${state.sessionSidebarWidth} -> ${SESSION_SIDEBAR_DEFAULT_PX}px`
          );
          next = { ...next, sessionSidebarWidth: SESSION_SIDEBAR_DEFAULT_PX };
        }
        if (version < 2) {
          logger.info(
            `[ViewStore] phone panel size migrated: ${state.phonePanelSize}% -> ${PHONE_PANEL_DEFAULT_PERCENT}%`
          );
          next = { ...next, phonePanelSize: PHONE_PANEL_DEFAULT_PERCENT };
        }
        if (version < 3) {
          logger.info(
            `[ViewStore] phone panel size migrated to stage percent: ${state.phonePanelSize}% -> ${PHONE_PANEL_DEFAULT_PERCENT}%`
          );
          next = { ...next, phonePanelSize: PHONE_PANEL_DEFAULT_PERCENT };
        }
        return next;
      },
      partialize: (s) => ({
        sessionSidebarCollapsed: s.sessionSidebarCollapsed,
        sessionSidebarWidth: s.sessionSidebarWidth,
        phonePanelCollapsed: s.phonePanelCollapsed,
        phonePanelSize: s.phonePanelSize,
        phonePanelPage: s.phonePanelPage,
      }),
    }
  )
);

/**
 * 舞台面板此刻显示哪一页。
 * agent 只能用它所在那台电脑上的浏览器，连着别的主机时本机的浏览器页对当前聊天没有用，一律显示小手机。
 * 只换算不改写，保存的分页原样留着，切回本机时还停在原来的页，本机打开的标签也都在。
 */
export function shownPhonePanelPage(
  page: PhonePanelPage,
  remote: boolean
): PhonePanelPage {
  return remote ? 'phone' : page;
}

/** 舞台面板此刻显示哪一页，组件订阅用 */
export function useShownPhonePanelPage(): PhonePanelPage {
  const page = useViewStore((s) => s.phonePanelPage);
  const remote = useConnectionStore((s) => remoteOf(s.snapshot));
  return shownPhonePanelPage(page, remote);
}
