/**
 * @fileoverview 输入框的粘贴分流，主窗口与小窗共用
 * 剪贴板里有文件时文件进附件，没有文字才拦下默认粘贴，防文件名这类脏内容进输入框，有文字走默认粘贴
 * 没有文件时文字过线就拦下默认粘贴并收成长文本卡，没过线原样进正文，撤销栈不受影响
 */

import { useCallback } from 'react';
import type { ClipboardEvent } from 'react';
import { readClipboardFiles } from '../lib/attachments';
import { isLongTextPaste } from '../lib/longText';
import { logger } from '../lib/logger';

interface UseChatPasteOptions {
  /** 剪贴板里取出的文件，交给附件入口 */
  onFiles: (files: File[]) => void;
  /** 过线的粘贴文字，交去收成长文本卡 */
  onLongText: (text: string) => void;
}

export function useChatPaste({ onFiles, onLongText }: UseChatPasteOptions) {
  return useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>): void => {
      const { files, text } = readClipboardFiles(e.clipboardData);
      if (files.length > 0) {
        if (text.length === 0) e.preventDefault();
        logger.info('Paste received', {
          files: files.length,
          hasText: text.length > 0,
        });
        onFiles(files);
        return;
      }
      if (text.length === 0 || !isLongTextPaste(text)) return;
      e.preventDefault();
      onLongText(text);
    },
    [onFiles, onLongText]
  );
}
