/**
 * @file src/renderer/components/common/LogoWithFallback.tsx
 * @description 带兜底图标的 logo，有图显图，缺图或加载失败显图标，两种状态共用同一个盒子
 * logoUrl 变化时重置失败状态，切换条目不会卡在兜底
 * 图片自己就是盒子，图片比盒子小时用 imgClass 留内边距
 */

import { useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

interface LogoWithFallbackProps {
  logoUrl?: string | null;
  /** 图片的替代文字，旁边已有名字时传空串 */
  alt: string;
  /** 图缺失或加载失败时显示的图标 */
  fallbackIcon: LucideIcon;
  /** 盒子的样式，尺寸、底色与圆角都在这里 */
  boxClass: string;
  /** 兜底图标的尺寸 */
  iconClass: string;
  /** 图片态追加到盒子的样式 */
  imgClass?: string;
}

export function LogoWithFallback({
  logoUrl,
  alt,
  fallbackIcon: Fallback,
  boxClass,
  iconClass,
  imgClass,
}: LogoWithFallbackProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  if (!logoUrl || failed) {
    return (
      <div
        className={cn(
          boxClass,
          'flex items-center justify-center text-muted-foreground'
        )}
      >
        <Fallback className={iconClass} />
      </div>
    );
  }

  return (
    <img
      src={logoUrl}
      alt={alt}
      className={cn(boxClass, 'object-contain', imgClass)}
      onError={() => setFailed(true)}
    />
  );
}
