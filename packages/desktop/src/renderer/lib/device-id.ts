/**
 * @fileoverview 设备身份管理。
 * deviceId 永久保存在 localStorage，WS 注册用它。
 * 发消息时的发起者身份由 getInitiatorDeviceId 给出，小窗的身份在设备 id 后面带后缀。
 */

import { logger } from './logger';
import { WINDOW_KIND } from './window-kind';

const DEVICE_ID_KEY = 'deviceId';

/** 小窗的发起者身份后缀，和主窗口区分开 */
const MINI_INITIATOR_SUFFIX = ':mini';

/**
 * 从 localStorage 获取或生成永久 deviceId。
 * @returns 设备唯一标识
 */
export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, id);
    logger.info(`[DeviceId] Generated new deviceId: ${id}`);
  }
  return id;
}

/**
 * 发消息时随请求体送给服务端的发起者身份
 * 服务端在 speak_ready 和 speak_error 里原样带回来，客户端只播和自己相同的那一份
 * - 主窗口就是设备 id
 * - 小窗在设备 id 后面加后缀，两个窗口同看一个会话时不会都播
 */
export function getInitiatorDeviceId(): string {
  const id = getOrCreateDeviceId();
  return WINDOW_KIND === 'mini' ? `${id}${MINI_INITIATOR_SUFFIX}` : id;
}
