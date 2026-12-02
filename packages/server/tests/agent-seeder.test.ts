/**
 * @fileoverview 初始角色记录文件、模板档案与引导提交的测试
 *
 * 覆盖：
 * - ensureFirstRunRecord 四条分支：无记录且角色目录为空时写、已有记录不写、
 *   已有角色不写、模板目录缺失不写、非法 json 视同没有
 * - readAgentSeedStatus：缺文件、非法 json、旧格式都回默认值，合法时按固定顺序重排
 * - readTemplateProfile：zh-CN 与 en 两套档案的字段与头像哈希，模板目录缺失抛错
 * - commitLanding：新建、更新、混合、部分失败、编号失效自愈、只提交一个模板
 *
 * Mock 策略（与 agent-marketplace.test.ts 对齐）：
 * - paths.ts → 数据目录指向临时目录，模板目录按 env 现取以便逐用例切换
 * - logger.ts → 静音
 * fixture 指向真实模板目录 packages/server/templates，顺带验证模板数据。
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  mock,
} from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import type { LandingCommit } from '@persona/shared';
import { rmTempDir } from './temp-cleanup.js';

// ─── 临时目录 ───────────────────────────────────────────────

let tempDir: string;
let agentsDir: string;
let seedStatusPath: string;

/** 真实模板目录（fixture） */
const realTemplatesDir = path.resolve(import.meta.dir, '../templates');

/** 模板目录按 env 现取，与 paths.ts 的真实实现同口径 */
const templatesDir = (): string => {
  const dir = process.env['PERSONA_AGENT_TEMPLATE_DIR'];
  if (!dir) throw new Error('PERSONA_AGENT_TEMPLATE_DIR is not set');
  return dir;
};

mock.module('../src/util/paths.js', () => ({
  getAgentsDir: () => agentsDir,
  getAgentDir: (id: string) => path.join(agentsDir, id),
  getAgentConfigPath: (id: string) => path.join(agentsDir, id, 'config.json'),
  getAgentSystemPromptPath: (id: string) =>
    path.join(agentsDir, id, 'systemPrompt.md'),
  getAgentAssetsDir: (id: string) => path.join(agentsDir, id, 'assets'),
  getAgentAssetsPoseDir: (id: string) =>
    path.join(agentsDir, id, 'assets', 'pose'),
  getAgentAssetsBackgroundsDir: (id: string) =>
    path.join(agentsDir, id, 'assets', 'backgrounds'),
  getAgentMemoryDir: (id: string) => path.join(agentsDir, id, 'memory'),
  getWorkspaceDir: () => path.join(tempDir, 'workspace'),
  getDbPath: () => path.join(tempDir, 'persona.db'),
  getAgentSeedStatusPath: () => seedStatusPath,
  getTemplatesDir: () => process.env['PERSONA_AGENT_TEMPLATE_DIR'] || null,
  getTemplateProfileDir: (template: string, lang: string) =>
    path.join(templatesDir(), template, lang),
  getTemplateAssetsDir: (template: string) =>
    path.join(templatesDir(), template, 'assets'),
  getTemplateAvatarPath: (template: string) =>
    path.join(templatesDir(), template, 'assets', 'avatar.png'),
  getTemplateAssetsPoseDir: (template: string) =>
    path.join(templatesDir(), template, 'assets', 'pose'),
  getTemplateAssetsBackgroundsDir: (template: string) =>
    path.join(templatesDir(), template, 'assets', 'backgrounds'),
  // 以下给同进程的其他测试文件用
  getSkillsDir: () => path.join(tempDir, 'skills'),
  getMcpServersDir: () => path.join(tempDir, 'mcp-servers'),
  getMcpConfigPath: () => path.join(tempDir, 'mcp.json'),
  getOAuthTokensPath: () => path.join(tempDir, 'tokens.json'),
}));

mock.module('../src/util/logger.js', () => ({
  Logger: {
    log: () => {},
    initialize: () => '',
    setEnabled: () => {},
    setSessionManagers: () => {},
  },
}));

const {
  ensureFirstRunRecord,
  readAgentSeedStatus,
  readTemplateProfile,
  commitLanding,
} = await import('../src/agent/agent-seeder.js');

const savedTemplateDir = process.env['PERSONA_AGENT_TEMPLATE_DIR'];

beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-seeder-test-'));
  agentsDir = path.join(tempDir, 'agents');
  seedStatusPath = path.join(tempDir, 'config', 'agent-seed.json');
});

