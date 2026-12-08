/**
 * @file 实时步骤条的相位口径，步骤、文案、图标与相位推导，消息内思考过程、陪伴气泡与时间线都从这里取
 */

/** 实时步骤条的一步，tool 为空串代表文字步，detail 是参数摘要或文字步正文
 *  input 与 output 是工具步的原始入参与原始输出 JSON 字符串，供详情浮层消费
 *  text 标记模型文字步，渲染时按后面跟不跟工具分中间解说行与回复内容行
 *  toolTitle 是模型自写的调用短标题，显示取值链第一优先
 *  iconUrl 是 MCP 工具所属服务的 logo 图址，缺失回退 Wrench
 *  failed 标记工具步失败，行渲染走红字加 circle-x，错误明细只进详情浮层 */
import type { Thought } from '../../types/chat';
import type { GeneratingPhase } from '../../stores/performanceEngine';
import {
  FilePlus,
  FileText,
  Globe,
  Lightbulb,
  MessageSquare,
  Pencil,
  Smile,
  TerminalSquare,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { shortToolName, stepPhrase, summarizeToolInput } from '@persona/shared';

export interface LiveStep {
  tool: string;
  detail: string;
  startedAt: number;
  endedAt?: number;
  input?: string;
  output?: string;
  text?: boolean;
  toolTitle?: string;
  iconUrl?: string;
  failed?: boolean;
}

/** 回合运行期的实时状态，null 表示空闲，顶条与时间线据此渲染活动尾巴
 *  replying 标记模型正在产出正文，content_started 到达置位，步落行后复位 */
export interface LiveRunState {
  steps: LiveStep[];
  replying?: boolean;
}

/** 工具名到行前置位身份图标的映射，内置工具全量登记，未登记的第三方工具回退扳手 */
const TOOL_ICONS: Record<string, LucideIcon> = {
  read_file: FileText,
  write_file: FilePlus,
  edit_file: Pencil,
  bash: TerminalSquare,
  bash_output: TerminalSquare,
  bash_kill: TerminalSquare,
  web_fetch: Globe,
  show_pose: Smile,
  get_current_pose: Smile,
};

/**
 * 取工具步的身份图标，行前置位任何时候都是身份图标，成功失败不抢图标位
 * 全名先剥条目前缀再查表，MCP 工具的身份由 iconUrl 图址承担，这里只兜无图址的展示位
 * @param tool 工具实名
 */
export function toolIcon(tool: string): LucideIcon {
  return TOOL_ICONS[shortToolName(tool)] ?? Wrench;
}

/**
 * 消息内思考过程行的适配器，把 Thought 的 toolInput 经摘要转成动向句
 * 思考行与错误行原样返回正文
 * @param t 文案函数
 * @param thought 待叙述的思考步骤
 */
export function phraseForThought(
  t: (key: string) => string,
  thought: Thought
): string {
  if (thought.type !== 'tool_use') return thought.content ?? '';
  return stepPhrase(t, {
    tool: thought.toolName ?? '',
    detail: summarizeToolInput(thought.toolName ?? '', thought.toolInput),
    startedAt: 0,
    endedAt: 1,
    toolTitle: thought.toolTitle,
  });
}

/**
 * 取最后一个未闭合的工具步，没有则返回 undefined
 * 未闭合的步只可能是工具步，文字步落行时就带结束时间
 * @param liveRun 当前回合的实时状态
 */
export function activeToolStep(liveRun: LiveRunState): LiveStep | undefined {
  return [...liveRun.steps]
    .reverse()
    .find((s) => s.tool !== '' && s.endedAt === undefined);
}

/**
 * 状态条当前动作文案推导，三态纯函数，有未闭合工具步则工具执行叙述，
 * 无活动步且正文写作中返回正在回复，其余思考中
 * @param t 文案函数
 * @param liveRun 当前回合的实时状态
 */
export function liveRunLabel(
  t: (key: string) => string,
  liveRun: LiveRunState
): string {
  const active = activeToolStep(liveRun);
  if (active) return stepPhrase(t, active);
  return liveRun.replying ? t('live.replying') : t('live.thinking');
}

/**
 * 顶条图标位随相位换身份图标，三态纯函数，活动工具步取工具身份，
 * 正文写作中取方形气泡，其余灯泡
 * @param liveRun 当前回合的实时状态
 */
export function phaseIcon(liveRun: LiveRunState): LucideIcon {
  const active = activeToolStep(liveRun);
  if (active) return toolIcon(active.tool);
  return liveRun.replying ? MessageSquare : Lightbulb;
}

/**
 * 从实时状态推出陪伴舞台的生成相位，思考气泡据此出入场，与顶条的文案和图标同出一份推导
 * 有未闭合的工具步是 tool，带写作标志是 replying，其余 thinking，空闲传 null
 * @param liveRun 当前回合的实时状态，空闲传 null
 */
export function deriveLivePhase(liveRun: LiveRunState | null): GeneratingPhase {
  if (!liveRun) return 'idle';
  if (activeToolStep(liveRun)) return 'tool';
  return liveRun.replying ? 'replying' : 'thinking';
}

/** 展开区时间线的高度上限，超出内部滚动 */

/** 运行指示的三颗呼吸圆点，紧跟文字右侧由行 gap 提供间距，主色 4px 单颗 1.2s 相位各差 0.2s，导出供陪伴气泡动向行复用 */
export function Dots({ className = '' }: { className?: string }) {
  return (
    <span
      className={`tl-dots shrink-0 pointer-events-none ${className}`}
      aria-hidden
    >
      <i />
      <i />
      <i />
    </span>
  );
}

/** 时间线行数据，kind 区分六类条目，live 标记运行期未闭合的活动行
 *  synthetic 标记思考间隙与写作期补出的活动行，文本渲染时取文案不存值
 *  note 是模型中间解说，reply 是回复内容，工具行带原始数据供详情浮层消费
 *  compress 是压缩记录行，一次压缩一条随会话持久化 */
