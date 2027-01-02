/** @fileoverview MCP 管理的 HTTP 路由。 */

import { Router } from 'express';
import * as path from 'node:path';
import {
  listMcpServers,
  getMcpServer,
  getMcpServerLogoUrl,
  startOAuthFlow,
  getOAuthStatus,
  reconnectServer,
} from '../../mcp/index.js';
import { getMcpServersDir } from '../../util/paths.js';
import { isSafeSkillName } from '../../marketplace/util.js';
import { Logger } from '../../util/logger.js';
import { getFileHash } from '../../util/asset-hash.js';
import { resolveLocalLogoFile, sendLocalLogo } from '../../util/local-logo.js';
import type { McpConnectionType } from '@persona/shared';
import type { McpServerEntry } from '../../mcp/index.js';
import { asyncHandler, getParam, requireParam } from './utils.js';
import { AppError, errorMessage } from '../../util/errors.js';

function deriveConnectionType(entry: McpServerEntry): McpConnectionType {
  if (entry.status === 'needs_auth' || entry.oauthUrl) return 'oauth';
  return entry.config.url ? 'http' : 'stdio';
}

/**
 * 详情页所需字段一次取齐，显示信息取配置条目，显示名在这里兜底机器键。
 * logoUrl 走本地图标产出链，本地文件缺失回退配置里的远程网址。
 */
export function projectMcpServerEntry(entry: McpServerEntry) {
  return {
    name: entry.name,
    displayName: entry.config.displayName ?? entry.name,
    description: entry.config.description,
    author: entry.config.author,
    logoUrl: getMcpServerLogoUrl(entry),
    status: entry.status,
    toolCount: entry.tools.length,
    tools: entry.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
    })),
    instructions: entry.instructions,
    url: entry.config.url,
    connectionType: deriveConnectionType(entry),
    agentApp: entry.agentApp === true,
    supportedUI: entry.supportedUI,
    error: entry.error,
    oauthUrl: entry.oauthUrl,
  };
}

export function createMcpRouter(): Router {
  const router = Router();

  /** GET /api/mcp - 全部 MCP 服务，带连接状态和工具清单 */
  router.get(
    '/',
    asyncHandler('MCP', 'Error listing MCP servers', (_req, res) => {
      const servers = listMcpServers().map(projectMcpServerEntry);
      res.json({ servers });
    })
  );

  /** GET /api/mcp/:name - 一个 MCP 服务的状态和工具清单 */
  router.get(
    '/:name',
    asyncHandler('MCP', 'Error getting MCP server', (req, res) => {
      const name = requireParam(getParam(req.params['name']), 'Server name');

      const entry = getMcpServer(name);
      if (!entry) throw new AppError(404, 'MCP server not found');

      res.json({ server: projectMcpServerEntry(entry) });
    })
  );

  /**
   * GET /:name/logo，取已安装 MCP 的本地图标。
   *
   * 文件名只来自配置条目里 logoFile 与 logoUrl 的解析结果，不来自请求参数。name 过安全校验后才拼服务目录，路径穿越进不来。
   */
  router.get(
    '/:name/logo',
    asyncHandler('MCP', 'Error getting MCP logo', (req, res) => {
      const name = requireParam(getParam(req.params['name']), 'Server name');
      if (!isSafeSkillName(name)) {
        throw new AppError(400, 'Invalid server name');
      }

      const config = getMcpServer(name)?.config ?? {};
      const logoPath = resolveLocalLogoFile(
        path.join(getMcpServersDir(), name),
        config
      );
      if (!logoPath) {
        throw new AppError(404, 'MCP logo not found');
      }

      Logger.log(
        'MCP',
        `Serving local logo for '${name}', hash: ${getFileHash(logoPath)}`
      );
      sendLocalLogo(res, logoPath, typeof req.query['h'] === 'string');
    })
  );

  /**
   * POST /api/mcp/:name/reconnect - 重连一个失败的服务，进行中的重连不重复发起
   */
  router.post(
    '/:name/reconnect',
    asyncHandler('MCP', 'Error reconnecting MCP server', async (req, res) => {
      const name = requireParam(getParam(req.params['name']), 'Server name');

      try {
        await reconnectServer(name);
      } catch (error) {
        const message = errorMessage(error);
        if (message.includes('not found')) {
          throw new AppError(404, message);
        }
        throw error;
      }

      const entry = getMcpServer(name);
      res.json({ server: entry ? projectMcpServerEntry(entry) : null });
    })
  );

  /** POST /api/mcp/:name/oauth/authorize - 发起 OAuth 授权，返回授权地址 */
  router.post(
    '/:name/oauth/authorize',
    asyncHandler('MCP', 'Error starting OAuth flow', async (req, res) => {
      const name = requireParam(getParam(req.params['name']), 'Server name');

      try {
        const result = await startOAuthFlow(name);
        res.json(result);
      } catch (error) {
        const message = errorMessage(error);
        if (message.includes('not found')) {
          throw new AppError(404, message);
        }
        if (
          message.includes('cannot start OAuth') ||
          message.includes('already in progress')
        ) {
          throw new AppError(400, message);
        }
        throw error;
      }
    })
  );

  /** GET /api/mcp/:name/oauth/status - 轮询 OAuth 授权进度 */
  router.get(
    '/:name/oauth/status',
    asyncHandler('MCP', 'Error getting OAuth status', (req, res) => {
      const name = requireParam(getParam(req.params['name']), 'Server name');

      try {
        const status = getOAuthStatus(name);
        res.json(status);
      } catch (error) {
        const message = errorMessage(error);
        if (message.includes('not found')) {
          throw new AppError(404, message);
        }
        throw error;
      }
    })
  );

  return router;
}
