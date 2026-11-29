/**
 * @file App.tsx
 * @description Electron前端渲染进程根组件
 *
 * 布局自上而下：TitleBar + 下方横向布局。
 * currentView 决定顶层视图。
 * 主布局内部由 viewStore.activeNav 驱动 MainContent 区域切换：
 * - 'chat'             → 对话区
 * - 'agent-settings'   → Agent 编辑页面
 * - 'tools'            → MCP 工具分配视图
 * - 'skills'           → Skill 分配视图
 *
 * currentView 的非 chat 值以覆盖层盖住右侧内容区，基座三栏常驻不卸载：
 * - 'settings'    → 设置页
 * - 'marketplace' → 商城浏览页（罗盘进入，唯一安装入口）
 * 覆盖层由 overlayViews 注册表驱动，基座被盖住时写入 inert 阻断焦点与读屏。
 *
 * Session 栏折叠状态由 viewStore.sessionSidebarCollapsed 管理，
 * 折叠开关位于 TitleBar，不再需要独立的悬浮按钮。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { motion } from 'framer-motion';
import { TitleBar } from './components/shell/TitleBar';
import { Header } from './components/shell/Header';
import { LiveStrip } from './components/chat/LiveStrip';
import {
  MessageList,
  type MessageListRef,
} from './components/chat/MessageList';
import { InputBox } from './components/chat/InputBox';
import { AgentSidebar } from './components/shell/AgentSidebar';
import { UpdateNotice } from './components/shell/UpdateNotice';
import { SessionSidebar } from './components/shell/SessionSidebar';
import { SettingsPage } from './components/settings/SettingsPage';
import { AgentEditor } from './components/agent-editor/AgentEditor';
import { AgentToolsView } from './components/tools/AgentToolsView';
import { SkillsView } from './components/skills/SkillsView';
import { MemoryPage } from './components/memory/MemoryPage';
import { MarketplaceView } from './components/marketplace/MarketplaceView';
import { CompanionContent } from './components/companion/CompanionContent';
import { CompanionReplyBubble } from './components/companion/CompanionReplyBubble';
import { PhonePanel } from './components/phone/PhonePanel';
import { LandingWizard } from './components/landing/LandingWizard';
import {
  Group,
  Panel,
  ResizeSeparator,
  usePanelRef,
  type PanelSize,
} from './components/common/resizable';
import { ToastContainer } from './components/Toast';
import { WebSocketProvider } from './components/WebSocketProvider';
import { useChatStore } from './stores/chatStore';
import { useChatDrop } from './hooks/useChatDrop';
import { DropOverlay } from './components/chat/DropOverlay';
import type { InputBoxRef } from './components/chat/InputBox';
import type { UIAttachment } from './types/chat';
import { useSessionStore } from './stores/sessionStore';
import { useAgentStore } from './stores/agentStore';
import { useProviderStore } from './stores/providerStore';
import { useCompanionStore } from './stores/companionStore';
import { usePerformanceStore } from './stores/performanceStore';
import { useSettingsStore } from './stores/settingsStore';
import {
  PHONE_PANEL_MAX_PERCENT,
  PHONE_PANEL_MIN_PX,
  SESSION_SIDEBAR_MAX_PX,
  SESSION_SIDEBAR_MIN_PERCENT,
  useViewStore,
} from './stores/viewStore';
import { useTunnelStore } from './stores/tunnelStore';
import { useConnectionStore } from './stores/connectionStore';
import { logger } from './lib/logger';
import { cn } from './lib/utils';
import { getSeedStatus, markSeedOnboarded } from './lib/api';
import { shouldAutoShowWizard } from './lib/landing';
import type { ModelConfig } from '@persona/shared';

/**
 * 面板收合展开过渡的收尾延时，毫秒。
 * 比 animations.css 里 220ms 的 flex-grow 过渡略长，动画结束后再摘除过渡类。
 */
const PANEL_COLLAPSE_TRANSITION_MS = 280;

