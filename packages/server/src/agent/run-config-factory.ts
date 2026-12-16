/** @fileoverview 创建 Agent 运行时配置的工厂。 */

import { getAuth } from '../auth/index.js';
import { getSkills } from '../skill/index.js';
import type { Skill } from '../skill/index.js';
import { getMcpToolsForServer } from '../mcp/index.js';
import {
  BUILTIN_TOOLSETS,
  POSE_TOOLSET_ID,
  effectiveToolNames,
  hasPoseAssets,
  type BuiltinToolDeps,
} from '../tools/index.js';
import { toolRegistry } from '../tools/index.js';
import type { Tool } from '../tools/index.js';
import { findGitBash } from '../util/git-bash-detector.js';
import { isToolNarrationEnabled } from '../config.js';
import { Logger } from '../util/logger.js';
import { MemoryStore, buildPinnedSegment } from './memory/memory-store.js';
import { models } from './pi-models.js';
import type {
  AgentConfig,
  AgentRunConfig,
  ModelConfig,
  SystemPromptSegments,
} from './types.js';
import type { Session } from '../session/types.js';
import type { SessionManager } from '../session/session-manager.js';

/**
 * 本回合对 Agent 装配的覆盖，只有定时任务这条路会传。
 * model 替换会话固化模型，withheldTools 从工具表里摘掉指定全名。
 */
export interface TurnOverrides {
  model?: ModelConfig;
  withheldTools?: ReadonlySet<string>;
}

/**
 * 立绘规则的系统提示词段。
 * schema 里的工具说明对模型只是软提示，这里作为第二通道把每轮设立绘的要求再说一遍，
 * 只在 Agent 分配了立绘工具且确有立绘资产时并入 core 段。
 */
const POSE_SEGMENT = `## 立绘

你的立绘显示在陪伴界面，用户每一轮都能看到。你要确保当前的立绘、动作和情绪气泡能够反映你在当前对话中的情绪。回复前先看上下文里的当前立绘，判断这一轮你的情绪，调用 show_pose 设定立绘，然后再写文字。同一轮里不要反复设定同一个立绘。`;

/**
 * 拼出带环境信息与技能清单的 system prompt，分 core 与 skills 两段。
 * core 段依次是基础提示词、环境信息和启用时才有的工具叙述说明，常驻记忆块与立绘规则段由 assembleAgentParts 并入。
 * skills 段是技能清单声明与各技能正文。
 * 分段供占用面板的三段估算取数，createAgentRunConfig 把两段 join 成整串填进 systemPrompt。
 * 外部服务的清单与状态不在本函数注入，由 runtime-context 的首份清单与变化通知走动态通道承担。
 *
 * @param basePrompt - Agent 配置里的基础 system prompt
 * @param workspaceDir - 当前工作目录
 * @param provider - 模型提供商名，例如 openai 或 anthropic
 * @param modelId - 模型标识
 * @param skills - 可用技能数组，可选
 * @returns 分成 core 与 skills 两段的完整 system prompt
 */
function buildSystemPrompt(
  basePrompt: string,
  workspaceDir: string,
  provider: string,
  modelId: string,
  skills?: Skill[],
  bashPath?: string | null
): SystemPromptSegments {
  const platform = process.platform;
  let platformLine: string;
  if (platform === 'win32') {
    platformLine = bashPath
      ? 'win32 (commands run via Git Bash — use Unix syntax: &&, pipes, /dev/null; use Windows-native paths like C:\\Users\\... for file tools)'
      : 'win32 (Git Bash not detected — bash tool is unavailable)';
  } else {
    platformLine = platform;
  }
  // 日期时间不在此注入，运行时上下文注入机制在消息流末尾提供，见 runtime-context.ts

  let core = `${basePrompt}

## Environment

- Platform: ${platformLine}
- Model: ${provider}/${modelId}
- Working directory: ${workspaceDir}`;

  // 叙述注入的第二通道，schema 里的说明对模型只是软提示，flash 级模型可能忽略
  if (isToolNarrationEnabled()) {
    core += `

## Tool Metadata

调用任何工具时必须同时填写两个额外参数，这两个值会实时显示给用户：

- _title: 两到四个中文词的短标题，说清本次调用在做什么，例如「查滴答清单待办」
- _intent: 一到两句中文说明本次调用的目的，写给用户看

即使工具本身的参数很简单，这两个栏位也必须填写，不得省略。`;
  }

  // 技能清单把 Agent 对自身技能的认知固定到分配清单上，模型回答自己有哪些技能时照提示词作答，不用文件工具去枚举共享技能目录。
  let skillSections: string;
  if (skills && skills.length > 0) {
    skillSections = `
## Available Skills

You have exactly the following skills and no others. When asked which skills you have, report from this list only. The skills directory on disk may contain other installed skills that are not assigned to you; they are not yours, so do not claim, list, or use them.`;

    for (const skill of skills) {
      skillSections += `

### ${skill.name}

[Skill directory: ${skill.skillDir}]
Resolve any relative paths in this skill against the above directory.

${skill.content}`;
    }
  } else {
    skillSections = `
## Available Skills

No skill is assigned to you. Any skills found on disk belong to the shared pool and are not yours, so do not claim, list, or use them.`;
  }

  return { core, skills: skillSections };
}

/**
 * 组装 Agent 的提示词分段与工具表，派轮与占用刷新共用。
 *
 * 会话模型未固化时回落 Agent 默认值，不含鉴权与模型校验，供无 key 场景估算。
 * 返回的 segments.core 是并入常驻记忆块之后的形态，与派轮的 systemSegments 同源。
 */
