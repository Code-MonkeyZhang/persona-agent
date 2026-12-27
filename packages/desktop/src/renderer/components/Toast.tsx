/**
 * @fileoverview Toast 提示组件，默认在页面右上角展示全局通知消息，紧凑变体在小窗里居中
 */

import React from 'react';
import { X, CheckCircle, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { cn } from '../lib/utils';
import { useToastStore, type ToastType } from '../stores/toastStore';

const iconMap: Record<ToastType, React.ReactNode> = {
  success: <CheckCircle className="h-5 w-5 text-green-500" />,
  error: <AlertCircle className="h-5 w-5 text-destructive" />,
  info: <Info className="h-5 w-5 text-blue-500" />,
  warning: <AlertTriangle className="h-5 w-5 text-yellow-500" />,
};

const bgColorMap: Record<ToastType, string> = {
  success: 'bg-green-50 border-green-200',
  error: 'bg-destructive/10 border-destructive/30',
  info: 'bg-blue-50 border-blue-200',
  warning: 'bg-yellow-50 border-yellow-200',
};

interface ToastItemProps {
  id: string;
  type: ToastType;
  message: string;
  onRemove: (id: string) => void;
  /** 紧凑变体，一条居中的短胶囊，没有图标和关闭按钮 */
  compact?: boolean;
}

/**
 * 单条 Toast 消息组件，根据类型显示不同图标和背景色
 */
const ToastItem: React.FC<ToastItemProps> = ({
  id,
  type,
  message,
  onRemove,
  compact = false,
}) => {
  if (compact) {
    return (
      <div className="mini-surface rounded-full px-2.5 py-[5px] text-micro text-white duration-200 animate-in fade-in slide-in-from-bottom-2">
        {message}
      </div>
    );
  }
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-lg border px-4 py-3 shadow-sm',
        'duration-300 animate-in slide-in-from-right-full',
        bgColorMap[type]
      )}
    >
      {iconMap[type]}
      <span className="flex-1 text-body text-foreground">{message}</span>
      <button
        onClick={() => onRemove(id)}
        className="text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};

interface ToastContainerProps {
  /** default 是主窗口右上角那一套。mini 是小窗里的紧凑变体 */
  variant?: 'default' | 'mini';
}

/**
 * Toast 容器组件，从 toastStore 读取消息列表并渲染所有活跃 Toast
 */
export const ToastContainer: React.FC<ToastContainerProps> = ({
  variant = 'default',
}) => {
  const { toasts, removeToast } = useToastStore();

  if (toasts.length === 0) return null;

  if (variant === 'mini') {
    return (
      <div
        className="pointer-events-none absolute inset-x-2.5 z-[6] flex flex-col items-center gap-1"
        style={{ bottom: 190 }}
      >
        {toasts.map((toast) => (
          <ToastItem
            key={toast.id}
            compact
            id={toast.id}
            type={toast.type}
            message={toast.message}
            onRemove={removeToast}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="fixed right-4 top-4 z-50 flex max-w-sm flex-col gap-2">
      {toasts.map((toast) => (
        <ToastItem
          key={toast.id}
          id={toast.id}
          type={toast.type}
          message={toast.message}
          onRemove={removeToast}
        />
      ))}
    </div>
  );
};
