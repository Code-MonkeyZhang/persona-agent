/**
 * @fileoverview 初始角色记录文件、模板档案与引导提交。
 *
 * 启动不再建角色。引导期间用户的修改只记在桌面端的内存里，
 * 点开始对话时提交接口一次为每个角色建或改，这是唯一往磁盘写角色的时刻。
 *
 * 三件事：
 * - 读写记录文件 config/agent-seed.json，它只回答引导走完没有与哪两个是初始角色
 * - 按语言读模板档案，供引导预填与照模板建角色
 * - 执行引导提交，逐个角色建或改，全部成功才把 onboarded 标成 true
 *
 * 记录文件只在首次启动的检测与提交两个时刻被写。
 * 引导中途退出、关掉或崩溃，磁盘上什么都不留。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  INITIAL_AGENT_TEMPLATES,
  type AgentConfig,
  type AgentSeedStatus,
  type InitialAgentTemplate,
  type LandingCommit,
  type LandingCommitResult,
  type LandingTemplateProfile,
} from '@persona/shared';
import { readJsonFile } from '../util/fs-helpers.js';
import { errorMessage } from '../util/errors.js';
import { Logger } from '../util/logger.js';
import { getFileHash } from '../util/asset-hash.js';
import {
  getAgentAssetsDir,
  getAgentSeedStatusPath,
  getTemplateAssetsDir,
  getTemplateAvatarPath,
  getTemplateProfileDir,
  getTemplatesDir,
} from '../util/paths.js';
import {
  createAgentConfig,
  deleteAgentConfig,
  hasAgentConfig,
  listAgentConfigs,
  updateAgentConfig,
} from './agent-config-store.js';
import {
  AgentConfigInputSchema,
  type AgentConfigInput,
  type AgentConfigUpdate,
} from './types.js';

/** 档案语言，与模板目录下的一级子目录名一致 */
type TemplateLang = 'zh-CN' | 'en';

/** 记录文件的默认值，引导视为已走完且两个位置都没有角色，老用户不会被弹出来 */
function defaultSeedStatus(): AgentSeedStatus {
  return {
    onboarded: true,
    templates: [...INITIAL_AGENT_TEMPLATES],
    agentIds: INITIAL_AGENT_TEMPLATES.map(() => null),
  };
}

/**
 * 读取记录文件。
 * 文件缺失、损坏或旧格式一律回退到默认值。
 * 合法时按固定的模板顺序重排，记录文件里的 templates 顺序不保证与随包清单一致，
 * agentIds 里不是字符串的位置记 null。
 */
export function readAgentSeedStatus(): AgentSeedStatus {
  const raw = readJsonFile<Partial<AgentSeedStatus> | null>(
    getAgentSeedStatusPath(),
    null
  );
  const { onboarded, templates, agentIds } = raw ?? {};
  if (
    typeof onboarded !== 'boolean' ||
    !Array.isArray(templates) ||
    !Array.isArray(agentIds)
  ) {
    return defaultSeedStatus();
  }
  const recorded = { templates, agentIds };
  return {
    onboarded,
    templates: [...INITIAL_AGENT_TEMPLATES],
    agentIds: INITIAL_AGENT_TEMPLATES.map((template) => {
      const index = recorded.templates.indexOf(template);
      const id = index === -1 ? undefined : recorded.agentIds[index];
      return typeof id === 'string' ? id : null;
    }),
  };
}

/** 原子写记录文件，tmp 加 rename，与 agent-config-store 同模式 */
function writeSeedStatus(status: AgentSeedStatus): void {
  const filePath = getAgentSeedStatusPath();
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(status, null, 2));
  fs.renameSync(tmpPath, filePath);
}

/**
 * 第一次启动的检测。
 * 没有可解析的记录文件并且角色目录为空时写一份 onboarded 为 false 的记录，其余情况只落日志。
 * 没有模板目录时也跳过，这台机器上提交必失败，写记录会把用户困在引导里。
 */
export function ensureFirstRunRecord(): void {
  const templatesDir = getTemplatesDir();
  if (!templatesDir || !fs.existsSync(templatesDir)) {
    Logger.log('LANDING', 'First-run record skipped: no templates dir');
    return;
  }
  const existing = readJsonFile<unknown>(getAgentSeedStatusPath(), null);
  if (existing && typeof existing === 'object') {
    Logger.log('LANDING', 'First-run record skipped: record file exists');
    return;
  }
  const agents = listAgentConfigs();
  if (agents.length > 0) {
    Logger.log(
      'LANDING',
      `First-run record skipped: ${agents.length} agent(s) already exist`
    );
    return;
  }
  writeSeedStatus({ ...defaultSeedStatus(), onboarded: false });
  Logger.log('LANDING', 'First-run record written, onboarding pending');
}

