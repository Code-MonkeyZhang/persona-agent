/**
 * @file src/renderer/components/settings/McpListTab.tsx
 * @description 设置页「已安装工具」面板，左列表右详情的 MCP 管理
 * 左栏平铺全部已装服务与 Agent App 的卡片，行尾无动作，授权与卸载在详情里完成
 */

import React, { useEffect } from 'react';
import { Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMcpStore } from '../../stores/mcpStore';
import { logger } from '../../lib/logger';
import { dataPath } from '../../lib/platform';
import { ListDetailShell } from '../common/ListDetailShell';
import {
  DetailPlaceholder,
  EmptyHint,
  SidePanelHeader,
  SidePanelShell,
} from '../common/SidePanel';
import { McpDetailConnector } from '../mcp/McpDetailPanel';
import { ExternalToolRow } from '../tools/toolRows';
import { useValidatedSelection } from '../../hooks/useValidatedSelection';

export const McpListTab: React.FC = () => {
  const { t } = useTranslation();
  const servers = useMcpStore((s) => s.servers);
  const loading = useMcpStore((s) => s.loading);
  const error = useMcpStore((s) => s.error);
  const load = useMcpStore((s) => s.load);
  const disposeOAuth = useMcpStore((s) => s.disposeOAuth);

  useEffect(() => {
    void load();
    return () => disposeOAuth();
  }, [load, disposeOAuth]);

  /**
   * 选中服务失效时自动修正，回退到列表第一个服务，全部卸载完悬空显示占位。
   * 卸载选中服务与首次进入由这一处逻辑覆盖。
   */
  const entries = servers ?? [];
  const [selection, setSelection] = useValidatedSelection<string>(
    (v) => entries.some((e) => e.name === v),
    () => entries[0]?.name ?? null
  );

  const handleSelect = (name: string) => {
    logger.info('[Mcp] 设置页选中服务', { name });
    setSelection(name);
  };

  const selected = entries.find((e) => e.name === selection);

  return (
    <ListDetailShell
      framed
      isLoading={loading && servers === null}
      error={error}
      onRetry={load}
      /* 左栏，服务卡片平铺，滚动条隐藏并带上下边缘渐隐 */
      left={
        <SidePanelShell
          width="w-64"
          padY="pt-3 pb-3"
          header={
            <SidePanelHeader
              icon={Wrench}
              titleKey="mcpPool.title"
              openDirKey="common.openDirectory"
              onOpenDir={() => window.api?.openPath(dataPath('mcp'))}
            />
          }
        >
          {entries.length === 0 ? (
            <EmptyHint text={t('mcpPool.empty')} />
          ) : (
            entries.map((server) => (
              <ExternalToolRow
                key={server.name}
                name={server.displayName}
                status={server.status}
                logoUrl={server.logoUrl}
                app={server.agentApp === true}
                selected={selection === server.name}
                onClick={() => handleSelect(server.name)}
              />
            ))
          )}
        </SidePanelShell>
      }
      /* 右栏，共享详情，key 切换时重挂载以复位确认态 */
      detail={
        selected ? (
          <McpDetailConnector
            key={selected.name}
            id={selected.name}
            server={selected}
          />
        ) : null
      }
      placeholder={<DetailPlaceholder text={t('mcpPool.empty')} />}
    />
  );
};
