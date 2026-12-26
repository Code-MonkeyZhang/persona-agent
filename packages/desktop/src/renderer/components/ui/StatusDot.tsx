/** @fileoverview 状态圆点组件，统一各处状态指示圆点的尺寸 */

import { cn } from '../../lib/utils';

interface StatusDotProps {
  color: string;
  className?: string;
}

export function StatusDot({ color, className }: StatusDotProps) {
  return (
    <span className={cn('h-2 w-2 shrink-0 rounded-full', color, className)} />
  );
}

/** 未读点，规范定义的提醒形态，success 绿实心加背景色描边，位置由调用方的 className 决定 */
export function UnreadDot({ className }: { className?: string }) {
  return (
    <StatusDot
      color="bg-success"
      className={cn('ring-2 ring-background', className)}
    />
  );
}
