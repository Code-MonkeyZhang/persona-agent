/**
 * @file mini/MiniWindow.tsx
 * @description 小窗的根容器，从上到下三段，气泡段、立绘段、输入框段，数在 geometry 里，整体按缩放档位用 transform 放大，原点左上
 * 管五件事
 * - 悬停判定。鼠标落在根容器的矩形里就算悬停，透明的地方也算，挪到按钮上不算离开。悬停显示开着时按钮和输入框挪上来才出现，关掉就一直在，输入框里有字或有附件也不收
 * - 拖动和点击的分流。按住立绘或者气泡拖是拖窗，按下没挪就松开是点击，判定在 useWindowDrag 里
 * - 拖放。整个小窗都是放置区，拖着文件进来四周亮一圈蓝色虚线，不盖底不加字
 * - 附件与输入的状态。useAttachments 和 useChatInput 在这一层调用，显隐要知道有没有字有没有附件，发消息要先上传再进会话
 * - 右键菜单。内容这一层是 radix ContextMenu 的触发器，菜单画在 MiniContextMenu 里，回复气泡和输入框上的右键在它们自己那里拦下
 * 挂在 body 上的浮层按窗口像素定位不跟着放大，要跟着缩放的浮层得挂进这一层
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

/** 小窗附件最多几个，图片和文件混算，比主窗口的 20 少 */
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

  /** 发送。上传中挡住，上传失败挡住并保留草稿，成功才进消息。走的是 chatStore.sendMessage 的现有路径，排队是服务端的待注入缓冲 */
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
      logger.info(
        'MiniInput',
        `sent, textLength=${content.length} attachments=${settled.length}`
      );
      // 气泡藏着的时候发了东西它自己出来
      useMiniStore.getState().setBubbleVisible(true);
      void useChatStore.getState().sendMessage(content, settled);
      attachments.clear();
      return true;
    },
    [attachments, t]
  );

  const chatInput = useChatInput({
    maxHeight: INPUT_MAX_H,
    onSend: handleSend,
    allowEmptySend: () => attachments.items.length > 0,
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

  /** 立绘按下没挪松开是开关气泡，气泡按下没挪松开是展开，没长过最高的也点得开 */
  const dragSprite = useWindowDrag({
    threshold: DRAG_THRESHOLD_PX,
    onClick: () => useMiniStore.getState().toggleBubble(),
  });
  const dragBubble = useWindowDrag({
    threshold: DRAG_THRESHOLD_PX,
    onClick: () => useMiniStore.getState().setBubbleExpanded(true),
  });

  /** 整个小窗都是放置区，断开连接时不接 */
  const drop = useChatDrop({
    canAccept: connectionStatus === 'connected',
    onDropFiles: attachments.addFiles,
  });

  const reveal =
    !miniHoverReveal ||
    hovered ||
    chatInput.input !== '' ||
    attachments.items.length > 0;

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
