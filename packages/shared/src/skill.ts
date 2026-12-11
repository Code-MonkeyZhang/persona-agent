/** @fileoverview GET /api/skills 返回的技能信息，不含正文。 */
export interface SkillInfo {
  name: string;
  description: string;
  /** 安装时落盘的显示名，手动创建的技能没有 */
  displayName?: string;
  /** 安装时落盘的作者，手动创建的技能没有 */
  author?: string;
  /** 带哈希的本地 logo 地址，本地文件缺失时用安装时落盘的远程地址 */
  logoUrl?: string;
  /** 技能目录的绝对路径 */
  location: string;
}

/** GET /api/skills/:name 返回的技能详情，按需多带正文。 */
export interface SkillDetail extends SkillInfo {
  content: string;
}
