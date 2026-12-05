/**
 * @file mini/MiniReplyExpanded.tsx
 * @description 回复气泡展开以后的那一块
 * 用的是主窗口实时步骤浮层同一个底座，radix Dialog 经 Dialog 包装，动画、Esc、点外面、焦点圈都是现成的，差的是位置和颜色
 * 头上一行从左到右三样，带图标的「回复内容」标签、复制全文的按钮、最右的叉，下面直接是整段文字，放不下在里面滚，两头各 24 渐隐
 * 按住头上一行挪是拖窗，按下没挪就松开什么都不做，按在按钮和链接上不拖，规则在 useWindowDrag 里。正文不拖窗，它用来选字
 * 小窗根上全局禁了选字，正文这一处单独放开，选中的字右键菜单里有一项复制
 * 浮层挂进带缩放的那一层而不是 body，fixed 定位以那一层为准，窗口缩放时它跟着变
 */

import { useTranslation } from 'react-i18next';
import { MessageSquare, X } from 'lucide-react';
import { Markdown } from '../components/common/Markdown';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '../components/ui/Dialog';
import {
  CopyButton,
  MINI_COPIED_DURATION_MS,
} from '../components/ui/CopyButton';
import { useScrollFade } from '../hooks/useScrollFade';
import { useWindowDrag } from '../hooks/useWindowDrag';
import { logger } from '../lib/logger';
import { DRAG_THRESHOLD_PX, FADE_SIZE } from './geometry';
import { ReplyContextMenu } from './ReplyContextMenu';

/** 头上一行里复制钮和叉共用的样子，28 乘 28 */
const HEADER_BUTTON =
  'w-7 h-7 rounded-md grid place-items-center transition-colors text-white/65 hover:text-white hover:bg-white/10';

/** 展开那块的收起原因，排查时能看出是哪条路收的 */
type CollapseReason = 'close button' | 'escape' | 'outside';

interface MiniReplyExpandedProps {
  /** 这一条回复的原文，带着 Markdown 记号 */
  content: string;
  /** 小窗内容的根节点，浮层挂进它，跟着缩放 */
  container: HTMLElement;
  onClose: () => void;
}

/** 展开的那一块。左 8 上 8 宽 234，下沿停在 367，离输入框段的上沿还有 6，底部偏移的 73 就是这么来的 */
export function MiniReplyExpanded({
  content,
  container,
  onClose,
}: MiniReplyExpandedProps) {
  const { t } = useTranslation();
  const { scrollRef, maskImage } = useScrollFade(FADE_SIZE);

  /** 三条收起的路都经这里，各记一条原因 */
  const collapse = (reason: CollapseReason): void => {
    logger.info('MiniBubble', `reply expanded collapsed, reason=${reason}`);
    onClose();
  };

  /** 按住头上一行挪是拖窗，按下没挪就松开什么都不做，按在按钮和链接上 hook 直接放过 */
  const onPointerDown = useWindowDrag({ threshold: DRAG_THRESHOLD_PX });

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        portalContainer={container}
        overlayClassName="bg-black/20"
        hideClose
        onEscapeKeyDown={() => collapse('escape')}
        onPointerDownOutside={() => collapse('outside')}
        className="mini-surface mini-ink mini-expand left-2 top-2 right-2 bottom-[73px] translate-x-0 translate-y-0 flex flex-col w-auto max-w-none gap-0 rounded-[18px] sm:rounded-[18px] border-white/10 p-3 shadow-none"
      >
        {/* 拖窗只挂头上一行，标签和旁边的空白都能拖。正文不挂，按下不能被拦，它要选字 */}
        <div
          className="flex items-center flex-none"
          onPointerDown={onPointerDown}
        >
          {/* 用标题当标签，视觉上是一个徽章，可访问性检查也要它 */}
          <DialogTitle className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2 py-1 text-micro font-medium text-white/75">
            <MessageSquare className="w-3 h-3" />
            {t('live.replyMessage')}
          </DialogTitle>
          <CopyButton
            text={content}
            copiedDuration={MINI_COPIED_DURATION_MS}
            title={t('live.copy')}
            aria-label={t('live.copy')}
            className={`${HEADER_BUTTON} ml-1`}
          />
          <DialogClose asChild>
            <button
              type="button"
              title={t('live.collapse')}
              aria-label={t('live.collapse')}
              onClick={() => collapse('close button')}
              className={`${HEADER_BUTTON} ml-auto`}
            >
              <X className="w-4 h-4" />
            </button>
          </DialogClose>
        </div>
        <ReplyContextMenu text={content}>
          <div
            ref={scrollRef}
            style={{ maskImage, WebkitMaskImage: maskImage }}
            className="scroll-hidden flex-1 min-h-0 mt-2 overflow-y-auto py-1 text-content leading-relaxed select-text"
          >
            <Markdown content={content} variant="mini" />
          </div>
        </ReplyContextMenu>
      </DialogContent>
    </Dialog>
  );
}
