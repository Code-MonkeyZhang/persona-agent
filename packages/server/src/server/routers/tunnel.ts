/** @fileoverview Cloudflare Tunnel 管理的 HTTP 路由。 */

import { Router } from 'express';
import {
  startTunnel,
  stopTunnel,
  getTunnelStatus,
} from '../services/tunnel-service.js';
import { getOnlineDevices } from '../websocket-server.js';
import { httpServer } from '../index.js';
import { Logger } from '../../util/logger.js';
import { asyncHandler } from './utils.js';
import { AppError } from '../../util/errors.js';

export function createTunnelRouter(): Router {
  const router = Router();

  /** POST /api/tunnel/start，启动 cloudflared 隧道，立即返回当前状态。 */
  router.post(
    '/start',
    asyncHandler('TUNNEL', 'Failed to handle /start', async (_req, res) => {
      const current = getTunnelStatus();

      if (current.status === 'running') {
        res.json({ success: true, status: 'running', url: current.url });
        return;
      }

      if (current.status === 'starting') {
        res.status(202).json({ success: true, status: 'starting' });
        return;
      }

      const addr = httpServer.address();
      if (!addr || typeof addr === 'string') {
        throw new AppError(500, 'Server is not listening');
      }

      // startTunnel 异步执行不等待，客户端轮询 /status 获取进展
      void startTunnel(addr.port).catch((err: unknown) => {
        Logger.log('TUNNEL', 'Background start failed', err);
      });

      res.status(202).json({ success: true, status: 'starting' });
    })
  );

  /** POST /api/tunnel/stop，停止运行中的 cloudflared 隧道。 */
  router.post(
    '/stop',
    asyncHandler('TUNNEL', 'Failed to handle /stop', async (_req, res) => {
      await stopTunnel();
      res.json({ success: true });
    })
  );

  /** GET /api/tunnel/status，返回当前隧道状态与在线设备，供客户端轮询。 */
  router.get('/status', (_req, res) => {
    const current = getTunnelStatus();
    res.json({
      success: true,
      status: current.status,
      url: current.url,
      error: current.error,
      health: current.health,
      onlineDevices: getOnlineDevices(),
    });
  });

  return router;
}
