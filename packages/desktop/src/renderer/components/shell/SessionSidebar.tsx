/**
 * @file src/renderer/components/shell/SessionSidebar.tsx
 * @description 会话列表侧边栏，展示当前 Agent 的常驻聊天入口、任务会话列表及底部资源入口。
 * 信息架构：Header → 聊天入口 → 分隔线 → 记忆/任务/工具/技能 → 分隔线 →
 * 「会话」标题行 → 平铺会话列表（钉底）。
 * 「会话」标题行右侧提供新对话按钮，走 App 的懒创建链路进入草稿态。
 * 会话列表隐藏滚动条，由 useScrollFade 的边缘渐隐提供滚动位置指示。
 * 整体宽度由外层 react-resizable-panels 控制，自身使用 w-full 跟随面板实际尺寸。
 * Agent 编辑器打开期间头部改读 viewStore.agentDraft，新建态下正文四区置灰、列表只留提示。
 */

import React, { useEffect } from 'react';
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

/** 底部资源导航项 */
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
      'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg relative transition-colors disabled:opacity-50 disabled:pointer-events-none',
      active
        ? 'bg-muted text-foreground'
        : 'text-muted-foreground hover:bg-muted'
    )}
  >
    {active && (
      <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-primary rounded-r" />
    )}
    <Icon className="w-[18px] h-[18px]" />
    <span className="flex-1 text-left text-title-section truncate">
      {label}
    </span>
  </button>
);

interface SessionSidebarProps {
  /** 进入新对话草稿态的回调，由 App 的懒创建链路提供 */
  onNewChat: () => void;
}

/**
 * 会话列表侧边栏组件。
 * 侧栏整体的收起与展开由 viewStore.sessionSidebarCollapsed 管理，开关位于 TitleBar。
 */
