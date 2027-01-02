/** @fileoverview 错误工具，包含 AppError 类与错误消息提取。 */

/**
 * 从捕获的 unknown 类型错误中提取可读消息。
 *
 * catch 块中的 error 类型为 unknown，不能直接访问 .message。
 * 此函数统一处理类型判断，返回可展示给用户或记录日志的字符串。
 *
 * @param err - catch 块中的 unknown 类型错误
 * @returns Error 对象返回其 message 属性，其他类型返回 String() 转换结果
 */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/** zod issue 列表压成一句英文说明，取第一条的字段与原因，工具回给模型时用 */
export function describeIssues(
  issues: { path: PropertyKey[]; message: string }[]
): string {
  const first = issues[0];
  return first
    ? `Invalid parameter at ${String(first.path[0] ?? '')}: ${first.message}`
    : 'Invalid parameters';
}

/**
 * 应用层业务错误，携带 HTTP 状态码。
 *
 * 在路由处理函数中直接 `throw new AppError(404, 'Agent not found')`，
 * 由 asyncHandler 或全局错误中间件统一捕获并转成 `{ error: message }` 响应，
 * asyncHandler 响应前会记一条日志。
 * code 是可选的机器可读错误码，带上时响应多一个 code 字段，客户端拿它查自己的文案，不用解析英文句子。
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
