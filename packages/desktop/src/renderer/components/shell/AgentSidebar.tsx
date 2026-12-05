/**
 * @file src/renderer/components/shell/AgentSidebar.tsx
 * @description 左侧 Agent 列表侧边栏，展示所有 Agent 头像、添加按钮、小窗入口、设备入口、远程访问入口和设置入口。
 * 选中态使用 framer-motion 共享布局动画，切换 Agent 时白色卡片和蓝色竖条弹性滑动，新建 Agent 时滑到添加按钮。
 * 名下有会话运行的头像外挂全圈呼吸运行圈，数据来自运行族广播维护的 runningAgents。
 * 两颗连接入口用图标本身的颜色做指示：设备图标跟当前连接且本机恒灰，路由器图标跟本机隧道的四态。
 * 底部齿轮在有新版本或下载完成时右上角亮未读点，数据来自 updateStore。
 * 启动引导期间只渲染真实角色，不为引导造预览条目。首次打开不可跳过，头像点击不响应，加号与底部入口不渲染。
 * 主动打开时任何入口都先关引导再走原来的路。高亮只落在主角对应的真实角色上，主角还是模板预览时谁也不高亮。
 */
import React, { useEffect, useState } from 'react';
import {
  Settings,
  Plus,
  Compass,
  MonitorSmartphone,
  Router,
  Loader2,
  Bot,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { cn } from '../../lib/utils';
import { logger } from '../../lib/logger';
import { landingCharacterAgentId } from '../../lib/landing';
import { useAgentStore } from '../../stores/agentStore';
import { useViewStore } from '../../stores/viewStore';
import { useTunnelStore } from '../../stores/tunnelStore';
import { useChatStore } from '../../stores/chatStore';
import { useCurrentDevice } from '../../stores/connectionStore';
import { useUpdatePending } from '../../stores/updateStore';
import { useScrollFade } from '../../hooks/useScrollFade';
import { AgentAvatar } from '../common/AgentAvatar';
import { UnreadDot } from '../ui/StatusDot';
import { ServerManagerModal } from './ServerManagerModal';
import { DeviceListPopover } from './DeviceListPopover';
import { DeviceManageModal } from './DeviceManageModal';

interface AgentSidebarProps {}

/** 选中态白色卡片和蓝色竖条的弹簧动画参数 */
const springTransition = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 35,
};

/** 选中态白色卡片与蓝色竖条，layoutId 让高亮在 Agent 头像与添加按钮之间弹性滑动 */
const SelectedHighlight: React.FC = () => (
  <>
    {/* 选中态白色卡片，通过 layoutId 在 Agent 头像与添加按钮之间弹性滑动 */}
    <motion.div
      layoutId="agent-selected-bg"
      transition={springTransition}
      className="absolute left-0 top-2 bottom-2 right-3 rounded-r-2xl bg-background shadow-soft"
    />
    {/* 选中态蓝色竖条，跟随卡片一起滑动 */}
    <motion.div
      layoutId="agent-selected-bar"
      transition={springTransition}
      className="absolute left-0 top-2 bottom-2 w-1 bg-primary rounded-r z-10"
    />
  </>
);

/** 设备图标的连接取色档位，灰为本机常态，绿为远程在线，黄为连接过程，红为异常 */
type ConnTone = 'idle' | 'ok' | 'busy' | 'error';

const connToneClass: Record<ConnTone, string> = {
  idle: 'text-muted-foreground',
  ok: 'text-green-500',
  busy: 'text-yellow-500',
  error: 'text-red-500',
};

/** 路由图标的隧道状态档位，灰为未启动，橙为地址不可达，黄为等手机，绿为全就绪 */
type TunnelIconStatus =
  | 'tunnel_off'
  | 'tunnel_unhealthy'
  | 'waiting_for_mobile'
  | 'all_good';

const tunnelIconConfig: Record<
  TunnelIconStatus,
  { color: string; titleKey: string }
> = {
  tunnel_off: {
    color: 'text-muted-foreground',
    titleKey: 'server.tunnelNotStarted',
  },
  tunnel_unhealthy: {
    color: 'text-orange-500',
    titleKey: 'server.tunnelUnreachable',
  },
  waiting_for_mobile: {
    color: 'text-yellow-500',
    titleKey: 'server.waitingForPhone',
  },
  all_good: { color: 'text-green-500', titleKey: 'server.allConnected' },
};

/**
 * 根据隧道状态、健康度和手机在线推导路由图标状态。
 * 判断优先级：隧道开启 > 隧道健康 > 手机在线
 */
function deriveTunnelIconStatus(
  tunnelStatus: string,
  tunnelHealth: string,
  mobileOnline: boolean
): TunnelIconStatus {
  if (tunnelStatus !== 'running') return 'tunnel_off';
  if (tunnelHealth === 'unhealthy') return 'tunnel_unhealthy';
  if (!mobileOnline) return 'waiting_for_mobile';
  return 'all_good';
}

