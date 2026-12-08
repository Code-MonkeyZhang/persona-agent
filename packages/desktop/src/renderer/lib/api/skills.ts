/**
 * @file src/renderer/lib/api/skills.ts
 * @description 技能接口 - 已安装技能与商城技能的读取、安装与卸载
 */

import type { MarketplaceEntry, SkillDetail, SkillInfo } from '@persona/shared';
import {
  getBaseUrl,
  withAbsoluteLogoUrl,
  request,
  requestJson,
} from './client';

interface ListSkillsResponse {
  skills: SkillInfo[];
}

interface GetSkillResponse {
  skill: SkillDetail;
}

interface ListMarketplaceSkillsResponse {
  skills: SkillMarketplaceItem[];
}

/** GET /skills 每条多了 logoUrl, 后端拼的 CDN 地址, 无 logo 时为 undefined */
export interface SkillMarketplaceItem extends MarketplaceEntry {
  logoUrl?: string;
}

/**
 * 获取可用的技能列表。
 * 图标地址经相对路径补全，已装商品走本机服务，断网也能显示。
 * @returns 技能数组
 */
export async function listSkills(): Promise<SkillInfo[]> {
  const baseUrl = await getBaseUrl();
  const data = await requestJson<ListSkillsResponse>('/api/skills', {
    fallback: 'Failed to list skills',
  });
  return data.skills.map((skill) => withAbsoluteLogoUrl(skill, baseUrl));
}

/**
 * 获取单个技能的完整详情，正文按需单查。
 * 图标地址与列表同口径补全。
 * @param name - 技能的机器键
 * @returns 含正文的技能详情
 */
export async function getSkill(name: string): Promise<SkillDetail> {
  const baseUrl = await getBaseUrl();
  const data = await requestJson<GetSkillResponse>(
    `/api/skills/${encodeURIComponent(name)}`,
    { fallback: 'Failed to get skill' }
  );
  return withAbsoluteLogoUrl(data.skill, baseUrl);
}

/**
 * 拉取商城 Skill 清单。
 * @returns 商城条目数组，每条附带可选 logoUrl
 */
export async function listMarketplaceSkills(): Promise<SkillMarketplaceItem[]> {
  const data = await requestJson<ListMarketplaceSkillsResponse>(
    '/api/marketplace/skills',
    { fallback: 'Failed to list marketplace skills' }
  );
  return data.skills;
}

/**
 * 安装一个商城 Skill。
 * @param name - Skill 文件夹名
 */
export async function installMarketplaceSkill(name: string): Promise<void> {
  await request(`/api/marketplace/skills/${encodeURIComponent(name)}/install`, {
    method: 'POST',
    fallback: 'Failed to install skill',
  });
}

/**
 * 卸载一个本地 Skill。阶段 5 用。
 * @param name - Skill 文件夹名
 */
export async function uninstallSkill(name: string): Promise<void> {
  await request(`/api/marketplace/skills/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    fallback: 'Failed to uninstall skill',
  });
}
