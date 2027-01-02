/** @fileoverview MCP 模块的公开 API。 */

export {
  initMcpPool,
  shutdownMcpPool,
  listMcpServers,
  getMcpServer,
  getMcpDisplayName,
  getMcpServerLogoUrl,
  getMcpToolLogoUrl,
  setAppNotificationHandler,
  getMcpToolsForServer,
  getMcpPromptInfo,
  startOAuthFlow,
  getOAuthStatus,
  reconnectServer,
} from './pool.js';
export type { McpServerEntry } from './types.js';