/**
 * Agent 列表侧边栏组件，渲染 Agent 头像列表并提供切换和添加操作。
 * 选中 Agent 时通过 framer-motion layoutId 实现弹性滑动切换动画。
 */
export const AgentSidebar: React.FC<AgentSidebarProps> = () => {
  const { t } = useTranslation();
  const { agents, currentAgent, switchAgent, unreadAgentIds } = useAgentStore();
  const currentView = useViewStore((s) => s.currentView);
  const setView = useViewStore((s) => s.setView);
  const openAgentEditor = useViewStore((s) => s.openAgentEditor);
  const requestLeaveAgentEditor = useViewStore(
    (s) => s.requestLeaveAgentEditor
  );
  /** 新建 Agent 时选中态让给添加按钮，只订阅这一个布尔值，草稿字段的输入不重渲染本组件 */
  const isCreating = useViewStore((s) => s.agentDraft?.agentId === null);
  /** 引导打开时只读不写，主角只在第一页换 */
  const landingMode = useViewStore((s) => s.landing.mode);
  const landingStatus = useViewStore((s) => s.landing.status);
  const landingCharacter = useViewStore((s) => s.landing.character);
  const closeLanding = useViewStore((s) => s.closeLanding);
  const [devicePopoverOpen, setDevicePopoverOpen] = useState(false);
  const [deviceManageOpen, setDeviceManageOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  /** 小窗开着没，挂载时查一次，之后靠主进程推送 */
  const [miniOpen, setMiniOpen] = useState(false);

  const tunnelStatus = useTunnelStore((s) => s.status);
  const tunnelHealth = useTunnelStore((s) => s.health);
  const mobileOnline = useTunnelStore((s) => s.mobileDeviceIds.size > 0);
  const connectionStatus = useChatStore((s) => s.connectionStatus);
  const runningAgents = useChatStore((s) => s.runningAgents);
  const { remote } = useCurrentDevice();
  const updatePending = useUpdatePending();
  /** 头像列表隐藏滚动条，边缘渐隐指示可滚方向，与会话栏同一套 */
  const { scrollRef, maskImage } = useScrollFade();

  useEffect(() => {
    void window.api?.miniWindow.getState().then(setMiniOpen);
    return window.api?.miniWindow.onChanged(setMiniOpen);
  }, []);

  /**
   * 设备图标的取色由本机身份与连接状态合成。
   * 本机恒灰作身份信号，远程按连接状态取色，syncing 不参与角标。
   */
  const deviceTone: ConnTone = !remote
    ? 'idle'
    : connectionStatus === 'connected'
      ? 'ok'
      : connectionStatus === 'connecting' || connectionStatus === 'reconnecting'
        ? 'busy'
        : 'error';

  /**
   * 路由图标的取色由隧道状态、健康度与手机在线合成。
   * 未启动恒灰，跑通后按健康度与手机在线分橙黄绿。
   */
  const tunnelIcon =
    tunnelIconConfig[
      deriveTunnelIconStatus(tunnelStatus, tunnelHealth, mobileOnline)
    ];

  /** 首次打开不可跳过，用户不能从这里离开引导 */
  const firstRun = landingMode === 'first-run';
  /** 引导打开时高亮主角对应的真实角色，主角还是模板预览时谁也不高亮。引导没开时高亮当前角色 */
  const highlightedAgentId = landingMode
    ? landingStatus && landingCharacter
      ? landingCharacterAgentId(landingStatus, landingCharacter)
      : null
    : (currentAgent?.id ?? null);

  /** 主动打开时侧栏的任何入口都先关引导再走原来的路 */
  const leaveLanding = () => {
    if (!landingMode) return;
    logger.info('[Landing] sidebar left replay landing');
    closeLanding();
  };

  /**
   * 点击 Agent 头像切换到对应 Agent，如果在非聊天视图则同时切回聊天。编辑期间经离开守卫。
   * 首次打开时不响应并落日志，主动打开时先关引导。
   */
  const handleAgentClick = (id: string) => {
    if (firstRun) {
      logger.info('[Landing] sidebar avatar click ignored during first-run', {
        agentId: id,
      });
      return;
    }
    leaveLanding();
    requestLeaveAgentEditor(() => {
      if (currentView !== 'chat') {
        setView('chat');
      }
      void switchAgent(id);
    });
  };

  /** 点击添加按钮，打开空白 Agent 编辑页面。已在编辑时经离开守卫重置草稿 */
  const handleAddClick = () => {
    leaveLanding();
    requestLeaveAgentEditor(() => openAgentEditor(null));
  };

  /** 切换到设置视图 */
  const handleOpenSettings = () => {
    leaveLanding();
    setView('settings');
  };

  return (
    <aside className="w-[72px] h-full bg-gradient-to-b from-muted via-muted to-muted/60 border-r border-border flex flex-col shrink-0">
      <div
        ref={scrollRef}
        className="min-h-0 scroll-hidden overflow-y-auto py-2"
        style={{
          flexGrow: 1,
          flexBasis: 0,
          maskImage,
          WebkitMaskImage: maskImage,
        }}
      >
        {/* 内层包住整段内容，useScrollFade 只观察容器的第一个子元素，条目增减靠它触发 */}
        <div className="pb-1">
          {agents.map((agent) => {
            const isSelected = !isCreating && highlightedAgentId === agent.id;
            const isRunning = runningAgents.includes(agent.id);
            return (
              <div key={agent.id} className="relative">
                <button
                  onClick={() => handleAgentClick(agent.id)}
                  className="w-full h-auto py-3 flex flex-col items-center relative"
                >
                  {isSelected && <SelectedHighlight />}
                  <div className="relative z-10 inline-flex">
                    {/* 运行圈外扩 3pt 绝对定位，全圈呼吸，运行族广播起停 */}
                    {isRunning && (
                      <svg
                        viewBox="0 0 46 46"
                        className="pointer-events-none absolute -inset-[3px] h-[46px] w-[46px]"
                        aria-hidden="true"
                      >
                        <circle
                          cx="23"
                          cy="23"
                          r="22"
                          fill="none"
                          strokeWidth="2"
                          className="agent-running-ring"
                        />
                      </svg>
                    )}
                    <AgentAvatar agent={agent} size="md" />
                    {unreadAgentIds.includes(agent.id) && (
                      <UnreadDot className="absolute -top-0.5 -right-0.5" />
                    )}
                  </div>
                </button>
              </div>
            );
          })}

          {/* 首次打开时角色列表本来就是空的，加号与底部入口整块不渲染 */}
          {!firstRun && (
            <button
              onClick={handleAddClick}
              className="relative w-full h-auto py-3 flex flex-col items-center text-muted-foreground rounded-md transition-colors hover:bg-accent"
            >
              {isCreating && <SelectedHighlight />}
              <div className="w-10 h-10 rounded-lg border-2 border-dashed border-muted-foreground/30 flex items-center justify-center">
                <Plus className="w-5 h-5" />
              </div>
            </button>
          )}
        </div>
      </div>

      {!firstRun && (
        <div className="border-t border-border p-2 flex flex-col gap-1">
          {/* 小窗入口：开着时亮绿，绿和设备在线是同一个，提示文字跟着开关换 */}
          <button
            onClick={() => {
              leaveLanding();
              void window.api?.miniWindow.toggle();
            }}
            title={miniOpen ? t('mini.close') : t('mini.open')}
            aria-label={t('mini.mode')}
            aria-pressed={miniOpen}
            className={cn(
              'w-full flex flex-col items-center py-2 rounded transition-colors',
              miniOpen
                ? 'text-green-500'
                : 'text-muted-foreground hover:bg-muted'
            )}
          >
            <Bot className="w-5 h-5" />
          </button>

          <button
            onClick={() => {
              leaveLanding();
              setView('marketplace');
            }}
            className={cn(
              'w-full flex flex-col items-center py-2 rounded transition-colors',
              currentView === 'marketplace'
                ? 'bg-background shadow-inner'
                : 'text-muted-foreground hover:bg-muted'
            )}
          >
            <Compass className="w-5 h-5" />
          </button>

          {/* 设备入口：图标本体颜色跟出站连接，本机恒灰，点开设备清单浮层 */}
          <div className="relative">
            <button
              onClick={() => {
                leaveLanding();
                setDevicePopoverOpen((v) => !v);
              }}
              title={t('device.title')}
              className={cn(
                'w-full flex flex-col items-center py-2 rounded transition-colors hover:bg-muted',
                connToneClass[deviceTone]
              )}
            >
              {deviceTone === 'busy' ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <MonitorSmartphone className="w-5 h-5" />
              )}
            </button>
            {devicePopoverOpen && (
              <DeviceListPopover
                onClose={() => setDevicePopoverOpen(false)}
                onOpenDeviceManage={() => setDeviceManageOpen(true)}
              />
            )}
          </div>

          {/* 远程访问入口：图标颜色跟入站隧道的四态，本机服务端常驻随时可操作 */}
          <button
            onClick={() => {
              leaveLanding();
              setServerModalOpen(true);
            }}
            title={t(tunnelIcon.titleKey)}
            className={cn(
              'w-full flex flex-col items-center py-2 rounded transition-colors hover:bg-muted',
              tunnelIcon.color
            )}
          >
            <Router className="w-5 h-5" />
          </button>

          <DeviceManageModal
            isOpen={deviceManageOpen}
            onClose={() => setDeviceManageOpen(false)}
          />
          <ServerManagerModal
            isOpen={serverModalOpen}
            onClose={() => setServerModalOpen(false)}
          />
          <button
            onClick={handleOpenSettings}
            className={cn(
              'w-full flex flex-col items-center py-2 rounded transition-colors',
              currentView === 'settings'
                ? 'bg-background shadow-inner'
                : 'text-muted-foreground hover:bg-muted'
            )}
          >
            <span className="relative">
              <Settings className="w-5 h-5" />
              {updatePending && (
                <UnreadDot className="absolute -top-0.5 -right-0.5" />
              )}
            </span>
          </button>
        </div>
      )}
    </aside>
  );
};
