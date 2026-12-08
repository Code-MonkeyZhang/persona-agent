/**
 * @file src/renderer/lib/api/sessions.ts
 * @description 会话接口 - 会话增删改查、聊天消息、附件、同步快照与变更流
 */

import type { UIMessage } from '../../types/chat';
import type { SessionMeta, Session } from '../../types/session';
import type {
  ContentBlock,
  ModelConfig,
  SessionChange,
  SyncSnapshot,
} from '@persona/shared';
import { getInitiatorDeviceId } from '../device-id';
import {
  syncBaseUrl,
  toProtocolUrl,
  withAbsoluteLogoUrl,
  request,
  requestJson,
} from './client';

interface ListSessionsResponse {
  sessions: SessionMeta[];
}

interface SessionResponse {
  session: Session;
}

interface DeleteSessionResponse {
  success: boolean;
}

/** 聊天消息发送接口的响应体，会话忙时带 pendingId */
interface SendMessageResponse {
  success: boolean;
  error?: string;
  pendingId?: string;
}

/**
 * 构造一条带有自动生成 ID 和当前时间戳的 UIMessage 对象。
 * @param type - 消息类型
 * @param content - 消息文本内容
 * @param extra - 可选的额外字段，合并到消息对象中
 * @returns 完整的 UIMessage 对象
 */
export function createMessage(
  type: UIMessage['type'],
  content: string,
  extra?: Partial<UIMessage>
): UIMessage {
  return {
    id: crypto.randomUUID(),
    type,
    content,
    timestamp: new Date(),
    ...extra,
  };
}

/**
 * 获取指定 agent 下的所有会话列表。
 * @param agentId - Agent ID
 * @returns 会话元数据数组
 */
export async function listSessions(agentId: string): Promise<SessionMeta[]> {
  const data = await requestJson<ListSessionsResponse>(
    `/api/agents/${agentId}/sessions`,
    { fallback: 'Failed to list sessions' }
  );
  return data.sessions;
}

/**
 * 拉全量同步快照，冷启动镜像用。
 * @returns 快照对象，含全部会话消息与服务端最新序号
 */
export async function getSyncSnapshot(): Promise<SyncSnapshot> {
  const data = await requestJson<{ snapshot: SyncSnapshot }>(
    '/api/sync/snapshot',
    { fallback: 'Failed to get sync snapshot' }
  );
  return data.snapshot;
}

/** 变更流分页响应 */
interface SyncChangesResponse {
  changes: SessionChange[];
  head: number;
}

/**
 * 按游标分页拉变更流，追平用。
 * @param since - 客户端当前游标
 * @param limit - 单页上限
 * @returns 按序变更与服务端最新序号
 */
export async function getSyncChanges(
  since: number,
  limit: number
): Promise<SyncChangesResponse> {
  return requestJson<SyncChangesResponse>(
    `/api/changes?since=${since}&limit=${limit}`,
    { fallback: 'Failed to get sync changes' }
  );
}

/**
 * 为指定 agent 创建一个新会话。
 * @param agentId - Agent ID
 * @param title - 可选的会话标题
 * @returns 创建的会话对象
 */
export async function createSession(
  agentId: string,
  title?: string
): Promise<Session> {
  const data = await requestJson<SessionResponse>(
    `/api/agents/${agentId}/sessions`,
    { method: 'POST', body: { title }, fallback: 'Failed to create session' }
  );
  return data.session;
}

/**
 * 根据 ID 获取指定 agent 下的完整会话。
 * @param agentId - 所属 Agent ID
 * @param id - 会话 ID
 * @returns 包含消息的完整会话对象
 */
export async function getSession(
  agentId: string,
  id: string
): Promise<Session> {
  const data = await requestJson<SessionResponse>(
    `/api/agents/${agentId}/sessions/${id}`,
    { fallback: 'Failed to get session' }
  );
  return data.session;
}

/**
 * 删除指定 agent 下的某个会话。
 * @param agentId - 所属 Agent ID
 * @param id - 会话 ID
 * @returns 是否删除成功
 */
