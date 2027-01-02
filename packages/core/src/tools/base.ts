/**
 * @fileoverview 工具系统的基础类型和接口。
 */

import type { ToolResultImage } from '@persona/shared';

export type JsonSchema = Record<string, unknown>;
export type ToolInput = Record<string, unknown>;

/**
 * 工具执行结果的统一结构。
 * 所有工具必须以此格式返回结果以便统一处理。
 */
export interface ToolResult {
  success: boolean;
  content: string;
  error?: string | null;
  /** 工具随结果带回的图片，按哈希引用附件仓，截图这类工具用它把图送给模型 */
  images?: ToolResultImage[];
}

/**
 * 带额外元数据的工具结果类型。
 * 用于需要返回结构化数据的工具。
 */
export type ToolResultWithMeta<
  TMeta extends Record<string, unknown> = Record<string, never>,
> = ToolResult & TMeta;

/**
 * 工具接口 - 所有工具必须实现此接口。
 *
 * @template Input - 输入参数类型
 * @template Output - 执行结果类型
 */
export interface Tool<
  Input extends ToolInput = ToolInput,
  Output extends ToolResult = ToolResult,
> {
  name: string;
  description?: string;
  parameters: JsonSchema;
  /**
   * @param params - 与 JSON Schema 匹配的输入参数
   * @returns 解析为 ToolResult 的 Promise
   */
  execute(params: Input): Promise<Output>;
}
