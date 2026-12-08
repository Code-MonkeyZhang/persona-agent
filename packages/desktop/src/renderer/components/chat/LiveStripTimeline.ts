/**
 * @file 会话时间线的行数据，从消息流加运行缓冲推导出每一行
 */

import type { CompressionRecord } from '@persona/shared';
import type { UIMessage } from '../../types/chat';
import type { CompressionRuntimeState } from '../../stores/chatStore';
import { formatK } from '../../lib/utils';
import { Minimize2, XCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { summarizeToolInput } from '@persona/shared';
import { userRowLabel } from '../../lib/attachments';
import type { LiveRunState } from './LiveStripModel';

export type TimelineRowData =
  | { kind: 'user'; text: string }
  | { kind: 'think'; text: string; live?: boolean; synthetic?: boolean }
  | { kind: 'note'; text: string }
  | { kind: 'reply'; text: string; live?: boolean; synthetic?: boolean }
  | {
      kind: 'tool';
      tool: string;
      detail: string;
      toolTitle?: string;
      iconUrl?: string;
      live?: boolean;
      failed?: boolean;
      input?: string;
      output?: string;
    }
  | { kind: 'compress'; record: CompressionRecord };

/**
 * 把会话消息流摊平成时间线行，顺序即发生顺序
 * 用户消息出用户行，assistant 消息思考段出思考行，工具调用出工具行带参数摘要
 * 落盘消息的中间解说轮末收起不进行，正文非空出回复内容行给整轮收尾
 * 落盘行与运行行的失败判定同源，读 thought 的 isError 与 toolResult 的 isError
 * 历史压缩记录按落库时刻插进消息序列，晚于全部消息的记录接在尾部
 * 运行中的压缩记录固定在尾，meta 未带到时由运行态合成一行补位
 * 运行期 liveRun 的步骤作为活动尾巴接在末尾，当前轮的消息还没落盘由它补齐
 * 文字步按后面跟不跟工具定性，跟了出中间解说行，没跟出回复内容行
 * 运行中没有未闭合工具步时按相位补活动行，写作期补正在回复标记，间隙补思考中
 * @param messages 当前会话消息流
 * @param liveRun 运行期实时状态，空闲传 null
 * @param compressionRecords 压缩记录清单，按发生时间升序，无记录传空
 * @param compressionRuntime 压缩运行态，空闲传 null
 */
export function buildRows(
  messages: UIMessage[],
  liveRun: LiveRunState | null,
  compressionRecords: CompressionRecord[] = [],
  compressionRuntime: CompressionRuntimeState | null = null
): TimelineRowData[] {
  const rows: TimelineRowData[] = [];
  // 运行中记录不按时间插入，与合成行一起固定在尾
  const pending = compressionRecords.filter((r) => r.state !== 'running');
  let pendingIndex = 0;
  const flushDueRecords = (before: number) => {
    while (
      pendingIndex < pending.length &&
      pending[pendingIndex].at <= before
    ) {
      rows.push({ kind: 'compress', record: pending[pendingIndex] });
      pendingIndex++;
    }
  };
  for (const m of messages) {
    flushDueRecords(m.timestamp.getTime());
    if (m.type === 'user') {
      rows.push({
        kind: 'user',
        text: userRowLabel(m.content, m.attachments),
      });
      continue;
    }
    for (const th of m.thoughts ?? []) {
      if (th.type === 'tool_use') {
        rows.push({
          kind: 'tool',
          tool: th.toolName ?? '',
          detail: summarizeToolInput(th.toolName ?? '', th.toolInput),
          toolTitle: th.toolTitle,
          iconUrl: th.iconUrl,
          failed: th.isError || th.toolResult?.isError || undefined,
          input: th.toolInput ? JSON.stringify(th.toolInput) : undefined,
          output: th.toolResult?.output,
        });
      } else if (th.type === 'thinking' && th.content) {
        rows.push({ kind: 'think', text: th.content });
      }
    }
    if (m.content) {
      rows.push({ kind: 'reply', text: m.content });
    }
  }
  // 晚于全部消息的历史记录接在消息行之后，当前回合的运行行之前
  while (pendingIndex < pending.length) {
    rows.push({ kind: 'compress', record: pending[pendingIndex] });
    pendingIndex++;
  }
  if (liveRun) {
    liveRun.steps.forEach((st, i) => {
      const live = st.endedAt === undefined;
      if (st.tool === '') {
        if (st.text) {
          // 文字定性纯推导，后面还有工具步即中间解说，否则是候选的回复内容
          const hasToolAfter = liveRun.steps
            .slice(i + 1)
            .some((s) => s.tool !== '');
          rows.push(
            hasToolAfter
              ? { kind: 'note', text: st.detail }
              : { kind: 'reply', text: st.detail }
          );
        } else {
          rows.push({ kind: 'think', text: st.detail, live });
        }
      } else {
        rows.push({
          kind: 'tool',
          tool: st.tool,
          detail: st.detail,
          toolTitle: st.toolTitle,
          iconUrl: st.iconUrl,
          live,
          failed: st.failed,
          input: st.input,
          output: st.output,
        });
      }
    });
    if (!liveRun.steps.some((s) => s.tool !== '' && s.endedAt === undefined)) {
      rows.push(
        liveRun.replying
          ? { kind: 'reply', text: '', live: true, synthetic: true }
          : { kind: 'think', text: '', live: true, synthetic: true }
      );
    }
  }
  // 运行中的压缩行压轴，meta 已带同 id 记录时合成行让位
  const runningRecords = compressionRecords.filter(
    (r) => r.state === 'running'
  );
  for (const r of runningRecords) {
    rows.push({ kind: 'compress', record: r });
  }
  if (
    compressionRuntime &&
    (compressionRuntime.phase === 'running' ||
      compressionRuntime.phase === 'retry') &&
    !runningRecords.some((r) => r.id === compressionRuntime.recordId)
  ) {
    rows.push({
      kind: 'compress',
      // 合成记录的 trigger 与 at 不参与渲染，仅满足记录类型，meta 同步后由真实记录顶替
      record: {
        id: compressionRuntime.recordId,
        state: 'running',
        trigger: 'manual',
        attempt: compressionRuntime.attempt,
        before: null,
        after: null,
        at: Date.now(),
      },
    });
  }
  return rows;
}

/** i18n 文案函数的最小形状，供纯函数与测试共用 */
export type Translate = (key: string, opts?: Record<string, unknown>) => string;

/**
 * 空闲态一行档摘要，从最后一条带工具步的 assistant 消息现算步数与失败步数
 * 失败轮红字优先，消息流尾部是 error 消息即本轮失败，有失败步数报 doneFail，
 * 零步骤失败轮同样落 roundFail，不回退已回复，对勾不出现
 * 成功轮优先显示模型写的本轮意图，取最后一个工具步的 toolIntent，未写走步数兜底
 * 零工具步的轮与回退不到任何 assistant 轮的空窗都显示已回复，用户消息原文不上单行
 * @param t 文案函数
 * @param messages 当前会话消息流
 */
export function idleLabel(
  t: Translate,
  messages: UIMessage[]
): { text: string; failed: boolean } {
  const errTail = messages[messages.length - 1]?.type === 'error';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type !== 'assistant' || !m.thoughts?.length) continue;
    const tools = m.thoughts.filter((th) => th.type === 'tool_use');
    const fails = tools.filter(
      (th) => th.isError || th.toolResult?.isError
    ).length;
    if (fails > 0) {
      return {
        text: t('live.doneFail', { count: tools.length, fails }),
        failed: true,
      };
    }
    if (errTail) {
      return { text: t('live.roundFail'), failed: true };
    }
    if (tools.length === 0) {
      return { text: t('live.replied'), failed: false };
    }
    const intent = tools[tools.length - 1]?.toolIntent;
    return intent
      ? { text: intent, failed: false }
      : { text: t('live.done', { count: tools.length }), failed: false };
  }
  if (errTail) {
    return { text: t('live.roundFail'), failed: true };
  }
  return { text: t('live.replied'), failed: false };
}

