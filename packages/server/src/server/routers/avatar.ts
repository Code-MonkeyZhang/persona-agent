/**
 * @fileoverview HTTP routes for agent avatar management.
 *
 * Routes:
 * - GET  /api/agents/:agentId/avatar - Get avatar image
 * - POST /api/agents/:agentId/avatar - Upload avatar image
 *
 * 同一组处理器按头像路径来源挂两次：Agent 头像按角色编号读数据目录，可写；
 * 模板头像按模板名读安装目录里的原件，只读，挂载时不注册写路由。
 */

import { Router, type Request } from 'express';
import * as fs from 'node:fs';
import {
  getAgentAssetsDir,
  getAgentAvatarPath,
  getTemplateAvatarPath,
} from '../../util/paths.js';
import { Logger } from '../../util/logger.js';
import {
  asyncHandler,
  getParam,
  requireParam,
  imageUpload,
  setHashCacheControl,
} from './utils.js';
import { AppError } from '../../util/errors.js';
import { processAvatar } from '../services/avatar-processor.js';
import { getFileHash } from '../../util/asset-hash.js';
import { isInitialAgentTemplate } from '@persona/shared';

/** Agent 头像路径，编号来自挂载路径的 :agentId */
export const agentAvatarPath = (req: Request): string =>
  getAgentAvatarPath(requireParam(getParam(req.params['agentId']), 'Agent ID'));

/** 模板头像路径，模板名不在随包清单里按不存在处理 */
export const templateAvatarPath = (req: Request): string => {
  const template = requireParam(
    getParam(req.params['template']),
    'Template name'
  );
  if (!isInitialAgentTemplate(template)) {
    throw new AppError(404, `Template not found: ${template}`);
  }
  return getTemplateAvatarPath(template);
};

/**
 * 创建头像路由。
 *
 * 头像路径由 resolveAvatarPath 按请求给出，Agent 挂载与模板挂载共用同一组处理器。
 * writable 为假时不注册写路由，这是挂载期的静态开关，不是运行期分支。
 *
 * @returns 配置好 GET/POST 路由的 Express Router
 */
export function createAvatarRouter(
  resolveAvatarPath: (req: Request) => string,
  writable: boolean
): Router {
  const router = Router({ mergeParams: true });

  /**
   * GET / — 获取头像图片。
   *
   * 读取 assets 目录下的 avatar.png 并以流式响应返回。
   * 带 h 参数回永久缓存头，不带退 no-cache，客户端以 URL 里的内容哈希作为缓存身份。
   *
   * @returns PNG 图片流，或 404/400 错误 JSON
   */
  router.get(
    '/',
    asyncHandler('AVATAR', 'Error getting avatar', (req, res) => {
      const avatarPath = resolveAvatarPath(req);
      if (!fs.existsSync(avatarPath)) {
        throw new AppError(404, 'Avatar not found');
      }

      res.setHeader('Content-Type', 'image/png');
      setHashCacheControl(res, typeof req.query['h'] === 'string');
      fs.createReadStream(avatarPath).pipe(res);
    })
  );

  if (!writable) return router;

  /**
   * POST / — 上传头像图片。
   *
   * 接收 multipart/form-data 中的图片文件，
   * 用 jimp 裁剪缩放为 256x256 PNG 后写入 assets/avatar.png。
   *
   * @returns JSON: `{ success: true }`
   */
  router.post(
    '/',
    imageUpload.single('avatar'),
    asyncHandler('AVATAR', 'Error uploading avatar', async (req, res) => {
      const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');

      if (!req.file) throw new AppError(400, 'No file uploaded');

      const assetsDir = getAgentAssetsDir(agentId);
      if (!fs.existsSync(assetsDir)) {
        fs.mkdirSync(assetsDir, { recursive: true });
      }

      const processed = await processAvatar(req.file.buffer);
      const avatarPath = resolveAvatarPath(req);
      fs.writeFileSync(avatarPath, processed);

      Logger.log(
        'AVATAR',
        `Uploaded avatar for agent: ${agentId}, hash: ${getFileHash(avatarPath)}`
      );
      res.json({ success: true });
    })
  );

  return router;
}
