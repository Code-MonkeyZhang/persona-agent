/**
 * @file src/renderer/components/common/DetailShell.tsx
 * @description 详情页右栏的外壳，灰底滚动区里一条居中限宽的内容列
 * 技能、MCP 与工具三个详情面板共用，头部与各段落作为 children 传进来
 */

import type { ReactNode } from 'react';
import { ScrollArea } from '../ui/ScrollArea';

export function DetailShell({ children }: { children: ReactNode }) {
  return (
    <ScrollArea className="h-full bg-general-bg">
      <div className="mx-auto max-w-2xl space-y-6 px-6 py-6">{children}</div>
    </ScrollArea>
  );
}
