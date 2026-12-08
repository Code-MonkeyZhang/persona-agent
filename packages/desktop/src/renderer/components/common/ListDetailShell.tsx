/**
 * @file src/renderer/components/common/ListDetailShell.tsx
 * @description 左列表右详情的双栏壳，加载态与出错态在最外层
 * 左栏、右栏详情与占位由调用方传入。framed 是设置页面板的白卡外观，Agent 内的页面不要边框
 */

import type { ReactNode } from 'react';
import { ListState } from './ListState';

interface ListDetailShellProps {
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  /** 白卡外观，外层留边距并带圆角边框 */
  framed?: boolean;
  /** 左栏，自带外壳与头部 */
  left: ReactNode;
  /** 右栏详情，有选中项时才传 */
  detail?: ReactNode;
  /** 没有选中项时的占位 */
  placeholder: ReactNode;
}

export function ListDetailShell({
  isLoading,
  error,
  onRetry,
  framed = false,
  left,
  detail,
  placeholder,
}: ListDetailShellProps) {
  const columns = (
    <>
      {left}
      {detail ? (
        <div className="min-h-0 min-w-0 flex-1">{detail}</div>
      ) : (
        placeholder
      )}
    </>
  );

  return (
    <ListState isLoading={isLoading} error={error} onRetry={onRetry}>
      {framed ? (
        <div className="h-full overflow-hidden p-5">
          <div className="flex h-full overflow-hidden rounded-xl border border-border bg-white">
            {columns}
          </div>
        </div>
      ) : (
        <div className="flex h-full w-full overflow-hidden">{columns}</div>
      )}
    </ListState>
  );
}