export const SessionSidebar: React.FC<SessionSidebarProps> = ({
  onNewChat,
}) => {
  const { t } = useTranslation();
  const {
    sessions,
    currentSession,
    switchSession,
    deleteSessionById,
    updateSessionTitle,
    loadSessions,
    sessionPreviews,
  } = useSessionStore();

  const { currentAgent } = useAgentStore();
  const { scrollRef, maskImage } = useScrollFade();
  const activeNav = useViewStore((s) => s.activeNav);
  const setActiveNav = useViewStore((s) => s.setActiveNav);
  const openAgentEditor = useViewStore((s) => s.openAgentEditor);
  const requestLeaveAgentEditor = useViewStore(
    (s) => s.requestLeaveAgentEditor
  );
  /**
   * 编辑期间头部改读草稿。只订阅头部用到的几个基本值，
   * 系统提示词等其余字段的输入不会重渲染本组件。
   */
  const draftAgentId = useViewStore((s) => s.agentDraft?.agentId);
  const draftName = useViewStore((s) => s.agentDraft?.name);
  const draftDescription = useViewStore((s) => s.agentDraft?.description);
  const draftAvatarHash = useViewStore((s) => s.agentDraft?.avatarHash);
  const draftAvatarPreviewUrl = useViewStore(
    (s) => s.agentDraft?.avatarPreviewUrl
  );
  const editing = draftAgentId !== undefined;
  /** 新建态下正文四区置灰、列表只留提示，不展示上一个 Agent 的任何内容 */
  const isCreating = draftAgentId === null;

  const filteredSessions = isCreating
    ? []
    : currentAgent
      ? sessions.filter((s) => s.agentId === currentAgent.id)
      : sessions;

  const chatSession = filteredSessions.find((s) => s.id.startsWith('chat'));
  const regularSessions = useRegularSessions(filteredSessions);

  // 聊天入口的运行腿取全局广播集合,本机状态兜底,信号位收敛运行与未读两信号
  const chatSessionId = chatSession?.id;
  const chatRunning = useChatStore((s) =>
    chatSessionId
      ? s.runningSessions.includes(chatSessionId) ||
        (s.sessionStates.get(chatSessionId)?.isLoading ?? false)
      : false
  );
  const isChatOnStage =
    Boolean(chatSession) &&
    currentSession?.id === chatSessionId &&
    activeNav === 'chat';

  useEffect(() => {
    if (currentAgent) {
      loadSessions(currentAgent.id);
    }
  }, [currentAgent, loadSessions]);

  /** 切换到指定会话，并返回聊天视图 */
  const handleSelectSession = async (id: string) => {
    if (currentAgent) {
      await switchSession(currentAgent.id, id);
      setActiveNav('chat');
    }
  };

  /** 删除指定会话 */
  const handleDeleteSession = async (id: string) => {
    if (currentAgent) {
      await deleteSessionById(currentAgent.id, id);
    }
  };

  /** 重命名指定会话的标题 */
  const handleRenameSession = async (id: string, title: string) => {
    if (currentAgent) {
      await updateSessionTitle(currentAgent.id, id, title);
    }
  };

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
    (chatSession &&
      (sessionPreviews[chatSession.id] || chatSession.lastMessage)) ||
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
        <div className="w-11 h-11 rounded-full flex items-center justify-center text-content font-medium bg-muted text-foreground">
          ?
        </div>
      )}
      <div className="min-w-0 flex-1 text-left">
        <div
          className={cn(
            'font-semibold text-title-section truncate',
            isCreating && !draftName
              ? 'text-muted-foreground'
              : 'text-foreground'
          )}
        >
          {headerName}
        </div>
        <div className="text-content text-muted-foreground truncate">
          {headerDescription}
        </div>
      </div>
      {!editing && (
        <ChevronRight className="w-5 h-5 text-muted-foreground shrink-0" />
      )}
    </>
  );

  return (
    <aside className="h-full w-full bg-gradient-to-b from-background to-muted/40 flex flex-col overflow-hidden">
      {/* - Header：Agent 信息块。编辑期间是草稿的只读展示，其余时间整块可点击进入编辑 */}
      <div className="h-[65px] px-4 border-b border-border flex items-center shrink-0">
        {editing ? (
          <div className="w-full flex items-center gap-3.5">{headerBody}</div>
        ) : (
          <button
            onClick={() => currentAgent && openAgentEditor(currentAgent)}
            className="w-full flex items-center gap-3.5"
          >
            {headerBody}
          </button>
        )}
      </div>

      {/* 连接横条全幅直角贴两沿，过程播完即压高收起 */}
      <ConnectionStrip />

      {/* - 上半固定区：聊天入口 + 分隔线 + 工具 + 技能 */}
      <div className="px-2 shrink-0">
        {/* 聊天入口，钉顶单独渲染，新建态置灰占位 */}
        {(chatSession || isCreating) && (
          <div className="pt-2">
            <button
              onClick={() =>
                chatSessionId &&
                requestLeaveAgentEditor(() =>
                  handleSelectSession(chatSessionId)
                )
              }
              disabled={isCreating}
              className={cn(
                'w-full flex items-start gap-2.5 px-3 py-2 rounded-lg relative transition-colors disabled:opacity-50 disabled:pointer-events-none',
                isChatOnStage ? 'bg-muted' : 'hover:bg-muted'
              )}
            >
              {isChatOnStage && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-primary rounded-r" />
              )}
              <MessageCircle className="w-[18px] h-[18px] flex-shrink-0 mt-0.5 text-muted-foreground" />
              <div className="flex-1 min-w-0 text-left">
                <span className="text-title-section text-foreground block">
                  {t('sessionSidebar.chat')}
                </span>
                <span className="text-caption text-muted-foreground truncate block">
                  {chatPreview}
                </span>
              </div>
              {/* 信号位贴卡片右上角,前台会话的未读本地抑制不画点 */}
              <SignalSlot
                running={chatRunning}
                unread={Boolean(chatSession?.hasUnread) && !isChatOnStage}
                className="self-start mt-1"
              />
            </button>
          </div>
        )}

        {/* 分隔线 */}
        <div className="mx-1 my-2 border-t border-border" />

        {/* 记忆入口 */}
        <NavItem
          icon={BookHeart}
          label={t('sessionSidebar.memory')}
          active={activeNav === 'memory'}
          disabled={isCreating}
          onClick={() => navigate('memory')}
        />

        {/* 任务入口 */}
        <NavItem
          icon={AlarmClock}
          label={t('sessionSidebar.tasks')}
          active={activeNav === 'tasks'}
          disabled={isCreating}
          onClick={() => navigate('tasks')}
        />

        {/* 工具入口 */}
        <NavItem
          icon={Wrench}
          label={t('sessionSidebar.tools')}
          active={activeNav === 'tools'}
          disabled={isCreating}
          onClick={() => navigate('tools')}
        />

        {/* 技能入口 */}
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
            'w-full flex items-center gap-2.5 px-3 py-2',
            isCreating && 'opacity-50'
          )}
        >
          <MessagesSquare className="w-[18px] h-[18px] text-muted-foreground" />
          <span className="flex-1 text-left text-title-section text-muted-foreground truncate">
            {t('sessionSidebar.sessions')}
          </span>
          <button
            onClick={() => requestLeaveAgentEditor(onNewChat)}
            disabled={isCreating}
            title={t('sessionSidebar.newChat')}
            className="p-1 -mr-1 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:pointer-events-none"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 普通会话列表，平铺无分组，占据底部剩余空间；滚动条隐藏，边缘渐隐指示可滚方向 */}
      <div
        ref={scrollRef}
        className="min-h-0 scroll-hidden px-2 overflow-y-auto"
        style={{
          flexGrow: 1,
          flexBasis: 0,
          maskImage,
          WebkitMaskImage: maskImage,
        }}
      >
        <div className="pb-1">
          {regularSessions.length === 0 ? (
            <div className="px-8 py-3 text-caption text-muted-foreground">
              {emptyText}
            </div>
          ) : (
            regularSessions.map((session) => (
              <SessionItem
                key={session.id}
                session={session}
                isActive={
                  currentSession?.id === session.id && activeNav === 'chat'
                }
                onSelect={(id) =>
                  requestLeaveAgentEditor(() => handleSelectSession(id))
                }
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
