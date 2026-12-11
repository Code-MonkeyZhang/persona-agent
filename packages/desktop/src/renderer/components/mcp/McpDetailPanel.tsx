/** @fileoverview MCP 服务详情面板，工具页与设置页 MCP 管理共用 */

import { useTranslation } from 'react-i18next';
import { ExternalLink, RotateCw } from 'lucide-react';
import type { McpServerInfo, McpToolInfo } from '../../lib/api';
import { Markdown } from '../common/Markdown';
import {
  DetailRow,
  DetailSection,
  DetailTable,
  DocBox,
  SectionHint,
} from '../common/DetailSection';
import { IntroHead } from '../common/IntroHead';
import { DetailShell } from '../common/DetailShell';
import { UninstallButton } from '../common/UninstallButton';
import { LogoWithFallback } from '../common/LogoWithFallback';
import { externalFallbackIcon } from '../tools/toolRows';
import { mcpStatusMeta } from '../tools/mcpStatus';
import { StatusDot } from '../ui/StatusDot';
import { useCurrentDevice } from '../../stores/connectionStore';
import { useMcpStore } from '../../stores/mcpStore';
import { ActionButton } from '../ui/ActionButton';

function sectionHintKey(
  status: McpServerInfo['status'],
  needsAuthKey: string,
  unavailableKey: string
): string | null {
  if (status === 'connected') return null;
  if (status === 'needs_auth') return needsAuthKey;
  return unavailableKey;
}

const DESC_PREVIEW_CHARS = 150;

/** 截断按码点切分，避免截断处劈开表情符号 */
function previewOf(text: string | undefined): string {
  if (!text) return '';
  const chars = [...text];
  return chars.length > DESC_PREVIEW_CHARS
    ? chars.slice(0, DESC_PREVIEW_CHARS).join('') + '…'
    : text;
}

const STATUS_ACTION_CLASS =
  'ml-2 h-6 gap-1 rounded-lg border-border bg-white px-2 text-caption text-muted-foreground hover:border-muted-foreground hover:bg-transparent hover:text-foreground';

