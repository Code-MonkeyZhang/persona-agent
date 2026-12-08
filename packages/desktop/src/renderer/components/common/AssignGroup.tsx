/**
 * @file src/renderer/components/common/AssignGroup.tsx
 * @description 可分配条目的折叠分组，空组显示提示，有条目时渲染行
 * 技能页与工具页的已分配组、未分配组共用
 */

import type { ReactNode } from 'react';
import { CollapsibleGroup } from './CollapsibleGroup';
import { EmptyHint } from './SidePanel';

interface AssignGroupProps {
  label: string;
  /** 组内条目数，折叠头右侧的计数，为零时显示空提示 */
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  emptyText: string;
  children: ReactNode;
}

export function AssignGroup({
  label,
  count,
  open,
  onOpenChange,
  emptyText,
  children,
}: AssignGroupProps) {
  return (
    <CollapsibleGroup
      label={label}
      count={count}
      open={open}
      onOpenChange={onOpenChange}
    >
      {count === 0 ? <EmptyHint text={emptyText} className="pl-8" /> : children}
    </CollapsibleGroup>
  );
}
