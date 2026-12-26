/**
 * @fileoverview 服务端向在线客户端请求能力的桥。
 *
 * server 原本只有广播，没有向客户端发请求再等应答的路径。
 * 浏览器这类住在客户端的能力经这里发起请求，在途请求按 id 记账，
 * 应答回填，超时与断连都拒绝。
 */

import { randomUUID } from 'node:crypto';
import type {
  CapabilityRequestMessage,
  CapabilityResultMessage,
} from '@persona/shared';
import { Logger } from '../../util/logger.js';

/** 通道层面的失败，能力没有给出应答，调用方按 failure 映射处理 */
export type CapabilityFailure = 'unavailable' | 'timeout' | 'disconnected';

export class CapabilityBridgeError extends Error {
  constructor(
    readonly failure: CapabilityFailure,
    readonly capability: string
  ) {
    super(`Capability ${capability} ${failure}`);
    this.name = 'CapabilityBridgeError';
  }
}

/** 客户端应答里的失败，code 是能力自己定义的错误码，result 带失败时已知的上下文，调用方原样映射 */
export class CapabilityReplyError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly result?: unknown
  ) {
    super(message);
    this.name = 'CapabilityReplyError';
  }
}

interface PendingRequest {
  capability: string;
  method: string;
  params: unknown;
  /** 承接这条请求的连接，连接断开时按它拒掉在途请求 */
  clientId: string;
  startedAt: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

/** 在途请求，键是请求 id */
const pending = new Map<string, PendingRequest>();

/**
 * 请求的出口，由 websocket-server 初始化时注入。
 * 把请求送到第一个声明了该能力的连接，返回承接的连接编号，没有连接声明时返回 null。
 */
let sender: ((message: CapabilityRequestMessage) => string | null) | null;

export function setCapabilitySender(
  dispatch: (message: CapabilityRequestMessage) => string | null
): void {
  sender = dispatch;
}

/**
 * 向在线的客户端请求一项能力并等待应答。
 * budgetMs 是交给客户端的执行预算，截止时刻随请求下发。
 * graceMs 是预算之外留给应答在路上的余量，预算加余量仍等不到应答时按 timeout 拒绝。
 * 没有连接声明该能力时按 unavailable 拒绝。
 * 应答的结果形状由调用方校验，这里只负责送达与回填。
 */
export function requestClientCapability<T>(
  capability: string,
  method: string,
  params: unknown,
  budgetMs: number,
  graceMs: number
): Promise<T> {
  const id = randomUUID();
  const clientId =
    sender?.({
      type: 'capability_request',
      id,
      capability,
      method,
      params,
      deadline: Date.now() + budgetMs,
    }) ?? null;
  if (clientId === null) {
    Logger.log('CAPABILITY', 'No client announced capability', {
      capability,
      method,
    });
    return Promise.reject(new CapabilityBridgeError('unavailable', capability));
  }

  return new Promise<T>((resolve, reject) => {
    const request: PendingRequest = {
      capability,
      method,
      params,
      clientId,
      startedAt: Date.now(),
      timer: setTimeout(() => {
        pending.delete(id);
        finish(request, 'timeout');
        reject(new CapabilityBridgeError('timeout', capability));
      }, budgetMs + graceMs),
      // 结果的形状由调用方校验，这里只能按调用方声明的类型交出去
      resolve: (result) => resolve(result as T),
      reject,
    };
    pending.set(id, request);
  });
}

/** 只通知不应答的调用，没有客户端在线时静默丢弃 */
export function notifyClientCapability(
  capability: string,
  method: string,
  params: unknown
): void {
  sender?.({
    type: 'capability_request',
    id: randomUUID(),
    capability,
    method,
    params,
    deadline: Date.now(),
  });
}

/** 应答回填，id 对不上的应答说明请求已经超时，直接丢弃 */
export function settleCapability(reply: CapabilityResultMessage): void {
  const request = pending.get(reply.id);
  if (!request) return;
  pending.delete(reply.id);
  const code = reply.error?.code ?? 'failed';
  finish(request, reply.ok ? 'ok' : code);
  if (reply.ok) {
    request.resolve(reply.result);
    return;
  }
  request.reject(
    new CapabilityReplyError(code, reply.error?.message ?? '', reply.result)
  );
}

/** 某个连接断开时拒掉它名下的在途请求 */
export function failCapabilityClient(clientId: string): void {
  failWhere((request) => request.clientId === clientId);
}

/** 服务端关闭时拒掉全部在途请求 */
export function failPendingCapabilities(): void {
  failWhere(() => true);
}

function failWhere(shouldFail: (request: PendingRequest) => boolean): void {
  for (const [id, request] of pending) {
    if (!shouldFail(request)) continue;
    pending.delete(id);
    finish(request, 'disconnected');
    request.reject(
      new CapabilityBridgeError('disconnected', request.capability)
    );
  }
}

/** 每个请求落定时记一条，带能力名、方法、会话、耗时与结果码，超时的那条换成独立的句子，排查时按句子就能搜到 */
function finish(request: PendingRequest, outcome: string): void {
  clearTimeout(request.timer);
  Logger.log(
    'CAPABILITY',
    outcome === 'timeout'
      ? 'Capability request timed out before the client replied'
      : 'Capability request settled',
    {
      capability: request.capability,
      method: request.method,
      sessionId: sessionIdOf(request.params),
      outcome,
      ms: Date.now() - request.startedAt,
    }
  );
}

/** 能力请求的 params 统一带 sessionId，日志靠它补上会话标题 */
function sessionIdOf(params: unknown): string | undefined {
  if (typeof params !== 'object' || params === null) return undefined;
  const sessionId = (params as { sessionId?: unknown }).sessionId;
  return typeof sessionId === 'string' ? sessionId : undefined;
}
