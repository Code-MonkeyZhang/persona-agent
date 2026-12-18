/** @fileoverview AgentCore 执行期间产生的事件类型。 */

import type { ToolCall } from './schema.js';
import type { ToolResult } from '../tools/index.js';
import type { PendingInput } from '@persona/shared';

/**
 * AgentCore 执行期间产生的内部事件，表示对话流程的各个阶段，包括工具执行。
 * - step_start 每次 ReAct 循环迭代开始时触发，inputs_injected 在步骤间隙注入待插话消息后触发
 * - thinking 是模型的增量思考与推理内容，content 是模型的增量响应内容
 * - tool_call 在模型请求一个或多个工具调用时触发，tool_start 在执行特定工具之前触发，tool_result 在工具执行完成后触发
 * - error 在执行期间发生错误时触发，aborted 在用户主动中止生成时触发
 */
export type AgentEvent =
  | { type: 'step_start'; step: number }
  | { type: 'thinking'; content: string }
  | { type: 'content'; content: string }
  | { type: 'tool_call'; tool_calls: ToolCall[] }
  | { type: 'tool_start'; toolCall: ToolCall }
  | {
      type: 'tool_result';
      result: ToolResult;
      toolCallId: string;
      toolName: string;
    }
  | { type: 'inputs_injected'; inputs: PendingInput[] }
  | { type: 'error'; error: string }
  | { type: 'aborted' };
