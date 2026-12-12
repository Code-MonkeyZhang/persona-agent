/**
 * @fileoverview Agent 素材的 HTTP 路由，覆盖立绘与背景。
 *
 * 同一组处理器按目录来源挂两次，Agent 素材按角色编号读数据目录，可写。
 * 模板素材按模板名读安装目录里的原件，只读，挂载时不注册写路由。
 */

import { Router, type Request, type Response } from 'express';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  getAgentAssetsPoseDir,
  getAgentAssetsBackgroundsDir,
  getTemplateAssetsPoseDir,
  getTemplateAssetsBackgroundsDir,
} from '../../util/paths.js';
import { Logger } from '../../util/logger.js';
import {
  asyncHandler,
  getParam,
  requireParam,
  requireTemplateParam,
  imageUpload,
  setHashCacheControl,
} from './utils.js';
import { AppError } from '../../util/errors.js';
import { getFileHash } from '../../util/asset-hash.js';
import { broadcastToAll } from '../websocket-server.js';
import { SUPPORTED_IMAGE_EXTENSIONS } from '@persona/shared';

/** 产品口径内的图片扩展名正则，立绘与背景的查找、列表与清理共用 */
const IMAGE_EXTENSIONS = new RegExp(
  `\\.(${SUPPORTED_IMAGE_EXTENSIONS.map((ext) => ext.slice(1)).join('|')})$`,
  'i'
);

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

interface AssetDirs {
  poseDir: string;
  backgroundsDir: string;
}

export const agentAssetDirs = (req: Request): AssetDirs => {
  const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');
  return {
    poseDir: getAgentAssetsPoseDir(agentId),
    backgroundsDir: getAgentAssetsBackgroundsDir(agentId),
  };
};

/** 模板素材目录，模板名不在随包清单里按不存在处理 */
export const templateAssetDirs = (req: Request): AssetDirs => {
  const template = requireTemplateParam(req);
  return {
    poseDir: getTemplateAssetsPoseDir(template),
    backgroundsDir: getTemplateAssetsBackgroundsDir(template),
  };
};

/**
 * 按扩展名设 Content-Type 后把图片文件流给客户端。
 * 带 h 参数回永久缓存头，不带退 no-cache。
 */
function sendImage(req: Request, res: Response, filePath: string): void {
  const contentType =
    MIME_MAP[path.extname(filePath).toLowerCase()] ||
    'application/octet-stream';
  res.setHeader('Content-Type', contentType);
  setHashCacheControl(res, typeof req.query['h'] === 'string');
  fs.createReadStream(filePath).pipe(res);
}

/**
 * 校验上传文件的扩展名在产品口径内。
 * @returns 小写扩展名，无扩展名时按 .png 处理
 */
function requireSupportedExt(originalname: string): string {
  const ext = path.extname(originalname).toLowerCase() || '.png';
  if (!SUPPORTED_IMAGE_EXTENSIONS.includes(ext)) {
    Logger.log('ASSETS', `Rejected upload: unsupported extension ${ext}`);
    throw new AppError(400, `Unsupported image extension: ${ext}`);
  }
  return ext;
}

/** @returns 匹配到的完整文件名，未找到返回 undefined */
function findPoseFile(poseDir: string, name: string): string | undefined {
  if (!fs.existsSync(poseDir)) return undefined;
  return fs
    .readdirSync(poseDir)
    .find((f) => path.parse(f).name === name && IMAGE_EXTENSIONS.test(f));
}

/**
 * 在背景目录中查找第一个图片文件。
 * @returns 匹配到的文件完整路径，未找到返回 undefined
 */
function findBackgroundPath(bgDir: string): string | undefined {
  if (!fs.existsSync(bgDir)) return undefined;
  const matched = fs.readdirSync(bgDir).find((f) => IMAGE_EXTENSIONS.test(f));
  return matched ? path.join(bgDir, matched) : undefined;
}

