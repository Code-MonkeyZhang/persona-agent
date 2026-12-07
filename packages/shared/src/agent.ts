import { z } from 'zod';
import { ModelConfigSchema } from './model-config.js';

/** Agent configuration schema */
export const AgentConfigSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  description: z.string().optional(),
  systemPrompt: z.string(),
  /**
   * 角色的默认模型，没有就是 null。
   * 初始角色照模板建出来时为空，用户在引导里选了模型或在角色编辑器里选了才有值。
   * 可空而不是可选，因为更新接口按字段合并，省略等于保留原值，清空只能传 null。
   */
  defaultModel: ModelConfigSchema.nullable(),
  maxSteps: z.number().int().positive(),
  defaultWorkspacePath: z.string().optional(),
  skillNames: z.array(z.string()).default([]),
  /**
   * 工具分配记录，条目 id 数组，内置、MCP、App 三类来源共用。
   * 缺失时按来源定默认，内置默认全分配，mcp 与 app 默认未分配。
   * 不带 default，避免 zod v4 下 partial 更新把缺失字段填成空数组清掉分配。
   */
  toolNames: z.array(z.string()).optional(),
  voiceId: z.string().optional(),
  voiceLanguage: z.string().optional(),
  /**
   * 头像文件的内容哈希，服务端路由层按文件现算附加，不写进 config.json。
   * 空串或缺失表示头像文件不存在，客户端走占位分支不发请求。
   */
  avatarHash: z.string().optional(),
  /**
   * 商城来源标识, 格式 `owner/repo/template-folder`, 如 `Code-MonkeyZhang/persona-agent-marketplace/arona`。
   * 仅从商城安装时写入，手动创建的 Agent 没有此字段。
   * 用于商城卡片"已安装"判定和重复安装拦截。
   */
  marketplaceSource: z.string().optional(),
  /**
   * 情绪气泡相对立绘挂载点左上角的偏移，单位是挂载点宽高的百分比，
   * 给构图特殊的角色兜底，读取时缺省按零。
   * 不带 default 是刻意的，zod v4 下带默认值的字段经 partial 更新会被回填默认值，
   * 只改提示词的保存会把调好的偏移冲回零。
   */
  bubbleOffsetX: z.number().optional(),
  bubbleOffsetY: z.number().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/** Agent configuration type */
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

/**
 * Schema for creating/updating an Agent.
 * Omits system-managed fields (id, createdAt, updatedAt) from AgentConfigSchema.
 */
export const AgentConfigInputSchema = AgentConfigSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  // avatarHash 由路由层按文件现算，进输入面会被写进 config.json
  avatarHash: true,
});

/** Input type for creating/updating an Agent */
export type AgentConfigInput = z.infer<typeof AgentConfigInputSchema>;

/**
 * Partial schema for PUT (update) requests.
 *
 * 所有字段均为可选，只校验请求体中实际包含的字段。
 * 与 {@link AgentConfigInputSchema} 的区别：
 * 创建要求必填字段齐全，更新允许只传需要修改的字段。
 *
 * 注意：base schema 中 skillNames 带 .default()。Zod v4 下 .partial()
 * 不会剥离默认值，缺失的字段会被填成默认值（如 []），随后后端
 * {...existing, ...input} 会用它覆盖现有配置，导致只改提示词就清空技能。
 * 这里对 skillNames 重新声明为无默认值的可选，缺失即不在结果中，
 * 后端按部分更新语义保留原值。
 */
export const AgentConfigUpdateSchema = AgentConfigInputSchema.partial().extend({
  skillNames: z.array(z.string()).optional(),
});

/** Partial of AgentConfigInput, used for PUT (update) requests. */
export type AgentConfigUpdate = z.infer<typeof AgentConfigUpdateSchema>;

/** 随包分发的初始角色模板名，顺序即开场页卡片的顺序，与 packages/server/templates 下的目录名一致 */
export const INITIAL_AGENT_TEMPLATES = ['whale-girl', 'deepseek-d'] as const;
export type InitialAgentTemplate = (typeof INITIAL_AGENT_TEMPLATES)[number];

/** 收窄未知值到模板名，服务端路由与桌面端解析记录文件时共用 */
export function isInitialAgentTemplate(
  value: unknown
): value is InitialAgentTemplate {
  return (INITIAL_AGENT_TEMPLATES as readonly unknown[]).includes(value);
}

/**
 * 初始角色记录文件 config/agent-seed.json。
 * 只回答引导走完没有与哪两个是初始角色。
 * agentIds 与 templates 同序，位置上还没有角色时记 null。
 */
export interface AgentSeedStatus {
  onboarded: boolean;
  templates: string[];
  agentIds: Array<string | null>;
}

/** 档案的五个可编辑字段，创建与更新都走它们 */
const LANDING_PROFILE_FIELDS = {
  name: z.string().min(1),
  description: z.string(),
  systemPrompt: z.string(),
  voiceId: z.string(),
  voiceLanguage: z.string(),
};

/** 提交时只带改过的字段，缺省的字段不进请求 */
export const LandingProfileSchema = z.object(LANDING_PROFILE_FIELDS).partial();
export type LandingProfile = z.infer<typeof LandingProfileSchema>;

/** 按语言从安装目录读出的模板档案，供引导预填，模板不带默认模型时为 null */
export const LandingTemplateProfileSchema = z.object({
  ...LANDING_PROFILE_FIELDS,
  defaultModel: ModelConfigSchema.nullable(),
  /** 头像文件的内容哈希，与角色列表的 avatarHash 同一口径，缺失为空串 */
  avatarHash: z.string(),
});
export type LandingTemplateProfile = z.infer<
  typeof LandingTemplateProfileSchema
>;

export const LandingCommitCharacterSchema = z.object({
  template: z.enum(INITIAL_AGENT_TEMPLATES),
  /** 已有角色的编号，null 表示照模板新建 */
  agentId: z.string().nullable(),
  profile: LandingProfileSchema.optional(),
  defaultModel: ModelConfigSchema.optional(),
});

export const LandingCommitSchema = z.object({
  lang: z.enum(['zh-CN', 'en']),
  characters: z.array(LandingCommitCharacterSchema),
});
export type LandingCommit = z.infer<typeof LandingCommitSchema>;

export interface LandingCommitResult {
  status: AgentSeedStatus;
  /** 失败的角色与原因，空数组表示全部成功 */
  errors: Array<{ template: string; message: string }>;
}
