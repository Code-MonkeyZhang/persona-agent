/**
 * @file src/renderer/types/agent.ts
 * @description Agent 相关类型。AgentConfig 等类型定义已迁移至 @persona/shared，这里再导出并存放只在渲染进程使用的类型
 */

export type {
  AgentConfig,
  AgentConfigInput,
  AgentConfigUpdate,
} from '@persona/shared';

/** 立绘图片的本地状态，用于追踪编辑过程中的增删改变更 */
export interface PoseImage {
  name: string;
  originalName?: string;
  /** 已存在立绘的内容哈希，新增项没有哈希走本地预览 */
  hash?: string;
  file?: File;
  previewUrl?: string;
  status: 'existing' | 'added' | 'deleted';
}
