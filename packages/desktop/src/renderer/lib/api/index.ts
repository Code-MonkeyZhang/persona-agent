/**
 * @file src/renderer/lib/api/index.ts
 * @description 接口层唯一出口 - 调用方与测试只从这里 import，内部按资源分模块，模块与 stores 和界面目录一一对应
 */

export {
  ApiError,
  getBaseUrl,
  invalidateBaseUrl,
  fetchHandshake,
} from './client';
export { WebSocketClient } from './websocket';
export {
  listAgents,
  getSeedStatus,
  getLandingTemplates,
  commitLanding,
  getAgent,
  createAgent,
  updateAgent,
  deleteAgent,
  listMarketplaceAgents,
  installMarketplaceAgent,
} from './agents';
export {
  getAvatarUrl,
  getPoseImageUrl,
  getBackgroundImageUrl,
  listPoses,
  uploadAvatar,
  uploadPoseImage,
  deletePoseImage,
  renamePoseImage,
  uploadBackgroundImage,
  deleteBackgroundImage,
} from './assets';
export {
  listAgentMemories,
  createAgentMemory,
  updateAgentMemory,
  deleteAgentMemory,
} from './memory';
export {
  listTasks,
  createTask,
  updateTask,
  setTaskEnabled,
  runTaskNow,
  deleteTask,
} from './tasks';
export {
  createMessage,
  listSessions,
  getSyncSnapshot,
  getSyncChanges,
  createSession,
  getSession,
  deleteSession,
  updateSession,
  uploadAttachment,
  getAttachmentUrl,
  sendChatMessage,
  triggerCompression,
  resolveTimelineIconUrl,
} from './sessions';
export {
  listSkills,
  getSkill,
  listMarketplaceSkills,
  installMarketplaceSkill,
  uninstallSkill,
} from './skills';
export {
  listMcpServers,
  reconnectMcp,
  startMcpOAuth,
  getMcpOAuthStatus,
  listMarketplaceMcps,
  installMarketplaceMcp,
  uninstallMcp,
} from './mcp';
export { listTools, assignTool } from './tools';
export {
  getConfig,
  updateConfig,
  getBashStatus,
  getRuntimeStatus,
  startRuntimeInstall,
} from './system';
export {
  putLauncherOrder,
  putLauncherWallpaperCurrent,
  uploadLauncherWallpaper,
  deleteLauncherWallpaperImage,
  getWallpaperFileUrl,
} from './launcher';
export {
  listProviders,
  setCredential,
  verifyCredential,
  deleteCredential,
} from './providers';
export {
  getTtsConfig,
  updateTtsConfig,
  getTtsModels,
  getVoices,
  cloneVoice,
  deleteClonedVoice,
  renameClonedVoice,
} from './voice';
export { startTunnel, stopTunnel, getTunnelStatus } from './tunnel';
export type { AgentMarketplaceItem } from './agents';
export type { AssetSource, PoseAsset, PoseAssets } from './assets';
export type { UploadResult } from './sessions';
export type { SkillMarketplaceItem } from './skills';
export type { McpMarketplaceItem } from './mcp';
export type { BashStatus } from './system';
export type { VerifyResult } from './providers';

// DTO 类型已迁移至 @persona/shared
export type {
  McpServerInfo,
  McpToolInfo,
  McpConnectionType,
  ToolEntryInfo,
  ProviderStatus,
  SkillInfo,
  SkillDetail,
  MarketplaceEntry,
  McpMarketplaceEntry,
  AgentMarketplaceEntry,
  ClonedVoice,
  TtsConfig,
  TtsModel,
  VoiceOption,
} from '@persona/shared';
