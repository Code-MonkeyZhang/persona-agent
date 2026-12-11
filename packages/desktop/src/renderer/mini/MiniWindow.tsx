/**
 * @fileoverview 小窗根容器，从上到下气泡段、立绘段、输入框段，数在 geometry 里，整体按缩放档位用 transform 放大，原点左上。悬停按根容器矩形判定，透明的地方也算，拖动与点击的分流在 useWindowDrag 里。整个小窗都是文件放置区，挂在 body 的浮层按窗口像素定位不跟着放大，要跟着缩放的浮层得挂进这一层
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MINI_WINDOW } from '@shared/mini-window';
import { cn } from '../lib/utils';
import { logger } from '../lib/logger';
import { MAX_ATTACH_BYTES } from '../lib/attachments';
import { useChatDrop } from '../hooks/useChatDrop';
import { useChatInput } from '../hooks/useChatInput';
import { useAttachments } from '../hooks/useAttachments';
import { useLongTextDrafts } from '../hooks/useLongTextDrafts';
import { useWindowDrag } from '../hooks/useWindowDrag';
import { ToastContainer } from '../components/Toast';
import { useChatStore } from '../stores/chatStore';
import { useSettingsStore } from '../stores/settingsStore';
import { toast } from '../stores/toastStore';
import { DRAG_THRESHOLD_PX, INPUT_MAX_H, MINI_RADIUS } from './geometry';
import { MiniBubble } from './MiniBubble';
import { MiniContextMenu } from './MiniContextMenu';
import { MiniInput } from './MiniInput';
import { MiniStage } from './MiniStage';
import { MiniTools } from './MiniTools';
import { useMiniStore } from './miniStore';

/** 图片和文件混算，比主窗口的 20 少 */
const MINI_MAX_ATTACHMENTS = 6;

export function MiniWindow() {
  const { t } = useTranslation();
  const connectionStatus = useChatStore((s) => s.connectionStatus);
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const generating = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.isLoading ?? false)
      : false
  );
  const miniScale = useSettingsStore((s) => s.miniScale);
  const miniHoverReveal = useSettingsStore((s) => s.miniHoverReveal);
  const [hovered, setHovered] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  const attachments = useAttachments({
    maxCount: MINI_MAX_ATTACHMENTS,
    onLimitReached: () => {
      logger.info(
        'MiniInput',
        `attachment limit reached, max=${MINI_MAX_ATTACHMENTS}`
      );
      toast.info(t('inputBox.attachmentLimit', { max: MINI_MAX_ATTACHMENTS }));
    },
    onOversize: () => {
      logger.info('MiniInput', 'attachment oversize rejected');
      toast.info(
        t('inputBox.fileOversize', { size: MAX_ATTACH_BYTES / 1024 / 1024 })
      );
    },
  });

  const longTexts = useLongTextDrafts();
  /** 附件卡与长文本卡合起来有没有草稿，输入面收不收、空正文能不能发都看它 */
  const hasCards = attachments.items.length > 0 || longTexts.drafts.length > 0;

  /** 发送。上传中挡住，上传失败挡住并保留草稿，成功才进消息。走的是 chatStore.sendMessage 的现有路径，排队是服务端的待注入缓冲。
   *  长文本卡的内容接在正文后面一起发，同样在成功后才清空 */
  const handleSend = useCallback(
    async (content: string): Promise<boolean> => {
      if (attachments.isUploading) {
        logger.warn('MiniInput', 'send blocked, attachments uploading');
        toast.info(t('inputBox.attachmentUploading'));
        return false;
      }
      const settled = await attachments.uploadAll();
      if (!settled) {
        logger.warn('MiniInput', 'send blocked, attachment upload failed');
        toast.info(t('inputBox.sendUploadFailed'));
        return false;
      }
      const text = longTexts.mergeText(content);
      logger.info(
        'MiniInput',
        `sent, textLength=${text.length} attachments=${settled.length} longTextCards=${longTexts.drafts.length}`
      );
      useMiniStore.getState().setBubbleVisible(true);
      void useChatStore.getState().sendMessage(text, settled);
      attachments.clear();
      longTexts.clear();
      return true;
    },
    [attachments, t, longTexts]
  );

  const chatInput = useChatInput({
    maxHeight: INPUT_MAX_H,
    onSend: handleSend,
    allowEmptySend: () => hasCards,
  });

  /** 鼠标在不在小窗的范围里，只看光标位置，不依赖元素自己接不接鼠标 */
  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const el = contentRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const inside =
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom;
      setHovered((v) => (v === inside ? v : inside));
    };
    const onLeave = (): void => setHovered(false);
    document.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  const dragSprite = useWindowDrag({
    threshold: DRAG_THRESHOLD_PX,
    onClick: () => useMiniStore.getState().toggleBubble(),
  });
  const dragBubble = useWindowDrag({
    threshold: DRAG_THRESHOLD_PX,
    onClick: () => useMiniStore.getState().setBubbleExpanded(true),
  });

  const drop = useChatDrop({
    canAccept: connectionStatus === 'connected',
    onDropFiles: attachments.addFiles,
  });

  const reveal =
    !miniHoverReveal || hovered || chatInput.input !== '' || hasCards;

  return (
    <div className="h-screen w-screen overflow-hidden select-none">
      <MiniContextMenu>
        <div
          ref={contentRef}
          className={cn('relative', reveal && 'mini-hov')}
          style={{
            width: MINI_WINDOW.width,
            height: MINI_WINDOW.height,
            transform: `scale(${miniScale})`,
            transformOrigin: 'top left',
          }}
          {...drop.bind()}
        >
          <MiniStage onPointerDown={dragSprite} />
          <MiniBubble container={contentRef} onPointerDown={dragBubble} />
          <MiniTools />
          <MiniInput
            chatInput={chatInput}
            attachments={attachments}
            longTexts={longTexts}
            queueing={generating}
            connected={connectionStatus === 'connected'}
          />
          {drop.dragOver && (
            <div
              aria-hidden
              className="absolute inset-0 pointer-events-none z-[7] border-2 border-dashed border-primary"
              style={{ borderRadius: MINI_RADIUS }}
            />
          )}
          <ToastContainer variant="mini" />
        </div>
      </MiniContextMenu>
    </div>
  );
}