export function assembleAgentParts(
  agentConfig: AgentConfig,
  session: Session,
  workspaceDir: string,
  sessionManager: SessionManager,
  overrides?: TurnOverrides
): {
  provider: string;
  modelId: string;
  segments: SystemPromptSegments;
  tools: Tool[];
  agentAppToolNames: Set<string>;
} {
  // 会话模型的固化由发送链路开头的 ensureModel 完成
  const modelConfig =
    overrides?.model ?? session.model ?? agentConfig.defaultModel;
  // 两个来源都没有模型时无法装配,发送链路在更前面已经拦下,这里是其余调用方的兜底
  if (!modelConfig) {
    throw new Error(`No model configured for agent: ${agentConfig.name}`);
  }
  const provider = modelConfig.provider;
  const modelId = modelConfig.model;

  const resolvedBashPath = findGitBash();

  const skills = agentConfig.skillNames?.length
    ? getSkills(agentConfig.skillNames)
    : [];

  // 分配派生与装配共用 effectiveToolNames 结果，注入与工具页展示同源
  const assignment = new Set(effectiveToolNames(agentConfig));

  const segments = buildSystemPrompt(
    agentConfig.systemPrompt,
    workspaceDir,
    provider,
    modelId,
    skills,
    resolvedBashPath
  );

  // 常驻记忆板块：每请求一份缝进 core 段尾部，全部会话生效，
  // 条目增删后下一轮请求生效。空态整块不追加。
  const pinnedSegment = buildPinnedSegment(
    new MemoryStore(agentConfig.id).listPinnedEnabled()
  );

  // 立绘规则段与常驻记忆同走 core 段尾部，条件与下方工具装配同源，
  // 分配了立绘工具但目录里没有立绘时工具不装配，规则段也不并入
  const poseSegment =
    assignment.has(POSE_TOOLSET_ID) && hasPoseAssets(agentConfig.id)
      ? POSE_SEGMENT
      : '';
  const core = [segments.core, pinnedSegment, poseSegment]
    .filter(Boolean)
    .join('\n\n');

  const builtinDeps: BuiltinToolDeps = {
    workspaceDir,
    bashPath: resolvedBashPath ?? undefined,
    agentId: agentConfig.id,
    sessionId: session.id,
    sessionManager,
  };

  // 装配主链：注册表快照按注册顺序出表，分配记录过滤条目，
  // 内置按定义构造执行体，外部从连接取，顺序稳定保护服务商缓存
  const tools: Tool[] = [];
  const agentAppToolNames = new Set<string>();
  for (const entry of toolRegistry.snapshot()) {
    if (!assignment.has(entry.id)) continue;
    if (entry.id === POSE_TOOLSET_ID && !hasPoseAssets(agentConfig.id)) {
      continue;
    }
    if (entry.kind === 'builtin') {
      const definition = BUILTIN_TOOLSETS.find((def) => def.id === entry.id);
      if (definition) {
        tools.push(...definition.create(builtinDeps));
      }
      continue;
    }
    const remoteTools = getMcpToolsForServer(entry.id);
    tools.push(...remoteTools);
    if (entry.kind === 'app') {
      for (const tool of remoteTools) {
        agentAppToolNames.add(tool.name);
      }
    }
  }

  // 回合级摘工具在装配之后过滤，分配记录与注册表都不用知道这件事
  const withheld = overrides?.withheldTools;
  return {
    provider,
    modelId,
    segments: { core, skills: segments.skills },
    tools: withheld ? tools.filter((tool) => !withheld.has(tool.name)) : tools,
    agentAppToolNames,
  };
}

/**
 * 从AgentConfig和Session创建Agent运行时配置。
 *
 * 装配主链经 {@link assembleAgentParts} 完成，此处补鉴权与模型校验并拼整串
 * system prompt。
 *
 * @param agentConfig - 静态Agent配置
 * @param session - 包含模型配置和工作区路径的Session
 * @param workspaceDir - 文件操作的目录路径
 * @param sessionManager - Session管理器，供 GetCurrentPoseTool 读取 pose
 * @param overrides - 本回合的模型与工具表覆盖，定时任务的回合传入
 * @returns 完整的AgentRunConfig，可用于实例化AgentCore
 * @throws 如果提供商未配置API密钥则抛出Error
 * @throws 如果模型未知则抛出Error
 */
export function createAgentRunConfig(
  agentConfig: AgentConfig,
  session: Session,
  workspaceDir: string,
  sessionManager: SessionManager,
  overrides?: TurnOverrides
): AgentRunConfig {
  const { provider, modelId, segments, tools, agentAppToolNames } =
    assembleAgentParts(
      agentConfig,
      session,
      workspaceDir,
      sessionManager,
      overrides
    );

  const auth = getAuth(provider);
  if (!auth) {
    throw new Error(`No API key configured for provider: ${provider}`);
  }

  const model = models.getModel(provider, modelId);
  if (!model) {
    throw new Error(`Unknown model: ${provider}/${modelId}`);
  }

  Logger.log(
    'TOOLS',
    `Assembled ${tools.length} functions for agent '${agentConfig.id}' from ${effectiveToolNames(agentConfig).length} assigned entries`
  );

  return {
    provider,
    modelId,
    model,
    apiKey: auth.apiKey,
    systemPrompt: [segments.core, segments.skills].join('\n\n'),
    systemSegments: segments,
    maxSteps: agentConfig.maxSteps,
    tools,
    agentId: agentConfig.id,
    sessionId: session.id,
    agentAppToolNames,
  };
}
