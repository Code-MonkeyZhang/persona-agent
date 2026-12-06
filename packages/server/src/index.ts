/**
 * @fileoverview Server startup entry point.
 */

import { Command } from 'commander';
import type { Server } from 'node:http';
import {
  initAllDirsAndFiles,
  pruneMcpLeftovers,
  Logger,
} from './util/index.js';
import { errorMessage } from './util/errors.js';
import { getDb } from './db/index.js';
import { getLogsDir, getConfigPath } from './util/paths.js';
import { loadConfig, setToolNarration } from './config.js';
import {
  backfillDefaultWorkspacePaths,
  migrateLegacyToolNames,
  ensureFirstRunRecord,
} from './agent/index.js';
import { recoverInterruptedCompressions } from './server/services/compress-service.js';
import { APP_NAME, APP_VERSION } from './util/app.js';

const program = new Command();
program
  .name(APP_NAME)
  .version(APP_VERSION)
  .argument('<port>', 'Port to listen on')
  .action(async (portStr: string) => {
    const port = parseInt(portStr, 10);
    if (isNaN(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid port: ${portStr}`);
    }

    initAllDirsAndFiles();
    const config = loadConfig(getConfigPath());
    Logger.initialize(getLogsDir(), config.enableLogging);
    // mcp 目录的手工残留清理在日志就绪后跑，动作留痕
    pruneMcpLeftovers();
    // 工具叙述注入开关装载进运行时，agent 层组装 schema 时免参读取
    setToolNarration(config.enableToolNarration);
    Logger.log('CONFIG', 'Tool narration injection loaded', {
      enabled: config.enableToolNarration,
    });
    // 启动预热建库，正确性由惰性初始化兜底，早于它的写入会自动建库
    getDb();
    backfillDefaultWorkspacePaths();
    migrateLegacyToolNames();
    ensureFirstRunRecord();
    // 崩溃收尾：悬挂的 running 压缩记录改标 interrupted，此时尚无客户端连接
    recoverInterruptedCompressions();

    // 动态 import 让 http-server 模块体的 initSessionManagers() 看到启动序列的全部结果
    const { startServer, httpServer } = await import('./server/index.js');
    await startServer(port);
    setupExitHandlers(httpServer);
  });

program.parse();

/** 退出总预算，停隧道与整池收尾共享，超时无条件退出 */
const SHUTDOWN_BUDGET_MS = 5000;
/** 停隧道一步的分预算，防止隧道卡住吃光总预算 */
const TUNNEL_STOP_BUDGET_MS = 3000;

/**
 * 注册退出信号处理，SIGTERM 与 SIGINT 共用一条收尾链。
 *
 * 顺序是先停隧道，再整池收尾逐个告别子进程，然后停掉定时任务巡检，最后关自己的网页服务。
 * 整体套五秒硬预算，任何一步卡住都按时退出，
 * 漏掉的部分由清账记录留给下次启动兜底。
 */
function setupExitHandlers(httpServer: Server): void {
  let exiting = false;

  const cleanup = (): void => {
    if (exiting) return;
    exiting = true;
    Logger.log('SERVER', 'Server shutting down');

    const deadline = setTimeout(() => {
      Logger.log('SERVER', 'Shutdown budget exhausted, exiting anyway');
      process.exit(0);
    }, SHUTDOWN_BUDGET_MS);
    deadline.unref?.();

    void (async () => {
      try {
        const { stopTunnel } =
          await import('./server/services/tunnel-service.js');
        await Promise.race([
          stopTunnel(),
          new Promise((resolve) => {
            const timer = setTimeout(resolve, TUNNEL_STOP_BUDGET_MS);
            timer.unref?.();
          }),
        ]);
      } catch (error: unknown) {
        Logger.log('SERVER', `Tunnel stop failed: ${errorMessage(error)}`);
      }

      try {
        const { shutdownMcpPool } = await import('./mcp/index.js');
        await shutdownMcpPool();
      } catch (error: unknown) {
        Logger.log('ERROR', `MCP pool shutdown failed: ${errorMessage(error)}`);
      }

      // 只清掉巡检计时器，正在跑的任务回合和用户发起的回合一样交给剩余的退出预算
      try {
        const { stopTaskScheduler } = await import('./task/index.js');
        stopTaskScheduler();
      } catch (error: unknown) {
        Logger.log(
          'SERVER',
          `Task scheduler stop failed: ${errorMessage(error)}`
        );
      }

      httpServer.close();
      Logger.log('SERVER', 'Shutdown complete');
      process.exit(0);
    })();
  };

  process.on('SIGTERM', cleanup);
  process.on('SIGINT', cleanup);
}
