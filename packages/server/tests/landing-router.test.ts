/**
 * @fileoverview 引导路由与模板只读挂载的集成测试
 *
 * 覆盖：
 * - GET /api/landing/status 返回记录文件三字段
 * - GET /api/landing/templates 按语言返回两份档案且顺序固定
 * - POST /api/landing/commit 非法请求体 400，合法请求 200 并为新建角色注册会话管理器，
 *   带编号再提交不重复注册
 * - 模板素材与头像的只读挂载：可读，未知模板名 404，写路由不存在
 *
 * Mock 策略（与 agent-seeder.test.ts 对齐）：
 * - paths.ts → 数据目录指向临时目录，模板目录按 env 现取
 * - logger.ts → 静音
 * fixture 指向真实模板目录 packages/server/templates。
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
import express, { type Express } from 'express';
import { createServer, type Server } from 'http';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import * as os from 'node:os';
import { rmTempDir } from './temp-cleanup.js';

let tempDir: string;
let agentsDir: string;
let seedStatusPath: string;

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
  getTemplateAssetsDir: (template: string) =>
    path.join(templatesDir(), template, 'assets'),
  getTemplateAvatarPath: (template: string) =>
    path.join(templatesDir(), template, 'assets', 'avatar.png'),
  getTemplateAssetsPoseDir: (template: string) =>
    path.join(templatesDir(), template, 'assets', 'pose'),
  getTemplateAssetsBackgroundsDir: (template: string) =>
    path.join(templatesDir(), template, 'assets', 'backgrounds'),
  getTemplateProfileDir: (template: string, lang: string) =>
    path.join(templatesDir(), template, lang),
}));

mock.module('../src/util/logger.js', () => ({
  Logger: {
    log: () => {},
    initialize: () => '',
    setEnabled: () => {},
    setSessionManagers: () => {},
  },
}));

import { createLandingRouter } from '../src/server/routers/landing.js';
import {
  createAssetsRouter,
  templateAssetDirs,
} from '../src/server/routers/assets.js';
import {
  createAvatarRouter,
  templateAvatarPath,
} from '../src/server/routers/avatar.js';
import type { SessionManagersMap } from '../src/server/routers/agent.js';
import { errorHandler } from '../src/server/routers/utils.js';
import { getDb, closeDb } from '../src/db/index.js';

const savedTemplateDir = process.env['PERSONA_AGENT_TEMPLATE_DIR'];

/** 查找可用端口，避免端口冲突 */
function findAvailablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '0.0.0.0', () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

let app: Express;
let httpServer: Server;
let BASE_URL: string;
const sessionManagers: SessionManagersMap = new Map();

