/**
 * @fileoverview 运行时上下文注入：每次请求前组装时间、服务清单、环境变化、当前立绘状态与相关记忆。
 * 设计文档：docs/设计文档/v3版本/新AgentCore/设计/System Prompt/运行时上下文注入.md
 * 产出按寿命分流：时间、首份服务清单与环境变化落盘、以 context 角色进会话库，前端不渲染；
 * 当前立绘状态行与相关记忆节临时拼出随请求走，用完即弃不进聊天记录。
 */

import { getMcpPromptInfo } from '../../mcp/index.js';
import type { Session } from '../../session/types.js';
import { Logger } from '../../util/logger.js';
import {
  MemoryStore,
  formatEntryLine,
} from '../../agent/memory/memory-store.js';
import {
  buildScanText,
  matchTriggered,
} from '../../agent/memory/entry-matcher.js';
import {
  BUILTIN_TOOLSETS,
  POSE_TOOLSET_ID,
  hasPoseAssets,
  toFullName,
  toolRegistry,
  type ToolEntryKind,
} from '../../tools/index.js';

/** 时间行刷新阈值：距上次注入不足该值时跳过时间行 */
const REFRESH_MS = 10 * 60 * 1000;

/** 相关记忆节节头，加重措辞强调这是亲手记录的既成事实 */
const MEMORY_HEADER =
  '[system] 长期记忆，均为你此前亲手记录的既成事实，回答相关问题时优先以此为据:';

const ENV_HEADER = '[system] Environment changes:';

/** 首份服务清单节头，快照缺失的轮次替代变化行给出服务全景 */
const BASELINE_HEADER = '[system] 当前接入的外部服务:';

/** buildRuntimeContext 的返回形态：persisted 落盘，ephemeral 随请求走用完即弃 */
interface RuntimeContextParts {
  persisted: string;
  ephemeral: string;
}

/** 单台外部服务的快照值，说明原文供首份清单整段展示 */
interface McpSnapshot {
  status: string;
  instructions?: string;
}

/** 一个回合的环境快照，用于回合间对比出变化行 */
interface EnvSnapshot {
  mcp: Record<string, McpSnapshot>;
  workspacePath: string;
  model: string;
  skills: string[];
  tools: string[];
}

/** 各会话上一回合的环境快照；进程重启后为空，首轮补发一份首份清单 */
const snapshots = new Map<string, EnvSnapshot>();

/**
 * 把非负时长格式化为中文单位。
 * 移植自 DSH time-context 的 formatDuration，去掉了秒级，刷新阈值 10 分钟下秒级是噪声。
 */
function formatDuration(elapsedMs: number): string {
  let minutes = Math.floor(Math.max(0, elapsedMs) / 60000);
  const days = Math.floor(minutes / 1440);
  minutes %= 1440;
  const hours = Math.floor(minutes / 60);
  minutes %= 60;
  if (days === 0 && hours === 0 && minutes === 0) return '不到1分钟';
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}天`);
  if (hours > 0) parts.push(`${hours}小时`);
  if (minutes > 0) parts.push(`${minutes}分`);
  return parts.join('');
}

/**
 * 格式化当前时间为 `YYYY-MM-DD 星期X HH:mm (UTC+X)`。
 *
 * 日期格式化沿用 run-config-factory 原生产写法，星期由 Intl 补充。
 */
function formatNow(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const offset = -now.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const absOffset = Math.abs(offset);
  const tz = `UTC${sign}${Math.floor(absOffset / 60)}${absOffset % 60 > 0 ? `:${pad(absOffset % 60)}` : ''}`;
  const weekday = new Intl.DateTimeFormat('zh-CN', {
    weekday: 'long',
  }).format(now);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${weekday} ${pad(now.getHours())}:${pad(now.getMinutes())} (${tz})`;
}

/**
 * 从排序后的工具分配派生外部服务观察集合。
 *
 * 与注册表的外部条目求交，与装配侧同源，
 * 动态通道监控的集合与注入给模型的集合保持一致。
 */
function externalWatchSet(tools: string[]): string[] {
  const externalIds = new Set(
    toolRegistry
      .snapshot()
      .filter((entry) => entry.kind !== 'builtin')
      .map((entry) => entry.id)
  );
  return tools.filter((id) => externalIds.has(id));
}

/** 外部条目的来源标签，通知行与首份清单共用 */
function serviceLabel(kind: ToolEntryKind): string {
  return kind === 'app' ? 'Agent App' : 'MCP 服务';
}

/**
 * 解析外部条目的主语，首份清单行与外部分配变化行共用。
 *
 * 查注册表取显示名并按来源加标签，注册表查不到时回落裸 id，
 * 条目被整体删除后的取消分配仍有可读文案。
 */
