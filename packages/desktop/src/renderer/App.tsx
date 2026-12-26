/**
 * @fileoverview Electron 渲染进程的根组件
 *
 * 布局自上而下是 TitleBar 和下方的横向布局。currentView 决定顶层视图，chat 以外的值用覆盖层盖住右侧内容区，覆盖层由 overlayViews 注册表驱动，基座被盖住时写入 inert 阻断焦点与读屏。
 * 主布局内部由 viewStore.activeNav 切换右侧内容区，一共六个视图，分别是 chat、agent-settings、memory、tasks、tools、skills。
 * Session 栏的折叠状态由 viewStore.sessionSidebarCollapsed 管理，折叠开关在 TitleBar 上。
 * 聊天与手机预览屏住在舞台这一层 Group 里，舞台是 Session 栏以右的区域。手机预览屏可以盖住聊天，盖住与让位的开关在 TitleBar 上，接线在 usePhonePanelLayout。
 * 舞台面板分小手机与浏览器两页，两页常驻挂载，显示哪一页由 useShownPhonePanelPage 决定，连着别的主机时只显示小手机。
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
import { TasksView } from './components/tasks/TasksView';
import { MarketplaceView } from './components/marketplace/MarketplaceView';
import { CompanionContent } from './components/companion/CompanionContent';
import { CompanionReplyBubble } from './components/companion/CompanionReplyBubble';
import { PhonePanel } from './components/phone/PhonePanel';
import { BrowserPage } from './components/browser/BrowserPage';
import { LandingView } from './components/landing/LandingView';
import {
  Group,
  Panel,
  ResizeSeparator,
  usePanelRef,
  type PanelSize,
} from './components/common/resizable';
import { ToastContainer } from './components/Toast';
import { WebSocketProvider } from './components/WebSocketProvider';
import { EMPTY_MESSAGES, useChatStore } from './stores/chatStore';
import { useChatDrop } from './hooks/useChatDrop';
import { usePhonePanelLayout } from './hooks/usePhonePanelLayout';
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
  SESSION_SIDEBAR_MAX_PX,
  SESSION_SIDEBAR_MIN_PERCENT,
  useShownPhonePanelPage,
  useViewStore,
} from './stores/viewStore';
import {
  useBrowserOcclusion,
  useBrowserStore,
  useBrowserSync,
} from './stores/browserStore';
import { useTunnelStore } from './stores/tunnelStore';
import { remoteOf, useConnectionStore } from './stores/connectionStore';
import { PHONE_PANEL_MIN_PX } from './lib/phonePanelLayout';
import { logger } from './lib/logger';
import { cn } from './lib/utils';
import { getSeedStatus } from './lib/api';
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
 * 视图覆盖层：非 chat 视图与启动引导在内容区之上的宿主。
 * 绝对定位盖满内容区，不透明背景隔离底层视觉，挂载时接管焦点。
 * inert 为真时阻断焦点与读屏，引导盖在设置页上时设置页那一层用它。
 * 它盖不住浏览器页的原生视图，浏览器页开着时先报遮盖，等主进程把原生视图换成定帧再上屏。
 */
