/** @fileoverview 供应商与鉴权管理的 HTTP 路由。 */

import { Router } from 'express';
import {
  listProvidersWithAuth,
  getAuth,
  setAuth,
  deleteAuth,
} from '../../auth/index.js';
import type { Provider, Auth } from '../../auth/index.js';
import { models } from '../../agent/pi-models.js';
import { Logger } from '../../util/logger.js';
import { asyncHandler, getParam, requireParam } from './utils.js';
import { AppError, errorMessage } from '../../util/errors.js';

/** 供应商管理的路由。 */
export function createProviderRouter(): Router {
  const router = Router();

  /** GET /api/providers，列出全部供应商及其鉴权状态 */
  router.get(
    '/',
    asyncHandler('AUTH', 'Error listing providers', (_req, res) => {
      const providers = listProvidersWithAuth();
      Logger.log(
        'AUTH',
        `Listed providers, configured=${providers.filter((p) => p.hasAuth).length}`,
        providers.map((p) => p.id).join(', ')
      );
      res.json({ providers });
    })
  );

  return router;
}

/** 鉴权管理的路由。 */
export function createAuthRouter(): Router {
  const router = Router();

  /** GET /api/auth/:provider，读取某个供应商的鉴权信息 */
  router.get(
    '/:provider',
    asyncHandler('AUTH', 'Error getting auth', (req, res) => {
      const provider = requireParam(
        getParam(req.params['provider']),
        'Provider'
      );

      const auth = getAuth(provider as Provider);
      if (!auth) throw new AppError(404, 'Auth not found for provider');

      res.json({
        provider,
        apiKey: auth.apiKey,
      });
    })
  );

  /** PUT /api/auth/:provider，写入某个供应商的鉴权信息 */
  router.put(
    '/:provider',
    asyncHandler('AUTH', 'Error setting auth', (req, res) => {
      const provider = requireParam(
        getParam(req.params['provider']),
        'Provider'
      );

      const input = req.body as Auth;
      if (!input.apiKey)
        throw new AppError(400, 'Missing required field: apiKey');

      const auth = setAuth(provider as Provider, input);
      Logger.log('AUTH', `Set auth for provider: ${provider}`);
      res.json({
        provider,
        apiKey: auth.apiKey,
      });
    })
  );

  /** DELETE /api/auth/:provider，删除某个供应商的鉴权信息 */
  router.delete(
    '/:provider',
    asyncHandler('AUTH', 'Error deleting auth', (req, res) => {
      const provider = requireParam(
        getParam(req.params['provider']),
        'Provider'
      );

      const existing = getAuth(provider as Provider);
      if (!existing) throw new AppError(404, 'Auth not found for provider');

      deleteAuth(provider as Provider);
      Logger.log('AUTH', `Deleted auth for provider: ${provider}`);
      res.json({ success: true });
    })
  );

  /**
   * POST /api/auth/:provider/verify，校验某个供应商的鉴权信息是否可用。
   *
   * 请求体 { apiKey?: string } 可省略，省略时用已存的 key。
   */
  router.post(
    '/:provider/verify',
    asyncHandler('AUTH', 'Error verifying auth', async (req, res) => {
      const provider = requireParam(
        getParam(req.params['provider']),
        'Provider'
      );

      const input = (req.body || {}) as { apiKey?: string };
      const apiKey = input.apiKey ?? getAuth(provider as Provider)?.apiKey;

      if (!apiKey) {
        res.json({
          valid: false,
          error: 'No API key provided or stored',
        });
        return;
      }

      const providerModels = models.getModels(provider);
      if (providerModels.length === 0) {
        res.json({
          valid: false,
          error: 'No models found for provider',
        });
        return;
      }

      // 列表不为空时第一项一定存在
      const testModel = providerModels[0];

      let result;
      try {
        result = await models.completeSimple(
          testModel,
          {
            messages: [{ role: 'user', content: 'Hi', timestamp: Date.now() }],
          },
          { apiKey, maxTokens: 5 }
        );
      } catch (verifyError) {
        const msg = errorMessage(verifyError);
        Logger.log('AUTH', `Verification failed for ${provider}:`, msg);
        res.json({
          valid: false,
          error: msg,
        });
        return;
      }

      if (result.stopReason === 'error' || result.errorMessage) {
        Logger.log(
          'AUTH',
          `Verification failed for ${provider}:`,
          result.errorMessage
        );
        res.json({
          valid: false,
          error: result.errorMessage || 'API request failed',
        });
        return;
      }

      res.json({
        valid: true,
        models: providerModels.map((m) => m.id),
      });
    })
  );

  return router;
}