function describeToolId(id: string): string {
  const entry = toolRegistry.get(id);
  if (!entry) return `外部工具 ${id}`;
  return `${serviceLabel(entry.kind)} ${entry.name}`;
}

/**
 * 工具分配变化的通知行。
 *
 * 内置分组写出工具页上的显示名与分组下的函数名。显示名只有用户看得到，模型手里是带分组前缀的函数名，
 * 只写显示名时它对不上自己的工具清单。网页与浏览器两个分组都和上网有关，网页工具已由用户关闭这一句
 * 会让模型把浏览器那组当成被关掉的那个，函数名一并写出后它按名字就能对回去。
 * 外部条目只写来源与显示名。
 */
function toolChangeLine(
  id: string,
  builtinChange: '开启' | '关闭',
  externalVerb: string
): string {
  const def = BUILTIN_TOOLSETS.find((d) => d.id === id);
  if (!def) return `- ${describeToolId(id)} ${externalVerb}`;
  const names = def.functions.map((fn) => toFullName(def.id, fn.shortName));
  return `- ${def.name}工具已由用户${builtinChange}：${names.join('、')}`;
}

/**
 * 采集当前环境快照。
 *
 * 外部观察集合从工具分配派生，MCP 状态与说明复用 getMcpPromptInfo；
 * 目录用调用方已解析的 workspaceDir，不读 session.workspacePath；
 * 技能与工具清单存排序副本，让 diff 不受分配顺序影响。
 */
function takeSnapshot(
  session: Session,
  workspaceDir: string,
  toolNames?: string[],
  skillNames?: string[]
): EnvSnapshot {
  const tools = [...(toolNames ?? [])].sort();
  const mcp: Record<string, McpSnapshot> = {};
  const external = externalWatchSet(tools);
  if (external.length > 0) {
    for (const { name, status, instructions } of getMcpPromptInfo(external)) {
      mcp[name] = { status, instructions };
    }
  }
  // 会话模型在发送链路开头已固化,空值回落仅作类型完备,快照不会见到空值
  const modelLabel = session.model
    ? `${session.model.provider}/${session.model.model}`
    : 'unresolved';
  return {
    mcp,
    workspacePath: workspaceDir,
    model: modelLabel,
    skills: [...(skillNames ?? [])].sort(),
    tools,
  };
}

/**
 * 快照缺失的轮次产出首份服务清单。
 *
 * 逐行写来源标签、名字与状态，带握手说明的整段缩进附在后，
 * 会话开局与服务重启后的首轮由此拿到服务全景。
 */
function baselineLines(curr: EnvSnapshot): string[] {
  const lines: string[] = [];
  for (const [name, info] of Object.entries(curr.mcp)) {
    lines.push(`- ${describeToolId(name)}，状态 ${info.status}`);
    if (info.instructions) {
      for (const line of info.instructions.split('\n')) {
        lines.push(`  ${line}`);
      }
    }
  }
  return lines;
}

/**
 * 对比两份回合快照，产出变化通知行。
 * 状态只在两轮观察集合的交集上比，成员进出属于分配变化由工具行报告，取消分配不会被误报为状态变成 unknown。
 */
function diffLines(prev: EnvSnapshot, curr: EnvSnapshot): string[] {
  const lines: string[] = [];
  for (const [name, after] of Object.entries(curr.mcp)) {
    const before = prev.mcp[name];
    if (before && before.status !== after.status) {
      lines.push(
        `- MCP 服务「${name}」状态变化：${before.status} → ${after.status}`
      );
    }
  }
  const addedTools = curr.tools.filter((id) => !prev.tools.includes(id));
  const removedTools = prev.tools.filter((id) => !curr.tools.includes(id));
  for (const id of addedTools) {
    lines.push(toolChangeLine(id, '开启', '已分配'));
  }
  for (const id of removedTools) {
    lines.push(toolChangeLine(id, '关闭', '已取消分配'));
  }
  if (prev.workspacePath !== curr.workspacePath) {
    lines.push(
      `- 工作目录已从 ${prev.workspacePath} 切换为 ${curr.workspacePath}`
    );
  }
  if (prev.model !== curr.model) {
    lines.push(`- 模型已从 ${prev.model} 切换为 ${curr.model}`);
  }
  const addedSkills = curr.skills.filter((name) => !prev.skills.includes(name));
  const removedSkills = prev.skills.filter(
    (name) => !curr.skills.includes(name)
  );
  if (addedSkills.length > 0) {
    lines.push(`- 技能清单已更新：新增 ${addedSkills.join('、')}`);
  }
  if (removedSkills.length > 0) {
    lines.push(`- 技能清单已更新：移除 ${removedSkills.join('、')}`);
  }
  return lines;
}

