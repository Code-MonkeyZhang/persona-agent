/** @fileoverview 设备管理的 HTTP 路由。 */

import { Router } from 'express';
import { listDevices } from '../services/device-store.js';
import { getOnlineDevices } from '../websocket-server.js';
import { asyncHandler } from './utils.js';

export function createDeviceRouter(): Router {
  const router = Router();

  /** GET /api/devices - 列出已知设备并带在线标记 */
  router.get(
    '/',
    asyncHandler('DEVICE', 'Error listing devices', (_req, res) => {
      const onlineIds = new Set(
        getOnlineDevices().map((device) => device.deviceId)
      );
      res.json({ devices: listDevices(onlineIds) });
    })
  );

  return router;
}
