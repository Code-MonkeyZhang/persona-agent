/**
 * @fileoverview 会话列表侧边栏，信息架构自上而下是 Header → 聊天入口 → 分隔线 → 记忆、任务、工具、技能 → 「会话」标题行 → 钉底的平铺会话列表。
 * Agent 编辑器打开期间头部改读 viewStore.agentDraft，新建态下正文四区置灰、列表只留提示。
 * 整体宽度由外层 react-resizable-panels 控制，自身使用 w-full 跟随面板实际尺寸。
 */

import React, { useCallback, useEffect } from 'react';
import {
  MessageCircle,
  MessagesSquare,
  ChevronRight,
  Wrench,
  Sparkles,
  BookHeart,
  AlarmClock,
  Plus,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSessionStore } from '../../stores/sessionStore';
import { useAgentStore } from '../../stores/agentStore';
import { useViewStore, type MainNav } from '../../stores/viewStore';
import { useChatStore } from '../../stores/chatStore';
import { useScrollFade } from '../../hooks/useScrollFade';
import { useRegularSessions } from '../../hooks/useRegularSessions';
import { SessionItem } from './SessionItem';
import { SignalSlot } from './SignalSlot';
import { ConnectionStrip } from './ConnectionStrip';
import { AgentAvatar, type AvatarAgent } from '../common/AgentAvatar';
import { cn } from '../../lib/utils';

const NavItem: React.FC<{
  icon: React.ElementType;
  label: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}> = ({ icon: Icon, label, active, disabled, onClick }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={cn(
      'relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 transition-colors disabled:pointer-events-none disabled:opacity-50',
      active
        ? 'bg-muted text-foreground'
        : 'text-muted-foreground hover:bg-muted'
    )}
  >
    {active && (
      <span className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-r bg-primary" />
    )}
    <Icon className="h-[18px] w-[18px]" />
    <span className="flex-1 truncate text-left text-title-section">
      {label}
    </span>
  </button>
);

interface SessionSidebarProps {
  /** 进入新对话草稿态的回调，由 App 的懒创建链路提供 */
  onNewChat: () => void;
}

/**
 * 侧栏整体的收起与展开由 viewStore.sessionSidebarCollapsed 管理，开关位于 TitleBar。
 */