function ViewLayer({
  children,
  inert = false,
}: {
  children: React.ReactNode;
  inert?: boolean;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  useBrowserOcclusion();
  /** 主进程还没回话，图层先不上屏，否则原生视图会露在图层上面一瞬 */
  const waiting = useBrowserStore((s) => s.cover === 'covering');

  useEffect(() => {
    // 隐藏着的元素拿不到焦点，上屏那一刻再接
    if (!waiting) layerRef.current?.focus();
  }, [waiting]);

  /** React 18 不支持布尔 inert 属性，经 ref 直接写 DOM 属性 */
  useEffect(() => {
    if (layerRef.current) {
      layerRef.current.inert = inert;
    }
  }, [inert]);

  return (
    <div
      ref={layerRef}
      tabIndex={-1}
      data-view-layer
      className="absolute inset-0 z-30 bg-background outline-none"
      style={waiting ? { visibility: 'hidden' } : undefined}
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
  const activeNav = useViewStore((s) => s.activeNav);
  const phonePanelCollapsed = useViewStore((s) => s.phonePanelCollapsed);
  const phonePanelSize = useViewStore((s) => s.phonePanelSize);
  const phonePanelCover = useViewStore((s) => s.phonePanelCover);
  const shownPage = useShownPhonePanelPage();
  const sessionSidebarCollapsed = useViewStore(
    (s) => s.sessionSidebarCollapsed
  );
  const sessionSidebarWidth = useViewStore((s) => s.sessionSidebarWidth);
  const setSessionSidebarWidth = useViewStore((s) => s.setSessionSidebarWidth);
  const setSessionSidebarCollapsed = useViewStore(
    (s) => s.setSessionSidebarCollapsed
  );
  const {
    stageGroupRef,
    stageElementRef,
    rowElementRef,
    chatMinSize,
    stageStyle,
    coverTransitioning,
    handleStageLayoutChanged,
    onSeparatorPointerDown,
  } = usePhonePanelLayout();
  const chatHostRef = useRef<HTMLDivElement>(null);

  // 把浏览器页接到主进程的状态上，TitleBar 的 chip 与浏览器页都读同一份镜像
  useBrowserSync();

  /** 盖住时聊天宽度为零，照基座被覆盖时的做法写 inert，阻断键盘焦点与读屏进入 */
  useEffect(() => {
    if (chatHostRef.current) {
      chatHostRef.current.inert = phonePanelCover;
    }
  }, [phonePanelCover]);

  const sessionPanelSizeRef = useRef<PanelSize | null>(null);

  /**
   * Panel 尺寸变化回调，挂载、拖拽、窗口缩放与收合动画期间都会触发。
   * 只写 ref 不落盘，真正的持久化时机由 handleLayoutChanged 把关。
   */
  const handleSessionPanelResize = useCallback((size: PanelSize) => {
    sessionPanelSizeRef.current = size;
  }, []);

  /**
   * 拖拽分隔条时同步会话侧栏状态到 viewStore，由 zustand persist 持久化。
   * 仅在用户实际操作后写入，避免初次挂载时把 Group 的初始布局又写回 store。
   * `LayoutChangedMeta.isUserInteraction === true` 时表示分隔条拖拽与键盘调整，初挂载、约束重算、defaultSize 应用、程序化收合展开都视为 false，不回写。
   * 会话侧栏宽度单位是像素，Group 回调只报百分比，像素值取 onResize 缓存的 inPixels。
   * 拖到极限触发库自动收起时宽度归零，此时只同步收起态，零值不落盘。
   * 聊天与手机预览屏不在这层 Group 里，它们的结果由 usePhonePanelLayout 接管。
   */
  const handleLayoutChanged = useCallback(
    (
      layout: { [key: string]: number },
      meta: { isUserInteraction: boolean }
    ) => {
      if (!meta.isUserInteraction) return;

      const sessionNext = layout['session-sidebar'];
      if (typeof sessionNext !== 'number') return;
      if (sessionNext <= 0.5) {
        setSessionSidebarCollapsed(true);
        return;
      }
      const px = sessionPanelSizeRef.current?.inPixels;
      if (typeof px !== 'number') return;
      const rounded = Math.round(px);
      if (rounded !== sessionSidebarWidth) {
        setSessionSidebarWidth(rounded);
        logger.info(`[App] session sidebar width saved: ${rounded}px`);
      }
    },
    [sessionSidebarWidth, setSessionSidebarWidth, setSessionSidebarCollapsed]
  );

  const sessionPanelRef = usePanelRef();
  const phonePanelRef = usePanelRef();
  /**
   * 两个面板各自的程序化收合动画标记，任一为真时 Group 挂过渡类。
   * 手机预览屏的标记还决定聊天与它之间的分隔条何时挂载，见舞台里的注释。
   */
  const [sessionAnimating, setSessionAnimating] = useState(false);
  const [phoneAnimating, setPhoneAnimating] = useState(false);
  const panelAnimationTimerRef = useRef<number | undefined>(undefined);
  const sessionPanelMountedRef = useRef(false);
  const phonePanelMountedRef = useRef(false);

  /**
   * 面板走库的 collapsible 通道，会话侧栏与手机预览屏共用：
   * Panel 常驻挂载，收起靠 collapse() 归零，展开靠 expand() 恢复最近一次拖拽尺寸。
   * 程序化收合展开期间给 Group 挂过渡类，flex-grow 由 CSS 缓动补间；
   * 手动拖拽不经过这里，保持零延迟跟手。
   * 首次挂载按持久化状态直接就位，不播动画。
   * setAnimating 记下正在动画的是哪个面板，两个面板分开记，一个面板的动画不牵连另一个面板旁边的分隔条。
   */
  const syncPanelCollapsed = useCallback(
    (
      panelRef: ReturnType<typeof usePanelRef>,
      mountedRef: { current: boolean },
      collapsed: boolean,
      setAnimating: (animating: boolean) => void
    ) => {
      const panel = panelRef.current;
      if (!panel) return;
      if (!mountedRef.current) {
        mountedRef.current = true;
        if (collapsed) panel.collapse();
        return;
      }
      if (collapsed === panel.isCollapsed()) return;
      setAnimating(true);
      if (collapsed) {
        panel.collapse();
      } else {
        panel.expand();
      }
      window.clearTimeout(panelAnimationTimerRef.current);
      panelAnimationTimerRef.current = window.setTimeout(() => {
        setSessionAnimating(false);
        setPhoneAnimating(false);
      }, PANEL_COLLAPSE_TRANSITION_MS);
    },
    []
  );

  useLayoutEffect(() => {
    syncPanelCollapsed(
      sessionPanelRef,
      sessionPanelMountedRef,
      sessionSidebarCollapsed,
      setSessionAnimating
    );
    return () => window.clearTimeout(panelAnimationTimerRef.current);
  }, [sessionSidebarCollapsed, sessionPanelRef, syncPanelCollapsed]);

  useLayoutEffect(() => {
    syncPanelCollapsed(
      phonePanelRef,
      phonePanelMountedRef,
      phonePanelCollapsed,
      setPhoneAnimating
    );
    return () => window.clearTimeout(panelAnimationTimerRef.current);
  }, [phonePanelCollapsed, phonePanelRef, syncPanelCollapsed]);

  const OverlayView =
    currentView === 'chat' ? undefined : overlayViews[currentView];
  const landingOpen = useViewStore((s) => s.landing.mode !== null);
  const baseHostRef = useRef<HTMLDivElement>(null);

  /**
   * 视图覆盖期间给基座宿主写 inert，阻断键盘焦点与读屏进入被盖住的三栏。
   * 设置页等覆盖视图与启动引导都算盖住。
   */
  useEffect(() => {
    const covered = currentView !== 'chat' || landingOpen;
    if (baseHostRef.current) {
      baseHostRef.current.inert = covered;
    }
    logger.info(
      `[App] view layer: ${currentView}, landing: ${landingOpen}, base covered: ${covered}`
    );
  }, [currentView, landingOpen]);

  const messageListRef = useRef<MessageListRef>(null);
  const floatingRef = useRef<HTMLDivElement>(null);
  const inputBoxRef = useRef<InputBoxRef>(null);
  const [floatingHeight, setFloatingHeight] = useState(0);

  /**
   * 草稿暂存：新对话懒创建、尚无会话，这期间用户已选的模型/工作目录先暂存于此，
   * 待首条消息触发会话创建后转正写入并清空。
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

  const currentSessionId = useChatStore((s) => s.currentSessionId);
  /**
   * 只订阅消息数组与加载标记
   * 步骤事件只换时间线的运行状态，这两个值不变，根组件就不跟着每个步骤事件重渲染整棵树
   */
  const messages = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.messages ?? EMPTY_MESSAGES)
      : EMPTY_MESSAGES
  );
  const isLoading = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.isLoading ?? false)
      : false
  );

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

  /** 三个 store 都按字段订阅，动作函数引用恒定，列表与配置的重取不让根组件跟着重渲染 */
  const currentSession = useSessionStore((s) => s.currentSession);
  const createNewSession = useSessionStore((s) => s.createNewSession);
  const convertSessionMessages = useSessionStore(
    (s) => s.convertSessionMessages
  );
  const loadSessions = useSessionStore((s) => s.loadSessions);

  const loadAgents = useAgentStore((s) => s.loadAgents);
  const currentAgent = useAgentStore((s) => s.currentAgent);
  const deleteAgentById = useAgentStore((s) => s.deleteAgentById);
  const switchAgent = useAgentStore((s) => s.switchAgent);
  const providers = useProviderStore((s) => s.providers);
  const loadProviders = useProviderStore((s) => s.loadProviders);
  /** 副作用与回调只认角色 id，角色列表重新获取换一个角色对象时它们不重新触发 */
  const currentAgentId = currentAgent?.id;

  const handleDeleteAgent = async (id: string) => {
    await deleteAgentById(id);
  };

  /*  启动与连接恢复后的加载操作
    - Agent 列表挂载即加载，HTTP 失败时回退本地缓存，连接建立后再取新
    - Provider 列表连接成功后加载
    - 选中 Agent 后加载其会话列表，读本地缓存不依赖连接
    - 同步隧道状态，可能从上次 session 遗留 running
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
   * 启动引导的首次打开触发，判断逻辑收敛在 shouldAutoShowWizard。
   * 只在本机连接时读记录文件，读到先存进 viewStore 供设置页的说明行复用，未走完就自动弹出。
   * 新模型下角色在提交时才建，这里不依赖角色列表已加载。
   */
  const connectionSnapshot = useConnectionStore((s) => s.snapshot);
  useEffect(() => {
    if (connectionStatus !== 'connected' || !connectionSnapshot) return;
    if (remoteOf(connectionSnapshot)) return;
    let cancelled = false;
    void getSeedStatus()
      .then((status) => {
        if (cancelled) return;
        const viewStore = useViewStore.getState();
        viewStore.setLandingStatus(status);
        if (shouldAutoShowWizard({ isLocalConnection: true, seed: status })) {
          logger.info('[Landing] first-run auto show: onboarding pending');
          viewStore.openLanding('first-run');
        } else {
          logger.info(
            '[Landing] first-run auto show skipped: already onboarded'
          );
        }
      })
      .catch((err) =>
        logger.warn('[Landing] seed status read failed, skip auto show:', err)
      );
    return () => {
      cancelled = true;
    };
  }, [connectionStatus, connectionSnapshot]);

  /**
   * 引导完成出口，首次打开与主动打开共用：关引导、刷供应商、切到聊天并落到主角。
   * 提交在引导里已经写盘，这里让新建的角色进列表，再切到主角让它重取一遍配置，
   * 主角是已有角色时刚改过的字段也在这里刷新，聊天页的模型选择器立即读到新保存的凭据与默认模型。
   * 从设置页主动打开也落到聊天，这是开始对话的语义。
   */
  const handleLandingComplete = async (agentId: string | null) => {
    const { closeLanding, setView, setActiveNav } = useViewStore.getState();
    closeLanding();
    void loadProviders();
    setView('chat');
    setActiveNav('chat');
    if (!agentId) return;
    await loadAgents();
    await switchAgent(agentId);
    logger.info(`[Landing] completion landed on agent: ${agentId}`);
  };

  useEffect(() => {
    if (currentAgentId) {
      // 读本地缓存即时渲染，同步引擎联网后经缓存更新事件刷新
      loadSessions(currentAgentId);
    }
  }, [currentAgentId, loadSessions]);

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
  }, [currentAgentId, clearPendingDraft]);

  const activeSessionId = currentSession?.id ?? null;

  /**
   * session 切换时更新 currentSessionId 指针并按需加载历史消息。
   * 已在 sessionStates Map 中存在的 session 直接复用，无需重新加载。
   * 角色列表重新获取只换角色对象的引用，依赖收窄到角色 id，不因此重发订阅。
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
      setAgentId(currentAgentId ?? null);
      usePerformanceStore.getState().restore('default');
    }
  }, [activeSessionId, currentAgentId, setAgentId, convertSessionMessages]);

  /**
   * 前台会话的未读上报。
   * 前台且带未读即发送 viewed，单一入口覆盖进入会话与广播置位两种来源。
   * 广播把前台会话置未读时依赖变化触发补发，竞态自愈，服务端幂等空写无副作用。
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
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <TitleBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <AgentSidebar />
        <div className="relative flex min-h-0 min-w-0 flex-1">
          {/* 基座层：三栏常驻挂载，覆盖期间布局尺寸保持真实值，仅被盖住不卸载 */}
          <div
            ref={baseHostRef}
            className="contents"
            aria-hidden={OverlayView || landingOpen ? true : undefined}
          >
            <Group
              orientation="horizontal"
              elementRef={rowElementRef}
              className={cn(
                'min-w-0 flex-1',
                (sessionAnimating || phoneAnimating) && 'panels-animating'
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
              {/* 舞台：内层 Group 在这里分聊天与手机预览屏。盖住只发生在这一层，聊天是首面板，
                  库不会把拖拽的余量转给会话侧栏，会话侧栏的分隔条也不会被库配错面板 */}
              <Panel id="stage" className="h-full">
                <Group
                  groupRef={stageGroupRef}
                  elementRef={stageElementRef}
                  orientation="horizontal"
                  className="h-full w-full"
                  style={stageStyle}
                  data-stage-transition={coverTransitioning ? '' : undefined}
                  onLayoutChanged={handleStageLayoutChanged}
                >
                  {/* 聊天面板声明成 collapsible，缩到下限后分隔条停住，拉过下限一半当场折叠成盖住。
                  盖住时置为 disabled，折叠的首面板就不会被库留出边缘拖拽区，回来走标题栏的显示聊天或主内容区的换页 */}
                  <Panel
                    id="chat"
                    collapsible
                    minSize={chatMinSize}
                    disabled={phonePanelCover}
                  >
                    <div ref={chatHostRef} className="h-full overflow-hidden">
                      {activeNav === 'chat' && (
                        <div className="flex h-full flex-col">
                          <Header />
                          <div className="relative min-h-0 flex-1">
                            {/* 双 pane 横向滑动容器，整屏滑动同一时间只看到一个 pane */}
                            <div className="absolute inset-0 overflow-hidden">
                              <motion.div
                                className="flex h-full w-[200%]"
                                initial={false}
                                animate={{
                                  x: companionVisible ? '-50%' : '0%',
                                }}
                                transition={{ duration: 0.3, ease: 'easeOut' }}
                              >
                                {/* Pane 1: 聊天列表，时间线挂进 pane 内随滑动一起退场，陪伴态顶部不悬条 */}
                                <div
                                  className="relative flex h-full min-h-0 w-1/2 flex-col"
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
                                <div className="h-full w-1/2">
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
                        <AgentEditor onDelete={handleDeleteAgent} />
                      )}
                      {activeNav === 'memory' && <MemoryPage />}
                      {activeNav === 'tasks' && <TasksView />}
                      {activeNav === 'tools' && <AgentToolsView />}
                      {activeNav === 'skills' && <SkillsView />}
                    </div>
                  </Panel>
                  {/* 盖住态不画分隔条，回来走标题栏的显示聊天或主内容区的换页。
                      分隔条在注册时按几何位置配对相邻面板。它靠负外边距叠在手机预览屏的起点上，展开动画开头手机预览屏比分隔条还窄，
                      库会把它排到面板后面配不上对。所以等收合动画与让位的过渡都走完再挂载 */}
                  {!phonePanelCollapsed &&
                    !phoneAnimating &&
                    !phonePanelCover &&
                    !coverTransitioning && (
                      <ResizeSeparator onPointerDown={onSeparatorPointerDown} />
                    )}
                  {/* 手机预览屏不设上限，并排上限由聊天下限守着，聊天折叠时多出的宽度才有面板接住 */}
                  <Panel
                    id="phone-panel"
                    defaultSize={`${phonePanelSize}`}
                    minSize={`${PHONE_PANEL_MIN_PX}px`}
                    collapsible
                    panelRef={phonePanelRef}
                  >
                    {/* 两页都常驻挂载，不是当前显示的页时隐藏，小手机里的 Agent App 不因换页重载 */}
                    <div className="h-full" hidden={shownPage !== 'phone'}>
                      <PhonePanel />
                    </div>
                    <div className="h-full" hidden={shownPage !== 'browser'}>
                      <BrowserPage />
                    </div>
                  </Panel>
                </Group>
              </Panel>
            </Group>
          </div>
          {OverlayView && (
            <ViewLayer inert={landingOpen}>
              <OverlayView />
            </ViewLayer>
          )}
          {/* 启动引导同层后渲染，主动打开时盖在设置页上。基座三栏保持挂载，收尾切聊天时零布局位移 */}
          {landingOpen && (
            <ViewLayer>
              <LandingView
                onComplete={(agentId) => void handleLandingComplete(agentId)}
              />
            </ViewLayer>
          )}
        </div>
      </div>
      <ToastContainer />
      <UpdateNotice />
    </div>
  );
}

function App() {
  return (
    <WebSocketProvider>
      <AppContent />
    </WebSocketProvider>
  );
}

export default App;
