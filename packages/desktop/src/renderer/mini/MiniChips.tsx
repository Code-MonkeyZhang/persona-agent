/**
 * @fileoverview 小窗的附件卡片与长文本卡片，摆在输入框面的上方
 * 文件卡只有按后缀配色的图标和一行截断的名字，全名放在鼠标提示里，图片和文件同一种卡片，不显示缩略图
 * 长文本卡与文件卡同规格，只有灰阶图标和一行标题，标题是内容开头的截断，点卡片不做事，全文开头放在鼠标提示里
 * 卡片靠左排成两列，最多三行，不滚动，删除按钮在右上角且鼠标挪上去才出现，上传中盖一层深色，失败盖一层红色，点失败的卡片重试
 */

import { FileText, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { getAttachmentPresentation } from '../lib/attachments';
import { longTextTitle, type LongTextDraft } from '../lib/longText';
import type { UIAttachment } from '../types/chat';

/** 长文本卡的鼠标提示里放全文开头的这么多字 */
const LONG_TEXT_HINT_CHARS = 200;

/** 两种卡共用的卡身与图标槽 */
const CARD_CLASS =
  'group relative flex h-10 items-center gap-[5px] rounded-lg pl-[3px] pr-1 mini-surface';
const SLOT_CLASS =
  'w-[26px] h-[26px] shrink-0 rounded-md flex items-center justify-center';

interface MiniChipsProps {
  items: UIAttachment[];
  longTexts: LongTextDraft[];
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  onRemoveLongText: (id: string) => void;
}

/** 卡片右上角外沿的删除按钮，鼠标挪上去才出现 */
function CardDeleteButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={t('mini.removeAttachment')}
      title={t('mini.removeAttachment')}
      className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-10"
    >
      <X className="w-2.5 h-2.5" strokeWidth={2.5} />
    </button>
  );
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
  const preset = getAttachmentPresentation(item.name);
  const Icon = preset.icon;
  return (
    <div
      title={item.name}
      onClick={item.status === 'error' ? () => onRetry(item.id) : undefined}
      className={cn(CARD_CLASS, item.status === 'error' && 'cursor-pointer')}
    >
      <span className={cn(SLOT_CLASS, preset.iconClassName)}>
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
      <CardDeleteButton onClick={() => onRemove(item.id)} />
    </div>
  );
}

function LongTextCard({
  draft,
  onRemove,
}: {
  draft: LongTextDraft;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      title={draft.text.slice(0, LONG_TEXT_HINT_CHARS)}
      className={CARD_CLASS}
    >
      <span className={cn(SLOT_CLASS, 'bg-white/10 text-white/70')}>
        <FileText className="w-3.5 h-3.5" />
      </span>
      <span className="flex-1 min-w-0 truncate text-micro text-white">
        {longTextTitle(draft.text, t('inputBox.pastedTextName'))}
      </span>
      <CardDeleteButton onClick={() => onRemove(draft.id)} />
    </div>
  );
}

export function MiniChips({
  items,
  longTexts,
  onRemove,
  onRetry,
  onRemoveLongText,
}: MiniChipsProps) {
  if (items.length === 0 && longTexts.length === 0) return null;
  return (
    // 摆在输入框面的上沿外，卡片和面之间留 6 像素，左右比面的边框各多出 1 像素
    <div
      className="absolute -left-px -right-px px-1.5 pb-1.5"
      style={{ bottom: 'calc(100% + 1px)' }}
    >
      <div className="grid grid-cols-2 gap-1">
        {longTexts.map((draft) => (
          <LongTextCard
            key={draft.id}
            draft={draft}
            onRemove={onRemoveLongText}
          />
        ))}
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
