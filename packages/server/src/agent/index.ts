/**
 * @fileoverview Public API for agent module.
 */

export {
  hasAgentConfig,
  getAgentConfig,
  listAgentConfigs,
  createAgentConfig,
  updateAgentConfig,
  deleteAgentConfig,
  backfillDefaultWorkspacePaths,
  migrateLegacyToolNames,
} from './agent-config-store.js';
export { withAvatarHash, listAgentsWithHashes } from './agent-list.js';
export {
  ensureFirstRunRecord,
  readAgentSeedStatus,
  readTemplateProfile,
  commitLanding,
} from './agent-seeder.js';
export {
  AgentConfigSchema,
  AgentConfigInputSchema,
  AgentConfigUpdateSchema,
} from './types.js';
export type { AgentConfig, AgentConfigInput } from './types.js';
export { AgentCore } from './agent.js';
export {
  ORIGINS,
  formatOriginForAgent,
  formatPendingInputForAgent,
  originKindOfRole,
  toOriginMessage,
} from './inject.js';
export type { MessageOrigin, OriginKind } from './inject.js';
export {
  createAgentRunConfig,
  assembleAgentParts,
} from './run-config-factory.js';
export type { TurnOverrides } from './run-config-factory.js';
export { resolveWorkspaceDir, persistResolvedWorkspace } from './workspace.js';
