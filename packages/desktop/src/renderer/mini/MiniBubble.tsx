/**
 * @fileoverview 小窗的回复气泡，上面永远是最新的一条，回复是写完了一整条一起出来的
 * 贴着头往上长，最高 128 不出小窗的上沿，长过在气泡里滚动不画滚动条，动效的时长和距离照陪伴界面的回复气泡
 * 不自己收起，点立绘或者左边的聊天按钮显示或藏起，上面没有叉，点链接和代码块的复制按钮不算展开也不拖窗，右键出复制的菜单而动向条上不出
 */

import { useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MINI_WINDOW } from '@shared/mini-window';
import { cn } from '../lib/utils';
import { logger } from '../lib/logger';
import { Markdown } from '../components/common/Markdown';
import { lastRepliedMessage } from '../components/companion/CompanionReplyBubble';
import { useScrollFade } from '../hooks/useScrollFade';
import { useChatStore } from '../stores/chatStore';
import type { UIMessage } from '../types/chat';
import {
  Dots,
  liveRunLabel,
  phaseIcon,
  type LiveRunState,
} from '../components/chat/LiveStripModel';
import { BAND, FADE_SIZE } from './geometry';
import { MiniReplyExpanded } from './MiniReplyExpanded';
import { ReplyContextMenu } from './ReplyContextMenu';
import { useMiniStore } from './miniStore';

/** 气泡最高，长满时上沿离小窗顶边还有 6 */
const BUBBLE_MAX_H = 128;

const EMPTY_MESSAGES: UIMessage[] = [];

interface MiniBubbleProps {
  /** 小窗内容的根节点，展开的那一块挂进它，跟着缩放 */
  container: React.RefObject<HTMLDivElement | null>;
  /** 拖窗和点击的分流在 useWindowDrag 里 */
  onPointerDown: (e: React.PointerEvent) => void;
}

/** 运行期的动向条，图标与文案和主窗口顶栏下那一行同源，失败步红字不带圆点 */
function LivePill({
  liveRun,
  label,
}: {
  liveRun: LiveRunState;
  label: string;
}) {
  const PhaseIcon = phaseIcon(liveRun);
  const failed = liveRun.steps[liveRun.steps.length - 1]?.failed;
  return (
    <div className="mini-surface flex h-11 items-center justify-center gap-2 rounded-[20px] px-4">
      <PhaseIcon
        className={cn(
          'w-[13px] h-[13px] shrink-0',
          failed ? 'text-red-400' : 'text-primary'
        )}
      />
      <span
        className={cn(
          'min-w-0 text-caption truncate',
          failed ? 'font-semibold text-red-400' : 'font-medium text-white'
        )}
      >
        {label}
      </span>
      {!failed && <Dots />}
    </div>
  );
}

/**
 * 气泡里放正文的那一块，深色的面和里面放字的那一层
 * 渐隐的 hook 放在这一块自己身上。换气泡时旧的要演完退场才卸载，新的已经挂上，一条气泡各带一份就互不相干
 * @param overflow - 字长过了最高，鼠标挪上去右上角出一个小箭头
 */
function BubbleBody({
  text,
  maxHeight,
  overflow,
}: {
  text: string;
  maxHeight: number;
  overflow: boolean;
}) {
  const { scrollRef, maskImage, canScrollUp, canScrollDown } =
    useScrollFade(FADE_SIZE);
  const setBubbleOverflow = useMiniStore((s) => s.setBubbleOverflow);
  const overflows = canScrollUp || canScrollDown;
  useEffect(() => {
    setBubbleOverflow(overflows);
  }, [overflows, setBubbleOverflow]);

  return (
    // 面是竖向的 flex 容器并裁掉溢出，放字的那一层被面的最高限住，尾巴在面的外面不受影响
    <div
      className="mini-surface mini-ink relative flex flex-col overflow-hidden rounded-[20px] group/bubble"
      style={{ maxHeight }}
    >
      <div
        ref={scrollRef}
        style={{ maskImage, WebkitMaskImage: maskImage }}
        className="scroll-hidden overflow-y-auto px-[18px] py-1.5 text-caption leading-relaxed text-white cursor-pointer"
      >
        <Markdown content={text} variant="mini" />
      </div>
      {overflow && (
        // 照主窗口实时步骤的行
        <ArrowUpRight
          aria-hidden
          className="absolute right-2 top-1.5 w-3 h-3 text-white/70 opacity-0 group-hover/bubble:opacity-100 transition-opacity pointer-events-none"
        />
      )}
    </div>
  );
}

