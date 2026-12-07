/**
 * @file mini/MiniTools.tsx
 * @description 小窗立绘左边的竖排按钮，从上到下是头像、聊天、喇叭
 * 贴在小窗里面靠左沿，和输入框的左边对齐，默认一直在，悬停显示打开以后鼠标挪到小窗上才出现，挪开收起，显隐由父容器加 mini-hov 类决定
 * 整排停在输入框的上面，底边离输入框的上沿留 TOOL_GAP，和左右两边的 8 一样。输入框长高或者出了附件卡片时盖在按钮前面
 * 头像点了弹出换 agent 的菜单，用 radix 的 DropdownMenu，菜单在竖排按钮的右边，下面放不下时它自己往上翻
 * 聊天点了显示或者藏起气泡，气泡开着的时候它是亮的。喇叭是声音开关，开着的时候也是亮的
 * 亮是主色的实底加浅色描边，挪上去垫一层淡主色，按钮的大小不变，按下也不变
 * 关小窗不在竖排里，走小窗右键菜单里的隐藏小窗，位置由主进程记住
 * 悬停显示和小窗置顶也不占竖排的位置，改它们在主窗口的设置页、托盘的右键菜单或者小窗自己的右键菜单。立绘半身还是全身只在主窗口的设置页里切
 */

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { MessageCircle, Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MINI_WINDOW } from '@shared/mini-window';
import { cn } from '../lib/utils';
import { AgentAvatar } from '../components/common/AgentAvatar';
import { useAgentStore } from '../stores/agentStore';
import { useVoiceStore } from '../stores/voiceStore';
import { useMiniStore } from './miniStore';
import { BAND } from './geometry';

/** 竖排的底边离输入框的上沿多少，和左右两边的 8 一样 */
const TOOL_GAP = 8;

/** 竖排按钮共用的类，开着时换成实底 */
function toolClass(active: boolean): string {
  return cn(
    'mini-tool w-8 h-8 rounded-full mini-surface flex items-center justify-center transition-all',
    active ? 'mini-tool-on' : 'text-white/90'
  );
}

interface ToolButtonProps {
  /** 开关类的按钮传开着没，点亮着。只做动作的按钮不传 */
  active?: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}

function ToolButton({ active, onClick, title, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={toolClass(!!active)}
    >
      {children}
    </button>
  );
}

export function MiniTools() {
  const { t } = useTranslation();
  const agents = useAgentStore((s) => s.agents);
  const agent = useAgentStore((s) => s.currentAgent);
  const bubbleVisible = useMiniStore((s) => s.bubbleVisible);
  const toggleBubble = useMiniStore((s) => s.toggleBubble);
  const setAgentId = useMiniStore((s) => s.setAgentId);
  const voiceEnabled = useVoiceStore((s) => s.voiceEnabled);
  const toggleVoice = useVoiceStore((s) => s.toggleVoice);

  return (
    <div
      className="mini-reveal absolute flex flex-col gap-1"
      style={{ left: 8, bottom: MINI_WINDOW.height - BAND.inputTop + TOOL_GAP }}
    >
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          title={t('mini.switchAgent')}
          aria-label={t('mini.switchAgent')}
          className={toolClass(false)}
        >
          {agent && <AgentAvatar agent={agent} className="w-[26px] h-[26px]" />}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            side="right"
            align="start"
            sideOffset={4}
            className="mini-surface w-[132px] rounded-[10px] p-1 z-50"
          >
            {agents.map((item) => (
              <DropdownMenu.Item
                key={item.id}
                onSelect={() => setAgentId(item.id)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-caption text-left outline-none cursor-pointer data-[highlighted]:bg-white/10',
                  item.id === agent?.id
                    ? 'bg-primary/10 text-primary'
                    : 'text-white'
                )}
              >
                <AgentAvatar agent={item} className="w-5 h-5" />
                <span className="truncate">{item.name}</span>
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ToolButton
        active={bubbleVisible}
        onClick={toggleBubble}
        title={t('mini.bubbleToggle')}
      >
        <MessageCircle className="w-4 h-4" />
      </ToolButton>
      <ToolButton
        active={voiceEnabled}
        onClick={() => void toggleVoice()}
        title={t('header.voice')}
      >
        {voiceEnabled ? (
          <Volume2 className="w-4 h-4" />
        ) : (
          <VolumeX className="w-4 h-4" />
        )}
      </ToolButton>
    </div>
  );
}