export async function deleteSession(
  agentId: string,
  id: string
): Promise<boolean> {
  const data = await requestJson<DeleteSessionResponse>(
    `/api/agents/${agentId}/sessions/${id}`,
    { method: 'DELETE', fallback: 'Failed to delete session' }
  );
  return data.success;
}

interface UpdateSessionInput {
  title?: string;
  workspacePath?: string;
  model?: ModelConfig;
}

/**
 * 更新指定会话的部分字段。
 * @param agentId - 所属 Agent ID
 * @param id - 会话 ID
 * @param input - 要更新的字段
 * @returns 更新后的会话对象
 */
export async function updateSession(
  agentId: string,
  id: string,
  input: UpdateSessionInput
): Promise<Session> {
  const data = await requestJson<SessionResponse>(
    `/api/agents/${agentId}/sessions/${id}`,
    { method: 'PUT', body: input, fallback: 'Failed to update session' }
  );
  return data.session;
}

/**
 * 上传单个附件到服务端哈希仓。
 * FormData 单文件字段，任意类型放行，体积控制已在发送前由压缩完成。
 * @param file - 待上传的文件或压缩产物 Blob
 * @param name - 上传声明的文件名，Blob 时由调用方提供
 * @returns 附件引用，含哈希、格式、字节数与清洗后的文件名
 */
export async function uploadAttachment(
  file: File | Blob,
  name = 'attachment.bin'
): Promise<UploadResult> {
  const form = new FormData();
  form.append('file', file, name);
  return requestJson<UploadResult>('/api/attachments', {
    method: 'POST',
    formData: form,
    fallback: 'Failed to upload attachment',
  });
}

/** 附件上传接口的响应体 */
export interface UploadResult {
  hash: string;
  format: string;
  size: number;
  name: string;
}

/**
 * 附件读取的协议地址，与头像同款手法。
 * 哈希承担缓存身份，主进程经 persona-image 协议下载校验落盘后本地命中。
 * @param hash - 附件内容哈希
 * @returns persona-image 协议地址
 */
export function getAttachmentUrl(hash: string): string {
  const base = syncBaseUrl();
  return toProtocolUrl(hash, `${base}/api/attachments/${hash}`);
}

/**
 * 通过 HTTP POST 发送聊天消息。调用前应先通过 WebSocket subscribe 订阅会话事件以接收响应。
 * 请求体携带本机设备编号，服务端将其写进语音事件，用于多端过滤播放。
 * @param agentId - Agent ID
 * @param sessionId - 会话 ID
 * @param content - 消息内容，纯文本字符串或带附件的内容块数组
 * @returns 发送结果；会话忙时携带 pendingId 表示已进待注入缓冲
 */
export async function sendChatMessage(
  agentId: string,
  sessionId: string,
  content: string | ContentBlock[],
  voiceEnabled?: boolean
): Promise<SendMessageResponse> {
  return requestJson<SendMessageResponse>(
    `/api/agents/${agentId}/sessions/${sessionId}/chat`,
    {
      method: 'POST',
      body: { content, voiceEnabled, deviceId: getInitiatorDeviceId() },
      fallback: 'Failed to send chat',
    }
  );
}

/**
 * 手动触发一次上下文压缩。
 * 服务端受理即返回，过程与终态经 WS 压缩事件族到达，失败分类见事件原因码。
 * @param agentId - Agent ID
 * @param sessionId - 会话 ID
 */
export async function triggerCompression(
  agentId: string,
  sessionId: string
): Promise<void> {
  await request(`/api/agents/${agentId}/sessions/${sessionId}/compress`, {
    method: 'POST',
    fallback: 'Failed to trigger compression',
  });
}

/**
 * 解析时间线工具行图址为可直接显示的地址。
 * 相对路由地址补当前主机并转协议地址走本地缓存，远程回退网址原样返回。
 * 同步读缓存的连接地址，ws 消息分发不能引入异步，冷缓存回退 localhost 与未连接态一致。
 * @param iconUrl 事件或落盘步骤携带的图址
 */
export function resolveTimelineIconUrl(
  iconUrl: string | undefined
): string | undefined {
  if (!iconUrl) return undefined;
  const base = syncBaseUrl();
  return withAbsoluteLogoUrl({ logoUrl: iconUrl }, base).logoUrl;
}
