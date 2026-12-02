/**
 * @fileoverview HTTP routes for the first-run landing.
 *
 * Routes:
 * - GET  /api/landing/status    - 初始角色记录文件
 * - GET  /api/landing/templates - 按语言读出的两份模板档案
 * - POST /api/landing/commit    - 引导提交，为每个角色建或改并写记录文件
 */

import { Router } from 'express';
import { INITIAL_AGENT_TEMPLATES, LandingCommitSchema } from '@persona/shared';
import {
  commitLanding,
  readAgentSeedStatus,
  readTemplateProfile,
} from '../../agent/index.js';
import { Logger } from '../../util/logger.js';
import { asyncHandler } from './utils.js';
import { AppError } from '../../util/errors.js';
import { registerSessionManager, type SessionManagersMap } from './agent.js';

export function createLandingRouter(
  sessionManagers: SessionManagersMap
): Router {
  const router = Router();

  /** GET /api/landing/status - 记录文件，缺失或旧格式回默认值 */
  router.get(
    '/status',
    asyncHandler('LANDING', 'Error getting landing status', (_req, res) => {
      res.json(readAgentSeedStatus());
    })
  );

  /** GET /api/landing/templates?lang= - 按语言读模板档案，lang 取 zh-CN 或 en，缺省 zh-CN，模板损坏直接 500 不降级 */
  router.get(
    '/templates',
    asyncHandler('LANDING', 'Error reading templates', (req, res) => {
      const lang = req.query['lang'] === 'en' ? 'en' : 'zh-CN';
      res.json({
        templates: INITIAL_AGENT_TEMPLATES.map((name) => ({
          name,
          profile: readTemplateProfile(name, lang),
        })),
      });
    })
  );

  /** POST /api/landing/commit - 执行引导提交，永远 200 加 errors 数组，部分失败的结果不丢在错误处理里 */
  router.post(
    '/commit',
    asyncHandler('LANDING', 'Error committing landing', (req, res) => {
      const parsed = LandingCommitSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, JSON.stringify(parsed.error.issues));
      }
      const result = commitLanding(parsed.data);
      for (const agent of result.created) {
        registerSessionManager(agent.id, sessionManagers);
      }
      Logger.log('LANDING', 'Commit responded', {
        onboarded: result.status.onboarded,
        errors: result.errors.length,
      });
      res.json({ status: result.status, errors: result.errors });
    })
  );

  return router;
}
