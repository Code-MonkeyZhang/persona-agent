/**
 * @fileoverview Application path utilities for persona-agent.
 *
 * Directory structure (~/.local/share/persona-agent/ on every platform):
 * ├── persona.db              # Single source-of-truth SQLite database
 * ├── config/
 * │   ├── config.yaml
 * │   ├── auth.json
 * │   ├── minimax-tts.json
 * │   └── agent-seed.json
 * ├── agents/
 * │   └── {agentId}/
 * │       ├── config.json
 * │       ├── systemPrompt.md
 * │       ├── assets/
 * │       │   ├── avatar.png
 * │       │   ├── voice.aac
 * │       │   ├── pose/
 * │       │   └── backgrounds/
 * │       └── memory/
 * ├── skills/
 * │   └── {skillName}/
 * │       └── SKILL.md
 * ├── mcp/
 * │   ├── mcp.json
 * │   ├── oauth-tokens.json
 * │   ├── servers/
 * │   └── run/               # Runtime pid ledger, kept apart from config
 * ├── attachments/
 * ├── wallpapers/
 * ├── runtimes/
 * ├── workspace/
 * ├── cache/                 # Desktop-owned per-device mirror and attachment caches
 * └── logs/
 */

import * as path from 'node:path';
import { xdgData } from 'xdg-basedir';

if (!xdgData) {
  throw new Error('Unable to determine XDG data directory');
}

const APP_DIR = path.join(xdgData, 'persona-agent');

// --- Top-level directories ---

export const getConfigDir = () => path.join(APP_DIR, 'config');
export const getAgentsDir = () => path.join(APP_DIR, 'agents');
export const getSkillsDir = () => path.join(APP_DIR, 'skills');
export const getMcpDir = () => path.join(APP_DIR, 'mcp');
export const getMcpServersDir = () => path.join(getMcpDir(), 'servers');
export const getMcpRunDir = () => path.join(getMcpDir(), 'run');
export const getRuntimesDir = () => path.join(APP_DIR, 'runtimes');
export const getWorkspaceDir = () => path.join(APP_DIR, 'workspace');
export const getLogsDir = () => path.join(APP_DIR, 'logs');

/**
 * 聊天附件目录，文件名即内容哈希，相同内容只存一份。
 */
export const getAttachmentsDir = () => path.join(APP_DIR, 'attachments');

/**
 * 小手机壁纸目录，文件名即内容哈希，壁纸恒为 JPEG 不加扩展名。
 */
export const getWallpapersDir = () => path.join(APP_DIR, 'wallpapers');

/**
 * 唯一正本 SQLite 库的文件路径，会话与消息等结构化数据都在库里。
 */
export const getDbPath = () => path.join(APP_DIR, 'persona.db');

// --- Config files ---

export const getConfigPath = () => path.join(getConfigDir(), 'config.yaml');
export const getAuthPath = () => path.join(getConfigDir(), 'auth.json');
export const getTtsConfigPath = () =>
  path.join(getConfigDir(), 'minimax-tts.json');
export const getMcpConfigPath = () => path.join(getMcpDir(), 'mcp.json');
export const getOAuthTokensPath = () =>
  path.join(getMcpDir(), 'oauth-tokens.json');

/**
 * 初始角色记录文件路径（config/agent-seed.json）。
 * 记引导走完没有与哪两个是初始角色，只在首次启动的检测与引导提交两个时刻被写。
 */
export const getAgentSeedStatusPath = () =>
  path.join(getConfigDir(), 'agent-seed.json');

/**
 * Returns the path to the cloudflared binary.
 * - Priority: PERSONA_CLOUDFLARED_BIN_PATH env var (set by desktop main process)
 * - Fallback: same directory as the running server executable
 */
export const getCloudflaredBinPath = () => {
  const envPath = process.env['PERSONA_CLOUDFLARED_BIN_PATH'];
  if (envPath) return envPath;
  const binName =
    process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  return path.join(path.dirname(process.execPath), binName);
};

/**
 * 应用内一键下载的 uv 二进制路径，runtimes/uv 或 runtimes/uv.exe。
 */
export const getUvBinPath = () =>
  path.join(getRuntimesDir(), process.platform === 'win32' ? 'uv.exe' : 'uv');

// --- Per-agent paths ---

export function getAgentDir(agentId: string): string {
  return path.join(getAgentsDir(), agentId);
}

export function getAgentConfigPath(agentId: string): string {
  return path.join(getAgentDir(agentId), 'config.json');
}

export function getAgentSystemPromptPath(agentId: string): string {
  return path.join(getAgentDir(agentId), 'systemPrompt.md');
}

export function getAgentAssetsDir(agentId: string): string {
  return path.join(getAgentDir(agentId), 'assets');
}

export function getAgentAvatarPath(agentId: string): string {
  return path.join(getAgentAssetsDir(agentId), 'avatar.png');
}

export function getAgentAssetsPoseDir(agentId: string): string {
  return path.join(getAgentAssetsDir(agentId), 'pose');
}

export function getAgentAssetsBackgroundsDir(agentId: string): string {
  return path.join(getAgentAssetsDir(agentId), 'backgrounds');
}

export function getAgentMemoryDir(agentId: string): string {
  return path.join(getAgentDir(agentId), 'memory');
}

// --- Template paths ---

/** 随包模板目录，桌面端主进程经 PERSONA_AGENT_TEMPLATE_DIR 注入，未注入时为 null */
export const getTemplatesDir = (): string | null =>
  process.env['PERSONA_AGENT_TEMPLATE_DIR'] || null;

/**
 * 模板目录的根。
 * 未注入时抛错而不是回落到相对路径，相对路径会读到工作目录去。
 */
function requireTemplatesDir(): string {
  const dir = getTemplatesDir();
  if (!dir) throw new Error('PERSONA_AGENT_TEMPLATE_DIR is not set');
  return dir;
}

export function getTemplateProfileDir(template: string, lang: string): string {
  return path.join(requireTemplatesDir(), template, lang);
}

export function getTemplateAssetsDir(template: string): string {
  return path.join(requireTemplatesDir(), template, 'assets');
}

export function getTemplateAvatarPath(template: string): string {
  return path.join(getTemplateAssetsDir(template), 'avatar.png');
}

export function getTemplateAssetsPoseDir(template: string): string {
  return path.join(getTemplateAssetsDir(template), 'pose');
}

export function getTemplateAssetsBackgroundsDir(template: string): string {
  return path.join(getTemplateAssetsDir(template), 'backgrounds');
}