/**
 * 读一份模板档案并过输入校验，读档案只有这一处。
 * config.json 与 systemPrompt.md 合并后必须满足 AgentConfigInputSchema，
 * 任一步失败抛错并带上模板名与语言。
 */
function readTemplateInput(
  template: InitialAgentTemplate,
  lang: TemplateLang
): AgentConfigInput {
  const profileDir = getTemplateProfileDir(template, lang);
  const rawConfig = readJsonFile<Record<string, unknown> | null>(
    path.join(profileDir, 'config.json'),
    null
  );
  if (!rawConfig) {
    throw new Error(`Template config not found: ${template} (${lang})`);
  }
  const systemPrompt = fs.readFileSync(
    path.join(profileDir, 'systemPrompt.md'),
    'utf-8'
  );
  const parsed = AgentConfigInputSchema.safeParse({
    ...rawConfig,
    systemPrompt,
  });
  if (!parsed.success) {
    throw new Error(
      `Invalid template config: ${template} (${lang}): ${JSON.stringify(parsed.error.issues)}`
    );
  }
  return parsed.data;
}

/**
 * 按语言读一份模板档案，投影为引导预填要的字段加头像哈希。
 * 档案缺失的可选字段按角色编辑器的默认值补齐。
 */
export function readTemplateProfile(
  template: InitialAgentTemplate,
  lang: TemplateLang
): LandingTemplateProfile {
  const input = readTemplateInput(template, lang);
  return {
    name: input.name,
    description: input.description ?? '',
    systemPrompt: input.systemPrompt,
    voiceId: input.voiceId ?? '',
    voiceLanguage: input.voiceLanguage ?? 'default',
    defaultModel: input.defaultModel,
    avatarHash: getFileHash(getTemplateAvatarPath(template)),
  };
}

/** 照模板建一个角色并复制素材，复制失败回滚刚建的角色，不留半成品 */
function createFromTemplate(
  template: InitialAgentTemplate,
  lang: TemplateLang,
  patch: AgentConfigUpdate
): AgentConfig {
  const agent = createAgentConfig({
    ...readTemplateInput(template, lang),
    ...patch,
  });
  try {
    fs.cpSync(getTemplateAssetsDir(template), getAgentAssetsDir(agent.id), {
      recursive: true,
    });
  } catch (error) {
    deleteAgentConfig(agent.id);
    throw error;
  }
  return agent;
}

/**
 * 执行引导提交，为每个角色建或改，写记录文件。
 * 请求带编号且角色存在就只更新，没有要改的字段时不写盘。
 * 编号为空或编号对应的角色不存在就照模板建，记录文件与磁盘不一致时能自愈。
 * 每个角色互不影响，失败收进 errors 继续下一个。
 * 全部成功才把 onboarded 标成 true，否则保持提交前的值，首次打开的用户下次启动重弹，重放的用户不会被弹出来。
 * created 只含新建的角色，调用方据此注册进聊天系统，这里不认识 SessionManager。
 */
export function commitLanding(input: LandingCommit): LandingCommitResult & {
  created: AgentConfig[];
} {
  Logger.log(
    'LANDING',
    `Commit started: lang=${input.lang}, characters=${input.characters.length}`
  );
  const before = readAgentSeedStatus();
  const agentIds = [...before.agentIds];
  const created: AgentConfig[] = [];
  const errors: LandingCommitResult['errors'] = [];

  for (const character of input.characters) {
    const index = INITIAL_AGENT_TEMPLATES.indexOf(character.template);
    try {
      const patch: AgentConfigUpdate = { ...character.profile };
      if (character.defaultModel) patch.defaultModel = character.defaultModel;

      let agentId = character.agentId;
      if (agentId && hasAgentConfig(agentId)) {
        if (Object.keys(patch).length > 0) updateAgentConfig(agentId, patch);
        Logger.log(
          'LANDING',
          `Commit updated ${character.template}: ${agentId}`
        );
      } else {
        const agent = createFromTemplate(character.template, input.lang, patch);
        created.push(agent);
        agentId = agent.id;
        Logger.log(
          'LANDING',
          `Commit created ${character.template}: ${agentId}`
        );
      }
      agentIds[index] = agentId;
    } catch (error) {
      errors.push({
        template: character.template,
        message: errorMessage(error),
      });
      Logger.log(
        'LANDING',
        `Commit failed for ${character.template}: ${errorMessage(error)}`
      );
    }
  }

  const status: AgentSeedStatus = {
    onboarded: errors.length === 0 ? true : before.onboarded,
    templates: [...INITIAL_AGENT_TEMPLATES],
    agentIds,
  };
  writeSeedStatus(status);
  Logger.log(
    'LANDING',
    `Commit finished: onboarded=${status.onboarded}, errors=${errors.length}`
  );
  return { status, created, errors };
}
