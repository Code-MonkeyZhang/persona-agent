/**
 * @fileoverview @persona/shared 的入口，desktop 与 server 共享的领域模型、协议契约与常量。
 *
 * 本包只包含纯类型定义与简单常量，不依赖任何运行时专属 API。
 * 由 desktop 与 server 在各自构建时直接编译引用，无预编译步骤。
 */

export { ModelConfigSchema, type ModelConfig } from './model-config.js';
export {
  AgentConfigSchema,
  AgentConfigInputSchema,
  AgentConfigUpdateSchema,
  INITIAL_AGENT_TEMPLATES,
  isInitialAgentTemplate,
  LandingProfileSchema,
  LandingTemplateProfileSchema,
  LandingCommitSchema,
  type AgentConfig,
  type AgentConfigInput,
  type AgentConfigUpdate,
  type AgentSeedStatus,
  type InitialAgentTemplate,
  type LandingProfile,
  type LandingTemplateProfile,
  type LandingCommit,
  type LandingCommitResult,
} from './agent.js';
export type {
  ContentBlock,
  TextContent,
  ImageContent,
  FileContent,
  SystemMessage,
  UserMessage,
  ToolCall,
  ToolResultImage,
  AssistantMessage,
  ErrorMessage,
  /** 存储层的 App 通知消息；WS 事件版本见 ws.ts 的 AppNotificationEvent */
  AppNotificationMessage,
  /** 存储层的定时任务触发消息；WS 事件版本见 ws.ts 的 TaskTriggerEvent */
  TaskTriggerMessage,
  /** 存储层的运行时上下文注入消息；前端不渲染 */
  ContextMessage,
  Message,
} from './schema.js';
export type {
  BreakdownShares,
  UsageState,
  UsageSnapshot,
  CompressionFailReason,
  CompressionRecord,
} from './session.js';
export type { SessionMeta, Session } from './session.js';
export {
  MemoryEntrySchema,
  MemoryWriteInputSchema,
  MemoryUpdateInputSchema,
  type MemoryType,
  type MemoryEntry,
  type MemoryWriteInput,
  type MemoryUpdateInput,
} from './memory.js';
export type {
  SnapshotMessage,
  SnapshotSession,
  SnapshotAgent,
  SyncSnapshot,
} from './session.js';
export { buildPreviewText } from './preview.js';
export {
  messagePreviewText,
  deriveSessionPreview,
  mixTurnEnds,
} from './session-view.js';
export type { SessionChange, ChangeKind } from './changes.js';
export {
  MOTION_NAMES,
  MOTION_CN,
  BUBBLE_NAMES,
  BUBBLE_CN,
  THINKING_BUBBLE,
  isMotionName,
  isBubbleName,
  successfulShowPose,
  type MotionName,
  type BubbleName,
  type LayerBubbleName,
  type ShowPoseParams,
} from './performance.js';
export {
  APP_ID_PATTERN,
  SLOT_ID_PATTERN,
  EMPTY_ID_PREFIX,
  reconcileOrder,
  toGridItems,
  itemsToOrder,
  type LauncherOrderDoc,
  type WallpaperCustom,
  type WallpaperDoc,
  type LauncherPrefKey,
  type LauncherPrefEntry,
  type LauncherSnapshot,
  type LauncherPrefsChangeData,
  type GridItem,
} from './launcher.js';
export type { HandshakeInfo } from './handshake.js';
export * from './ws.js';
export * from './browser.js';
export * from './task.js';
export type { ProviderStatus } from './provider.js';
export type {
  McpServerStatus,
  SupportedUI,
  McpServerInfo,
  McpToolInfo,
  McpConnectionType,
  McpOAuthStatus,
  ToolEntryKind,
  ToolFunctionInfo,
  ToolEntryInfo,
} from './mcp.js';
export type { SkillInfo, SkillDetail } from './skill.js';
export {
  baseName,
  trunc,
  maskSensitive,
  shortToolName,
  summarizeToolInput,
  stepPhrase,
  BUILTIN_TOOLSET_IDS,
  POSE_TOOLSET_ID,
  TASK_TOOLSET_ID,
  BROWSER_TOOLSET_ID,
  type NarrationTranslate,
  type NarrationStep,
} from './tool-summary.js';
export {
  VOICE_LANGUAGES,
  getLanguageBoost,
  groupVoices,
  type TtsModel,
  type ClonedVoice,
  type VoiceOption,
  type TtsConfig,
  type VoiceLanguageValue,
  type VoiceGroup,
} from './tts.js';
export {
  MarketplaceEntrySchema,
  type MarketplaceEntry,
  McpMarketplaceEntrySchema,
  type McpMarketplaceEntry,
  AgentMarketplaceEntrySchema,
  type AgentMarketplaceEntry,
} from './marketplace.js';
export {
  SUPPORTED_IMAGE_MIME_TYPES,
  SUPPORTED_IMAGE_EXTENSIONS,
  IMAGE_INPUT_ACCEPT,
} from './image-formats.js';
