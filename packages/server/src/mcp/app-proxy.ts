/**
 * @fileoverview Agent App 的 HTTP 与 WebSocket 反向代理。
 * 把 /apps/:name/* 转发到 App 在 127.0.0.1 上的本地 HTTP 服务。
 * 去掉 X-Frame-Options 和 CSP，内容才能在 webview 里加载。
 */

import type { Request, Response, NextFunction } from 'express';
import type { Duplex } from 'node:stream';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getAppPort } from './pool.js';
import { Logger } from '../util/logger.js';

/**
 * 把 /apps/:name/* 形式的地址拆成 App 名和目标路径。
 * 保留查询串，没有子路径时目标路径取 /。
 */
function parseAppPath(
  url: string
): { name: string; targetPath: string } | null {
  const match = url.match(/^\/apps\/([^/?]+)(\/[^?]*)?(\?.*)?$/);
  if (!match) return null;
  return {
    name: match[1],
    targetPath: (match[2] || '/') + (match[3] || ''),
  };
}

/** 转发时去掉的响应头，内容才能嵌进 webview */
const STRIPPED_HEADERS = new Set([
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
]);

/**
 * Express 中间件，把 /apps/:name/* 的 HTTP 请求代理到 App 的服务。
 * 必须挂在 express.json() 之前，请求体要保持原始字节。
 */
export function appProxyMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.url.startsWith('/apps/')) return next();

  const parsed = parseAppPath(req.url);
  if (!parsed) return next();

  const port = getAppPort(parsed.name);
  if (!port) {
    Logger.log(
      'APP-PROXY',
      `${req.method} ${req.url} -> app "${parsed.name}" not running`
    );
    res.status(502).json({ error: `App "${parsed.name}" is not running` });
    return;
  }

  Logger.log(
    'APP-PROXY',
    `${req.method} ${req.url} -> 127.0.0.1:${port}${parsed.targetPath}`
  );

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port,
      path: parsed.targetPath,
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${port}` },
    },
    (proxyRes) => {
      const headers: http.OutgoingHttpHeaders = {};
      for (const [key, value] of Object.entries(proxyRes.headers)) {
        if (!STRIPPED_HEADERS.has(key.toLowerCase())) {
          headers[key] = value;
        }
      }
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    Logger.log(
      'APP-PROXY',
      `${req.method} ${req.url} -> proxy error: ${err.message}`
    );
    if (!res.headersSent) {
      res.status(502).json({ error: `Failed to reach app "${parsed.name}"` });
    }
  });

  req.pipe(proxyReq);
}

/**
 * /apps/:name/* 路径的 WebSocket 到 WebSocket 代理。
 * 先用本地 WebSocketServer 接下 webview 的连接，再向 App 的 uvicorn 服务开第二条连接，消息双向转发。
 * 分帧、ping/pong 与压缩都由 ws 库处理，这里不碰原始字节。
 */
const appWss = new WebSocketServer({ noServer: true });

export function handleAppWsUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer
): void {
  const parsed = parseAppPath(req.url || '');
  if (!parsed) {
    socket.destroy();
    return;
  }

  const port = getAppPort(parsed.name);
  if (!port) {
    Logger.log(
      'APP-PROXY',
      `WS ${req.url} -> app "${parsed.name}" not running`
    );
    socket.destroy();
    return;
  }

  Logger.log(
    'APP-PROXY',
    `WS ${req.url} -> 127.0.0.1:${port}${parsed.targetPath}`
  );

  const logUrl = req.url || '';

  appWss.handleUpgrade(req, socket, head, (clientWs) => {
    const targetUrl = `ws://127.0.0.1:${port}${parsed.targetPath}`;
    const targetWs = new WebSocket(targetUrl);

    targetWs.on('open', () => {
      Logger.log('APP-PROXY', `WS ${logUrl} -> uvicorn connected`);
    });

    // uvicorn -> webview
    targetWs.on('message', (data, isBinary) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(data, { binary: isBinary });
      }
    });

    // webview -> uvicorn
    clientWs.on('message', (data, isBinary) => {
      if (targetWs.readyState === WebSocket.OPEN) {
        targetWs.send(data, { binary: isBinary });
      }
    });

    targetWs.on('close', () => clientWs.close());
    clientWs.on('close', () => {
      if (targetWs.readyState === WebSocket.OPEN) targetWs.close();
    });

    targetWs.on('error', (err) => {
      Logger.log('APP-PROXY', `WS ${logUrl} -> target error: ${err.message}`);
      clientWs.close();
    });

    clientWs.on('error', () => {
      if (targetWs.readyState === WebSocket.OPEN) targetWs.close();
    });

    targetWs.on('unexpected-response', (_req, res) => {
      Logger.log(
        'APP-PROXY',
        `WS ${logUrl} -> uvicorn returned HTTP ${res.statusCode}`
      );
      clientWs.close();
    });
  });
}
