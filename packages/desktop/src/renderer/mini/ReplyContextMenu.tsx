/**
 * @file mini/ReplyContextMenu.tsx
 * @description 回复气泡上的右键菜单，气泡上和展开的那一块上用的是同一个
 * - 「复制回复」一直在，复制的是这条回复的原文，带着 Markdown 记号，和主窗口消息上的复制按钮复制的是同一样东西
 * - 「复制」只在正文里有选中的字时出现，复制的是选中的那段，是显示出来的字，不带 Markdown 记号
 * 用 radix 的 ContextMenu，出在鼠标旁边，靠到小窗边上翻到另一边，点别处、按 Esc 或者选了一项就关
 * 动向条上没有正文，disabled 为真时右键不出菜单
 * 右键落在气泡上不往上传，小窗整块的右键菜单挂在根容器上，传上去它也会出来
 */

import { useState } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { copyText } from '../lib/clipboard';
import { logger } from '../lib/logger';
import { toast } from '../stores/toastStore';

interface ReplyContextMenuProps {
  /** 这一条回复的原文，带着 Markdown 记号 */
  text: string;
  /** 为真时右键不出菜单 */
  disabled?: boolean;
  /** 右键落在它身上的元素，只能有一个 */
  children: React.ReactElement;
}

/** 两项共用的样子 */
const ITEM_CLASS =
  'flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-caption text-left text-white outline-none cursor-pointer data-[highlighted]:bg-white/10';

export function ReplyContextMenu({
  text,
  disabled = false,
  children,
}: ReplyContextMenuProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  /** 右键那一刻选中的字，没有选中就是空串，「复制」那一项出不出看它 */
  const [selection, setSelection] = useState('');

  /** 菜单打开前记下正文里选中的字，开之前读到的就是右键那一刻的选区 */
  const onOpenChange = (next: boolean): void => {
    setOpen(next);
    if (next) setSelection(window.getSelection()?.toString() ?? '');
  };

  /** 复制一段文字，成没成各弹一次提示，what 写进日志说明复制的是什么 */
  const copyWithToast = (
    what: 'reply' | 'selection',
    content: string
  ): void => {
    void copyText(content).then((ok) => {
      logger.info('MiniBubble', `copy ${what} ${ok ? 'ok' : 'failed'}`);
      if (ok) toast.success(t('messageList.copiedToClipboard'));
      else toast.error(t('messageList.failedToCopy'));
    });
  };

  return (
    <ContextMenu.Root open={open && !disabled} onOpenChange={onOpenChange}>
      <ContextMenu.Trigger asChild onContextMenu={(e) => e.stopPropagation()}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          aria-label={t('mini.bubbleMenu')}
          className="mini-surface min-w-[96px] rounded-[10px] p-1 z-50"
        >
          {selection !== '' && (
            <ContextMenu.Item
              onSelect={() => copyWithToast('selection', selection)}
              className={ITEM_CLASS}
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>{t('common.copy')}</span>
            </ContextMenu.Item>
          )}
          <ContextMenu.Item
            onSelect={() => copyWithToast('reply', text)}
            className={ITEM_CLASS}
          >
            <Copy className="w-3.5 h-3.5 shrink-0" />
            <span>{t('mini.copyReply')}</span>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
