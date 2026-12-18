/**
 * @fileoverview Marketplace 清单条目的 schema 与类型。
 * 一份清单是一个由此条目组成的数组，前后端共用。
 */
import { z } from 'zod';

/**
 * 清单条目的公共基座，三类商品共用。
 * id 是机器键，值等于商品文件夹名，消费方优先读它取身份，缺失时回退 path 派生，
 * 过渡期可选，存量清单不带也能通过校验。
 * logo 是条目图字段，值为文件夹内的图片文件名，缺失时各端走兜底图标或约定路径。
 */
export const MarketplaceEntrySchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  description: z.string(),
  author: z.string(),
  homepage: z.string().url(),
  path: z.string().min(1),
  logo: z.string().optional(),
});

export type MarketplaceEntry = z.infer<typeof MarketplaceEntrySchema>;

/**
 * MCP 商城清单条目，在公共基座上加 runtime 与 agentApp 两个字段。
 * runtime 是自研型 MCP 需要的运行时，如 'uv'，用于安装前拦截检测，缺失表示远程型 MCP。
 * agentApp 为 true 表示带界面的 Agent App，前端据此分到商城「应用」Tab，安装后进 App 图标栏，缺失表示普通 MCP。
 * logo 从基座继承，缺失时前端用扳手图标兜底，不会阻塞上架。
 * 清单不带 mcpConfig、source 与 userConfig，MCP 配置在商品文件夹的 mcp.json 里，
 * API Key 等 env 值由用户装完后在设置页自己填，不归商城管。
 */
export const McpMarketplaceEntrySchema = MarketplaceEntrySchema.extend({
  runtime: z.enum(['uv']).optional(),
  agentApp: z.boolean().optional(),
});

export type McpMarketplaceEntry = z.infer<typeof McpMarketplaceEntrySchema>;

/**
 * Agent 商城清单条目。
 * 目前就是公共基座，语音身份由用户装完后在客户端的语音表里配，商品不携带。
 * 卡片展示图优先取基座继承的 logo 字段，缺失回退 assets/avatar.png 与聊天头像共用。
 *
 * Agent 商品文件夹里还包含 config.json 人设配置和 assets/ 目录，
 * 但这些不在清单字段里，由下载器扫描文件夹得到。
 */
export const AgentMarketplaceEntrySchema = MarketplaceEntrySchema;

export type AgentMarketplaceEntry = z.infer<typeof AgentMarketplaceEntrySchema>;