export const SessionSidebar: React.FC<SessionSidebarProps> = ({
  onNewChat,
}) => {
  const { t } = useTranslation();
  /**
   * 按字段订阅，预览补丁每个步骤都会更新整个 sessionPreviews，只取聊天入口用到的那一条
   * 动作函数引用恒定，角色另订一个 id 给回调当依赖，角色列表重新获取换新对象时回调引用不变
   */
  const sessions = useSessionStore((s) => s.sessions);
  const currentSessionId = useSessionStore((s) => s.currentSession?.id);
  const switchSession = useSessionStore((s) => s.switchSession);
  const deleteSessionById = useSessionStore((s) => s.deleteSessionById);
  const updateSessionTitle = useSessionStore((s) => s.updateSessionTitle);
  const loadSessions = useSessionStore((s) => s.loadSessions);

  const currentAgent = useAgentStore((s) => s.currentAgent);
  const currentAgentId = useAgentStore((s) => s.currentAgent?.id);
  const { scrollRef, maskImage } = useScrollFade();
  const activeNav = useViewStore((s) => s.activeNav);
  const setActiveNav = useViewStore((s) => s.setActiveNav);
  const openAgentEditor = useViewStore((s) => s.openAgentEditor);
  const requestLeaveAgentEditor = useViewStore(
    (s) => s.requestLeaveAgentEditor
  );
  /**
   * 只订阅头部用到的几个基本值，系统提示词等其余字段的输入不会重渲染本组件。
   */
  const draftAgentId = useViewStore((s) => s.agentDraft?.agentId);
  const draftName = useViewStore((s) => s.agentDraft?.name);
  const draftDescription = useViewStore((s) => s.agentDraft?.description);
  const draftAvatarHash = useViewStore((s) => s.agentDraft?.avatarHash);
  const draftAvatarPreviewUrl = useViewStore(
    (s) => s.agentDraft?.avatarPreviewUrl
  );
  const editing = draftAgentId !== undefined;
  /** 新建态不展示上一个 Agent 的任何内容 */
  const isCreating = draftAgentId === null;

  /** 聊天入口对应的常驻会话，新建态不认，有角色时只在该角色的会话里找 */
  const chatSession = isCreating
    ? undefined
    : sessions.find(
        (s) =>
          s.id.startsWith('chat') &&
          (!currentAgent || s.agentId === currentAgent.id)
      );
  /** 筛选与排序都在 hook 的 memo 里，sessions 与角色不变时结果引用稳定 */
  const regularSessions = useRegularSessions(sessions, currentAgent?.id);

  // 聊天入口的运行腿取全局广播集合,本机状态兜底,信号位收敛运行与未读两信号
  const chatSessionId = chatSession?.id;
  const chatRunning = useChatStore((s) =>
    chatSessionId
      ? s.runningSessions.includes(chatSessionId) ||
        (s.sessionStates.get(chatSessionId)?.isLoading ?? false)
      : false
  );
  const chatPreviewText = useSessionStore((s) =>
    chatSessionId ? s.sessionPreviews[chatSessionId] : undefined
  );
  const isChatOnStage =
    Boolean(chatSession) &&
    currentSessionId === chatSessionId &&
    activeNav === 'chat';

  /** 角色列表重新获取会换一个角色对象，依赖只认角色 id，不因此重复拉取会话 */
  useEffect(() => {
    if (currentAgentId) {
      loadSessions(currentAgentId);
    }
  }, [currentAgentId, loadSessions]);

  /** 切换到指定会话，并返回聊天视图 */
  const handleSelectSession = useCallback(
    async (id: string) => {
      if (currentAgentId) {
        await switchSession(currentAgentId, id);
        setActiveNav('chat');
      }
    },
    [currentAgentId, switchSession, setActiveNav]
  );

  const handleDeleteSession = useCallback(
    async (id: string) => {
      if (currentAgentId) {
        await deleteSessionById(currentAgentId, id);
      }
    },
    [currentAgentId, deleteSessionById]
  );

  const handleRenameSession = useCallback(
    async (id: string, title: string) => {
      if (currentAgentId) {
        await updateSessionTitle(currentAgentId, id, title);
      }
    },
    [currentAgentId, updateSessionTitle]
  );

  /** 会话条目的选中回调，经离开守卫后切换会话，引用稳定让条目的 memo 生效 */
  const handleItemSelect = useCallback(
    (id: string) => requestLeaveAgentEditor(() => handleSelectSession(id)),
    [requestLeaveAgentEditor, handleSelectSession]
  );

  /** 导航类点击在编辑期间经离开守卫，确认后才切 activeNav */
  const navigate = (nav: MainNav) =>
    requestLeaveAgentEditor(() => setActiveNav(nav));

  /** 头部数据源：编辑期间读草稿，其余时间读 currentAgent，头像组件只认这三个字段 */
  const headerAgent: AvatarAgent | null = editing
    ? {
        id: draftAgentId ?? 'draft',
        name: draftName ?? '',
        avatarHash: draftAvatarHash,
      }
    : currentAgent;
  /** 头部名称：新建态空名显示占位，编辑态空名回落到原名，其余时间读 currentAgent */
  const headerName = editing
    ? draftName ||
      (isCreating ? t('agentEditor.newAgentPlaceholder') : currentAgent?.name)
    : currentAgent?.name || t('common.noAgentSelected');
  const headerDescription = editing
    ? (draftDescription ?? '')
    : currentAgent?.description || '';

  // 本地实时补丁优先，服务端 lastMessage 兜底，均无时显示占位文案
  const chatPreview =
    (chatSession && (chatPreviewText || chatSession.lastMessage)) ||
    t('sessionSidebar.startChat');

  const emptyText = isCreating
    ? t('sessionSidebar.saveToStart')
    : currentAgent
      ? t('sessionSidebar.noTaskSessions')
      : t('common.noAgent');

  const headerBody = (
    <>
      {headerAgent ? (
        <AgentAvatar
          agent={headerAgent}
          size="md-plus"
          editingPreviewUrl={draftAvatarPreviewUrl}
        />
      ) : (
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-content font-medium text-foreground">
          ?
        </div>
      )}
      <div className="min-w-0 flex-1 text-left">
        <div
          className={cn(
            'truncate text-title-section font-semibold',
            isCreating && !draftName
              ? 'text-muted-foreground'
              : 'text-foreground'
          )}
        >
          {headerName}
        </div>
        <div className="truncate text-content text-muted-foreground">
          {headerDescription}
        </div>
      </div>
      {!editing && (
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
      )}
    </>
  );

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-background to-muted/40">
      {/* - Header：Agent 信息块。编辑期间是草稿的只读展示，其余时间整块可点击进入编辑 */}
      <div className="flex h-[65px] shrink-0 items-center border-b border-border px-4">
        {editing ? (
          <div className="flex w-full items-center gap-3.5">{headerBody}</div>
        ) : (
          <button
            onClick={() => currentAgent && openAgentEditor(currentAgent)}
            className="flex w-full items-center gap-3.5"
          >
            {headerBody}
          </button>
        )}
      </div>

      {/* 连接横条全幅直角贴两沿，过程播完即压高收起 */}
      <ConnectionStrip />

      {/* - 上半固定区：聊天入口 + 分隔线 + 记忆 + 任务 + 工具 + 技能 */}
      <div className="shrink-0 px-2">
        {/* 聊天入口，钉顶单独渲染，新建态置灰占位 */}
        {(chatSession || isCreating) && (
          <div className="pt-2">
            <button
              onClick={() => chatSessionId && handleItemSelect(chatSessionId)}
              disabled={isCreating}
              className={cn(
                'relative flex w-full items-start gap-2.5 rounded-lg px-3 py-2 transition-colors disabled:pointer-events-none disabled:opacity-50',
                isChatOnStage ? 'bg-muted' : 'hover:bg-muted'
              )}
            >
              {isChatOnStage && (
                <span className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-r bg-primary" />
              )}
              <MessageCircle className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1 text-left">
                <span className="block text-title-section text-foreground">
                  {t('sessionSidebar.chat')}
                </span>
                <span className="block truncate text-caption text-muted-foreground">
                  {chatPreview}
                </span>
              </div>
              {/* 信号位贴卡片右上角,前台会话的未读本地抑制不画点 */}
              <SignalSlot
                running={chatRunning}
                unread={Boolean(chatSession?.hasUnread) && !isChatOnStage}
                className="mt-1 self-start"
              />
            </button>
          </div>
        )}

        <div className="mx-1 my-2 border-t border-border" />

        <NavItem
          icon={BookHeart}
          label={t('sessionSidebar.memory')}
          active={activeNav === 'memory'}
          disabled={isCreating}
          onClick={() => navigate('memory')}
        />

        <NavItem
          icon={AlarmClock}
          label={t('sessionSidebar.tasks')}
          active={activeNav === 'tasks'}
          disabled={isCreating}
          onClick={() => navigate('tasks')}
        />

        <NavItem
          icon={Wrench}
          label={t('sessionSidebar.tools')}
          active={activeNav === 'tools'}
          disabled={isCreating}
          onClick={() => navigate('tools')}
        />

        <NavItem
          icon={Sparkles}
          label={t('sessionSidebar.skills')}
          active={activeNav === 'skills'}
          disabled={isCreating}
          onClick={() => navigate('skills')}
        />
      </div>

      {/* - 下半区：「会话」标题行 + 会话列表，钉底 */}
      <div className="shrink-0 px-2">
        {/* 「会话」标题行，右侧 Plus 按钮进入新对话草稿态，新建态整行置灰 */}
        <div
          className={cn(
            'flex w-full items-center gap-2.5 px-3 py-2',
            isCreating && 'opacity-50'
          )}
        >
          <MessagesSquare className="h-[18px] w-[18px] text-muted-foreground" />
          <span className="flex-1 truncate text-left text-title-section text-muted-foreground">
            {t('sessionSidebar.sessions')}
          </span>
          <button
            onClick={() => requestLeaveAgentEditor(onNewChat)}
            disabled={isCreating}
            title={t('sessionSidebar.newChat')}
            className="-mr-1 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 普通会话列表，平铺无分组，占据底部剩余空间；滚动条隐藏，边缘渐隐指示可滚方向 */}
      <div
        ref={scrollRef}
        className="scroll-hidden min-h-0 overflow-y-auto px-2"
        style={{
          flexGrow: 1,
          flexBasis: 0,
          maskImage,
          WebkitMaskImage: maskImage,
        }}
      >
        <div className="pb-1">
          {isCreating || regularSessions.length === 0 ? (
            <div className="px-8 py-3 text-caption text-muted-foreground">
              {emptyText}
            </div>
          ) : (
            regularSessions.map((session) => (
              <SessionItem
                key={session.id}
                session={session}
                isActive={
                  currentSessionId === session.id && activeNav === 'chat'
                }
                onSelect={handleItemSelect}
                onDelete={handleDeleteSession}
                onRename={handleRenameSession}
              />
            ))
          )}
        </div>
      </div>
    </aside>
  );
};
