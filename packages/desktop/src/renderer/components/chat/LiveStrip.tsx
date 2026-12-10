/**
 * @file 会话时间线的行语言底座与顶栏时间线组件
 * 行语言在桌面端只此一处定义，消息内思考过程与顶栏时间线都从这里取口径
 * 时间线三档浮在消息区上方不占布局，消息区高度恒定，行数据从消息流加运行缓冲推导不新增存储
 * 档位偏好经 localStorage 跨启动记忆，只记 line 与 hair 两态，中止的轮次不落盘，时间线上它没有发生过
 */

import type { UIMessage } from '../../types/chat';
import type { CompressionRecord } from '@persona/shared';
import { useMemo, useState } from 'react';
import { useChatStore } from '../../stores/chatStore';
import { Virtuoso } from 'react-virtuoso';
import { CheckCircle, ChevronUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { buildRows, compressionPhase, idleLabel } from './LiveStripTimeline';
import { TimelineRow } from './LiveStripRows';
import { Dots, liveRunLabel, phaseIcon } from './LiveStripModel';
import { logger } from '../../lib/logger';

const PANEL_MAX_H = 288;

/** messages 选择器的稳定空数组，避免每次快照新建引用触发多余渲染 */
const EMPTY_MESSAGES: UIMessage[] = [];

/** 压缩记录选择器的稳定空数组，同 EMPTY_MESSAGES 的约定 */
const EMPTY_RECORDS: CompressionRecord[] = [];

type StripMode = 'line' | 'open' | 'hair';

/** 档位偏好的持久化键，与 agentStore 的 LAST_AGENT_KEY 同走 localStorage 直读直写 */
const STRIP_MODE_KEY = 'persona/stripMode';

/**
 * 读持久化的档位偏好，只认 line 与 hair 两值，open 是 line 的展开形态不落盘，坏值回落 line
 * 无 localStorage 的测试环境读取抛错，按未设置回落 line
 */
function readPersistedMode(): StripMode {
  try {
    return localStorage.getItem(STRIP_MODE_KEY) === 'hair' ? 'hair' : 'line';
  } catch {
    return 'line';
  }
}

/** 写档位偏好，环境不可写时静默跳过，偏好丢失不影响功能 */
function persistMode(mode: StripMode): void {
  try {
    localStorage.setItem(STRIP_MODE_KEY, mode);
  } catch {
    // 测试环境无 localStorage，跳过
  }
}

// 档位偏好跨启动落盘，模块变量在本次进程内承接，组件随会话切换卸载不丢
let lastMode: StripMode = readPersistedMode();

/** Virtuoso 的 components 需模块级稳定引用，顶部 4px 对齐原列表上留白 */
const ListTopPad = () => <div className="h-1" />;

/** 底部留白 20px，贴底跟随时最新一行停在底部渐隐上方不被压住 */
const ListBottomPad = () => <div className="h-5" />;

/**
 * 顶栏会话时间线，挂在 Header 下方浮在消息区上方，常驻不退场
 * 收起一行，运行中图标位随相位换身份图标加一句动向，圆点紧跟动向文字右侧
 * 空闲从消息流现算本轮摘要，成功绿对勾加执行了 N 个步骤，失败轮对勾消失整句红字
 * 模型运行态优先于压缩反馈，压缩相位显示中不被本轮失败抢占
 * 点条本体完全展开，展开区是整个会话的过程记录，右缘箭头收到发丝线档
 * 时间线列表用 Virtuoso 虚拟化，长会话只渲染可视行，贴底跟随由 followOutput 承担
 * 展开区高度取内容实测高与上限的较小值，内容少自动收矮，超过上限内部滚动
 */
export function LiveStrip() {
  const { t } = useTranslation();
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const liveRun = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.liveRun ?? null)
      : null
  );
  const messages = useChatStore((s) =>
    currentSessionId
      ? (s.sessionStates.get(currentSessionId)?.messages ?? EMPTY_MESSAGES)
      : EMPTY_MESSAGES
  );
  const compressionState = useChatStore((s) =>
    currentSessionId
      ? (s.compressionStates.get(currentSessionId) ?? null)
      : null
  );
  const compressionRecords = useChatStore((s) =>
    currentSessionId
      ? (s.compressionLogs.get(currentSessionId) ?? EMPTY_RECORDS)
      : EMPTY_RECORDS
  );
  const [mode, setMode] = useState<StripMode>(lastMode);
  const [panelContentH, setPanelContentH] = useState(0);

  const running = !!liveRun;
  const rows = useMemo(
    () => buildRows(messages, liveRun, compressionRecords, compressionState),
    [messages, liveRun, compressionRecords, compressionState]
  );

  const applyMode = (next: StripMode) => {
    lastMode = next;
    if (next !== 'open') {
      persistMode(next);
    }
    setMode(next);
  };

  // 展开区高度取内容实测高与上限的较小值，实测未达时回落上限，短内容自动收矮
  const cappedPanelH =
    panelContentH > 0 ? Math.min(panelContentH, PANEL_MAX_H) : PANEL_MAX_H;

  // Virtuoso 上报内容总高驱动收矮，值变化时记一条日志便于排查高度问题
  const onPanelContentH = (h: number) => {
    logger.info('LiveStrip', 'panel content height', h);
    setPanelContentH(h);
  };

  if (!liveRun && rows.length === 0) return null;

  // 压缩相位显示，模型运行态优先让位，让位后不复活直到下一次压缩落定
  const comp = running ? null : compressionPhase(t, compressionState);

  if (mode === 'hair') {
    return (
      <div className="absolute inset-x-0 top-0 z-10">
        <HairSeam
          label={t('live.restore')}
          running={running || !!comp?.dots}
          onRestore={() => applyMode('line')}
        />
      </div>
    );
  }

  const idle = running ? null : idleLabel(t, messages);
  // 一行档失败镜像：运行中最后一步已失败，顶条镜像同一句红字动向，不带失败标记
  const liveFailed = liveRun
    ? !!liveRun.steps[liveRun.steps.length - 1]?.failed
    : false;
  const label = liveRun
    ? liveRunLabel(t, liveRun)
    : comp
      ? comp.label
      : (idle?.text ?? t('live.thinking'));
  const labelRed = liveRun
    ? liveFailed
    : comp
      ? comp.failed
      : (idle?.failed ?? false);
  const PhaseIcon = liveRun ? phaseIcon(liveRun) : (comp?.icon ?? null);
  const idleFailed = idle?.failed ?? false;

  return (
    <div className="absolute inset-x-0 top-0 z-10 bg-background/80 backdrop-blur-md border-b border-border">
      {/* 行档高 h-9 加边线 1px 共 37px，MessageList 顶部留白常量按此预留，两边调整需同步 */}
      <div className="flex h-9 items-stretch">
        <button
          type="button"
          onClick={() => applyMode(mode === 'open' ? 'line' : 'open')}
          aria-expanded={mode === 'open'}
          className="flex-1 min-w-0 flex items-center gap-2 px-4 hover:bg-muted/50 transition-colors"
        >
          {PhaseIcon ? (
            <PhaseIcon
              className={`w-[13px] h-[13px] shrink-0 ${
                comp?.failed ? 'text-[#d5392e]' : 'text-primary'
              }`}
            />
          ) : idleFailed ? null : (
            <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
          )}
          <span
            className={`min-w-0 text-left text-caption truncate ${
              labelRed
                ? 'font-semibold text-[#d5392e]'
                : 'font-medium text-foreground'
            }`}
          >
            {label}
            {comp?.mono && (
              <span className="ml-1 font-mono tabular-nums">{comp.mono}</span>
            )}
          </span>
          {/* 圆点紧跟动向文字右侧，文字超长先收缩截断，圆点保持在省略号之后 */}
          {(running && !liveFailed) || comp?.dots ? <Dots /> : null}
        </button>
        <button
          type="button"
          onClick={() => applyMode('hair')}
          aria-label={t('live.collapse')}
          className="flex items-center px-3 text-muted-foreground hover:bg-muted/50 hover:text-foreground transition-colors"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
      </div>
      <div
        className="relative overflow-hidden transition-[max-height] duration-300 ease-out"
        style={{ maxHeight: mode === 'open' ? cappedPanelH : 0 }}
      >
        {/* Virtuoso 虚拟化长会话只渲染可视行，followOutput 负责贴底跟随与上翻不拽，totalListHeightChanged 上报内容总高驱动收矮 */}
        <Virtuoso
          data={rows}
          itemContent={(_, row) => <TimelineRow row={row} />}
          followOutput="smooth"
          initialTopMostItemIndex={{ index: 'LAST', align: 'end' }}
          style={{ height: cappedPanelH }}
          components={{ Header: ListTopPad, Footer: ListBottomPad }}
          totalListHeightChanged={onPanelContentH}
        />
        {mode === 'open' && rows.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-background to-transparent" />
        )}
      </div>
    </div>
  );
}

