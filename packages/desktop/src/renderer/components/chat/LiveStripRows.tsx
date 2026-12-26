/** @fileoverview 会话时间线里各种行的渲染，工具行、压缩行与文字行 */

import type { CompressionRecord } from '@persona/shared';
import {
  ArrowUpRight,
  ChevronDown,
  Lightbulb,
  MessageCircle,
  MessageSquare,
  MessageSquareDashed,
  Minimize2,
  XCircle,
} from 'lucide-react';
import { formatK } from '../../lib/utils';
import { useChatStore } from '../../stores/chatStore';
import { useTranslation } from 'react-i18next';
import { currentSummary } from './LiveStripTimeline';
import type { TimelineRowData } from './LiveStripTimeline';
import { RowDetailDialog } from './RowDetailDialog';
import type { RowDetail } from './RowDetailDialog';
import { useState } from 'react';
import { stepPhrase } from '@persona/shared';
import { Dots, toolIcon } from './LiveStripModel';

/** 工具行的行数据形状，供前置位组件收窄消费 */
type ToolRow = Extract<TimelineRowData, { kind: 'tool' }>;

/** 工具行前置位，MCP 工具显所属服务 logo，图址缺失或加载失败回退身份图标 */
function ToolLeadingIcon({ row }: { row: ToolRow }) {
  const [logoFailed, setLogoFailed] = useState(false);
  if (row.iconUrl && !logoFailed) {
    return (
      <img
        src={row.iconUrl}
        alt=""
        className="mt-0.5 h-3.5 w-3.5 shrink-0 object-contain"
        onError={() => setLogoFailed(true)}
      />
    );
  }
  const Icon = toolIcon(row.tool);
  return <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
}

/**
 * 时间线的压缩行，一次压缩一条记录随会话持久化
 * 运行与重试带呼吸圆点，重试附等宽序号，完成转灰带前后对比并可点开当前摘要
 * 真底线与失败整句红字换 XCircle，中断灰字兜悬置运行态，前后数字缺失不出对比
 * @param record 压缩记录
 */
