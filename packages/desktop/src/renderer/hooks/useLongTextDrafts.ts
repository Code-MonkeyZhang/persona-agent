/**
 * @fileoverview 输入框的长文本草稿卡状态
 * 过线的粘贴收成卡片，内容内联保存在这里，不走附件链路也不占附件数量上限
 * 发送时正文在前各卡按先后在后，拼成一条普通文本，主窗口与小窗各挂一份，互不同步
 */

import { useCallback, useState } from 'react';
import { logger } from '../lib/logger';
import type { LongTextDraft } from '../lib/longText';

/** 正文与各卡的内容按先后拼接，段与段之间空一行，空段省略 */
function mergeText(content: string, drafts: readonly LongTextDraft[]): string {
  return [content, ...drafts.map((draft) => draft.text)]
    .filter((part) => part.length > 0)
    .join('\n\n');
}

export function useLongTextDrafts() {
  const [drafts, setDrafts] = useState<LongTextDraft[]>([]);

  /** 收卡，排到最后 */
  const add = useCallback((text: string) => {
    logger.info('Long text paste captured', { chars: text.length });
    setDrafts((prev) => [...prev, { id: crypto.randomUUID(), text }]);
  }, []);

  /** 从草稿删除，内容随之丢弃 */
  const remove = useCallback((id: string) => {
    setDrafts((prev) => prev.filter((draft) => draft.id !== id));
  }, []);

  /** 发送成功后清空 */
  const clear = useCallback(() => setDrafts([]), []);

  /** 把正文与各卡拼成要发出去的文字 */
  const merge = useCallback(
    (content: string) => mergeText(content, drafts),
    [drafts]
  );

  return { drafts, add, remove, clear, mergeText: merge };
}
