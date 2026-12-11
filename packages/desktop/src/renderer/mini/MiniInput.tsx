/**
 * @fileoverview 小窗的迷你版输入框
 * 键盘行为和自适应高度复用主窗口的 useChatInput，附件、输入状态和发送都由父组件 MiniWindow 管，这里只负责画
 * 文字一行起步，加号和发送按钮在下一行，长到 200 后在框内滚动，滚动条不画，两头各 24 渐隐
 * agent 回答中发送按钮样子不变，提示换成排队文案
 */

import { useCallback, useEffect, useRef, type ClipboardEvent } from 'react';
import { ArrowUp, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { logger } from '../lib/logger';
import { readClipboardFiles } from '../lib/attachments';
import { useScrollFade } from '../hooks/useScrollFade';
import { useChatInput } from '../hooks/useChatInput';
import { useAttachments } from '../hooks/useAttachments';
import { MiniChips } from './MiniChips';
import { BAND, FADE_SIZE, INPUT_MAX_H, MINI_RADIUS } from './geometry';

/**
 * 一行 18 加上下各 3 的留白是 24，加下面按钮行 28 和面的上下留白 7，就是 BAND.inputH
 */
const TEXT_ONE_LINE_H = 24;

interface MiniInputProps {
  chatInput: ReturnType<typeof useChatInput>;
  attachments: ReturnType<typeof useAttachments>;
  /** 当前会话还在生成中，发送会排队 */
  queueing: boolean;
  connected: boolean;
}

export function MiniInput({
  chatInput,
  attachments,
  queueing,
  connected,
}: MiniInputProps) {
  const { t } = useTranslation();
  const { input, textareaRef, handleChange, handleKeyDown, send } = chatInput;
  const canSend = input.trim().length > 0 || attachments.items.length > 0;
  const fileRef = useRef<HTMLInputElement>(null);
  const { scrollRef, maskImage, refresh } = useScrollFade(FADE_SIZE);

  // 高度是 useChatInput 直接写在元素上的，没有滚动事件，字变了以后补量一次
  useEffect(() => {
    refresh();
  }, [input, refresh]);

  /** 把渐隐 hook 的回调 ref 和 useChatInput 的对象 ref 合成一个，身份稳定，挂载时只接一次 */
  const ref = useCallback(
    (el: HTMLTextAreaElement | null) => {
      scrollRef(el);
      textareaRef.current = el;
    },
    [scrollRef, textareaRef]
  );

  /** 照主窗口输入框的粘贴，剪贴板里的文件进附件，读法在 readClipboardFiles */
  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const { files, hasText } = readClipboardFiles(e.clipboardData);
    if (files.length === 0) return;
    // 没有文字时才拦下默认的粘贴，防文件名这类脏内容进输入框，有文字走默认粘贴
    if (!hasText) e.preventDefault();
    logger.info(
      'MiniInput',
      `paste received, files=${files.length} hasText=${hasText}`
    );
    attachments.addFiles(files);
  };

  const actionLabel = queueing
    ? t('inputBox.queueMessage')
    : t('inputBox.sendMessage');

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          attachments.addFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      {/* 右键落在输入框上不往上传，小窗的右键菜单挂在根容器上。这里不拦默认行为，系统给输入框的文字菜单照旧 */}
      <div
        className="mini-surface mini-reveal absolute flex flex-col pt-0.5 pb-[3px] pl-1.5 pr-[5px]"
        onContextMenu={(e) => e.stopPropagation()}
        style={{
          left: 8,
          right: 8,
          bottom: BAND.padBottom,
          minHeight: BAND.inputH,
          borderRadius: MINI_RADIUS - 2,
        }}
      >
        <MiniChips
          items={attachments.items}
          onRemove={attachments.remove}
          onRetry={attachments.retry}
        />
        <textarea
          ref={ref}
          value={input}
          onChange={handleChange}
          rows={1}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={
            connected
              ? t('inputBox.placeholder')
              : t('inputBox.placeholderDisconnected')
          }
          aria-label={t('inputBox.placeholder')}
          style={{
            height: TEXT_ONE_LINE_H,
            maxHeight: INPUT_MAX_H,
            maskImage,
            WebkitMaskImage: maskImage,
          }}
          className="block w-full min-h-0 resize-none scroll-hidden bg-transparent outline-none text-caption leading-[18px] text-white placeholder:text-white/40 px-1 py-[3px]"
        />
        <div className="flex h-7 shrink-0 items-center justify-between">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label={t('inputBox.addAttachment')}
            title={t('inputBox.addAttachment')}
            className="w-[26px] h-[26px] shrink-0 rounded-full flex items-center justify-center text-white/90 hover:bg-white/10 transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void send()}
            disabled={!canSend}
            aria-label={actionLabel}
            title={actionLabel}
            className={cn(
              'w-7 h-7 shrink-0 rounded-full flex items-center justify-center transition-colors',
              canSend
                ? 'bg-white text-[#1c1c1e] hover:bg-[#f4f4f5] shadow-[0_4px_15px_rgba(15,23,42,0.18)]'
                : 'bg-white/40 text-[#1c1c1e]/50 cursor-not-allowed'
            )}
          >
            <ArrowUp className="w-4 h-4" strokeWidth={2.5} />
          </button>
        </div>
      </div>
    </>
  );
}
