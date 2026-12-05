/**
 * @file src/renderer/components/ui/CopyButton.tsx
 * @description 通用复制按钮组件，点击后将文本写入剪贴板并短暂显示勾选图标
 */

import React, { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { copyText } from '../../lib/clipboard';

/** 小窗里复制成功后对勾停的时长，照 cindy，代码块和展开的回复共用 */
export const MINI_COPIED_DURATION_MS = 1500;

interface CopyButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'children'
> {
  text: string;
  /** 对勾停多久，默认 2000 毫秒 */
  copiedDuration?: number;
  onCopied?: () => void;
  onError?: () => void;
  children?: (copied: boolean) => React.ReactNode;
}

/**
 * 复制按钮组件，点击后经 copyText 写入剪贴板，默认 2 秒内显示勾选图标。
 * 不传 children 时默认渲染 Copy/Check 图标切换。
 */
export const CopyButton = React.forwardRef<HTMLButtonElement, CopyButtonProps>(
  (
    {
      text,
      copiedDuration = 2000,
      onCopied,
      onError,
      children,
      className,
      ...buttonProps
    },
    ref
  ) => {
    const [copied, setCopied] = useState(false);

    const handleCopy = () => {
      void copyText(text).then((ok) => {
        if (!ok) {
          onError?.();
          return;
        }
        setCopied(true);
        onCopied?.();
        setTimeout(() => setCopied(false), copiedDuration);
      });
    };

    return (
      <button
        ref={ref}
        onClick={handleCopy}
        className={className ?? 'text-muted-foreground hover:text-foreground'}
        {...buttonProps}
      >
        {children ? (
          children(copied)
        ) : copied ? (
          <Check className="w-3.5 h-3.5 text-green-500" />
        ) : (
          <Copy className="w-3.5 h-3.5" />
        )}
      </button>
    );
  }
);

CopyButton.displayName = 'CopyButton';
