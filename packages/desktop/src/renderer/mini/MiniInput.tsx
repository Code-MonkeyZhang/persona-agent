/**
 * @file mini/MiniInput.tsx
 * @description 小窗的迷你版输入框
 * 自适应高度和键盘走主窗口现成的 useChatInput，回车发送、Shift 加回车换行、输入法组合中不拦都和主窗口一样
 * 文字在上面占满一整行，加号和发送按钮在下面一行，左边加号右边发送
 * 文字一开始一行高，字多了输入框自己往上长，长到 200 以后在里面滚，滚动条不画，两头各 24 渐隐
 * 加号点了打开系统的文件选择框，能一次选多个。粘贴进来的文字直接进框，剪贴板里的文件走附件
 * agent 还在回答时发送按钮样子不变，鼠标提示换成排队那一句
 * 输入框下面到小窗底边留 8，和左右两边的 8 一样
 * 附件、输入状态和发送都在父组件 MiniWindow 里，这里只负责画
 */

import { useCallback, useEffect, useRef, type ClipboardEvent } from 'react';
import { ArrowUp, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { logger } from '../lib/logger';
import { useScrollFade } from '../hooks/useScrollFade';
import { useChatInput } from '../hooks/useChatInput';
import { useAttachments } from '../hooks/useAttachments';
import { MiniChips } from './MiniChips';
import { BAND, MINI_RADIUS } from './geometry';

/** 放字的那一层长到这个数就不再长，照主窗口输入框 */
const INPUT_MAX_H = 200;
/** 渐隐区高度，与回复气泡同一个数 */
const FADE_SIZE = 24;
/** 放字的那一层一行时的高度。一行 18 加上下各 3 的留白是 24，加下面按钮行 28 和面的上下留白 7，就是 BAND.inputH */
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

  /** 照主窗口输入框的粘贴，剪贴板里的文件进附件，没有文字时才拦下默认的粘贴，有文字走默认粘贴 */
  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (files.length === 0) return;
    const hasText = e.clipboardData.getData('text/plain').length > 0;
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
      <div
        className="mini-surface mini-reveal absolute flex flex-col pt-0.5 pb-[3px] pl-1.5 pr-[5px]"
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
