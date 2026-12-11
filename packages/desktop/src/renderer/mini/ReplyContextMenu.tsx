/**
 * @fileoverview 回复气泡上的右键菜单，气泡和展开的那一块共用。「复制回复」始终在，复制带 Markdown 记号的原文，「复制」只在正文有选中字时出现，复制显示出来的那段。disabled 为真时整份菜单不出，右键事件不往上传，否则挂在小窗根容器上的菜单也会出来
 */

import { useState } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { copyText } from '../lib/clipboard';
import { logger } from '../lib/logger';
import { toast } from '../stores/toastStore';

interface ReplyContextMenuProps {
  text: string;
  disabled?: boolean;
  children: React.ReactElement;
}

const ITEM_CLASS =
  'flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-caption text-left text-white outline-none cursor-pointer data-[highlighted]:bg-white/10';

export function ReplyContextMenu({
  text,
  disabled = false,
  children,
}: ReplyContextMenuProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState('');

  /** 菜单打开前记下正文里选中的字，开之前读到的就是右键那一刻的选区 */
  const onOpenChange = (next: boolean): void => {
    setOpen(next);
    if (next) setSelection(window.getSelection()?.toString() ?? '');
  };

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
