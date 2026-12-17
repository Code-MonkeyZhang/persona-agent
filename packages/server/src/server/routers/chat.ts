/** @fileoverview 聊天相关的 HTTP 路由。 */

import { Router } from 'express';
import type { SessionManagersMap } from './agent.js';
import { processChat } from '../services/chat-service.js';
import { asyncHandler, getParam, requireParam } from './utils.js';
import { AppError } from '../../util/errors.js';
import { getAttachment, HASH_PATTERN } from '../services/attachment-store.js';
import type { ContentBlock } from '@persona/shared';

const MAX_ATTACHMENTS_PER_MESSAGE = 20;

/**
 * 校验聊天消息内容并收窄类型，纯字符串与内容块数组两种形态放行。
 *
 * - 文本块要求 text 为字符串
 * - 图片与文件块要求哈希为 64 位十六进制且已在附件仓登记，图片块的登记格式还须为图片
 * - 图片与文件合计不超过 MAX_ATTACHMENTS_PER_MESSAGE 个
 */
export function validateChatContent(content: unknown): string | ContentBlock[] {
  if (typeof content === 'string') {
    if (!content) throw new AppError(400, 'Content is required');
    return content;
  }
  if (!Array.isArray(content) || content.length === 0) {
    throw new AppError(400, 'Content is required');
  }
  let attachments = 0;
  for (const [index, block] of content.entries()) {
    const b = block as Record<string, unknown>;
    if (b['type'] === 'text') {
      if (typeof b['text'] !== 'string') {
        throw new AppError(
          400,
          `Content block ${index}: text must be a string`
        );
      }
      continue;
    }
    if (b['type'] !== 'image' && b['type'] !== 'file') {
      throw new AppError(400, `Content block ${index}: unknown type`);
    }
    attachments += 1;
    if (attachments > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new AppError(
        400,
        `Too many attachments: limit is ${MAX_ATTACHMENTS_PER_MESSAGE}`
      );
    }
    const hash = b['hash'];
    if (typeof hash !== 'string' || !HASH_PATTERN.test(hash)) {
      throw new AppError(
        400,
        `Content block ${index}: invalid attachment hash`
      );
    }
    const attachment = getAttachment(hash);
    if (!attachment) {
      throw new AppError(
        400,
        `Content block ${index}: attachment not uploaded`
      );
    }
    if (b['type'] === 'image' && !attachment.format.startsWith('image/')) {
      throw new AppError(
        400,
        `Content block ${index}: attachment is not an image`
      );
    }
  }
  return content as ContentBlock[];
}

export function createChatRouter(sessionManagers: SessionManagersMap): Router {
  const router = Router({ mergeParams: true });

  /**
   * POST /api/agents/:agentId/sessions/:sessionId/chat
   *
   * 路径参数 agentId 是 Agent 标识符，sessionId 是 Session 标识符。
   * 请求体 content 是用户消息内容，纯文本字符串或内容块数组。
   * 示例是 POST /api/agents/my-agent/sessions/session-123/chat，请求体为 { "content": "你好，请帮我写一段代码" }。
   */
  router.post(
    '/',
    asyncHandler('CHAT', 'Error processing chat', async (req, res) => {
      const agentId = requireParam(getParam(req.params['agentId']), 'Agent ID');
      const sessionId = requireParam(
        getParam(req.params['sessionId']),
        'Session ID'
      );

      const { content, voiceEnabled, deviceId } = req.body as {
        content?: unknown;
        voiceEnabled?: unknown;
        deviceId?: unknown;
      };
      const validContent = validateChatContent(content);
      const initiatorDeviceId =
        typeof deviceId === 'string' && deviceId.trim() ? deviceId : undefined;

      const sessionManager = sessionManagers.get(agentId);
      if (!sessionManager) {
        throw new AppError(
          404,
          `Session manager not found for agent: ${agentId}`
        );
      }

      const result = await processChat({
        agentId,
        sessionId,
        content: validContent,
        voiceEnabled: voiceEnabled === true,
        initiatorDeviceId,
        sessionManager,
      });

      if (!result.success) {
        throw new AppError(500, result.error ?? 'Chat failed');
      }

      // 透传 processChat 结果：忙时插话携带 pendingId
      res.json(result);
    })
  );

  return router;
}
