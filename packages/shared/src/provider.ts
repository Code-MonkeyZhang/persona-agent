/** @fileoverview Provider 状态信息，由 GET /api/providers 返回 */
export interface ProviderStatus {
  id: string;
  name: string;
  models: string[];
  hasAuth: boolean;
  /** 官方文档门户地址，抄自 models.dev 上 provider 级的 doc 字段 */
  docUrl: string;
  /** 支持图片输入的模型 id 列表，前端据此提示非视觉模型，恒为数组 */
  visionModelIds?: string[];
  /** 模型 id 到上下文窗口精确值的映射，前端据此归档成容量徽章，恒为对象 */
  contextWindows?: Record<string, number>;
}
