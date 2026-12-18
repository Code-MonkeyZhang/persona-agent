/**
 * @fileoverview Skill 文件的加载与解析。
 *
 * 解析带 YAML frontmatter 的 SKILL.md 文件。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { Logger } from '../util/logger.js';
import { writeJsonFile } from '../util/fs-helpers.js';
import { getSkillsDir } from '../util/paths.js';
import { produceLocalLogoUrl } from '../util/local-logo.js';
import {
  SkillMetaSchema,
  type Skill,
  type SkillInfo,
  type SkillDetail,
} from './types.js';

const SKILL_FILE_NAME = 'SKILL.md';
const FRONTMATTER_DELIMITER = '---';
const SKILL_META_FILE_NAME = 'skill-meta.json';

function parseFrontmatter(
  content: string
): [Record<string, unknown>, string] | null {
  if (!content.startsWith(FRONTMATTER_DELIMITER)) {
    return null;
  }

  const endIndex = content.indexOf(FRONTMATTER_DELIMITER, 3);
  if (endIndex === -1) {
    return null;
  }

  const yamlContent = content.slice(3, endIndex).trim();
  const body = content.slice(endIndex + 3).trim();

  const meta: Record<string, unknown> = {};
  for (const line of yamlContent.split('\n')) {
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;
    const key = line.slice(0, colonIndex).trim();
    const value = line.slice(colonIndex + 1).trim();
    meta[key] = value;
  }

  return [meta, body];
}

export function loadSkillFile(filePath: string): Skill | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return null;
    }

    const content = fs.readFileSync(filePath, 'utf-8');
    const parsed = parseFrontmatter(content);

    if (!parsed) {
      Logger.log('SKILL', `Invalid frontmatter in: ${filePath}`);
      return null;
    }

    const [rawMeta, body] = parsed;
    const result = SkillMetaSchema.safeParse(rawMeta);

    if (!result.success) {
      Logger.log(
        'SKILL',
        `Invalid metadata in ${filePath}:`,
        result.error.issues
      );
      return null;
    }

    return {
      name: result.data.name,
      description: result.data.description ?? '',
      ...readSkillMeta(path.dirname(filePath)),
      content: body,
      filePath,
      skillDir: path.dirname(filePath),
      mtime: stat.mtimeMs,
    };
  } catch (error) {
    Logger.log('SKILL', `Failed to load skill file: ${filePath}`, error);
    return null;
  }
}

export function loadAllSkills(): Map<string, Skill> {
  const skillsDir = getSkillsDir();
  const skills = new Map<string, Skill>();

  if (!fs.existsSync(skillsDir)) {
    fs.mkdirSync(skillsDir, { recursive: true });
    return skills;
  }

  const entries = fs.readdirSync(skillsDir, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const skillPath = path.join(skillsDir, entry.name, SKILL_FILE_NAME);
    const skill = loadSkillFile(skillPath);

    if (skill) {
      if (skills.has(skill.name)) {
        Logger.log(
          'SKILL',
          `Duplicate skill name "${skill.name}", overwriting with ${skillPath}`
        );
      }
      skills.set(skill.name, skill);
    }
  }

  return skills;
}

export function toSkillInfo(skill: Skill): SkillInfo {
  return {
    name: skill.name,
    description: skill.description,
    displayName: skill.displayName,
    author: skill.author,
    logoUrl: produceLocalLogoUrl(
      skill.skillDir,
      skill,
      `/api/skills/${skill.name}/logo`,
      'SKILL',
      skill.name
    ),
    location: skill.skillDir,
  };
}

export function toSkillDetail(skill: Skill): SkillDetail {
  return {
    ...toSkillInfo(skill),
    content: skill.content,
  };
}

/** 商城安装留下的展示元数据，落盘在 skill-meta.json。 */
interface SkillInstallMeta {
  displayName?: string;
  author?: string;
  logoUrl?: string;
  logoFile?: string;
}

const META_STRING_KEYS = [
  'displayName',
  'author',
  'logoUrl',
  'logoFile',
] as const;

/**
 * 把元数据写到 SKILL.md 旁边，显示名、作者与图标信息在清单条目丢弃后仍能读回。
 * meta 由调用方构造，本模块不依赖商城逻辑。
 */
export function writeSkillMeta(destDir: string, meta: SkillInstallMeta): void {
  writeJsonFile(path.join(destDir, SKILL_META_FILE_NAME), meta);
}

/** 文件缺失或解析失败返回 undefined，技能保持可用。 */
function readSkillMeta(skillDir: string): SkillInstallMeta | undefined {
  try {
    const metaPath = path.join(skillDir, SKILL_META_FILE_NAME);
    if (!fs.existsSync(metaPath)) return undefined;

    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as Record<
      string,
      unknown
    >;
    const meta: SkillInstallMeta = {};
    for (const key of META_STRING_KEYS) {
      const value = raw[key];
      if (typeof value === 'string' && value.length > 0) {
        meta[key] = value;
      }
    }
    return meta;
  } catch (error) {
    Logger.log(
      'SKILL',
      `Failed to read skill metadata in ${skillDir}, skipping`,
      error
    );
    return undefined;
  }
}