/**
 * 覆盖层视图注册表：currentView 非 chat 值与整页组件的映射。
 * 新增顶层视图只需在此登记一行，基座三栏不受影响。
 */
const overlayViews = {
  settings: SettingsPage,
  marketplace: MarketplaceView,
} as const;

/**
 * 视图覆盖层：非 chat 视图在内容区之上的宿主。
 * 绝对定位盖满内容区，不透明背景隔离底层视觉，挂载时接管焦点。
 */
function ViewLayer({ children }: { children: React.ReactNode }) {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    layerRef.current?.focus();
  }, []);

  return (
    <div
      ref={layerRef}
      tabIndex={-1}
      data-view-layer
      className="absolute inset-0 z-30 bg-background outline-none"
    >
      {children}
    </div>
  );
}

/**
 * 主聊天界面组件，整合所有子组件并管理核心交互逻辑
 */
function AppContent() {
  const companionVisible = useCompanionStore((s) => s.visible);
  const currentView = useViewStore((s) => s.currentView);
  const editingAgentId = useViewStore((s) => s.editingAgentId);
  const activeNav = useViewStore((s) => s.activeNav);
  const phonePanelCollapsed = useViewStore((s) => s.phonePanelCollapsed);
  const phonePanelSize = useViewStore((s) => s.phonePanelSize);
  const setPhonePanelSize = useViewStore((s) => s.setPhonePanelSize);
  const setPhonePanelCollapsed = useViewStore((s) => s.setPhonePanelCollapsed);
  const sessionSidebarCollapsed = useViewStore(
    (s) => s.sessionSidebarCollapsed
  );
  const sessionSidebarWidth = useViewStore((s) => s.sessionSidebarWidth);
  const setSessionSidebarWidth = useViewStore((s) => s.setSessionSidebarWidth);
  const setSessionSidebarCollapsed = useViewStore(
    (s) => s.setSessionSidebarCollapsed
  );

  /** 面板最新尺寸的缓存，onResize 持续更新，供用户拖拽结束时读取像素值 */
  const sessionPanelSizeRef = useRef<PanelSize | null>(null);

  /**
   * Panel 尺寸变化回调，挂载、拖拽、窗口缩放与收合动画期间都会触发。
   * 只写 ref 不落盘，真正的持久化时机由 handleLayoutChanged 把关。
   */
  const handleSessionPanelResize = useCallback((size: PanelSize) => {
    sessionPanelSizeRef.current = size;
  }, []);

  /**
   * 拖拽分隔条时同步面板状态到 viewStore，由 zustand persist 持久化。
   * 仅在用户实际操作后写入，避免初次挂载时把 Group 的 defaultLayout 又写回 store。
   * `LayoutChangedMeta.isUserInteraction === true` 时表示分隔条拖拽与键盘调整；
   * 初挂载、约束重算、defaultSize 应用、程序化收合展开都视为 false，不回写。
   * 会话侧栏宽度单位是像素，Group 回调只报百分比，像素值取 onResize 缓存的 inPixels。
   * 手机屏是百分比面板，回调值四舍五入后直接落库。
   * 拖到极限触发库自动收起时宽度归零，此时只同步收起态，零值不落盘。
   * 已收起面板的百分比值恒为零，收起分支靠闭包里的当前态挡掉重复写入与日志。
   */
  const handleLayoutChanged = useCallback(
    (
      layout: { [key: string]: number },
      meta: { isUserInteraction: boolean }
    ) => {
      if (!meta.isUserInteraction) return;

      const sessionNext = layout['session-sidebar'];
      if (typeof sessionNext === 'number') {
        if (sessionNext <= 0.5) {
          setSessionSidebarCollapsed(true);
        } else {
          const px = sessionPanelSizeRef.current?.inPixels;
          if (typeof px === 'number') {
            const rounded = Math.round(px);
            if (rounded !== sessionSidebarWidth) {
              setSessionSidebarWidth(rounded);
              logger.info(`[App] session sidebar width saved: ${rounded}px`);
            }
          }
        }
      }

      const phoneNext = layout['phone-panel'];
      if (typeof phoneNext !== 'number') return;
      if (phoneNext <= 0.5) {
        if (!phonePanelCollapsed) {
          setPhonePanelCollapsed(true);
          logger.info('[App] phone panel collapsed by drag');
        }
        return;
      }
      const percent = Math.round(phoneNext);
      if (percent !== phonePanelSize) {
        setPhonePanelSize(percent);
        logger.info(`[App] phone panel size saved: ${percent}%`);
      }
    },
    [
      sessionSidebarWidth,
      setSessionSidebarWidth,
      setSessionSidebarCollapsed,
      phonePanelCollapsed,
      phonePanelSize,
      setPhonePanelSize,
      setPhonePanelCollapsed,
    ]
  );

  const sessionPanelRef = usePanelRef();
  const phonePanelRef = usePanelRef();
  const [panelsAnimating, setPanelsAnimating] = useState(false);
  const panelAnimationTimerRef = useRef<number | undefined>(undefined);
  const sessionPanelMountedRef = useRef(false);
  const phonePanelMountedRef = useRef(false);

  /**
   * 面板走库的 collapsible 通道，会话侧栏与手机预览屏共用：
   * Panel 常驻挂载，收起靠 collapse() 归零，展开靠 expand() 恢复最近一次拖拽尺寸。
   * 程序化收合展开期间给 Group 挂过渡类，flex-grow 由 CSS 缓动补间；
   * 手动拖拽不经过这里，保持零延迟跟手。
   * 首次挂载按持久化状态直接就位，不播动画。
   */
  const syncPanelCollapsed = useCallback(
    (
      panelRef: ReturnType<typeof usePanelRef>,
      mountedRef: { current: boolean },
      collapsed: boolean
    ) => {
      const panel = panelRef.current;
      if (!panel) return;
      if (!mountedRef.current) {
        mountedRef.current = true;
        if (collapsed) panel.collapse();
        return;
      }
      if (collapsed === panel.isCollapsed()) return;
      setPanelsAnimating(true);
      if (collapsed) {
        panel.collapse();
      } else {
        panel.expand();
      }
      window.clearTimeout(panelAnimationTimerRef.current);
      panelAnimationTimerRef.current = window.setTimeout(
        () => setPanelsAnimating(false),
        PANEL_COLLAPSE_TRANSITION_MS
      );
    },
    []
  );

  useLayoutEffect(() => {
    syncPanelCollapsed(
      sessionPanelRef,
      sessionPanelMountedRef,
      sessionSidebarCollapsed
    );
    return () => window.clearTimeout(panelAnimationTimerRef.current);
  }, [sessionSidebarCollapsed, sessionPanelRef, syncPanelCollapsed]);

  useLayoutEffect(() => {
    syncPanelCollapsed(
      phonePanelRef,
      phonePanelMountedRef,
      phonePanelCollapsed
    );
    return () => window.clearTimeout(panelAnimationTimerRef.current);
  }, [phonePanelCollapsed, phonePanelRef, syncPanelCollapsed]);

  const OverlayView =
    currentView === 'chat' ? undefined : overlayViews[currentView];
  const baseHostRef = useRef<HTMLDivElement>(null);

  /**
   * 视图覆盖期间给基座宿主写 inert，阻断键盘焦点与读屏进入被盖住的三栏。
   * React 18 不支持布尔 inert 属性，经 ref 直接写 DOM 属性。
   */
  useEffect(() => {
    const covered = currentView !== 'chat';
    if (baseHostRef.current) {
      baseHostRef.current.inert = covered;
    }
    logger.info(`[App] view layer: ${currentView}, base covered: ${covered}`);
  }, [currentView]);

  const messageListRef = useRef<MessageListRef>(null);
  const floatingRef = useRef<HTMLDivElement>(null);
  const inputBoxRef = useRef<InputBoxRef>(null);
  const [floatingHeight, setFloatingHeight] = useState(0);

  /**
   * 草稿暂存：新对话（懒创建、尚无会话）期间用户已选的模型/工作目录。
   * 选择先暂存于此，待首条消息触发会话创建后转正写入并清空。
   */
  const [pendingModel, setPendingModel] = useState<ModelConfig | null>(null);
  const [pendingWorkspace, setPendingWorkspace] = useState<
    string | undefined
  >();

  /** 清空草稿暂存，调用时机：新建聊天、切换 Agent、转正写入后 */
  const clearPendingDraft = useCallback(() => {
    setPendingModel(null);
    setPendingWorkspace(undefined);
  }, []);

  /**
   * 测量浮层 InputBox 区域的实际高度，同步给 MessageList 作为 bottomPadding，
   * 避免消息列表底部被常驻浮层永久遮挡。
   * 通过 ResizeObserver 监听 textarea 撑高与回复气泡挂载/卸载带来的高度变化。
   */
  useLayoutEffect(() => {
    const el = floatingRef.current;
    if (!el) return;
    const update = () => {
      const h = el.clientHeight;
      if (h > 0 && h !== floatingHeight) {
        setFloatingHeight(h);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [floatingHeight]);

  /** 陪伴开关切换日志，便于排查 pane 滑动与浮层联动问题 */
  useEffect(() => {
    logger.info(
      `[App] companion view: ${companionVisible ? 'open' : 'closed'}`
    );
  }, [companionVisible]);

  /* 从Store中获取数据 */
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const currentSessionState = useChatStore((s) =>
    currentSessionId ? s.sessionStates.get(currentSessionId) : undefined
  );
  const messages = currentSessionState?.messages ?? [];
  const isLoading = currentSessionState?.isLoading ?? false;

  const connectionStatus = useChatStore((s) => s.connectionStatus);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const abortGeneration = useChatStore((s) => s.abortGeneration);
  const setAgentId = useChatStore((s) => s.setAgentId);

  /**
   * 聊天区文件拖放：捕获面挂消息 pane 与输入浮层两处共用计数器，
   * 松手经 InputBoxRef 注入与加号选择器同一条 addFiles，
   * 断连期间切禁止态，dropEffect 为 none，松手不派发
   */
  const connBlocked =
    connectionStatus === 'disconnected' || connectionStatus === 'reconnecting';
  const { dragOver, bind: bindDrop } = useChatDrop({
    canAccept: !connBlocked,
    onDropFiles: (files) => inputBoxRef.current?.addDroppedFiles(files),
  });

  const {
    currentSession,
    createNewSession,
    convertSessionMessages,
    loadSessions,
  } = useSessionStore();

  const {
    loadAgents,
    currentAgent,
    deleteAgentById,
    switchAgent,
    refreshAgentById,
  } = useAgentStore();
  const { providers, loadProviders } = useProviderStore();

  /** 向导打开状态已提升进 viewStore，首启门控与设置页重放入口共用 */
  const landing = useViewStore((s) => s.landing);

  /**
   * 删除指定 Agent
   * @param id - 要删除的 Agent ID
   */
  const handleDeleteAgent = async (id: string) => {
    await deleteAgentById(id);
  };

  /*  启动与连接恢复后的加载操作
  - Agent 列表挂载即加载，HTTP 失败时回退本地缓存，连接建立后再取新
  - Provider 列表连接成功后加载
  - 选中 Agent 后加载其会话列表，读本地缓存不依赖连接
  - 同步隧道状态（可能从上次 session 遗留 running）
  */
  const agentsInitialLoadedRef = useRef(false);
  useEffect(() => {
    // 挂载先试一次保离线可用，之后只在连接建立时重取
    if (!agentsInitialLoadedRef.current || connectionStatus === 'connected') {
      agentsInitialLoadedRef.current = true;
      loadAgents();
    }
  }, [connectionStatus, loadAgents]);

  useEffect(() => {
    if (connectionStatus === 'connected') {
      loadProviders();
    }
  }, [connectionStatus, loadProviders]);

  /**
   * 首启向导触发，编排角色，判断逻辑收敛在 shouldAutoShowWizard。
   * 仅本机连接、seed-status 未引导、播种 Agent 仍在列表时弹出。
   * 在 loadAgents 完成后检查，保证播种 Agent 已进列表。
   */
  const agentsLoaded = useAgentStore((s) => s.agents.length > 0);
  const connectionSnapshot = useConnectionStore((s) => s.snapshot);
  useEffect(() => {
    if (
      connectionStatus !== 'connected' ||
      !connectionSnapshot ||
      !agentsLoaded
    )
      return;
    const isLocal =
      connectionSnapshot.current.hostId === connectionSnapshot.local.hostId;
    // 迁移桥接只对本机 server 做：补写 onboarded 成功即删旧标记，失败保留下次再试
    if (localStorage.getItem('landing-completed')) {
      if (isLocal) {
        void markSeedOnboarded()
          .then(() => {
            localStorage.removeItem('landing-completed');
            logger.info('[Landing] legacy mark bridged to server onboarded');
          })
          .catch((err) =>
            logger.warn('[Landing] bridge legacy mark failed:', err)
          );
      }
      return;
    }
    let cancelled = false;
    void getSeedStatus()
      .then((status) => {
        if (cancelled) return;
        const seededAgentExists = useAgentStore
          .getState()
          .agents.some((a) => a.id === status.agentId);
        if (
          shouldAutoShowWizard({
            isLocalConnection: isLocal,
            seed: status,
            seededAgentExists,
          }) &&
          status.agentId
        ) {
          logger.info(`[Landing] showing wizard for seeded agent`);
          useViewStore.getState().openLanding(status.agentId, 'first-run');
        }
      })
      .catch(() => {
        /* seed-status 读取失败按不弹处理 */
      });
    return () => {
      cancelled = true;
    };
  }, [connectionStatus, connectionSnapshot, agentsLoaded]);

  /**
   * 向导完成出口，首启与重放共用：切换到目标 Agent 并进入聊天视图。
   * 向导直写磁盘不经过 store，这里补拉供应商列表与目标 Agent，
   * 让聊天页的模型选择器立即读到新保存的凭据与默认模型。
   */
  const handleLandingComplete = async () => {
    const { landing, closeLanding, setView, setActiveNav } =
      useViewStore.getState();
    const agentId = landing.agentId;
    closeLanding();
    void loadProviders();
    if (!agentId) return;
    setView('chat');
    setActiveNav('chat');
    if (useAgentStore.getState().currentAgent?.id === agentId) {
      // 同 Agent 时 PUT 刚改过配置，重取并同步进列表与 currentAgent
      await refreshAgentById(agentId);
    } else {
      await switchAgent(agentId);
    }
    logger.info(`[Landing] completion refreshed stores for agent: ${agentId}`);
  };

  useEffect(() => {
    if (currentAgent) {
      // 读本地缓存即时渲染，同步引擎联网后经缓存更新事件刷新
      loadSessions(currentAgent.id);
    }
  }, [currentAgent, loadSessions]);

  useEffect(() => {
    if (connectionStatus === 'connected') {
      useTunnelStore.getState().refreshStatus();
    }
  }, [connectionStatus]);

  /** 切换 Agent 时清空草稿暂存，防止上一角色的选择串到新角色的新对话 */
  useEffect(() => {
    clearPendingDraft();
    logger.info(
      `[App] agent context: ${currentAgent?.id ?? 'none'}, draft cleared`
    );
  }, [currentAgent?.id, clearPendingDraft]);

  const activeSessionId = currentSession?.id ?? null;

  /**
   * session 切换时更新 currentSessionId 指针并按需加载历史消息。
   * 已在 sessionStates Map 中存在的 session 直接复用，无需重新加载。
   */
  useEffect(() => {
    const session = useSessionStore.getState().currentSession;
    const chatStore = useChatStore.getState();

    if (session) {
      chatStore.setCurrentSessionId(session.id);
      setAgentId(session.agentId);

      // 从 session 元数据恢复 pose，瞬切不带淡化
      const pose = session.currentPose ?? 'default';
      usePerformanceStore.getState().restore(pose);
      logger.info(`[App] session switch, restoring pose: ${pose}`);

      if (useSessionStore.getState().isNewlyCreated) {
        useSessionStore.setState({ isNewlyCreated: false });
        chatStore.initSessionState(session.id, []);
      } else if (!chatStore.sessionStates.has(session.id)) {
        const convertedMessages = convertSessionMessages(session.messages);
        chatStore.initSessionState(
          session.id,
          convertedMessages,
          session.compressionLog
        );
      }
      // 进入 session 时订阅事件流，获取 isGenerating 状态并接收后续事件
      chatStore.subscribeSession(session.id);
    } else {
      chatStore.setCurrentSessionId(null);
      setAgentId(currentAgent?.id ?? null);
      usePerformanceStore.getState().restore('default');
    }
  }, [activeSessionId, currentAgent, setAgentId, convertSessionMessages]);

  /**
   * 前台会话的未读上报。
   * 前台且带未读即发送 viewed,单一入口覆盖进入会话与广播置位两种来源,
   * 广播把前台会话置未读时依赖变化触发补发,竞态自愈,服务端幂等空写无副作用。
   */
  useEffect(() => {
    if (!currentSession?.hasUnread) return;
    if (currentView !== 'chat' || activeNav !== 'chat') return;
    useChatStore.getState().wsClient?.viewed(currentSession.id);
    logger.info(`[App] session viewed: ${currentSession.id}`);
  }, [currentSession?.id, currentSession?.hasUnread, currentView, activeNav]);

  /* 模型/工作目录显示值：当前会话 → 草稿暂存 → Agent 默认 */
  const currentModelId =
    currentSession?.model?.model ||
    pendingModel?.model ||
    currentAgent?.defaultModel?.model ||
    '';
  const currentProviderId =
    currentSession?.model?.provider ||
    pendingModel?.provider ||
    currentAgent?.defaultModel?.provider;
  const currentWorkspacePath =
    currentSession?.workspacePath ||
    pendingWorkspace ||
    currentAgent?.defaultWorkspacePath;

  /**
   * 切换模型：有会话直接写入会话；新对话草稿期暂存，待会话创建后转正。
   * 供应商与模型成对来自同一次点选，这里顺带把它记为上次使用的供应商。
   * @param selection - 点选的供应商与模型
   * @returns Promise<void>
   */
  const handleModelChange = async ({ provider, model }: ModelConfig) => {
    if (!currentAgent) return;
    useSettingsStore.getState().setLastUsedProviderId(provider);
    if (currentSession) {
      const ok = await useSessionStore
        .getState()
        .updateSessionModel(
          currentAgent.id,
          currentSession.id,
          provider,
          model
        );
      logger.info(
        `[App] session model set to ${provider}/${model}: ${ok ? 'ok' : 'failed'}`
      );
      return;
    }
    setPendingModel({ provider, model });
    logger.info(`[App] draft model stashed: ${provider}/${model}`);
  };

  /**
   * 切换工作目录：有会话直接写入会话；新对话草稿期暂存，待会话创建后转正。
   * @param workspacePath - 新的工作目录路径，undefined 表示清除、回落 Agent 默认
   * @returns Promise<void>
   */
  const handleWorkspaceChange = async (workspacePath: string | undefined) => {
    if (!currentAgent) return;
    if (currentSession) {
      await useSessionStore
        .getState()
        .updateSessionWorkspace(
          currentAgent.id,
          currentSession.id,
          workspacePath
        );
      return;
    }
    setPendingWorkspace(workspacePath);
    logger.info(
      `[App] draft workspace stashed: ${workspacePath ?? '(cleared to default)'}`
    );
  };

  /**
   * 清空当前会话回到新建聊天草稿态，丢弃草稿暂存并切回聊天导航。
   * 入口在 SessionSidebar 的「会话」标题行，首条消息发出时才真正建会话。
   * @returns void
   */
  const handleNewChat = () => {
    clearPendingDraft();
    useSessionStore.setState({ currentSession: null });
    useViewStore.getState().setActiveNav('chat');
    logger.info('[App] new chat draft opened');
  };

  /**
   * 会话诞生后把草稿期暂存的模型/工作目录转正写入。
   * 必须在首条消息发出前完成：服务端按发送时刻的会话配置选择模型。
   * 写入失败仅记录日志并按默认配置继续发送，不阻断消息。
   */
  const applyPendingDraft = async (agentId: string, sessionId: string) => {
    const { updateSessionModel, updateSessionWorkspace } =
      useSessionStore.getState();
    if (pendingModel) {
      const ok = await updateSessionModel(
        agentId,
        sessionId,
        pendingModel.provider,
        pendingModel.model
      );
      logger.info(
        `[App] promote draft model ${pendingModel.provider}/${pendingModel.model} to session ${sessionId}: ${ok ? 'ok' : 'failed'}`
      );
    }
    if (pendingWorkspace !== undefined) {
      const ok = await updateSessionWorkspace(
        agentId,
        sessionId,
        pendingWorkspace
      );
      logger.info(
        `[App] promote draft workspace ${pendingWorkspace} to session ${sessionId}: ${ok ? 'ok' : 'failed'}`
      );
    }
    clearPendingDraft();
  };

  /**
   * 发送消息：若无当前会话则先创建新会话，转正草稿暂存后再发送内容
   * @param content - 用户输入的消息文本
   * @returns Promise<void>
   */
  const handleSend = async (content: string, attachments: UIAttachment[]) => {
    if (!currentAgent) {
      logger.warn('No agent selected');
      return;
    }

    messageListRef.current?.scrollToBottom('instant');

    if (!currentSession) {
      const newSession = await createNewSession(currentAgent.id);
      if (newSession) {
        useSessionStore.getState().updateCurrentSession(newSession);
        await applyPendingDraft(currentAgent.id, newSession.id);
        sendMessage(content, attachments, newSession.id);
        return;
      }
    }
    sendMessage(content, attachments);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <TitleBar />
      <div className="flex-1 flex overflow-hidden min-h-0">
        <AgentSidebar />
        <div className="relative flex-1 flex min-h-0 min-w-0">
          {/* 基座层：三栏常驻挂载，覆盖期间布局尺寸保持真实值，仅被盖住不卸载 */}
          <div
            ref={baseHostRef}
            className="contents"
            aria-hidden={OverlayView ? true : undefined}
          >
            <Group
              orientation="horizontal"
              className={cn(
                'flex-1 min-w-0',
                panelsAnimating && 'panels-animating'
              )}
              onLayoutChanged={handleLayoutChanged}
            >
              <Panel
                id="session-sidebar"
                defaultSize={`${sessionSidebarWidth}px`}
                minSize={`${SESSION_SIDEBAR_MIN_PERCENT}`}
                maxSize={`${SESSION_SIDEBAR_MAX_PX}px`}
                groupResizeBehavior="preserve-pixel-size"
                collapsible
                onResize={handleSessionPanelResize}
                panelRef={sessionPanelRef}
              >
                <SessionSidebar onNewChat={handleNewChat} />
              </Panel>
              {!sessionSidebarCollapsed && <ResizeSeparator />}
              <Panel id="chat" minSize="40">
                <div className="h-full overflow-hidden">
                  {activeNav === 'chat' && (
                    <div className="h-full flex flex-col">
                      <Header />
                      <div className="flex-1 min-h-0 relative">
                        {/* 双 pane 横向滑动容器，整屏滑动同一时间只看到一个 pane */}
                        <div className="absolute inset-0 overflow-hidden">
                          <motion.div
                            className="flex h-full w-[200%]"
                            initial={false}
                            animate={{ x: companionVisible ? '-50%' : '0%' }}
                            transition={{ duration: 0.3, ease: 'easeOut' }}
                          >
                            {/* Pane 1: 聊天列表，时间线挂进 pane 内随滑动一起退场，陪伴态顶部不再悬条 */}
                            <div
                              className="relative w-1/2 h-full flex flex-col min-h-0"
                              {...bindDrop()}
                            >
                              {/* 顶栏时间线浮层，浮在聊天 pane 消息区上方不占布局，输入浮层保持更高层级 */}
                              <LiveStrip />
                              <MessageList
                                ref={messageListRef}
                                key={currentSession?.id ?? 'no-session'}
                                messages={messages}
                                isLoading={isLoading}
                                sessionId={currentSession?.id ?? null}
                                hasAgent={!!currentAgent}
                                agent={currentAgent}
                                bottomPadding={floatingHeight}
                              />
                            </div>
                            {/* Pane 2: 陪伴展示 */}
                            <div className="w-1/2 h-full">
                              <CompanionContent agent={currentAgent} />
                            </div>
                          </motion.div>
                        </div>

                        {/* 浮层：常驻底部，聊天态与陪伴态共用同一个 InputBox */}
                        <div
                          className="absolute bottom-0 left-0 right-0 z-20"
                          {...bindDrop()}
                        >
                          {companionVisible && (
                            <CompanionReplyBubble
                              agentId={currentAgent?.id ?? null}
                            />
                          )}
                          <div
                            ref={floatingRef}
                            className={
                              companionVisible
                                ? ''
                                : 'bg-background/80 backdrop-blur-md'
                            }
                          >
                            <InputBox
                              ref={inputBoxRef}
                              onSend={handleSend}
                              onAbort={() => abortGeneration()}
                              isLoading={isLoading}
                              disabled={!currentAgent}
                              providers={providers}
                              currentModelId={currentModelId}
                              currentProviderId={currentProviderId}
                              agentDefaultProviderId={
                                currentAgent?.defaultModel?.provider
                              }
                              onModelChange={handleModelChange}
                              workspacePath={currentWorkspacePath}
                              onWorkspaceChange={handleWorkspaceChange}
                            />
                          </div>
                        </div>

                        {/* 拖放遮罩铺聊天区，视觉范围与接收范围一致 */}
                        {dragOver && <DropOverlay blocked={connBlocked} />}
                      </div>
                    </div>
                  )}
                  {activeNav === 'agent-settings' && (
                    <AgentEditor
                      editingAgentId={editingAgentId}
                      onDelete={handleDeleteAgent}
                    />
                  )}
                  {activeNav === 'memory' && <MemoryPage />}
                  {activeNav === 'tools' && <AgentToolsView />}
                  {activeNav === 'skills' && <SkillsView />}
                </div>
              </Panel>
              {!phonePanelCollapsed && <ResizeSeparator />}
              <Panel
                id="phone-panel"
                defaultSize={`${phonePanelSize}`}
                minSize={`${PHONE_PANEL_MIN_PX}px`}
                maxSize={`${PHONE_PANEL_MAX_PERCENT}`}
                collapsible
                panelRef={phonePanelRef}
              >
                <PhonePanel />
              </Panel>
            </Group>
          </div>
          {OverlayView && (
            <ViewLayer>
              <OverlayView />
            </ViewLayer>
          )}
        </div>
      </div>
      <ToastContainer />
      <UpdateNotice />
      {landing.agentId && (
        <LandingWizard
          agentId={landing.agentId}
          mode={landing.mode}
          onComplete={() => void handleLandingComplete()}
          onClose={
            landing.mode === 'replay'
              ? () => useViewStore.getState().closeLanding()
              : undefined
          }
        />
      )}
    </div>
  );
}

/**
 * 应用根组件，渲染主聊天界面
 */
function App() {
  return (
    <WebSocketProvider>
      <AppContent />
    </WebSocketProvider>
  );
}

export default App;