const postJson = async <T>(
  url: string,
  body: unknown
): Promise<{ status: number; body: T }> => {
  const response = await fetch(`${BASE_URL}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T };
};

describe('Landing Router Tests', () => {
  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-router-test-'));
    agentsDir = path.join(tempDir, 'agents');
    // 生产里由启动序列的 initAllDirsAndFiles 建好目录，这里手工对齐
    fs.mkdirSync(agentsDir, { recursive: true });
    seedStatusPath = path.join(tempDir, 'config', 'agent-seed.json');
    fs.mkdirSync(path.dirname(seedStatusPath), { recursive: true });
    process.env['PERSONA_AGENT_TEMPLATE_DIR'] = realTemplatesDir;
    getDb();

    app = express();
    app.use(express.json());
    app.use('/api/landing', createLandingRouter(sessionManagers));
    app.use(
      '/api/templates/:template/assets',
      createAssetsRouter(templateAssetDirs, false)
    );
    app.use(
      '/api/templates/:template/avatar',
      createAvatarRouter(templateAvatarPath, false)
    );
    app.use(errorHandler);

    const port = await findAvailablePort();
    BASE_URL = `http://localhost:${port}`;
    httpServer = createServer(app);
    await new Promise<void>((resolve) => {
      httpServer.listen(port, '0.0.0.0', () => resolve());
    });
  });

  afterAll(async () => {
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    closeDb();
    process.env['PERSONA_AGENT_TEMPLATE_DIR'] = savedTemplateDir;
    rmTempDir(tempDir);
  });

  beforeEach(() => {
    fs.rmSync(agentsDir, { recursive: true, force: true });
    fs.mkdirSync(agentsDir, { recursive: true });
    fs.rmSync(seedStatusPath, { force: true });
    sessionManagers.clear();
  });

  it('returns the three-field record on GET /status', async () => {
    const response = await fetch(`${BASE_URL}/api/landing/status`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      onboarded: true,
      templates: ['whale-girl', 'deepseek-d'],
      agentIds: [null, null],
    });
  });

  it('returns both template profiles in fixed order on GET /templates?lang=en', async () => {
    const response = await fetch(`${BASE_URL}/api/landing/templates?lang=en`);
    expect(response.status).toBe(200);
    const { templates } = (await response.json()) as {
      templates: Array<{
        name: string;
        profile: { name: string; voiceLanguage: string; avatarHash: string };
      }>;
    };
    expect(templates.map((t) => t.name)).toEqual(['whale-girl', 'deepseek-d']);
    expect(templates[0]!.profile.name).toBe('Deepseek Girl');
    expect(templates[0]!.profile.voiceLanguage).toBe('en');
    expect(templates[0]!.profile.avatarHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects an invalid commit body with 400', async () => {
    const { status } = await postJson<{ error: string }>(
      '/api/landing/commit',
      {
        lang: 'zh-CN',
        characters: [{ template: 'unknown-template', agentId: null }],
      }
    );
    expect(status).toBe(400);
  });

  it('creates characters, registers session managers and skips re-registration on replay', async () => {
    type CommitBody = {
      status: { onboarded: boolean; agentIds: Array<string | null> };
      errors: unknown[];
    };
    const first = await postJson<CommitBody>('/api/landing/commit', {
      lang: 'zh-CN',
      characters: [
        { template: 'whale-girl', agentId: null },
        { template: 'deepseek-d', agentId: null },
      ],
    });

    expect(first.status).toBe(200);
    expect(first.body.errors).toEqual([]);
    expect(first.body.status.onboarded).toBe(true);
    const [whaleGirlId, deepseekDId] = first.body.status.agentIds;
    expect(whaleGirlId).toBeTruthy();
    expect(deepseekDId).toBeTruthy();
    expect(sessionManagers.has(whaleGirlId!)).toBe(true);
    expect(sessionManagers.has(deepseekDId!)).toBe(true);
    const whaleGirlManager = sessionManagers.get(whaleGirlId!);

    const second = await postJson<CommitBody>('/api/landing/commit', {
      lang: 'zh-CN',
      characters: [
        {
          template: 'whale-girl',
          agentId: whaleGirlId,
          profile: { name: '改名' },
        },
        { template: 'deepseek-d', agentId: deepseekDId },
      ],
    });

    expect(second.status).toBe(200);
    expect(second.body.errors).toEqual([]);
    expect(second.body.status.agentIds).toEqual([whaleGirlId, deepseekDId]);
    expect(sessionManagers.size).toBe(2);
    expect(sessionManagers.get(whaleGirlId!)).toBe(whaleGirlManager);
    const config = JSON.parse(
      fs.readFileSync(
        path.join(agentsDir, whaleGirlId!, 'config.json'),
        'utf-8'
      )
    ) as { name: string };
    expect(config.name).toBe('改名');
  });

  it('serves template poses with hashes but no write routes', async () => {
    const poses = await fetch(
      `${BASE_URL}/api/templates/whale-girl/assets/pose`
    );
    expect(poses.status).toBe(200);
    const { poses: list, backgroundHash } = (await poses.json()) as {
      poses: Array<{ name: string; hash: string }>;
      backgroundHash: string;
    };
    expect(list).toHaveLength(6);
    expect(list.some((p) => p.name === 'default')).toBe(true);
    expect(backgroundHash).toMatch(/^[0-9a-f]{64}$/);

    const upload = await fetch(
      `${BASE_URL}/api/templates/whale-girl/assets/pose/x`,
      { method: 'POST' }
    );
    expect(upload.status).toBe(404);
  });

  it('serves the template avatar as png and rejects unknown templates', async () => {
    const avatar = await fetch(`${BASE_URL}/api/templates/whale-girl/avatar`);
    expect(avatar.status).toBe(200);
    expect(avatar.headers.get('content-type')).toBe('image/png');

    const unknown = await fetch(`${BASE_URL}/api/templates/nope/assets/pose`);
    expect(unknown.status).toBe(404);
    const unknownAvatar = await fetch(`${BASE_URL}/api/templates/nope/avatar`);
    expect(unknownAvatar.status).toBe(404);
  });
});
