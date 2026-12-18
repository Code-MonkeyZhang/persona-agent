/** @fileoverview 配置管理的 HTTP 路由。 */

import { Router } from 'express';
import {
  loadConfig,
  saveConfig,
  setToolNarration,
  type AppConfig,
} from '../../config.js';
import { getConfigPath } from '../../util/paths.js';
import { Logger } from '../../util/logger.js';
import { asyncHandler } from './utils.js';
import { AppError } from '../../util/errors.js';

export function createConfigRouter(): Router {
  const router = Router();
  const configPath = getConfigPath();

  /**
   * GET /api/config
   * 读取 config.yaml 里的当前配置
   */
  router.get(
    '/',
    asyncHandler('CONFIG', 'Failed to load configuration', (_req, res) => {
      const config = loadConfig(configPath);
      res.json({ config });
    })
  );

  /**
   * PUT /api/config
   * 更新配置并写回 config.yaml，保存后立即更新 Logger 的开关和叙述开关。
   * compression 节缺省时逐键保留文件现值，threshold 钳制 1 到 100。
   */
  router.put(
    '/',
    asyncHandler('CONFIG', 'Failed to save configuration', (req, res) => {
      const { enableLogging, enableToolNarration, compression } = req.body;

      if (typeof enableLogging !== 'boolean') {
        throw new AppError(400, 'enableLogging must be a boolean');
      }
      if (
        enableToolNarration !== undefined &&
        typeof enableToolNarration !== 'boolean'
      ) {
        throw new AppError(400, 'enableToolNarration must be a boolean');
      }
      if (compression !== undefined && typeof compression !== 'object') {
        throw new AppError(400, 'compression must be an object');
      }
      if (
        compression?.autoCompress !== undefined &&
        typeof compression.autoCompress !== 'boolean'
      ) {
        throw new AppError(400, 'compression.autoCompress must be a boolean');
      }
      if (
        compression?.threshold !== undefined &&
        (typeof compression.threshold !== 'number' ||
          !Number.isFinite(compression.threshold))
      ) {
        throw new AppError(400, 'compression.threshold must be a number');
      }

      const current = loadConfig(configPath);
      // 叙述开关缺省时保留文件现值，避免旧端 PUT 把它冲掉
      const config: AppConfig = {
        enableLogging,
        enableToolNarration: enableToolNarration ?? current.enableToolNarration,
        compression: {
          autoCompress:
            compression?.autoCompress ?? current.compression.autoCompress,
          threshold: clampThreshold(
            compression?.threshold ?? current.compression.threshold
          ),
        },
      };
      saveConfig(configPath, config);

      Logger.setEnabled(enableLogging);
      setToolNarration(config.enableToolNarration);

      res.json({ success: true, message: '配置已保存' });
    })
  );

  return router;
}

/** 阈值钳制 1 到 100，非整数先取整 */
function clampThreshold(value: number): number {
  return Math.min(100, Math.max(1, Math.round(value)));
}
