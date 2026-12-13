/** @fileoverview MCP 商城安装与卸载编排。 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { readJsonFile } from '../util/fs-helpers.js';
import { getMcpServersDir } from '../util/paths.js';
import { downloadMcp } from './downloader.js';
import { folderNameOf } from './util.js';
import { cdnUrl } from './config.js';
import { saveMcpServer, deleteMcpServer } from '../mcp/config.js';
import {
  addServer,
  removeServer,
  getMcpServer,
  reconnectServer,
} from '../mcp/pool.js';
import { Logger } from '../util/logger.js';
import { AppError } from '../util/errors.js';
import { detectUv, syncDeps } from '../util/uv-runtime.js';
import type { McpMarketplaceEntry } from '@persona/shared';
import type { McpServerConfig } from '../mcp/types.js';

/**
 * 替换 mcp.json 配置里的 ${SERVERS_DIR} 占位符为 servers 目录的绝对路径，自研代码型用。
 * 整串替换一次性覆盖 command、args、env 等所有嵌套位置，不用递归遍历对象。
 * serversDir 先经 JSON.stringify 转义再嵌入，Windows 路径的反斜杠才不会变成非法转义导致 JSON.parse 失败。
 * 清单里的占位符统一用正斜杠拼接，Windows 上替换时把正斜杠一并换成平台分隔符，产物是原生分隔符路径。
 */
function substitutePlaceholders(
  config: McpServerConfig,
  serversDir: string
): McpServerConfig {
  const escaped = JSON.stringify(serversDir).slice(1, -1);
  let str = JSON.stringify(config);
  if (path.sep !== '/') {
    const escapedSep = JSON.stringify(path.sep).slice(1, -1);
    str = str.replaceAll('${SERVERS_DIR}/', escaped + escapedSep);
  }
  str = str.replaceAll('${SERVERS_DIR}', escaped);
  return JSON.parse(str) as McpServerConfig;
}

/**
 * 安装一个 MCP 商城商品。
 *
 * 流程是运行时拦截、下载文件夹、读 mcp.json、替换占位符、写用户配置、uv sync 预装依赖、连接池注册。
 * 不自动分配给 Agent，分配是前端在 AgentToolsView 里做的事。
 *
 * @param entry MCP 清单条目
 * @throws uv 缺失、mcp.json 解析失败、下载失败、uv sync 失败时抛出
 */
export async function installMcp(entry: McpMarketplaceEntry): Promise<void> {
  const name = folderNameOf(entry);
  const serversDir = getMcpServersDir();

  Logger.log('MARKETPLACE', `Installing MCP '${name}'`);

  // 下载前运行时拦截：自研型 MCP 需要 uv，没装就不下载任何东西
  if (entry.runtime === 'uv') {
    const uv = await detectUv();
    if (!uv.ok) {
      Logger.log(
        'MARKETPLACE',
        `Blocked install of '${name}': uv runtime missing`
      );
      throw new AppError(400, '未检测到工具环境，请在通用设置中下载');
    }
  }

  const mcpDir = await downloadMcp(entry);
  Logger.log('MARKETPLACE', `Downloaded '${name}' to ${mcpDir}`);

  const configPath = path.join(mcpDir, 'mcp.json');
  const rawConfig = readJsonFile<McpServerConfig | null>(configPath, null);
  if (!rawConfig) {
    // mcp.json 不存在或解析不了，回滚已下载的文件
    Logger.log('MARKETPLACE', `mcp.json not found or invalid at ${configPath}`);
    fs.rmSync(mcpDir, { recursive: true });
    throw new Error('下载的 mcp.json 无法解析，请向作者反馈');
  }
  Logger.log('MARKETPLACE', `Parsed mcp.json for '${name}'`, {
    type: rawConfig.type,
    command: rawConfig.command,
  });

  // 替换占位符并把商城显示信息并入条目，显示身份随配置一起落盘
  const config: McpServerConfig = {
    ...substitutePlaceholders(rawConfig, serversDir),
    displayName: entry.name,
    author: entry.author,
    description: entry.description,
    homepage: entry.homepage,
    logoUrl: entry.logo ? cdnUrl(entry.path, entry.logo) : undefined,
    logoFile: entry.logo,
  };

  // 预装后 addServer 时 uv run 直接启动，不会超 60s 连接超时
  if (config.command === 'uv') {
    Logger.log('MARKETPLACE', `Pre-installing dependencies for '${name}'`);
    await syncDeps(mcpDir);
  }

  // 依赖就绪后才写 mcp.json：写入会触发配置监听防抖重载，若先写再 uv sync，
  // 监听可能在依赖未装完时抢先注册并连接失败。这里紧接着 addServer，中间无 await，监听抢不到先。
  saveMcpServer(name, config);
  Logger.log('MARKETPLACE', `Saved config for '${name}' to user mcp.json`);

  // 注册到连接池并连接，不抛异常，连接失败不回滚，用户在 UI 上能看到状态
  // 池里若已有同名条目（如用户手动改 mcp.json 触发的重载），不再 addServer 抛重复错误；
  // 连接失败或需要授权时重连一次，否则不会有人再去连
  const existing = getMcpServer(name);
  if (!existing) {
    await addServer(name, config);
  } else if (existing.status === 'failed' || existing.status === 'needs_auth') {
    await reconnectServer(name);
  }
  Logger.log('MARKETPLACE', `MCP '${name}' installed successfully`);
}

/**
 * 卸载一个 MCP。
 *
 * @param name MCP 名字，等于文件夹名和 mcp.json 里的 key
 */
export async function uninstallMcp(name: string): Promise<void> {
  Logger.log('MARKETPLACE', `Uninstalling MCP '${name}'`);

  await removeServer(name);

  deleteMcpServer(name);

  // 删除代码目录，自研型才有实质内容，远程型只有 logo + mcp.json
  const mcpDir = path.join(getMcpServersDir(), name);
  if (fs.existsSync(mcpDir)) {
    fs.rmSync(mcpDir, { recursive: true });
  }

  Logger.log('MARKETPLACE', `MCP '${name}' uninstalled successfully`);
}
