/**
 * @fileoverview 时间线行的段式详情浮层，多类行共用一个入口
 * 头部是图标徽章加工具名或行类型名，正文按段组织，每段小标题行右侧配段级复制钮
 * 关闭语义是拦掉指针外部关闭，点击落在浮层之外才关闭，遮罩吃掉点击不穿透到行
 */

import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Braces,
  FileText,
  Lightbulb,
  MessageCircle,
  MessageSquare,
  MessageSquareDashed,
  Minimize2,
  TerminalSquare,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/Dialog';
import { CopyButton } from '../ui/CopyButton';
import { toolIcon } from './LiveStripModel';

/**
 * 时间线行的详情载荷，行共用一个浮层
 * 工具行带原始入参与输出，文字类行只带全文，failed 标记失败行浮层正文多一块错误区
 * summary 是压缩行的当前摘要，正文即摘要全文带复制钮
 */
export type RowDetail =
  | {
      kind: 'tool';
      tool: string;
      summary: string;
      input: string;
      output?: string;
      failed?: boolean;
    }
  | { kind: 'user'; text: string }
  | { kind: 'think'; text: string }
  | { kind: 'note'; text: string }
  | { kind: 'reply'; text: string }
  | { kind: 'summary'; text: string };

/** 安全解析 JSON 字符串，失败返回 null 由调用方走原文渲染 */
function tryParseJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** 输出载荷按工具类型解析的分支数据，终端取 output，文件取 content，Grep 取 matches */
function outputPayload(output?: string): {
  kind: 'terminal' | 'file' | 'matches' | 'json' | 'raw' | 'empty';
  text?: string;
  file?: string;
  matches?: string[];
  raw?: string;
} {
  if (!output) return { kind: 'empty' };
  const parsed = tryParseJson(output);
  if (!parsed) return { kind: 'raw', raw: output };
  if (typeof parsed.output === 'string') {
    return { kind: 'terminal', text: parsed.output };
  }
  if (typeof parsed.content === 'string') {
    return {
      kind: 'file',
      text: parsed.content,
      file: String(parsed.file ?? ''),
    };
  }
  if (Array.isArray(parsed.matches)) {
    return { kind: 'matches', matches: parsed.matches.map(String) };
  }
  return { kind: 'json', raw: JSON.stringify(parsed, null, 2) };
}

/** 工具行详情的解析结果，浮层正文各段直接取用 */
interface ToolDetailParse {
  /** 入参按格式化 JSON 或原文展示的文本 */
  inputJson: string;
  /** 输出载荷按工具类型解析的分支数据 */
  out: ReturnType<typeof outputPayload>;
  /** 失败行的错误区文本，终端类输出前拼 exit 码，其余输出原样进错误区 */
  errorText: string;
  /** 输出段的复制载荷，matches 按行拼接，其余取原文 */
  outputPlain: string;
}

/**
 * 解析工具行的入参与输出
 * 参数全部是原始字符串，调用方按参数记忆结果，父级每次重渲染不重复解析
 * @param input - 工具入参原文
 * @param output - 工具输出原文
 * @param failed - 该行是否失败
 * @returns 解析结果
 */
function parseToolDetail(
  input: string,
  output: string | undefined,
  failed?: boolean
): ToolDetailParse {
  const inputParsed = tryParseJson(input);
  const out = outputPayload(output);
  let errorText = '';
  if (failed) {
    if (out.kind === 'terminal' && out.text) {
      const parsed = tryParseJson(output ?? '');
      const exitCode =
        parsed && typeof parsed.exitCode === 'number' ? parsed.exitCode : null;
      errorText =
        exitCode != null ? `exit ${exitCode}\n\n${out.text}` : out.text;
    } else {
      errorText = output ?? '';
    }
  }
  const outputPlain =
    out.kind === 'empty'
      ? ''
      : out.kind === 'matches'
        ? (out.matches?.join('\n') ?? '')
        : (out.text ?? out.raw ?? '');
  return {
    inputJson: inputParsed ? JSON.stringify(inputParsed, null, 2) : input,
    out,
    errorText,
    outputPlain,
  };
}

/**
 * 复制段的小标题行，左图标加标签，右复制钮复用 CopyButton 的绿勾反馈
 * @param copyText 该段的复制载荷
 * @param copyTitle 复制钮的悬停提示
 */
function SectionHeader({
  icon: Icon,
  label,
  copyText,
  copyTitle,
}: {
  icon: LucideIcon;
  label: string;
  copyText: string;
  copyTitle: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-1.5 text-micro text-muted-foreground">
        <Icon className="w-3 h-3" />
        <span className="font-medium tracking-wider uppercase">{label}</span>
      </div>
      <CopyButton
        text={copyText}
        title={copyTitle}
        className="flex items-center justify-center w-7 h-7 rounded-md transition-colors shrink-0 select-none text-muted-foreground hover:text-foreground hover:bg-foreground/5"
      />
    </div>
  );
}

/** 文字类行的徽章查表，行类型到图标与文案键的对应，浮层头部与正文段共用 */
const TEXT_BADGES = {
  user: { icon: MessageCircle, labelKey: 'live.userMessage' },
  think: { icon: Lightbulb, labelKey: 'live.thinkingSection' },
  note: { icon: MessageSquareDashed, labelKey: 'live.narration' },
  reply: { icon: MessageSquare, labelKey: 'live.replyMessage' },
  summary: { icon: Minimize2, labelKey: 'live.currentSummary' },
} as const;

