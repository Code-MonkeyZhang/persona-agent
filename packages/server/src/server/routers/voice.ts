/** @fileoverview 语音管理的 HTTP 路由，管预置音色与克隆音色。 */

import { Router } from 'express';
import multer from 'multer';
import {
  getAllVoices,
  addClonedVoice,
  removeClonedVoice,
  renameClonedVoice,
} from '../../tts/voices.js';
import { asyncHandler, getParam, requireParam } from './utils.js';
import { Logger } from '../../util/logger.js';
import { AppError } from '../../util/errors.js';

const VOICE_ID_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]{7,255}$/;

const ALLOWED_AUDIO_MIME = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
]);

const upload = multer({
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_AUDIO_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new AppError(400, `Unsupported audio format: ${file.mimetype}`));
    }
  },
});

export function createVoiceRouter(): Router {
  const router = Router();

  /** GET /api/voices - 全部音色，克隆音色在前，预置音色在后 */
  router.get(
    '/',
    asyncHandler('VOICE', 'Failed to get voices', (_req, res) => {
      const voices = getAllVoices();
      res.json({ voices });
    })
  );

  /**
   * POST /api/voices/clone
   * 一步到位的音色克隆，收 multipart 的音频、voice_id 与 name，接着上传、克隆、校验、落盘
   */
  router.post(
    '/clone',
    upload.single('file'),
    asyncHandler('VOICE', 'Voice clone failed', async (req, res) => {
      if (!req.file) {
        throw new AppError(400, 'No audio file uploaded');
      }

      const voiceId = req.body['voice_id'] as string | undefined;
      const name = req.body['name'] as string | undefined;

      if (!voiceId || !VOICE_ID_REGEX.test(voiceId)) {
        throw new AppError(
          400,
          'voice_id must start with a letter, 8-256 chars (letters, digits, -, _)'
        );
      }

      if (!name || typeof name !== 'string' || name.trim().length === 0) {
        throw new AppError(400, 'name is required');
      }

      await addClonedVoice(
        req.file.buffer,
        req.file.originalname,
        voiceId,
        name.trim()
      );

      Logger.log('VOICE', `Cloned voice: ${voiceId}`);
      res.json({ success: true });
    })
  );

  /** PUT /api/voices/clone/:voiceId - 给克隆音色改名，只改本地配置 */
  router.put(
    '/clone/:voiceId',
    asyncHandler('VOICE', 'Voice rename failed', (req, res) => {
      const voiceId = requireParam(getParam(req.params['voiceId']), 'voiceId');

      const name =
        typeof req.body['name'] === 'string' ? req.body['name'].trim() : '';
      if (!name) throw new AppError(400, 'name is required');

      const renamed = renameClonedVoice(voiceId, name);
      if (!renamed) {
        throw new AppError(404, `Cloned voice not found: ${voiceId}`);
      }

      Logger.log('VOICE', `Renamed voice: ${voiceId}`);
      res.json({ success: true });
    })
  );

  /** DELETE /api/voices/clone/:voiceId - 删除一个克隆音色 */
  router.delete(
    '/clone/:voiceId',
    asyncHandler('VOICE', 'Voice delete failed', async (req, res) => {
      const voiceId = requireParam(getParam(req.params['voiceId']), 'voiceId');

      await removeClonedVoice(voiceId);
      Logger.log('VOICE', `Deleted voice: ${voiceId}`);
      res.json({ success: true });
    })
  );

  return router;
}
