/**
 * @fileoverview 非用户来源的消息进入 Agent 上下文的文本形态。
 *
 * 用户插话零包装，纯文本原话与带附件的内容块数组原样进上下文与落盘，
 * 界面显示同一份内容，与 pi 对用户消息的处理一致。
 * 来源消息经描述表取前缀，直发、忙时注入与历史重放共用同一个函数。
 */

import type {
  AppNotificationMessage,
  ContentBlock,
  PendingInput,
  TaskTriggerMessage,
} from '@persona/shared';

/** 来源种类，用户不是来源，用户走默认路径 */
export type OriginKind = 'app' | 'task';

/**
 * 一条非用户消息从哪来。name 是 App 显示名或任务名，进前缀、落盘和界面标签三处。
 * late 是迟到说明的现成句子，由调度器用 lateNotice 算好传入，准时和历史重放时没有。
 */
export interface MessageOrigin {
  kind: OriginKind;
  name: string;
  late?: string;
}

/**
 * 来源描述表，一种来源一行。
 * prefix 是进模型前加的那一行字，role 是落盘角色，event 是回合开始时广播的 WS 事件名。
 * 界面标签由客户端按 role 现算。新来源只加一行，processChat 不用改。
 */
export const ORIGINS: Record<
  OriginKind,
  {
    prefix: (origin: MessageOrigin) => string;
    role: 'app_notification' | 'task_trigger';
    event: 'app_notification' | 'task_trigger';
  }
> = {
  app: {
    prefix: (o) => `[来自应用「${o.name}」的事件] `,
    role: 'app_notification',
    event: 'app_notification',
  },
  task: {
    prefix: (o) =>
      o.late
        ? `[定时任务「${o.name}」到点了，${o.late}] `
        : `[定时任务「${o.name}」到点了] `,
    role: 'task_trigger',
    event: 'task_trigger',
  },
};

const ORIGIN_BY_ROLE: Record<string, OriginKind> = {
  app_notification: 'app',
  task_trigger: 'task',
};

/** 来源消息进入 Agent 上下文的文本形态，存盘不存前缀，历史重放和直发共用这一个函数 */
export function formatOriginForAgent(
  origin: MessageOrigin,
  content: string
): string {
  return ORIGINS[origin.kind].prefix(origin) + content;
}

/** 来源消息的落盘形态，只存原文和来源名 */
export function toOriginMessage(
  origin: MessageOrigin,
  content: string
): AppNotificationMessage | TaskTriggerMessage {
  return { role: ORIGINS[origin.kind].role, source: origin.name, content };
}

/**
 * App 通知进上下文与落盘共用的来源与正文。
 * 调用方已确认 source 是 app，通知恒为纯文本，类型收窄守卫，来源名缺省回落 source。
 */
export function appNotificationOf(input: PendingInput): {
  origin: MessageOrigin;
  content: string;
} {
  return {
    origin: { kind: 'app', name: input.sourceName ?? input.source },
    content: typeof input.content === 'string' ? input.content : '',
  };
}

/** 按落盘角色反查来源种类，非来源角色返回 undefined */
export function originKindOfRole(role: string): OriginKind | undefined {
  return ORIGIN_BY_ROLE[role];
}

/**
 * 按来源分派待注入消息的上下文形态。
 *
 * @param input - 待注入消息
 * @returns 进入 Agent 上下文的 user 消息，user 来源透传原始内容，app 来源为带前缀文本
 */
export function formatPendingInputForAgent(
  input: PendingInput
): string | ContentBlock[] {
  if (input.source === 'app') {
    const { origin, content } = appNotificationOf(input);
    return formatOriginForAgent(origin, content);
  }
  return input.content;
}
