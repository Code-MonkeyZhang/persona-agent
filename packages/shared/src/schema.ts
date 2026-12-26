/**
 * @fileoverview 消息的核心类型定义。
 *
 * Message 联合描述 server↔desktop 之间传递的消息格式。
 * 工具结果消息不在此联合中，它只在 agent 运行时内部流转，不上线。
 */

export interface TextContent {
  type: 'text';
  text: string;
}

/**
 * 图片内容块。
 * 哈希指向附件仓内的最终字节，宽高由客户端在草稿期读取随块携带，
 * name 是原始文件名随消息持久保存，历史消息可能缺失。
 */
export interface ImageContent {
  type: 'image';
  hash: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  name?: string;
}

/**
 * 文件内容块。
 * 只携带定位与展示所需的最小字段，内容不内联。
 */
export interface FileContent {
  type: 'file';
  hash: string;
  name: string;
  bytes: number;
}

export type ContentBlock = TextContent | ImageContent | FileContent;

export interface SystemMessage {
  role: 'system';
  content: string;
  /**
   * 轮次边界标志。
   * 会话接口响应把 turn_end 标记行混成此形状的条目，渲染层扫描到即结组。
   * 落盘文件里不存在此形状，仅出现在接口层。
   */
  turnEnd?: boolean;
}

export interface UserMessage {
  role: 'user';
  content: string | ContentBlock[];
}

/**
 * 工具结果里随结果一起回给模型的图片，只带哈希，字节在附件仓。
 * 读取与降级规则和用户上传的图片附件一致，落盘的只有这个哈希引用。
 */
export interface ToolResultImage {
  type: 'image';
  hash: string;
}

export interface ToolCall {
  id: string;
  type: string;
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
  /** 模型自写的本次调用短标题，schema 注入键 _title 在事件源头剥离后挂此 */
  toolTitle?: string;
  /** 模型自写的本次调用意图，schema 注入键 _intent 在事件源头剥离后挂此 */
  toolIntent?: string;
  /** MCP 工具所属服务的 logo 图址，事件源头解析后随调用落盘，历史回放复用 */
  iconUrl?: string;
  toolResult?: {
    content: string;
    isError: boolean;
    /** 工具随结果带回的图片，进模型上下文时按哈希读附件仓 */
    images?: ToolResultImage[];
  };
}

export interface AssistantMessage {
  role: 'assistant';
  content?: string;
  thinking?: string;
  tool_calls?: ToolCall[];
  stopReason?: 'aborted';
}

/** 错误消息，持久化 API 调用失败等信息，占助手槽位注入模型上下文 */
export interface ErrorMessage {
  role: 'error';
  content: string;
}

/**
 * Agent App 通知消息。
 *
 * 存储层独立于 user/assistant，永不改写。
 * 运行时由 chat-service 转成带前缀的 user 消息发给 LLM。
 */
export interface AppNotificationMessage {
  role: 'app_notification';
  /** App 名称，与 mcp.json 的 key 一致 */
  source: string;
  /** 给 Agent 看的自然语言消息 */
  content: string;
}

/**
 * 定时任务触发消息。
 *
 * 存储层独立于 user，source 是任务名。
 * 运行时由 chat-service 转成带前缀的 user 消息发给 LLM，界面渲染成带定时任务标签的气泡。
 */
export interface TaskTriggerMessage {
  role: 'task_trigger';
  source: string;
  /** 需求说明原文 */
  content: string;
}

/**
 * 运行时上下文注入消息。
 *
 * 存储层独立角色，落盘到 session JSONL，前端不渲染。
 * 内容为当前时间与距上一条消息的时长、环境变化通知。
 * 加载历史时由 chat-service 转成 user 消息发给 LLM。
 */
export interface ContextMessage {
  role: 'context';
  source: 'runtime-context';
  content: string;
}

/**
 * 消息联合。
 * 交叉上的可选 seq 是服务端消息行号，详情与快照路径携带，
 * 客户端以它做缓存去重的基准。
 * 可选 createdAt 是消息行的落库时间毫秒值，缓存读取路径盖章，
 * 时间线压缩行据此把压缩记录按发生时刻插进消息序列。
 */
export type Message = (
  | SystemMessage
  | UserMessage
  | AssistantMessage
  | ErrorMessage
  | AppNotificationMessage
  | TaskTriggerMessage
  | ContextMessage
) & { seq?: number; createdAt?: number };
