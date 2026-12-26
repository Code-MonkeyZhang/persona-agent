/**
 * @fileoverview 返回按钮，带 header-no-drag 类名以避免 Electron 窗口拖拽区域拦截点击
 */

import { ArrowLeft } from 'lucide-react';

interface BackButtonProps {
  onClick: () => void;
}

export function BackButton({ onClick }: BackButtonProps) {
  return (
    <button
      onClick={onClick}
      className="header-no-drag text-gray-400 transition-colors hover:text-gray-600"
    >
      <ArrowLeft className="h-4 w-4" />
    </button>
  );
}