afterAll(() => {
  process.env['PERSONA_AGENT_TEMPLATE_DIR'] = savedTemplateDir;
  rmTempDir(tempDir);
});

beforeEach(() => {
  fs.rmSync(agentsDir, { recursive: true, force: true });
  fs.mkdirSync(agentsDir, { recursive: true });
  fs.rmSync(path.dirname(seedStatusPath), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(seedStatusPath), { recursive: true });
  process.env['PERSONA_AGENT_TEMPLATE_DIR'] = realTemplatesDir;
});

const readJson = (filePath: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(filePath, 'utf-8'));

const readAgentDir = (id: string) => path.join(agentsDir, id);

/** 预置一个最小合法角色，代表老用户 */
function givenExistingAgent(id: string): void {
  const now = Date.now();
  fs.mkdirSync(path.join(agentsDir, id), { recursive: true });
  fs.writeFileSync(
    path.join(agentsDir, id, 'config.json'),
    JSON.stringify({
      id,
      name: 'existing',
      systemPrompt: 'p',
      defaultModel: { provider: 'x', model: 'y' },
      maxSteps: 30,
      createdAt: now,
      updatedAt: now,
    })
  );
}

/** 两个编号都为空的最小提交，按需叠加字段 */
const commitBoth = (
  overrides: Partial<LandingCommit['characters'][number]>[] = []
): LandingCommit => ({
  lang: 'zh-CN',
  characters: [
    { template: 'whale-girl', agentId: null, ...overrides[0] },
    { template: 'deepseek-d', agentId: null, ...overrides[1] },
  ],
});

describe('ensureFirstRunRecord', () => {
  it('writes an onboarding-pending record when no record and no agents', () => {
    ensureFirstRunRecord();

    expect(readJson(seedStatusPath)).toEqual({
      onboarded: false,
      templates: ['whale-girl', 'deepseek-d'],
      agentIds: [null, null],
    });
    expect(fs.readdirSync(agentsDir)).toHaveLength(0);
  });

  it('does not rewrite when a record file exists', () => {
    ensureFirstRunRecord();
    const first = fs.statSync(seedStatusPath).mtimeMs;
    const raw = fs.readFileSync(seedStatusPath, 'utf-8');

    ensureFirstRunRecord();

    expect(fs.readFileSync(seedStatusPath, 'utf-8')).toBe(raw);
    expect(fs.statSync(seedStatusPath).mtimeMs).toBe(first);
  });

  it('does not write when agents already exist', () => {
    givenExistingAgent('existing-agent');

    ensureFirstRunRecord();

    expect(fs.existsSync(seedStatusPath)).toBe(false);
  });

  it('does not write when the templates dir is missing', () => {
    delete process.env['PERSONA_AGENT_TEMPLATE_DIR'];

    ensureFirstRunRecord();

    expect(fs.existsSync(seedStatusPath)).toBe(false);
  });

  it('treats a corrupt record as absent and writes a fresh one', () => {
    fs.writeFileSync(seedStatusPath, 'corrupt-json{');

    ensureFirstRunRecord();

    expect(readJson(seedStatusPath).onboarded).toBe(false);
  });
});

describe('readAgentSeedStatus', () => {
  it('falls back to onboarded with two nulls when the file is missing', () => {
    expect(readAgentSeedStatus()).toEqual({
      onboarded: true,
      templates: ['whale-girl', 'deepseek-d'],
      agentIds: [null, null],
    });
  });

  it('falls back to the default on invalid json', () => {
    fs.writeFileSync(seedStatusPath, 'not-json{');

    expect(readAgentSeedStatus().onboarded).toBe(true);
  });

  it('falls back to the default on the legacy single-agent format', () => {
    fs.writeFileSync(
      seedStatusPath,
      JSON.stringify({ seeded: true, onboarded: false, agentId: 'legacy' })
    );

    expect(readAgentSeedStatus()).toEqual({
      onboarded: true,
      templates: ['whale-girl', 'deepseek-d'],
      agentIds: [null, null],
    });
  });

  it('reorders a valid record to the fixed template order and nulls missing slots', () => {
    fs.writeFileSync(
      seedStatusPath,
      JSON.stringify({
        onboarded: false,
        templates: ['deepseek-d', 'whale-girl', 'unknown'],
        agentIds: ['deep-1'],
      })
    );

    expect(readAgentSeedStatus()).toEqual({
      onboarded: false,
      templates: ['whale-girl', 'deepseek-d'],
      agentIds: [null, 'deep-1'],
    });
  });
});

