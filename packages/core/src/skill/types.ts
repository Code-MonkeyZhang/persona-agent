/** @fileoverview Skill 系统的类型定义。 */

import { z } from 'zod';

/** SKILL.md 的 YAML frontmatter 元信息 schema。 */
export const SkillMetaSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
});

/** 一个 SKILL.md 文件完整解析后的结果。 */
export interface Skill {
  name: string;
  description: string;
  /** 显示名，取自 skill-meta.json，文件缺失时没有 */
  displayName?: string;
  /** 作者，取自 skill-meta.json，文件缺失时没有 */
  author?: string;
  /** 卡片图标地址，取自 skill-meta.json，文件缺失时没有 */
  logoUrl?: string;
  /** 本地图标文件名，取自 skill-meta.json，文件缺失时没有 */
  logoFile?: string;
  content: string;
  filePath: string;
  /** skill 目录的绝对路径，即 SKILL.md 所在的目录。 */
  skillDir: string;
  mtime: number;
}

/** SkillInfo 是列表接口返回的 skill 信息，不含正文。 */
export type { SkillInfo, SkillDetail } from '@persona/shared';
