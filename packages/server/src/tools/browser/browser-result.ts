/**
 * @fileoverview 浏览器工具的常量、错误码与三层返回的形状。
 *
 * 工具壳与四件工具在 browser-tools.ts，这里只放它们共用的契约。
 * 返回分三层，结果本体、现场变化与标签回执，失败时同样三层。
 */

import { z } from 'zod';
import { BROWSER_ERROR_CODES } from '@persona/shared';
import type { ToolResult } from '../base.js';

/** 一次调用的总预算，含引擎侧的排队，截止时刻随请求下发给引擎 */
export const BROWSER_CALL_BUDGET_MS = 60_000;
/** 服务端等待应答在预算之外的余量，留给应答在路上的时间 */
export const BROWSER_CALL_GRACE_MS = 5_000;
/** 正文返回的字符上限，与 web_fetch 的默认上限一致 */
export const BROWSER_READ_MAX_CHARS = 20_000;
/** 滚动一次的默认距离 */
export const BROWSER_SCROLL_PX = 600;

export const BrowserErrorCodeSchema = z.enum(BROWSER_ERROR_CODES);

export type BrowserErrorCode = z.infer<typeof BrowserErrorCodeSchema>;

/** 每个错误码配一句固定的话，告诉模型下一步怎么办 */
export const BROWSER_ERROR_PHRASES: Record<BrowserErrorCode, string> = {
  unavailable:
    '浏览器不可用，原因是 Agent 所在电脑上的桌面程序没有连到服务端。不要重试，可以改用 web_fetch',
  stale_ref: '编号已失效，重新取一次 snapshot',
  element_not_ready:
    '元素在 10 秒内没有就绪，等的是哪个元素见后文。先取一次 snapshot 核对页面',
  tab_closed: '这个标签已经关了，标签回执里是现在有效的编号',
  outcome_unknown:
    '上一步超时，不知道动作有没有执行。不要重试，先取一次 snapshot 核对',
  busy: '浏览器正忙，稍后再试，或者先回答别的',
  failed: '操作失败，原因见后文',
};

/** 标签回执，引擎随每个应答带回，说名下标签的账 */
export const TabReceiptSchema = z.object({
  /** 当前标签的编号，一个标签都没有时为 null */
  current: z.string().nullable(),
  /** 本轮一共开了几个 */
  opened: z.number(),
  limit: z.number(),
  /** 名下每个标签的编号与标题 */
  list: z.array(z.object({ id: z.string(), title: z.string() })),
});

export type TabReceipt = z.infer<typeof TabReceiptSchema>;

/** 页面调用又被自动关掉的提示框 */
export const DialogRecordSchema = z.object({
  type: z.string(),
  message: z.string(),
});

/** 一步交互动作引发的现场变化，只报这一步的增量 */
export const ChangesSchema = z.object({
  /** 主框架跳转到了别的网址 */
  navigated: z.boolean(),
  /** 这一步期间账本里新出现的标签 */
  newTabs: z.array(z.string()),
  dialogs: z.array(DialogRecordSchema),
  /** 主框架加载失败 */
  failedLoad: z.boolean(),
});

export type SiteChanges = z.infer<typeof ChangesSchema>;

/** 引擎失败时应答里已知的上下文，只有后两层 */
export const FailureContextSchema = z.object({
  changes: ChangesSchema.optional(),
  tabs: TabReceiptSchema.optional(),
});

/**
 * 失败时的三层返回。
 * error 是码加固定的话，原因另起一行，应答里带了标签回执或现场变化时再起一行接在后面。
 * content 留空，模型从 error 里读全部信息。
 * @param code - 错误码
 * @param detail - 这一次失败的具体原因，没有时省略
 * @param context - 引擎失败应答里已知的现场变化与标签回执
 */
export function browserFailure(
  code: BrowserErrorCode,
  detail?: string,
  context?: z.infer<typeof FailureContextSchema>
): ToolResult {
  const lines = [`[${code}] ${BROWSER_ERROR_PHRASES[code]}`];
  if (detail) lines.push(detail);
  if (
    context &&
    (context.changes !== undefined || context.tabs !== undefined)
  ) {
    lines.push(JSON.stringify(context));
  }
  return { success: false, content: '', error: lines.join('\n') };
}

/**
 * JSON 形态的三层返回，navigate、screenshot 与四件交互工具用它。
 * tabs 之外的字段都是结果本体，changes 有值时单独成层，notes 是给模型的提示，没有时不出现。
 * @param reply - 引擎的应答，已按动作校验过形状
 * @param notes - 要模型留意的事实，例如弹出了新标签或输入框的值与要填的不一致
 */
export function jsonLayers(
  reply: { tabs: TabReceipt; changes?: SiteChanges } & Record<string, unknown>,
  notes: string[] = []
): string {
  const { tabs, changes, ...result } = reply;
  return JSON.stringify({
    result,
    ...(changes ? { changes } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    tabs,
  });
}

/** 纯文本结果末尾的标签回执行，snapshot 与 read 用它 */
export function receiptLine(tabs: TabReceipt): string {
  return `Tabs: ${JSON.stringify(tabs)}`;
}