describe('readTemplateProfile', () => {
  it('projects the zh-CN whale-girl profile with an avatar hash', () => {
    const profile = readTemplateProfile('whale-girl', 'zh-CN');

    expect(profile.name).toBe('鲸鱼娘');
    expect(profile.description).toBe(
      '热情话多的全能小女仆。写代码、解数学、读文档，包在她身上。'
    );
    expect(profile.voiceId).toBe('female-shaonv-jingpin');
    expect(profile.voiceLanguage).toBe('zh');
    expect(profile.defaultModel).toEqual({
      provider: 'minimax-cn',
      model: 'MiniMax-M3',
    });
    expect(profile.systemPrompt.split('\n')[0]).toBe('## 你是谁');
    expect(profile.avatarHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads the en profile with an English voice language', () => {
    const profile = readTemplateProfile('whale-girl', 'en');

    expect(profile.name).toBe('Whale Girl');
    expect(profile.voiceLanguage).toBe('en');
    expect(profile.systemPrompt.split('\n')[0]).toBe('## Who you are');
  });

  it('throws when the templates dir is missing', () => {
    delete process.env['PERSONA_AGENT_TEMPLATE_DIR'];

    expect(() => readTemplateProfile('whale-girl', 'zh-CN')).toThrow(
      'PERSONA_AGENT_TEMPLATE_DIR is not set'
    );
  });
});

describe('commitLanding', () => {
  it('creates both characters from templates with full assets', () => {
    const result = commitLanding(commitBoth());

    expect(result.errors).toEqual([]);
    expect(result.created).toHaveLength(2);
    expect(result.status.onboarded).toBe(true);
    expect(result.status.agentIds.every((id) => typeof id === 'string')).toBe(
      true
    );
    expect(readJson(seedStatusPath)).toEqual(result.status);

    const [whaleGirl, deepseekD] = result.status.agentIds.map(readAgentDir);
    for (const dir of [whaleGirl, deepseekD]) {
      expect(fs.existsSync(path.join(dir, 'config.json'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'systemPrompt.md'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'assets', 'avatar.png'))).toBe(true);
      expect(
        fs.existsSync(
          path.join(dir, 'assets', 'backgrounds', 'background.jpeg')
        )
      ).toBe(true);
    }
    expect(fs.readdirSync(path.join(whaleGirl, 'assets', 'pose'))).toHaveLength(
      6
    );
    expect(fs.readdirSync(path.join(deepseekD, 'assets', 'pose'))).toHaveLength(
      4
    );
  });

  it('creates English profiles when lang is en', () => {
    const result = commitLanding({ ...commitBoth(), lang: 'en' });

    for (const agent of result.created) {
      expect(agent.voiceLanguage).toBe('en');
    }
    expect(
      readJson(
        path.join(readAgentDir(result.status.agentIds[0]!), 'config.json')
      ).name
    ).toBe('Whale Girl');
  });

  it('updates an existing character in place and keeps createdAt', () => {
    const first = commitLanding(commitBoth());
    const [whaleGirlId, deepseekDId] = first.status.agentIds as [
      string,
      string,
    ];
    const createdAt = readJson(
      path.join(readAgentDir(whaleGirlId), 'config.json')
    ).createdAt;

    const second = commitLanding(
      commitBoth([
        { agentId: whaleGirlId, profile: { name: '小鲸鱼' } },
        { agentId: deepseekDId },
      ])
    );

    expect(second.created).toEqual([]);
    expect(second.errors).toEqual([]);
    expect(fs.readdirSync(agentsDir)).toHaveLength(2);
    expect(
      readJson(path.join(readAgentDir(whaleGirlId), 'config.json'))
    ).toMatchObject({ name: '小鲸鱼', createdAt });
    expect(second.status.agentIds).toEqual([whaleGirlId, deepseekDId]);
  });

  it('skips the disk write when the patch is empty', () => {
    const first = commitLanding(commitBoth());
    const [whaleGirlId, deepseekDId] = first.status.agentIds as [
      string,
      string,
    ];
    const updatedAt = readJson(
      path.join(readAgentDir(whaleGirlId), 'config.json')
    ).updatedAt;

    commitLanding(
      commitBoth([{ agentId: whaleGirlId }, { agentId: deepseekDId }])
    );

    expect(
      readJson(path.join(readAgentDir(whaleGirlId), 'config.json')).updatedAt
    ).toBe(updatedAt);
  });

  it('updates one and creates the other in a mixed commit', () => {
    const first = commitLanding(commitBoth());
    const whaleGirlId = first.status.agentIds[0]!;
    const createdAt = readJson(
      path.join(readAgentDir(whaleGirlId), 'config.json')
    ).createdAt;

    const second = commitLanding(
      commitBoth([{ agentId: whaleGirlId, profile: { name: '第二次' } }])
    );

    expect(second.created).toHaveLength(1);
    expect(second.created[0]!.name).toBe('鲸鱼男');
    expect(
      readJson(path.join(readAgentDir(whaleGirlId), 'config.json'))
    ).toMatchObject({ name: '第二次', createdAt });
    expect(fs.readdirSync(agentsDir)).toHaveLength(3);
  });

  it('records a failed character, keeps onboarded pending and heals on retry', () => {
    // 损坏的 fixture：鲸鱼娘指向真实模板，鲸鱼男的档案是非法 json
    const badDir = path.join(tempDir, 'bad-templates');
    fs.mkdirSync(badDir, { recursive: true });
    fs.symlinkSync(
      path.join(realTemplatesDir, 'whale-girl'),
      path.join(badDir, 'whale-girl'),
      'dir'
    );
    const badProfile = path.join(badDir, 'deepseek-d', 'zh-CN');
    fs.mkdirSync(badProfile, { recursive: true });
    fs.writeFileSync(path.join(badProfile, 'config.json'), 'not-json{');
    fs.writeFileSync(path.join(badProfile, 'systemPrompt.md'), 'p');
    process.env['PERSONA_AGENT_TEMPLATE_DIR'] = badDir;
    // 首次打开的真实顺序：启动检测先写 onboarded 为 false，再提交
    ensureFirstRunRecord();

    const result = commitLanding(commitBoth());

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.template).toBe('deepseek-d');
    expect(result.status.onboarded).toBe(false);
    expect(typeof result.status.agentIds[0]).toBe('string');
    expect(result.status.agentIds[1]).toBeNull();
    expect(fs.readdirSync(agentsDir)).toHaveLength(1);

    process.env['PERSONA_AGENT_TEMPLATE_DIR'] = realTemplatesDir;
    // 重试带上已建好的编号，与桌面端刷新记录文件后的真实请求一致
    const retried = commitLanding(
      commitBoth([{ agentId: result.status.agentIds[0] }])
    );

    expect(retried.errors).toEqual([]);
    expect(retried.created).toHaveLength(1);
    expect(retried.status.onboarded).toBe(true);
    expect(retried.status.agentIds[0]).toBe(result.status.agentIds[0]);
    expect(fs.readdirSync(agentsDir)).toHaveLength(2);
  });

  it('keeps onboarded true after a partial failure for a replaying user', () => {
    fs.writeFileSync(
      seedStatusPath,
      JSON.stringify({
        onboarded: true,
        templates: ['whale-girl', 'deepseek-d'],
        agentIds: [null, null],
      })
    );
    const badDir = path.join(tempDir, 'empty-templates');
    fs.mkdirSync(badDir, { recursive: true });
    process.env['PERSONA_AGENT_TEMPLATE_DIR'] = badDir;

    const result = commitLanding(commitBoth());

    expect(result.errors).toHaveLength(2);
    expect(result.status.onboarded).toBe(true);
  });

  it('treats a stale agent id as a fresh create', () => {
    const result = commitLanding(
      commitBoth([{ agentId: 'gone-agent', profile: { name: '重建' } }])
    );

    expect(result.errors).toEqual([]);
    expect(result.created[0]!.name).toBe('重建');
    expect(result.status.agentIds[0]).not.toBe('gone-agent');
  });

  it('keeps the other slot when the request only carries one template', () => {
    const first = commitLanding(commitBoth());
    const [, deepseekDId] = first.status.agentIds;

    const second = commitLanding({
      lang: 'zh-CN',
      characters: [{ template: 'whale-girl', agentId: null }],
    });

    expect(second.status.agentIds[1]).toBe(deepseekDId);
    expect(second.status.agentIds[0]).not.toBe(first.status.agentIds[0]);
  });

  it('applies a chosen default model to created characters', () => {
    const result = commitLanding(
      commitBoth([{ defaultModel: { provider: 'openai', model: 'gpt-4' } }])
    );
    const whaleGirl = result.created[0]!;

    expect(whaleGirl.defaultModel).toEqual({
      provider: 'openai',
      model: 'gpt-4',
    });
    expect(
      readJson(path.join(readAgentDir(whaleGirl.id), 'config.json'))
        .defaultModel
    ).toEqual({ provider: 'openai', model: 'gpt-4' });
  });
});
