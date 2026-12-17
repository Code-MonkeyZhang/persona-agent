/**
 * @fileoverview 技能池，已加载技能的全局缓存，支持懒重载。
 * 池里维护全部可用技能的映射，每次访问都对照文件修改时间，不靠显式刷新也能热重载。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { Logger } from '../util/logger.js';
import { getSkillsDir } from '../util/paths.js';
import { loadSkillFile, loadAllSkills, toSkillInfo } from './loader.js';
import type { Skill, SkillInfo } from './types.js';

let skillPool: Map<string, Skill> = new Map();
let initialized = false;

/**
 * 从磁盘加载全部技能，初始化技能池。
 * 应在服务端启动时调用一次。
 */
export function initSkillPool(): void {
  skillPool = loadAllSkills();
  initialized = true;
  Logger.log('SKILL', `Initialized skill pool with ${skillPool.size} skills`);
}

/**
 * 列出全部可用技能的 SkillInfo，不含正文。
 * 先对照文件修改时间，变了就重载。
 */
export function listSkills(): SkillInfo[] {
  ensureInitialized();
  reloadModifiedSkills();
  return Array.from(skillPool.values()).map(toSkillInfo);
}

/**
 * 按名字取单个技能，取之前先做懒重载检查。
 * @param name - 技能名
 * @returns 技能对象，找不到时为 undefined
 */
export function getSkill(name: string): Skill | undefined {
  ensureInitialized();
  reloadSkillIfNeeded(name);
  return skillPool.get(name);
}

/**
 * 按名字批量取技能，只返回可用的。
 * 取不到的每个记一条日志。
 */
export function getSkills(names: string[]): Skill[] {
  ensureInitialized();
  const result: Skill[] = [];

  for (const name of names) {
    reloadSkillIfNeeded(name);
    const skill = skillPool.get(name);
    if (skill) {
      result.push(skill);
    } else {
      Logger.log('SKILL', `Skill "${name}" not found, skipping`);
    }
  }

  return result;
}

export function hasSkill(name: string): boolean {
  return getSkill(name) !== undefined;
}

function ensureInitialized(): void {
  if (!initialized) {
    initSkillPool();
  }
}

/**
 * 对照文件修改时间重载一个已加载的技能。
 * 文件比加载时新就重读，文件被删时从池里移除。
 * @returns 'reloaded' 重读成功，'removed' 文件已删，'unchanged' 文件没有变或重读失败
 */
function reloadIfStale(
  name: string,
  skill: Skill
): 'reloaded' | 'removed' | 'unchanged' {
  try {
    const stat = fs.statSync(skill.filePath);
    if (stat.mtimeMs <= skill.mtime) return 'unchanged';
    const reloaded = loadSkillFile(skill.filePath);
    if (!reloaded) return 'unchanged';
    skillPool.set(name, reloaded);
    return 'reloaded';
  } catch {
    // 文件可能已被删除
    skillPool.delete(name);
    return 'removed';
  }
}

function reloadModifiedSkills(): void {
  for (const [name, skill] of skillPool) {
    const outcome = reloadIfStale(name, skill);
    if (outcome === 'reloaded') {
      Logger.log('SKILL', `Reloaded modified skill: ${name}`);
    } else if (outcome === 'removed') {
      Logger.log('SKILL', `Removed deleted skill: ${name}`);
    }
  }
}

function reloadSkillIfNeeded(name: string): void {
  const skill = skillPool.get(name);
  if (!skill) {
    // 不在池里时试着加载，可能是新建的技能
    const skillsDir = getSkillsDir();
    const skillPath = path.join(skillsDir, name, 'SKILL.md');
    if (fs.existsSync(skillPath)) {
      const loaded = loadSkillFile(skillPath);
      if (loaded) {
        skillPool.set(name, loaded);
      }
    }
    return;
  }

  reloadIfStale(name, skill);
}