/**
 * 创建素材路由。
 *
 * 目录来源由 resolveDirs 按请求给出，Agent 挂载与模板挂载共用同一组处理器。
 * writable 为假时不注册写路由，这是挂载期的静态开关，不是运行期分支。
 *
 * @returns 配置好路由的 Express Router
 */
export function createAssetsRouter(
  resolveDirs: (req: Request) => AssetDirs,
  writable: boolean
): Router {
  const router = Router({ mergeParams: true });

  /**
   * GET /pose，列出全部立绘哈希与背景哈希。
   *
   * 每个立绘返回名字加内容哈希，另附背景哈希，客户端用哈希拼 URL 获得长期有效的缓存身份。
   *
   * @returns JSON: `{ poses: [{name, hash}], backgroundHash }`
   */
  router.get(
    '/pose',
    asyncHandler('ASSETS', 'Error listing poses', (req, res) => {
      const { poseDir, backgroundsDir } = resolveDirs(req);
      // readdir 的顺序随文件系统而变，按文件名排序保证立绘清单跨平台稳定
      const poseFiles = fs.existsSync(poseDir)
        ? fs
            .readdirSync(poseDir)
            .filter((f) => IMAGE_EXTENSIONS.test(f))
            .sort()
        : [];
      const poses = poseFiles.map((f) => ({
        name: path.parse(f).name,
        hash: getFileHash(path.join(poseDir, f)),
      }));

      const backgroundPath = findBackgroundPath(backgroundsDir);
      const backgroundHash = backgroundPath ? getFileHash(backgroundPath) : '';

      res.json({ poses, backgroundHash });
    })
  );

  /**
   * GET /pose/:name，获取指定名称的立绘图片文件。
   *
   * @returns 图片文件流，或 404/400/500 错误 JSON
   */
  router.get(
    '/pose/:name',
    asyncHandler('ASSETS', 'Error getting pose', (req, res) => {
      const poseName = requireParam(getParam(req.params['name']), 'Pose name');
      const { poseDir } = resolveDirs(req);
      const matched = findPoseFile(poseDir, poseName);

      if (!matched) throw new AppError(404, `Pose not found: ${poseName}`);

      sendImage(req, res, path.join(poseDir, matched));
    })
  );

  /**
   * GET /background，获取背景图片。
   *
   * @returns 图片文件流，或 404/400/500 错误 JSON
   */
  router.get(
    '/background',
    asyncHandler('ASSETS', 'Error getting background', (req, res) => {
      const { backgroundsDir } = resolveDirs(req);
      const filePath = findBackgroundPath(backgroundsDir);
      if (!filePath) throw new AppError(404, 'No background found');

      sendImage(req, res, filePath);
    })
  );

  if (!writable) return router;

  /**
   * POST /pose/:name，上传立绘图片。
   *
   * 同名文件已存在时覆盖。
   *
   * @returns JSON: `{ success: true }`
   */
  router.post(
    '/pose/:name',
    imageUpload.single('pose'),
    asyncHandler('ASSETS', 'Error uploading pose', (req, res) => {
      const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');
      const poseName = requireParam(getParam(req.params['name']), 'Pose name');

      if (!req.file) throw new AppError(400, 'No file uploaded');

      const { poseDir } = resolveDirs(req);
      fs.mkdirSync(poseDir, { recursive: true });

      const ext = requireSupportedExt(req.file.originalname);
      const filePath = path.join(poseDir, `${poseName}${ext}`);
      fs.writeFileSync(filePath, req.file.buffer);

      Logger.log(
        'ASSETS',
        `Uploaded pose "${poseName}" for agent: ${agentId}, hash: ${getFileHash(filePath)}`
      );
      broadcastToAll({ type: 'assets_changed', agentId });
      res.json({ success: true });
    })
  );

  /**
   * DELETE /pose/:name，删除指定名称的立绘图片。
   *
   * @returns JSON: `{ success: true }`
   */
  router.delete(
    '/pose/:name',
    asyncHandler('ASSETS', 'Error deleting pose', (req, res) => {
      const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');
      const poseName = requireParam(getParam(req.params['name']), 'Pose name');
      const { poseDir } = resolveDirs(req);
      const matched = findPoseFile(poseDir, poseName);

      if (!matched) throw new AppError(404, `Pose not found: ${poseName}`);

      const filePath = path.join(poseDir, matched);
      Logger.log(
        'ASSETS',
        `Deleted pose "${poseName}" for agent: ${agentId}, hash: ${getFileHash(filePath)}`
      );
      fs.unlinkSync(filePath);
      broadcastToAll({ type: 'assets_changed', agentId });
      res.json({ success: true });
    })
  );

  /**
   * PUT /pose/:oldName/rename，重命名立绘图片。
   *
   * 请求体 `{ name: "新名称" }`，保留原扩展名改名，比重新上传更轻量。
   *
   * @returns JSON: `{ success: true }`
   */
  router.put(
    '/pose/:oldName/rename',
    asyncHandler('ASSETS', 'Error renaming pose', (req, res) => {
      const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');
      const oldName = requireParam(getParam(req.params['oldName']), 'Old name');
      const newName: string | undefined = req.body?.name;
      const newNameChecked = requireParam(newName, 'New name');
      const { poseDir } = resolveDirs(req);
      const matched = findPoseFile(poseDir, oldName);

      if (!matched) throw new AppError(404, `Pose not found: ${oldName}`);

      const ext = path.extname(matched);
      const oldPath = path.join(poseDir, matched);
      const newPath = path.join(poseDir, `${newNameChecked}${ext}`);
      fs.renameSync(oldPath, newPath);

      Logger.log(
        'ASSETS',
        `Renamed pose "${oldName}" to "${newNameChecked}" for agent: ${agentId}, hash: ${getFileHash(newPath)}`
      );
      broadcastToAll({ type: 'assets_changed', agentId });
      res.json({ success: true });
    })
  );

  /**
   * POST /background，上传背景图。
   *
   * 背景图只保留一张，上传前先清理目录中已有的图片文件。
   *
   * @returns JSON: `{ success: true }`
   */
  router.post(
    '/background',
    imageUpload.single('background'),
    asyncHandler('ASSETS', 'Error uploading background', (req, res) => {
      const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');

      if (!req.file) throw new AppError(400, 'No file uploaded');

      const { backgroundsDir: bgDir } = resolveDirs(req);
      fs.mkdirSync(bgDir, { recursive: true });

      for (const f of fs.readdirSync(bgDir)) {
        if (IMAGE_EXTENSIONS.test(f)) {
          fs.unlinkSync(path.join(bgDir, f));
        }
      }

      const ext = requireSupportedExt(req.file.originalname);
      const filePath = path.join(bgDir, `background${ext}`);
      fs.writeFileSync(filePath, req.file.buffer);

      Logger.log(
        'ASSETS',
        `Uploaded background for agent: ${agentId}, hash: ${getFileHash(filePath)}`
      );
      broadcastToAll({ type: 'assets_changed', agentId });
      res.json({ success: true });
    })
  );

  /**
   * DELETE /background，删除背景图。
   *
   * @returns JSON: `{ success: true }`
   */
  router.delete(
    '/background',
    asyncHandler('ASSETS', 'Error deleting background', (req, res) => {
      const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');
      const { backgroundsDir } = resolveDirs(req);
      const filePath = findBackgroundPath(backgroundsDir);
      if (!filePath) throw new AppError(404, 'No background found');

      Logger.log(
        'ASSETS',
        `Deleted background for agent: ${agentId}, hash: ${getFileHash(filePath)}`
      );
      fs.unlinkSync(filePath);
      broadcastToAll({ type: 'assets_changed', agentId });
      res.json({ success: true });
    })
  );

  return router;
}