/**
 * 产出当前立绘的状态行，每轮随临时尾巴进请求末尾。
 *
 * 只在 Agent 分配了立绘工具且目录里确有立绘时产出，条件与 run-config-factory 装配 show_pose 的条件同源；
 * 当前立绘取会话元数据，无记录时视为 default。这一行只报状态不催调用，调不调由模型按工具描述与系统提示词判断。
 *
 * @param session - 当前 Session，当前立绘取其元数据
 * @param toolNames - Agent 的有效工具分配，含立绘工具时才产出行
 * @returns 状态行文本，不满足条件时为空串
 */
function poseLine(session: Session, toolNames?: string[]): string {
  if (!toolNames?.includes(POSE_TOOLSET_ID)) return '';
  if (!hasPoseAssets(session.agentId)) return '';
  const current = session.currentPose ?? 'default';
  return `[system] 当前立绘：${current}。`;
}

/**
 * 组装本次请求的运行时上下文，按寿命分流为落盘与临时两部分。
 * 先取旧快照并立刻写入新快照，快照缺失时不产变化行，改发首份服务清单。
 * 任一节非空即发，时间节不足十分钟被节流时，清单节或记忆节命中仍发对应部分，指令行只随时间节出现。
 * 当前立绘状态行每轮都进临时段，不受时间节节流影响，Agent 没分配立绘工具或没有立绘资产时不产。
 * @param sessionId - Session 唯一标识符，快照表的 key
 * @param session - 当前 Session，提供模型配置与派生时间戳，触发记忆经其 agentId 取存储，当前立绘取其元数据
 * @param workspaceDir - 调用方已解析的工作目录
 * @param toolNames - Agent 的有效工具分配，派生外部观察集合并参与变化对比，含立绘工具时才产当前立绘状态行
 * @param skillNames - Agent 配置的技能名列表，变化时产出通知行
 * @param now - 当前时间，测试可注入
 * @returns persisted 与 ephemeral 两段文本，空串表示对应寿命无内容
 */
export function buildRuntimeContext(
  sessionId: string,
  session: Session,
  workspaceDir: string,
  toolNames?: string[],
  skillNames?: string[],
  now: Date = new Date()
): RuntimeContextParts {
  const prev = snapshots.get(sessionId);
  const curr = takeSnapshot(session, workspaceDir, toolNames, skillNames);
  snapshots.set(sessionId, curr);
  const baseline = prev ? [] : baselineLines(curr);
  const changes = prev ? diffLines(prev, curr) : [];

  const prevContextAt = session.lastContextAt;
  const stale =
    prevContextAt === undefined || now.getTime() - prevContextAt >= REFRESH_MS;

  // 当前立绘状态行：每轮随临时尾巴走，当前立绘取会话元数据，无记录时视为 default
  const pose = poseLine(session, toolNames);

  // 相关记忆节：扫描最近两条消息命中触发条目，每轮独立判定
  const triggered = new MemoryStore(session.agentId).listTriggeredEnabled();
  const hits = matchTriggered(triggered, buildScanText(session.messages));
  if (hits.length > 0) {
    Logger.log('CTX', 'Memory section', {
      sessionId,
      hitUids: hits.map((entry) => entry.uid),
      total: triggered.length,
    });
  }
  const ephemeral = [
    pose,
    hits.length > 0
      ? [MEMORY_HEADER, ...hits.map(formatEntryLine)].join('\n')
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (!stale && changes.length === 0 && baseline.length === 0) {
    Logger.log('CTX', 'Skipped', { sessionId, reason: 'within-threshold' });
    return { persisted: '', ephemeral };
  }

  const sections: string[] = [];
  if (stale) {
    let timeLine = `[system] 当前时间：${formatNow(now)}`;
    if (session.lastMessageAt !== undefined) {
      timeLine += `\n距上一条消息已过去：${formatDuration(now.getTime() - session.lastMessageAt)}`;
    }
    sections.push(timeLine);
  }
  if (baseline.length > 0) {
    sections.push(`${BASELINE_HEADER}\n${baseline.join('\n')}`);
  }
  if (changes.length > 0) {
    sections.push(`${ENV_HEADER}\n${changes.join('\n')}`);
  }
  if (stale) {
    sections.push(
      '涉及"今天/明天/星期几"等时间表述时，以本消息的时间为准，不要从对话历史推断。'
    );
  }

  Logger.log('CTX', 'Injected', {
    sessionId,
    hasTimeLine: stale,
    hasBaseline: baseline.length > 0,
    changeCount: changes.length,
    hasPoseLine: pose !== '',
    memoryHits: hits.length,
  });
  return { persisted: sections.join('\n\n'), ephemeral };
}