/** 气泡本体，三种状态。运行期是动向条，空闲有回复是正文，空闲且整个会话没有回复就不渲染 */
export function MiniBubble({ container, onPointerDown }: MiniBubbleProps) {
  const { t } = useTranslation();
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const messages = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.messages ?? EMPTY_MESSAGES)
      : EMPTY_MESSAGES
  );
  const liveRun = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.liveRun ?? null)
      : null
  );
  const visible = useMiniStore((s) => s.bubbleVisible);
  const expanded = useMiniStore((s) => s.bubbleExpanded);
  const overflow = useMiniStore((s) => s.bubbleOverflow);
  const lastAgent = useMemo(() => lastRepliedMessage(messages), [messages]);
  const text = lastAgent?.content ?? '';
  // 回完 liveRun 清空，key 从运行期换成落盘那一条的 id，气泡重新挂载，从头看
  const key = liveRun ? 'live' : (lastAgent?.id ?? 'none');
  const hasReply = liveRun !== null || lastAgent !== null;
  // 展开着的时候小气泡收起，不然它会从大块的半透明底上透出影子
  const show = visible && !expanded && hasReply;

  // 每步动向进框留一条日志，空闲回退的目标换了一条也留一条，排查时看得出数据链路
  useEffect(() => {
    if (liveRun) logger.info('MiniBubble', `live: ${liveRunLabel(t, liveRun)}`);
  }, [liveRun, t]);
  useEffect(() => {
    if (lastAgent) logger.info('MiniBubble', `idle reply: ${lastAgent.id}`);
  }, [lastAgent]);

  useEffect(() => {
    if (useMiniStore.getState().bubbleExpanded) {
      logger.info(
        'MiniBubble',
        'reply expanded collapsed, reason=bubble changed'
      );
      useMiniStore.getState().setBubbleExpanded(false);
    }
  }, [key, visible]);

  return (
    <>
      <AnimatePresence initial={false}>
        {show && (
          <ReplyContextMenu key={key} text={text} disabled={liveRun !== null}>
            <motion.div
              className="absolute"
              onPointerDown={onPointerDown}
              style={{
                left: '7.5%',
                right: '7.5%',
                zIndex: 4,
                bottom: MINI_WINDOW.height - BAND.bubbleH,
              }}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{
                opacity: 0,
                y: 8,
                transition: { duration: 0.2, ease: 'easeOut' },
              }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
            >
              {liveRun ? (
                <LivePill liveRun={liveRun} label={liveRunLabel(t, liveRun)} />
              ) : (
                <BubbleBody
                  text={text}
                  maxHeight={Math.min(BUBBLE_MAX_H, BAND.bubbleH)}
                  overflow={overflow}
                />
              )}
              {/* 气泡尾巴，一个旋转 45 度的小方块，压在气泡下沿的正中 */}
              <span
                aria-hidden
                className="absolute left-1/2 -bottom-[5px] -ml-[5px] w-[10px] h-[10px] rotate-45 rounded-[2px]"
                style={{ background: 'rgba(10, 10, 10, 0.6)' }}
              />
            </motion.div>
          </ReplyContextMenu>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {expanded &&
          visible &&
          hasReply &&
          liveRun === null &&
          container.current && (
            <MiniReplyExpanded
              key="expanded"
              content={text}
              container={container.current}
              onClose={() => useMiniStore.getState().setBubbleExpanded(false)}
            />
          )}
      </AnimatePresence>
    </>
  );
}
