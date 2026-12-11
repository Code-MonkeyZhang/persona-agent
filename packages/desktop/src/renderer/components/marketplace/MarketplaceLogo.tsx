/**
 * @fileoverview 商城商品图标，有 logo 时加载远程图，缺失或加载失败时显示兜底图标。
 * 失败状态与两种外观都在 LogoWithFallback 里，这里只把尺寸档位换成类名。
 */

import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';
import { LogoWithFallback } from '../common/LogoWithFallback';

/** 图标盒尺寸档位，sm 给列表行，md 给商城卡片，lg 给详情头部 */
const BOX_SIZES = {
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  lg: 'w-11 h-11',
} as const;

/** 兜底图标的尺寸档位，随盒子同步缩放 */
const ICON_SIZES = {
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-5 h-5',
} as const;

interface MarketplaceLogoProps {
  logoUrl?: string | null;
  name: string;
  fallbackIcon: LucideIcon;
  size?: keyof typeof BOX_SIZES;
}

/**
 * 商城商品图标组件，兜底图标由调用方通过 fallbackIcon 指定。
 * logoUrl 变化时重置失败状态，避免切换条目卡在兜底。
 */
export const MarketplaceLogo: React.FC<MarketplaceLogoProps> = ({
  logoUrl,
  name,
  fallbackIcon,
  size = 'md',
}) => (
  <LogoWithFallback
    logoUrl={logoUrl}
    alt={name}
    fallbackIcon={fallbackIcon}
    boxClass={cn(BOX_SIZES[size], 'rounded-lg bg-muted flex-shrink-0')}
    iconClass={ICON_SIZES[size]}
  />
);