export function ToolTable({ tools }: { tools: McpToolInfo[] }) {
  const { t } = useTranslation();
  return (
    <table className="w-full table-fixed text-left">
      <colgroup>
        <col className="w-2/5" />
        <col />
      </colgroup>
      <thead>
        <tr className="border-b border-border bg-muted/50">
          <th className="px-4 py-2 text-micro font-medium text-muted-foreground">
            {t('mcpPool.colTool')}
          </th>
          <th className="px-4 py-2 text-micro font-medium text-muted-foreground">
            {t('mcpPool.colDesc')}
          </th>
        </tr>
      </thead>
      <tbody>
        {tools.map((tool) => (
          <tr
            key={tool.name}
            className="border-b border-border last:border-b-0"
          >
            <td className="break-words px-4 py-2.5 align-top font-mono text-caption text-foreground">
              {tool.name}
            </td>
            <td
              className="px-4 py-2.5 align-top text-caption text-muted-foreground"
              title={tool.description}
            >
              {previewOf(tool.description)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface McpDetailPanelProps {
  server: McpServerInfo;
  authorizing?: boolean;
  onAuthorize?: () => void;
  onRetry?: () => void;
  retrying?: boolean;
  onUninstall?: () => void;
}

export function McpDetailPanel({
  server,
  authorizing,
  onAuthorize,
  onRetry,
  retrying,
  onUninstall,
}: McpDetailPanelProps) {
  const { t } = useTranslation();
  const { remote } = useCurrentDevice();

  const meta = mcpStatusMeta(server.status);
  const toolsHint = sectionHintKey(
    server.status,
    'mcpPool.toolsNeedsAuth',
    'mcpPool.toolsUnavailable'
  );
  const docsHint = sectionHintKey(
    server.status,
    'mcpPool.docsNeedsAuth',
    'mcpPool.docsUnavailable'
  );

  return (
    <DetailShell>
      <IntroHead
        icon={
          <LogoWithFallback
            logoUrl={server.logoUrl}
            alt=""
            fallbackIcon={externalFallbackIcon(server.agentApp === true)}
            boxClass="h-11 w-11 shrink-0 rounded-lg border border-border bg-white"
            iconClass="h-5 w-5"
            imgClass="p-1"
          />
        }
        name={server.displayName}
        desc={server.description}
        author={server.author}
      />

      <DetailSection title={t('mcpPool.sectionConnection')}>
        <DetailTable>
          <DetailRow label={t('mcpPool.fieldType')}>
            {server.agentApp ? t('tools.typeAgentApp') : t('tools.typeMcp')}
          </DetailRow>
          {server.url && (
            <DetailRow label={t('mcpPool.fieldUrl')}>
              <span className="text-body">{server.url}</span>
            </DetailRow>
          )}
          <DetailRow label={t('mcpPool.fieldStatus')}>
            <span className="flex flex-col items-start gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <StatusDot color={meta.dot} className="h-1.5 w-1.5" />
                  {t(meta.labelKey)}
                </span>
                {server.status === 'needs_auth' && onAuthorize && (
                  <ActionButton
                    onClick={onAuthorize}
                    disabled={remote}
                    loading={authorizing}
                    icon={<ExternalLink className="h-3 w-3" />}
                    title={remote ? t('mcpPool.oauthRemoteHint') : undefined}
                    variant="outline"
                    className={STATUS_ACTION_CLASS}
                  >
                    {authorizing
                      ? t('mcpPool.authorizing')
                      : t('mcpPool.connect')}
                  </ActionButton>
                )}
                {server.status === 'failed' && onRetry && (
                  <ActionButton
                    onClick={onRetry}
                    loading={retrying}
                    icon={<RotateCw className="h-3 w-3" />}
                    variant="outline"
                    className={STATUS_ACTION_CLASS}
                  >
                    {retrying ? t('mcpPool.retrying') : t('mcpPool.retry')}
                  </ActionButton>
                )}
              </span>
              {server.error && (
                <span className="pl-3 text-caption text-destructive">
                  {server.error}
                </span>
              )}
            </span>
          </DetailRow>
        </DetailTable>
      </DetailSection>

      <DetailSection title={t('mcpPool.sectionTools')}>
        {toolsHint ? (
          <SectionHint text={t(toolsHint)} />
        ) : !server.tools || server.tools.length === 0 ? (
          <SectionHint text={t('mcpPool.toolsEmpty')} />
        ) : (
          <ToolTable tools={server.tools} />
        )}
      </DetailSection>

      <DetailSection title={t('mcpPool.sectionDocs')}>
        {docsHint ? (
          <SectionHint text={t(docsHint)} />
        ) : server.instructions ? (
          <DocBox>
            <Markdown content={server.instructions} className="text-content" />
          </DocBox>
        ) : (
          <SectionHint text={t('mcpPool.docsMissing')} />
        )}
      </DetailSection>

      {onUninstall && (
        <UninstallButton
          onUninstall={onUninstall}
          hint={t('mcpPool.confirmUninstallHint')}
        />
      )}
    </DetailShell>
  );
}

/**
 * 详情面板接到 mcpStore 的接线件，授权、重试与卸载三个动作从这里发出。
 * id 是 store 认服务用的键，设置页给服务名，工具页给注册表条目 id。
 * 调用方按 id 给 key，切换时重挂载以复位确认态。
 */
export function McpDetailConnector({
  id,
  server,
}: {
  id: string;
  server: McpServerInfo;
}) {
  const authorizing = useMcpStore((s) => s.authorizing);
  const retrying = useMcpStore((s) => s.retrying);
  const authorize = useMcpStore((s) => s.authorize);
  const retry = useMcpStore((s) => s.retry);
  const uninstall = useMcpStore((s) => s.uninstall);

  return (
    <McpDetailPanel
      server={server}
      authorizing={authorizing === id}
      onAuthorize={() => void authorize(id)}
      retrying={retrying === id}
      onRetry={() => void retry(id)}
      onUninstall={() => void uninstall(id)}
    />
  );
}
