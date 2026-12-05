/**
 * @file mini/MiniChips.tsx
 * @description 小窗的附件卡片，摆在输入框面的上方
 * 卡片上只有图标和名字，图标按后缀配色，名字一行截断，全名放在鼠标提示里。图片和文件用同一种卡片，不显示缩略图
 * 靠左排成两列，最多三行，不滚动。删除按钮在卡片右上角，鼠标挪上去才出现
 * 上传中盖一层深色，失败盖一层红色，点失败的卡片重试
 */

import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { getAttachmentPresentation } from '../lib/attachments';
import type { UIAttachment } from '../types/chat';

interface MiniChipsProps {
  items: UIAttachment[];
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}

function FileCard({
  item,
  onRemove,
  onRetry,
}: {
  item: UIAttachment;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  const { t } = useTranslation();
  const preset = getAttachmentPresentation(item.name);
  const Icon = preset.icon;
  return (
    <div
      title={item.name}
      onClick={item.status === 'error' ? () => onRetry(item.id) : undefined}
      className={cn(
        'group relative flex h-10 items-center gap-[5px] rounded-lg pl-[3px] pr-1 mini-surface',
        item.status === 'error' && 'cursor-pointer'
      )}
    >
      <span
        className={cn(
          'w-[26px] h-[26px] shrink-0 rounded-md flex items-center justify-center',
          preset.iconClassName
        )}
      >
        <Icon className="w-3.5 h-3.5" />
      </span>
      <span className="flex-1 min-w-0 truncate text-micro text-white">
        {item.name}
      </span>
      {item.status === 'uploading' && (
        <div className="absolute inset-0 rounded-lg bg-black/40" />
      )}
      {item.status === 'error' && (
        <div className="absolute inset-0 rounded-lg bg-destructive/60" />
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onRemove(item.id);
        }}
        aria-label={t('mini.removeAttachment')}
        title={t('mini.removeAttachment')}
        className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-10"
      >
        <X className="w-2.5 h-2.5" strokeWidth={2.5} />
      </button>
    </div>
  );
}

export function MiniChips({ items, onRemove, onRetry }: MiniChipsProps) {
  if (items.length === 0) return null;
  return (
    // 摆在输入框面的上沿外，卡片和面之间留 6 像素，左右比面的边框各多出 1 像素
    <div
      className="absolute -left-px -right-px px-1.5 pb-1.5"
      style={{ bottom: 'calc(100% + 1px)' }}
    >
      <div className="grid grid-cols-2 gap-1">
        {items.map((item) => (
          <FileCard
            key={item.id}
            item={item}
            onRemove={onRemove}
            onRetry={onRetry}
          />
        ))}
      </div>
    </div>
  );
}
