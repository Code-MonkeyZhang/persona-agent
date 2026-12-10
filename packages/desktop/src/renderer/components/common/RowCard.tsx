/**
 * @file src/renderer/components/common/RowCard.tsx
 * @description 列表详情类页面的行壳，选中时左缘亮 primary 竖条并带底色
 * 行首图标盒、名字行与行尾动作槽在这里，副行由调用方传入，技能行与工具行共用
 */

import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

/** 选中态指示条与行底色的公共类名 */
const ROW_BASE =
  'group relative w-full flex items-start gap-2.5 px-3 py-2 rounded-lg cursor-pointer transition-colors text-left';

interface RowCardProps {
  selected: boolean;
  /** 停用置灰，行整体降低不透明度 */
  dimmed?: boolean;
  onClick: () => void;
  /** 行首图标盒节点 */
  leading: ReactNode;
  /** 第一行的名字 */
  title: string;
  /** 副行节点，两行文字的样式由调用方给 */
  sub: ReactNode;
  /** 行尾动作，点击不触发选中 */
  action?: ReactNode;
}

export function RowCard({
  selected,
  dimmed,
  onClick,
  leading,
  title,
  sub,
  action,
}: RowCardProps) {
  return (
    <div
      onClick={onClick}
      className={cn(
        ROW_BASE,
        selected ? 'bg-muted' : 'hover:bg-muted',
        dimmed && 'opacity-50'
      )}
    >
      {selected && (
        <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-primary rounded-r" />
      )}
      {leading}
      <div className="min-w-0 flex-1">
        <span className="block truncate text-content text-foreground">
          {title}
        </span>
        {sub}
      </div>
      {action && (
        <div
          className="shrink-0 self-center"
          onClick={(e) => e.stopPropagation()}
        >
          {action}
        </div>
      )}
    </div>
  );
}
