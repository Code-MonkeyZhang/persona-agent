/**
 * @file src/renderer/components/common/ModalShell.tsx
 * @description 手写弹窗的壳，遮罩、白卡与带关闭按钮的标题行
 * isOpen 为 false 时不渲染。正文的间距由 children 自己带
 */

import type { ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

export function ModalShell({
  isOpen,
  onClose,
  title,
  children,
}: ModalShellProps) {
  if (!isOpen) return null;

  return (
    <>
      <div className="fixed inset-0 bg-black/20 z-40" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center">
        <div
          className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-6 pt-6 pb-0">
            <div className="flex items-center justify-between">
              <h3 className="text-foreground">{title}</h3>
              <button
                onClick={onClose}
                className="p-1 hover:bg-muted rounded text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="mt-4 overflow-y-auto px-6 pb-6">{children}</div>
        </div>
      </div>
    </>
  );
}
