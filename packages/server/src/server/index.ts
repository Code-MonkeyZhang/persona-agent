/**
 * @fileoverview Server entry point for Agent Server.
 */

import { httpServer, sessionManagers } from './http-server.js';
import { startTaskScheduler } from '../task/index.js';

/**
 * Start the HTTP server and wait for it to be ready.
 * 定时任务调度器在 listen 回调里启动，测试单独 import http-server 时不会起计时器。
 * @param port - Port to listen on
 */
export function startServer(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, () => {
      console.log(`Agent Server running at http://localhost:${port}`);
      console.log(`Health check: http://localhost:${port}/health`);
      console.log(`Status: http://localhost:${port}/api/status`);
      startTaskScheduler(sessionManagers);
      resolve();
    });
  });
}

export { httpServer };