function CompressionRow({ record }: { record: CompressionRecord }) {
  const { t } = useTranslation();
  // 落定行点开看到的都是当前生效的那一份摘要，取最新 complete 记录
  const summaryText = useChatStore((s) => {
    const sid = s.currentSessionId;
    return sid ? currentSummary(s.compressionLogs.get(sid) ?? []) : null;
  });
  const [detailOpen, setDetailOpen] = useState(false);

  const live = record.state === 'running';
  const retrying = live && record.attempt > 1;
  const floor = record.state === 'failed' && record.reason === 'no_material';
  const red = record.state === 'failed';
  const landed = record.state === 'complete';
  const label = live
    ? retrying
      ? t('live.compressionRetrying')
      : t('live.compressionRunning')
    : landed
      ? t('live.compressionCompacted')
      : floor
        ? t('live.compressionFloorEmpty')
        : record.state === 'failed'
          ? t('live.compressionFailed')
          : t('live.compressionUnfinished');
  const mono =
    record.before != null && record.after != null
      ? `${formatK(record.before)} → ${formatK(record.after)}`
      : null;
  const canSummary = landed && summaryText != null;
  // 浮层挂在本行之下，其点击会沿合成事件冒泡回来，目标不在行内的一律忽略
  const fromRow = (e: React.MouseEvent) =>
    e.currentTarget.contains(e.target as Node);

  return (
    <div
      onClick={
        canSummary
          ? (e) => {
              if (!fromRow(e)) return;
              if (!detailOpen) setDetailOpen(true);
            }
          : undefined
      }
      className={`group/row flex items-start gap-2 px-4 py-1.5 transition-colors ${
        canSummary ? 'cursor-pointer hover:bg-muted/40' : ''
      }`}
    >
      {red ? (
        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#d5392e]" />
      ) : (
        <Minimize2
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
            live ? 'text-primary' : 'text-muted-foreground'
          }`}
        />
      )}
      <span
        className={`line-clamp-2 min-w-0 text-caption leading-relaxed ${
          red
            ? 'text-[#d5392e]'
            : live
              ? 'font-medium text-foreground'
              : 'text-muted-foreground'
        } ${canSummary ? 'group-hover/row:underline' : ''}`}
      >
        {label}
        {retrying && (
          <span className="ml-1 font-mono tabular-nums">
            ({record.attempt}/3)
          </span>
        )}
        {landed && mono && (
          <span className="ml-1 font-mono tabular-nums">{mono}</span>
        )}
      </span>
      {live && <Dots className="mt-[7px]" />}
      {canSummary && (
        <>
          <ArrowUpRight className="ml-auto mt-1 h-3 w-3 shrink-0 text-muted-foreground/70 opacity-0 transition-opacity group-hover/row:opacity-100" />
          <RowDetailDialog
            detail={{ kind: 'summary', text: summaryText }}
            open={detailOpen}
            onOpenChange={setDetailOpen}
          />
        </>
      )}
    </div>
  );
}

/**
 * 时间线的单行，六类各自可辨，行本体可点
 * 前置位任何时候都是身份图标，运行行的圆点紧跟文字右侧对齐首行，失败行整句红字紧跟 circle-x
 * 行统一点开详情浮层，工具行看输入与输出，失败行浮层多错误区，文字类行看全文
 * 运行中的行没有完整结果不可点，无原始数据的旧工具行回退行内参数标签
 * @param row 当前行数据
 */
export function TimelineRow({ row }: { row: TimelineRowData }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);

  if (row.kind === 'compress') {
    return <CompressionRow record={row.record} />;
  }

  const live =
    row.kind === 'user' || row.kind === 'note' ? false : (row.live ?? false);

  const summary =
    row.kind === 'tool'
      ? stepPhrase(t, {
          tool: row.tool,
          detail: row.detail,
          toolTitle: row.toolTitle,
          startedAt: 0,
          endedAt: 1,
        })
      : '';
  const thinkText =
    row.kind === 'think' ? (row.synthetic ? t('live.thinking') : row.text) : '';
  // 详情载荷：用户行与解说行恒可看全文，思考行与回复行闭合才可看，工具行带原始数据才可看，失败行带标记进错误区
  let detail: RowDetail | null = null;
  if (row.kind === 'user') {
    detail = { kind: 'user', text: row.text };
  } else if (row.kind === 'think') {
    detail = live ? null : { kind: 'think', text: row.text };
  } else if (row.kind === 'note') {
    detail = { kind: 'note', text: row.text };
  } else if (row.kind === 'reply') {
    detail = live ? null : { kind: 'reply', text: row.text };
  } else if (!live && row.input) {
    detail = {
      kind: 'tool',
      tool: row.tool,
      summary,
      input: row.input,
      output: row.output,
      failed: row.failed,
    };
  }
  const legacyTool = row.kind === 'tool' && !live && !row.input;
  // 浮层与遮罩在 React 树上挂在本行之下，其点击会沿合成事件冒泡回来，目标不在行内的一律忽略
  const fromRow = (e: React.MouseEvent) =>
    e.currentTarget.contains(e.target as Node);
  const openDetail = () => {
    if (!detailOpen) setDetailOpen(true);
  };
  const affordance = detail ? (
    <ArrowUpRight className="ml-auto mt-1 h-3 w-3 shrink-0 text-muted-foreground/70 opacity-0 transition-opacity group-hover/row:opacity-100" />
  ) : legacyTool ? (
    <ChevronDown
      className={`ml-auto mt-1 h-3 w-3 shrink-0 text-muted-foreground/70 transition-transform ${
        expanded ? 'rotate-180' : ''
      }`}
    />
  ) : null;

  if (row.kind === 'user') {
    return (
      <div
        onClick={(e) => {
          if (!fromRow(e)) return;
          openDetail();
        }}
        className="group/row flex cursor-pointer items-start gap-2 px-4 py-1.5 transition-colors hover:bg-muted/40"
      >
        <MessageCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="line-clamp-2 min-w-0 flex-1 text-caption text-muted-foreground group-hover/row:underline">
          {row.text}
        </span>
        {affordance}
        <RowDetailDialog
          detail={detail ?? { kind: 'user', text: row.text }}
          open={detailOpen}
          onOpenChange={setDetailOpen}
        />
      </div>
    );
  }

  if (row.kind === 'think') {
    return (
      <div
        onClick={
          live
            ? undefined
            : (e) => {
                if (!fromRow(e)) return;
                openDetail();
              }
        }
        className={`group/row flex items-start gap-2 px-4 py-1.5 transition-colors ${
          live ? '' : 'cursor-pointer hover:bg-muted/40'
        }`}
      >
        <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span
          className={`line-clamp-2 min-w-0 text-caption ${
            live
              ? 'font-medium text-foreground'
              : 'text-muted-foreground group-hover/row:underline'
          }`}
        >
          {thinkText}
        </span>
        {live && <Dots className="mt-[7px]" />}
        {affordance}
        {!live && (
          <RowDetailDialog
            detail={detail ?? { kind: 'think', text: row.text }}
            open={detailOpen}
            onOpenChange={setDetailOpen}
          />
        )}
      </div>
    );
  }

  // 解说行与回复行共用一套文字行渲染，写作期标记行取固定文案与主色图标，闭合行点开看全文
  if (row.kind === 'note' || row.kind === 'reply') {
    const TextIcon = row.kind === 'note' ? MessageSquareDashed : MessageSquare;
    const rowText =
      row.kind === 'reply' && row.synthetic ? t('live.replying') : row.text;
    return (
      <div
        onClick={
          live
            ? undefined
            : (e) => {
                if (!fromRow(e)) return;
                openDetail();
              }
        }
        className={`group/row flex items-start gap-2 px-4 py-1.5 transition-colors ${
          live ? '' : 'cursor-pointer hover:bg-muted/40'
        }`}
      >
        <TextIcon
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
            live ? 'text-primary' : 'text-muted-foreground'
          }`}
        />
        <span
          className={`line-clamp-2 min-w-0 text-caption ${
            live
              ? 'font-medium text-foreground'
              : 'text-muted-foreground group-hover/row:underline'
          }`}
        >
          {rowText}
        </span>
        {live && <Dots className="mt-[7px]" />}
        {affordance}
        {!live && (
          <RowDetailDialog
            detail={detail ?? { kind: row.kind, text: row.text }}
            open={detailOpen}
            onOpenChange={setDetailOpen}
          />
        )}
      </div>
    );
  }

  // 工具行：带原始入参的完成行点开调用详情浮层，失败行浮层多错误区，运行行不可点，缺数据的旧行点按展开行内参数
  const canDetail = !live && !!row.input;
  return (
    <div
      onClick={
        live
          ? undefined
          : canDetail
            ? (e) => {
                if (!fromRow(e)) return;
                openDetail();
              }
            : (e) => {
                if (!fromRow(e)) return;
                setExpanded((v) => !v);
              }
      }
      className={`group/row flex items-start gap-2 px-4 py-1.5 transition-colors ${
        live ? '' : 'cursor-pointer hover:bg-muted/40'
      }`}
    >
      <ToolLeadingIcon row={row} />
      {row.failed ? (
        // 失败行主文字不撑满整行，标记贴着文字尾部
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <span className="min-w-0 text-caption text-[#d5392e]">{summary}</span>
          <XCircle className="mt-px h-[13px] w-[13px] shrink-0 text-[#d5392e]" />
        </div>
      ) : (
        <div className="min-w-0">
          <span
            className={`block text-caption ${
              live ? 'font-medium text-foreground' : 'text-muted-foreground'
            } ${canDetail ? 'group-hover/row:underline' : ''}`}
          >
            {summary}
          </span>
          {!canDetail && expanded && row.detail && (
            <code className="mt-1 block w-fit break-all rounded bg-primary/10 px-2 py-0.5 font-mono text-micro text-primary">
              {row.tool} · {row.detail}
            </code>
          )}
        </div>
      )}
      {live && !row.failed && <Dots className="mt-[7px]" />}
      {affordance}
      {canDetail && row.input && (
        <RowDetailDialog
          detail={{
            kind: 'tool',
            tool: row.tool,
            summary,
            input: row.input,
            output: row.output,
            failed: row.failed,
          }}
          open={detailOpen}
          onOpenChange={setDetailOpen}
        />
      )}
    </div>
  );
}