/** 时间线行的详情浮层，行统一入口，输出按六种形态解析渲染 */
export function RowDetailDialog({
  detail,
  open,
  onOpenChange,
}: {
  detail: RowDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const isTool = detail.kind === 'tool';
  /** 入参与输出取原始字符串，解析结果按字符串记忆，父级每次重渲染不重复解析 */
  const toolInput = isTool ? detail.input : '';
  const toolOutput = isTool ? detail.output : undefined;
  const toolFailed = isTool ? detail.failed : undefined;
  const { inputJson, out, errorText, outputPlain } = useMemo(
    () => parseToolDetail(toolInput, toolOutput, toolFailed),
    [toolInput, toolOutput, toolFailed]
  );

  // 点击外部关闭，监听挂 document 捕获阶段，目标是浮层内容才放过，否则只关闭
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('[role=dialog]')) return;
      onOpenChange(false);
    };
    document.addEventListener('click', onDocClick, true);
    return () => document.removeEventListener('click', onDocClick, true);
  }, [open, onOpenChange]);

  const BadgeIcon =
    detail.kind === 'tool'
      ? toolIcon(detail.tool)
      : TEXT_BADGES[detail.kind].icon;
  const badgeLabel =
    detail.kind === 'tool' ? detail.tool : t(TEXT_BADGES[detail.kind].labelKey);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onClick={(e) => e.stopPropagation()}
        onPointerDownOutside={(e) => e.preventDefault()}
        onFocusOutside={(e) => e.preventDefault()}
        className="w-[90vw] max-w-[1100px] max-h-[85vh] overflow-y-auto rounded-2xl sm:rounded-2xl"
      >
        <DialogHeader>
          <DialogTitle className="sr-only">{badgeLabel}</DialogTitle>
          <div className="flex items-center gap-2 pr-7">
            <span
              className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-micro font-medium shrink-0 ${
                isTool && detail.failed
                  ? 'bg-destructive/10 text-[#d5392e]'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              <BadgeIcon className="w-3 h-3" />
              {badgeLabel}
            </span>
          </div>
          {isTool && (
            <DialogDescription className="truncate">
              {detail.summary}
            </DialogDescription>
          )}
        </DialogHeader>

        {detail.kind !== 'tool' ? (
          <section className="space-y-2">
            <SectionHeader
              icon={BadgeIcon}
              label={t('live.content')}
              copyText={detail.text}
              copyTitle={t('live.copy')}
            />
            <p className="text-sm leading-relaxed text-foreground/85 whitespace-pre-wrap break-words">
              {detail.text}
            </p>
          </section>
        ) : (
          <>
            {detail.failed && (
              <section className="space-y-2">
                <SectionHeader
                  icon={XCircle}
                  label={t('live.error')}
                  copyText={errorText}
                  copyTitle={t('live.copyError')}
                />
                <pre className="rounded-md bg-destructive/10 border border-destructive/20 p-3 font-mono text-xs text-[#d5392e] whitespace-pre-wrap break-all leading-relaxed">
                  {errorText}
                </pre>
              </section>
            )}

            <section className="space-y-2">
              <SectionHeader
                icon={Braces}
                label={t('live.input')}
                copyText={inputJson}
                copyTitle={t('live.copyInput')}
              />
              <pre className="rounded-md bg-muted p-3 font-mono text-xs text-foreground/80 whitespace-pre-wrap break-all leading-relaxed">
                {inputJson}
              </pre>
            </section>

            <section className="space-y-2">
              <SectionHeader
                icon={TerminalSquare}
                label={t('live.output')}
                copyText={outputPlain}
                copyTitle={t('live.copyOutput')}
              />
              {out?.kind === 'empty' && (
                <p className="text-xs text-muted-foreground">
                  {t('live.noOutput')}
                </p>
              )}
              {(out?.kind === 'raw' || out?.kind === 'json') && (
                <pre className="rounded-md bg-muted p-3 font-mono text-xs text-foreground/80 whitespace-pre-wrap break-all leading-relaxed">
                  {out.raw}
                </pre>
              )}
              {out?.kind === 'terminal' && (
                <pre className="rounded-md bg-muted p-3 font-mono text-xs text-foreground/85 whitespace-pre-wrap break-all leading-relaxed">
                  {out.text}
                </pre>
              )}
              {out?.kind === 'file' && (
                <div className="rounded-md border border-border overflow-hidden">
                  <div className="flex items-center gap-1.5 px-3 py-1.5 bg-muted text-xs text-muted-foreground">
                    <FileText className="w-3 h-3 shrink-0" />
                    <span className="font-mono truncate">{out.file}</span>
                  </div>
                  <pre className="p-3 font-mono text-xs text-foreground/85 whitespace-pre overflow-x-auto leading-relaxed">
                    {out.text}
                  </pre>
                </div>
              )}
              {out?.kind === 'matches' && (
                <ul className="rounded-md border border-border divide-y divide-border">
                  {out.matches?.map((m, i) => (
                    <li
                      key={i}
                      className="px-3 py-1.5 font-mono text-xs text-foreground/80 break-all leading-relaxed"
                    >
                      {m}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