/** 顶条压缩相位的显示形状，mono 是等宽字附注，重试序号或落定对比 */
interface CompressionPhaseView {
  icon: LucideIcon;
  label: string;
  mono: string | null;
  dots: boolean;
  failed: boolean;
}

/**
 * 顶条压缩相位显示，运行与重试带圆点与序号，落定亮出前后对比
 * 失败与真底线同为终态上单行，红字换 XCircle 与时间线压缩行同色
 * 中断不进运行态，只在时间线压缩行灰字悬置
 * @param t 文案函数
 * @param state 压缩运行态，空闲无落定记忆返回 null
 */
export function compressionPhase(
  t: Translate,
  state: CompressionRuntimeState | null
): CompressionPhaseView | null {
  if (!state) return null;
  if (state.phase === 'running') {
    return {
      icon: Minimize2,
      label: t('live.compressionRunning'),
      mono: null,
      dots: true,
      failed: false,
    };
  }
  if (state.phase === 'retry') {
    return {
      icon: Minimize2,
      label: t('live.compressionRetrying'),
      mono: `(${state.attempt}/3)`,
      dots: true,
      failed: false,
    };
  }
  if (state.phase === 'failed') {
    return {
      icon: XCircle,
      label:
        state.failReason === 'no_material'
          ? t('live.compressionFloorEmpty')
          : t('live.compressionFailed'),
      mono: null,
      dots: false,
      failed: true,
    };
  }
  const landed = state.lastLanded;
  if (!landed) return null;
  const mono =
    landed.before != null && landed.after != null
      ? `${formatK(landed.before)} → ${formatK(landed.after)}`
      : null;
  return {
    icon: Minimize2,
    label: t('live.compressionCompacted'),
    mono,
    dots: false,
    failed: false,
  };
}

/**
 * 最新 complete 记录携带的当前摘要，任何落定行点开看到的都是它
 * @param records 压缩记录清单
 */
export function currentSummary(records: CompressionRecord[]): string | null {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (r.state === 'complete' && r.summary) return r.summary;
  }
  return null;
}

/** 顶条三档，line 留一行，open 完全展开，hair 完全收起只剩发丝线 */