/**
 * 完全收起档的手柄胶囊，悬浮层不占布局，运行与空闲同长 84 乘 4 圆角 2 距 header 下缘 6px
 * 运行态胶囊即轨道，淡蓝底内有一条渐变光带循环扫动表达仍在运行
 * 空闲态同一胶囊换灰色静止，一眼是个能点的控件，两态不变尺寸
 * 热区背景透明全宽二十像素，消息从胶囊下方滚过，点按恢复留一行
 * @param label 无障碍标签
 * @param running 运行期标记，控制轨道颜色与光带
 * @param onRestore 点按恢复回调
 */
function HairSeam({
  label,
  running,
  onRestore,
}: {
  label: string;
  running: boolean;
  onRestore: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onRestore}
      aria-label={label}
      className="block w-full relative h-5"
    >
      <span
        className={`absolute left-1/2 top-1.5 -translate-x-1/2 w-[84px] h-1 rounded-full overflow-hidden ${
          running ? 'bg-primary/15' : 'bg-muted-foreground/35'
        }`}
      >
        {running && (
          <span className="absolute left-0 top-0 h-full w-2/5 bg-gradient-to-r from-transparent via-primary to-transparent animate-hair-sweep" />
        )}
      </span>
    </button>
  );
}

/** 工具行的行数据形状，供前置位组件收窄消费 */
