/**
 * @fileoverview 商城浏览页用的竖向卡片，四类商品共用，标识区统一走 MarketplaceLogo：
 * 有远程 logo 显图，缺失时 MCP 兜底 Wrench、应用兜底 LayoutGrid、Skill 兜底 Sparkles、Agent 兜底 UserRound。
 * 安装动作三态：未安装 / 安装中 / 已安装，已安装的锁住不可点。
 */

import React from 'react';
import {
  ExternalLink,
  Download,
  Check,
  Loader2,
  Wrench,
  UserRound,
  LayoutGrid,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MarketplaceLogo } from './MarketplaceLogo';
import { Button } from '../ui/Button';
import { ActionButton } from '../ui/ActionButton';

/**
 * 卡片渲染所需的商品基础字段，各类商城条目都满足。
 * author 与 description 缺失时卡片隐藏对应行。
 */
export interface CardItem {
  name: string;
  author?: string;
  description?: string;
  homepage: string;
  path: string;
  logoUrl?: string;
}

interface MarketplaceCardProps {
  type: 'skill' | 'mcp' | 'agent' | 'app';
  item: CardItem;
  installed: boolean;
  installing: boolean;
  onInstall: () => void;
}

/**
 * 商城卡。竖向布局：标识区 + 名字与作者 + 两行简介 + 底部操作行。
 */
export const MarketplaceCard: React.FC<MarketplaceCardProps> = ({
  type,
  item,
  installed,
  installing,
  onInstall,
}) => {
  const { t } = useTranslation();

  return (
    <div className="flex h-full flex-col gap-2 rounded-xl border border-border bg-background px-3.5 py-3 transition-colors hover:bg-muted">
      <div className="flex items-start gap-2.5">
        <MarketplaceLogo
          logoUrl={item.logoUrl}
          name={item.name}
          fallbackIcon={
            type === 'mcp'
              ? Wrench
              : type === 'app'
                ? LayoutGrid
                : type === 'skill'
                  ? Sparkles
                  : UserRound
          }
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-body font-medium text-foreground">
            {item.name}
          </div>
          {item.author && (
            <div className="truncate text-micro text-muted-foreground">
              @{item.author}
            </div>
          )}
        </div>
      </div>

      {item.description && (
        <p className="line-clamp-2 h-[36px] text-micro leading-[18px] text-muted-foreground">
          {item.description}
        </p>
      )}

      <div className="flex items-center gap-1.5">
        <Button
          onClick={() => window.api?.openExternal(item.homepage)}
          title={t('marketplace.openLink')}
          variant="outline"
          size="icon"
          className="h-7 w-7 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
        <div className="flex-1" />
        {installed ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-lg bg-muted px-2.5 text-caption text-muted-foreground">
            <Check className="h-3.5 w-3.5" />
            {t('marketplace.installed')}
          </span>
        ) : installing ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary/10 px-2.5 text-caption text-primary">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t('marketplace.installing')}
          </span>
        ) : (
          <ActionButton
            onClick={onInstall}
            className="gap-1 rounded-lg text-caption"
          >
            <Download className="h-3.5 w-3.5" />
            {t('marketplace.install')}
          </ActionButton>
        )}
      </div>
    </div>
  );
};
