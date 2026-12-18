/**
 * @file src/renderer/components/common/PageHeader.tsx
 * @description 会话侧栏四个入口页共用的页头
 * 高度固定 65px，与会话侧栏头部同高，底部分隔线因此在主区连成一条，切换页面时线不跳动
 * 左侧是灰色图标加页面标题，右侧由各页面自己放主动作，没有页面级动作的页面不传
 */

import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

interface PageHeaderProps {
  icon: LucideIcon;
  title: string;
  /** 行尾主动作，放 Button 的 sm 规格 */
  actions?: ReactNode;
}

/** 页面级页头，自身固定不滚动，页面根节点纵向排布时把它放在第一个 */
export function PageHeader({ icon: Icon, title, actions }: PageHeaderProps) {
  return (
    <header className="flex h-[65px] shrink-0 items-center justify-between gap-4 border-b border-border px-6">
      <h2 className="flex min-w-0 items-center gap-2 text-title-page font-semibold text-foreground">
        <Icon className="h-5 w-5 shrink-0 text-muted-foreground" />
        <span className="truncate">{title}</span>
      </h2>
      {actions && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
