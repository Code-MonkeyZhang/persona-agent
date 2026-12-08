/**
 * @file src/renderer/components/mcp/McpDetailPanel.tsx
 * @description MCP 服务详情面板，工具页与设置页 MCP 管理共用
 * 头部为介绍，段落为连接状态、工具表格与文档
 * 状态只在连接状态行出现，OAuth 的授权按钮随状态行走，错误红字并入状态行
 * McpDetailConnector 把面板接到 mcpStore，两个页面各传一个 id
 */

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

/**
 * 按展示状态取区块占位文案的 i18n 键。
 * 连接成功时返回 null，区块直接渲染真实内容。
 */
function sectionHintKey(
  status: McpServerInfo['status'],
  needsAuthKey: string,
  unavailableKey: string
): string | null {
  if (status === 'connected') return null;
  if (status === 'needs_auth') return needsAuthKey;
  return unavailableKey;
}

/** 描述预览的字数上限，超出部分省略号收尾，全文靠悬停提示查看 */
const DESC_PREVIEW_CHARS = 150;

/** 按字数截断描述，展开写法按码点切，避免截断处劈开表情符号，缺失时回空串 */
function previewOf(text: string | undefined): string {
  if (!text) return '';
  const chars = [...text];
  return chars.length > DESC_PREVIEW_CHARS
    ? chars.slice(0, DESC_PREVIEW_CHARS).join('') + '…'
    : text;
}

/** 状态行小按钮的公共样式，授权与重试按钮共用 */
const STATUS_ACTION_CLASS =
  'ml-2 h-6 gap-1 rounded-lg border-border bg-white px-2 text-caption text-muted-foreground hover:border-muted-foreground hover:bg-transparent hover:text-foreground';

/** 工具表格，固定布局两列按比例分宽同步收缩，功能名连字符处折行放不下时任意断开，描述列按字数截断悬停看全文 */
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
  /** 连接失败后的重连动作，状态行的重试按钮调用 */
  onRetry?: () => void;
  retrying?: boolean;
  /** 传入时详情底部显示卸载按钮 */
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
      {/* 介绍段，图标、名字、简介与作者 */}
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

      {/* 连接状态段，类型、地址与当前状态，错误红字并入状态行第二行 */}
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

      {/* 工具段，两列表格，名称等宽，描述多行换行 */}
      <DetailSection title={t('mcpPool.sectionTools')}>
        {toolsHint ? (
          <SectionHint text={t(toolsHint)} />
        ) : !server.tools || server.tools.length === 0 ? (
          <SectionHint text={t('mcpPool.toolsEmpty')} />
        ) : (
          <ToolTable tools={server.tools} />
        )}
      </DetailSection>

      {/* 文档段，握手 instructions 按 markdown 渲染 */}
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
