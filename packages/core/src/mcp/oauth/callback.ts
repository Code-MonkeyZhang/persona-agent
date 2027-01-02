/**
 * @fileoverview 接收 OAuth 回调的临时本地 HTTP 服务。
 *
 * 监听随机端口，等浏览器带授权码重定向回来，收到后不自行关闭，由调用方 close 或五分钟超时收尾。
 */

import * as http from 'node:http';
import { Logger } from '../../util/logger.js';

const CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;

const SUCCESS_HTML = `<!DOCTYPE html>
<html><body style="font-family:sans-serif;text-align:center;padding-top:80px">
<h2>Authorization successful</h2><p>You can close this tab and return to the app.</p>
</body></html>`;

interface CallbackResult {
  port: number;
  waitForCode: () => Promise<string>;
  close: () => void;
}

/**
 * 在随机端口起一个临时 HTTP 服务接收 OAuth 回调。
 *
 * 调用方的步骤：
 * - 读 `result.port` 拿到实际端口
 * - 把 provider 的重定向地址配成 `http://localhost:{port}/callback`
 * - 调 `result.waitForCode()` 等授权码送达，它自身不会超时，超时由调用方处理
 * - 用完调 `result.close()`
 */
export function startCallbackServer(): Promise<CallbackResult> {
  let resolveCode: ((code: string) => void) | undefined;
  const codePromise = new Promise<string>((resolve) => {
    resolveCode = resolve;
  });

  const server = http.createServer((req, res) => {
    if (!req.url?.startsWith('/callback')) {
      res.writeHead(404).end();
      return;
    }

    const url = new URL(req.url, `http://localhost`);
    const code = url.searchParams.get('code');

    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(SUCCESS_HTML);

    if (code && resolveCode) {
      Logger.log('MCP-OAuth', 'OAuth callback received authorization code');
      resolveCode(code);
      resolveCode = undefined;
    }
  });

  return new Promise((resolve) => {
    server.listen(0, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      Logger.log('MCP-OAuth', `OAuth callback server started on port ${port}`);

      const timeoutId = setTimeout(() => {
        server.close();
      }, CALLBACK_TIMEOUT_MS);

      resolve({
        port,
        waitForCode: () => codePromise,
        close: () => {
          clearTimeout(timeoutId);
          server.close();
        },
      });
    });
  });
}
