/**
 * @fileoverview Electron 主进程入口文件，负责应用生命周期管理、单实例锁、窗口创建、托盘驻留和 IPC 通信
 */

import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  WebContentsView,
} from 'electron';
import { join } from 'path';
import { homedir } from 'os';
import { electronApp, optimizer, is } from '@electron-toolkit/utils';
import log from 'electron-log';
import { xdgData } from 'xdg-basedir';
import * as fs from 'fs';
import { initStore } from './store';
import { shouldHideOnClose } from './close-behavior';
import { isHttpUrl } from './external-url';
import { TrayController } from './tray';
import { MiniWindowController } from './mini-window';
import { MAIN_WINDOW, MainWindowState } from './main-window-state';
import { registerCacheIpc } from './cache/cache-ipc';
import { ImageCache } from './image/image-cache';
import { attachmentsDirFor } from './cache/cache-layout';
import {
  registerImageSchemePrivileges,
  registerImageProtocol,
} from './image/image-protocol';
import { HostManager } from './host/host-manager';
import { LocalHostProvider } from './host/local-host-provider';
import { BrowserEngine } from './browser/engine';
import { EngineConnection } from './browser/engine-connection';
import { registerBrowserIpc } from './browser/browser-ipc';
import { IPC } from '@shared/channels';
import type { ProxyFetchOptions, SelectFolderOptions } from '@shared/api';
import {
  isMiniScale,
  MINI_WINDOW_KIND,
  MINI_WINDOW_PARAM,
} from '@shared/mini-window';
import pkg from 'electron-updater';
import { UpdateManager } from './updater';

/**
 * electron-updater 是 CommonJS 包，autoUpdater 挂在 exports 的 getter 上。
 * 主进程是 ESM，具名导入要靠 Node 静态分析认出这个名字，认不出时应用在加载阶段就抛错，
 * 所以从默认导出上解构。
 */
const { autoUpdater } = pkg;

const isMac = process.platform === 'darwin';

/**
 * 把外部地址交给系统默认程序，只放行 http 与 https
 * file 与自定义协议的地址能直接拉起本机程序，来路不可信，一律拒绝
 * 地址不合规或打开失败都只记日志，不向调用方抛错
 */
function openExternal(url: string): Promise<void> {
  if (!isHttpUrl(url)) {
    log.warn(`[openExternal] blocked url outside http and https: ${url}`);
    return Promise.resolve();
  }
  log.info(`[openExternal] ${url}`);
  return shell.openExternal(url).catch((error: unknown) => {
    log.error(`[openExternal] failed to open ${url}`, error);
  });
}

/**
 * 新窗口请求一律不建窗，地址改交系统浏览器
 * 主窗口、小窗与小手机里的 webview 共用这一条规则
 */
function handleWindowOpen(
  details: Electron.HandlerDetails
): Electron.WindowOpenHandlerResponse {
  void openExternal(details.url);
  return { action: 'deny' };
}

// 单实例锁：锁不到说明已有实例在跑，本实例直接退出不初始化任何资源
if (!app.requestSingleInstanceLock()) {
  log.info('[tray] duplicate launch detected, quitting this instance');
  app.quit();
} else {
  bootstrapApp();
}

/**
 * 应用主入口，单实例锁通过后才执行
 * 日志、图片协议、服务端编排与窗口托盘的全部初始化都在这里完成
 */
function bootstrapApp(): void {
  // 日志配置。dev 与正式版统一写入用户数据目录 logs/desktop.log，与 server
  // 的 agent-server.log 同目录，写到体积上限由 electron-log 自动滚动，路径规则与 server 侧 util/paths.ts 一致
  if (!xdgData) {
    throw new Error('Unable to determine XDG data directory');
  }
  const DATA_DIR = join(xdgData, 'persona-agent');
  const LOGS_DIR = join(DATA_DIR, 'logs');
  const LOG_FILE = join(LOGS_DIR, 'desktop.log');
  /** 单个日志文件的体积上限，与服务端的 agent-server.log 一致 */
  const LOG_MAX_BYTES = 5 * 1024 * 1024;

  const localProvider = new LocalHostProvider();

  /** 向所有还活着的窗口推一条消息，镜像变更、连接变更、更新状态、小窗的开关和两项设置都走这里 */
  function broadcastToAll(channel: string, ...args: unknown[]): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, ...args);
      }
    }
  }

  /** 连接事实的唯一来源，渲染层与镜像层只认它给出的连接 */
  const hostManager = new HostManager(localProvider, DATA_DIR, () =>
    broadcastToAll(IPC.CACHE_CHANGED)
  );

  // 连接变更广播给全部窗口，渲染层据此换地址重连重追平
  hostManager.subscribe((snapshot) => {
    broadcastToAll(IPC.CONNECTION_CHANGED, snapshot);
  });

  /**
   * 从 server 的 config.yaml 读取日志开关
   * 文件由 server 侧 yaml.stringify 写出，行格式固定，按行匹配即可
   * 读不到开关时按开处理，与服务端 config.ts 的默认值一致
   */
  function readEnableLogging(): boolean {
    try {
      const content = fs.readFileSync(
        join(DATA_DIR, 'config', 'config.yaml'),
        'utf-8'
      );
      return !/^enableLogging:\s*false\s*$/m.test(content);
    } catch {
      return true;
    }
  }

  /**
   * 切换文件日志开关，开启时确保日志目录存在
   * @param enabled - 是否写入日志文件
   */
  function setFileLogging(enabled: boolean): void {
    if (enabled) {
      fs.mkdirSync(LOGS_DIR, { recursive: true });
    }
    log.transports.file.level = enabled ? 'info' : false;
  }

  log.transports.file.resolvePath = () => LOG_FILE;
  log.transports.file.maxSize = LOG_MAX_BYTES;
  setFileLogging(readEnableLogging());
  if (is.dev) {
    log.transports.console.level = false;
  }

  log.info(`[log] desktop.log at ${LOG_FILE}`);
  log.info('App starting...');

  // 图片协议的特权声明必须发生在 app ready 之前，放 whenReady 里会静默失效
  registerImageSchemePrivileges();

  /** 各设备的附件缓存实例表，键为 hostId */
  const imageCaches = new Map<string, ImageCache>();

  /** 取指定设备的附件缓存实例，分区目录随实例按需创建 */
  function imageCacheFor(hostId: string): ImageCache {
    let cache = imageCaches.get(hostId);
    if (!cache) {
      cache = new ImageCache(attachmentsDirFor(DATA_DIR, hostId), (message) =>
        log.info(message)
      );
      imageCaches.set(hostId, cache);
    }
    return cache;
  }

  /** 取当前连接设备的附件缓存实例，本机身份未就位时返回 null */
  function imageCacheForCurrentHost(): ImageCache | null {
    const hostId = hostManager.getSnapshot().current.hostId;
    return hostId ? imageCacheFor(hostId) : null;
  }

  /** 主窗口的引用，建窗时赋值，真关闭时置回 null。窗口控制、唤回与小窗的初始位置都认它，不按创建顺序猜 */
  let mainWindow: BrowserWindow | null = null;

  /** 浏览器引擎到本机服务端的连接，应用就绪后建，退出时关 */
  let browserConnection: EngineConnection | null = null;

  /**
   * 浏览器引擎，应用就绪后建，它的浏览器分区要等那时才取得到。
   * 窗口与蒙层视图只在 main/index.ts 里建，所以经三个回调拿宿主窗口、主窗口与蒙层视图。
   * 主窗口在引擎之后才建，引擎每次要用时再问。
   */
  let browserEngine: BrowserEngine | null = null;

  /** 小窗的开关、悬停显示或者小窗置顶变了都走同一条路，推给所有窗口，托盘菜单的字跟着换 */
  const announceMiniChange = (channel: string, value: boolean): void => {
    broadcastToAll(channel, value);
    trayController.refreshMenu();
  };

  /**
   * 小窗控制器：开关、位置记忆、悬停显示和小窗置顶在 electron-store，主窗口位置与建窗经依赖注入
   */
  const miniWindowController = new MiniWindowController({
    store: initStore(),
    getMainWindowBounds: () => mainWindow?.getBounds() ?? null,
    createMiniWindow,
    onChange: (open) => announceMiniChange(IPC.WINDOW_MINI_CHANGED, open),
    onHoverRevealChange: (enabled) =>
      announceMiniChange(IPC.WINDOW_MINI_HOVER_REVEAL_CHANGED, enabled),
    onAlwaysOnTopChange: (enabled) =>
      announceMiniChange(IPC.WINDOW_MINI_ALWAYS_ON_TOP_CHANGED, enabled),
  });

  /** 主窗口的状态：位置、大小、最大化和缩放倍数记在 electron-store，建窗前读，失焦和关闭时写 */
  const mainWindowState = new MainWindowState(initStore());

  /** 托盘控制器：closeToTray 设置由 electron-store 持有，窗口获取与创建经依赖注入，菜单里小窗的开关、悬停显示和小窗置顶走小窗控制器 */
  const trayController = new TrayController({
    store: initStore(),
    getMainWindow: () => mainWindow,
    createMainWindow: () => createWindow(),
    miniWindow: miniWindowController,
  });

  /** 更新流程的唯一状态源，状态一变推给所有窗口，安装前后经 provider 与 HostManager 停起本机服务 */
  const updateManager = new UpdateManager({
    updater: autoUpdater,
    broadcast: (status) => broadcastToAll(IPC.UPDATER_STATUS_CHANGED, status),
    stopLocalServer: () => localProvider.stop(),
    restartLocalServer: () => hostManager.restartLocal(),
    store: initStore(),
  });

  /** 再次启动应用时唤回驻留窗口。启动未完成或者主窗口已真关闭时 mainWindow 还是空，忽略即可 */
  app.on('second-instance', () => {
    if (mainWindow) trayController.showMainWindow();
  });

  app.whenReady().then(async () => {
    // 附件缓存命中读当前连接设备目录，未命中经当前连接地址下载校验落盘
    registerImageProtocol(imageCacheForCurrentHost, () =>
      hostManager.getAddress()
    );

    // IPC：把上传落定的附件字节种进当前连接设备的附件缓存
    ipcMain.handle(
      IPC.ATTACHMENT_SEED,
      (_event, hash: string, data: Uint8Array) =>
        imageCacheForCurrentHost()?.seed(hash, data) ?? false
    );

    // IPC：按哈希经附件缓存打开文件，命中本地直开，未命中下载校验落盘后开
    ipcMain.handle(
      IPC.ATTACHMENT_OPEN,
      async (
        _event,
        hash: string,
        name: string
      ): Promise<{ ok: boolean; error?: string }> => {
        const cache = imageCacheForCurrentHost();
        if (!cache) {
          log.warn(
            `[attachment] open rejected, identity unknown, name=${name}`
          );
          return { ok: false, error: 'identity_unknown' };
        }
        const source = `${hostManager.getAddress() ?? ''}/api/attachments/${hash}`;
        const cached = await cache.resolve(hash, source);
        if (!cached) {
          log.warn(`[attachment] open failed, name=${name} hash=${hash}`);
          return { ok: false, error: 'resolve_failed' };
        }
        const dot = name.lastIndexOf('.');
        const ext = dot >= 0 ? name.slice(dot) : '';
        const openDir = join(app.getPath('temp'), 'persona-attachments');
        fs.mkdirSync(openDir, { recursive: true });
        const filePath = join(openDir, `${hash}${ext}`);
        fs.writeFileSync(filePath, cached.data);
        const error = await shell.openPath(filePath);
        if (error) {
          log.error(`[attachment] shell open failed, name=${name}: ${error}`);
          return { ok: false, error };
        }
        log.info(`[attachment] opened ${name} via attachment cache`);
        return { ok: true };
      }
    );

    process.on('SIGINT', () => {
      localProvider.kill();
      app.quit();
    });

    process.on('SIGTERM', () => {
      localProvider.kill();
      app.quit();
    });

    electronApp.setAppUserModelId('com.persona.desktop');

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window);
    });

    // IPC：查询连接事实，current 是当前连接，local 是本机常驻连接
    ipcMain.handle(IPC.GET_CONNECTION, () => {
      return hostManager.getSnapshot();
    });

    // IPC：查询设备清单，主进程 devices.json 的只读镜像
    ipcMain.handle(IPC.GET_DEVICES, () => {
      return hostManager.getDevices();
    });

    // IPC：条目落位，新建连接识别完成后调用
    ipcMain.handle(
      IPC.DEVICE_UPSERT,
      (
        _event,
        entry: { hostId: string; hostName: string; address: string }
      ) => {
        hostManager.upsertDevice(entry.hostId, entry.hostName, entry.address);
      }
    );

    // IPC：设备改名，只动本机显示
    ipcMain.handle(
      IPC.DEVICE_RENAME,
      (_event, hostId: string, name: string) => {
        hostManager.renameDevice(hostId, name);
      }
    );

    // IPC：删除设备条目并释放该设备目录，镜像库与附件分区随目录一并消失
    ipcMain.handle(IPC.DEVICE_REMOVE, (_event, hostId: string) => {
      imageCaches.delete(hostId);
      return hostManager.removeDevice(hostId);
    });

    // IPC：发起主机切换，主进程内串行原子执行
    ipcMain.handle(
      IPC.SWITCH_HOST,
      (_event, target: { hostId: string; address: string | null }) => {
        return hostManager.switchHost(target.hostId, target.address);
      }
    );

    // IPC：打开文件夹选择对话框
    ipcMain.handle(
      IPC.SELECT_FOLDER,
      async (_event, options?: SelectFolderOptions) => {
        log.info('IPC: select-folder received', options);
        const result = await dialog.showOpenDialog({
          title: options?.title || '选择文件夹',
          defaultPath: options?.defaultPath,
          properties: ['openDirectory', 'createDirectory'],
        });

        if (result.canceled || result.filePaths.length === 0) {
          return null;
        }

        return result.filePaths[0];
      }
    );

    /** 发请求的窗口，窗口已销毁或者来源不明时为 null */
    function senderWindow(
      event: Electron.IpcMainInvokeEvent
    ): BrowserWindow | null {
      const win = BrowserWindow.fromWebContents(event.sender);
      return win && !win.isDestroyed() ? win : null;
    }

    /** IPC 传进来的布尔值，类型不对时记一条 warn 返回 null，主进程不因一条坏消息改动设置 */
    function booleanArg(what: string, value: unknown): boolean | null {
      if (typeof value !== 'boolean') {
        log.warn(
          `[mini-window] rejected ${what} of wrong type ${typeof value}`
        );
        return null;
      }
      return value;
    }

    // IPC：窗口控制操作，操作的是发请求的那个窗口。焦点落在小窗上时，主窗口自己的按钮仍然操作主窗口
    ipcMain.handle(IPC.WINDOW_MINIMIZE, (event) =>
      senderWindow(event)?.minimize()
    );
    ipcMain.handle(IPC.WINDOW_MAXIMIZE, (event) =>
      senderWindow(event)?.maximize()
    );
    ipcMain.handle(IPC.WINDOW_UNMAXIMIZE, (event) =>
      senderWindow(event)?.unmaximize()
    );
    ipcMain.handle(IPC.WINDOW_CLOSE, (event) => senderWindow(event)?.close());
    ipcMain.handle(
      IPC.WINDOW_IS_MAXIMIZED,
      (event) => senderWindow(event)?.isMaximized() ?? false
    );

    // IPC：小窗右键菜单里的显示主窗口，和托盘菜单的那一项是同一个方法
    ipcMain.handle(IPC.WINDOW_SHOW_MAIN, () => trayController.showMainWindow());

    // IPC：小窗的开关、状态与缩放档位，位置和建窗都在 MiniWindowController 里。close 是小窗右键菜单里隐藏小窗用的，只关不开
    ipcMain.handle(IPC.WINDOW_MINI_TOGGLE, () => miniWindowController.toggle());
    ipcMain.handle(IPC.WINDOW_MINI_CLOSE, () => miniWindowController.close());
    ipcMain.handle(IPC.WINDOW_MINI_STATE, () => miniWindowController.isOpen());
    ipcMain.handle(IPC.WINDOW_MINI_SCALE, (_event, scale: unknown) => {
      if (!isMiniScale(scale)) {
        log.warn(`[mini-window] rejected unknown scale ${String(scale)}`);
        return;
      }
      miniWindowController.setScale(scale);
    });

    // IPC：悬停显示和小窗置顶的读写，事实由主进程 electron-store 持有，设置页、托盘菜单和小窗右键菜单都经 MiniWindowController 改
    ipcMain.handle(IPC.WINDOW_MINI_HOVER_REVEAL_STATE, () =>
      miniWindowController.getHoverReveal()
    );
    ipcMain.handle(IPC.WINDOW_MINI_ALWAYS_ON_TOP_STATE, () =>
      miniWindowController.getAlwaysOnTop()
    );
    ipcMain.handle(IPC.WINDOW_MINI_HOVER_REVEAL, (_event, enabled: unknown) => {
      const value = booleanArg('hover reveal', enabled);
      if (value !== null) miniWindowController.setHoverReveal(value);
    });
    ipcMain.handle(
      IPC.WINDOW_MINI_ALWAYS_ON_TOP,
      (_event, enabled: unknown) => {
        const value = booleanArg('always on top', enabled);
        if (value !== null) miniWindowController.setAlwaysOnTop(value);
      }
    );

    // IPC：拖小窗。移动事件每秒上百次，走单向的 send 不走 invoke，来源不是小窗的由控制器拒掉
    ipcMain.on(
      IPC.WINDOW_DRAG_START,
      (event, screenX: number, screenY: number) =>
        miniWindowController.dragStart(event.sender, { x: screenX, y: screenY })
    );
    ipcMain.on(
      IPC.WINDOW_DRAG_MOVE,
      (event, screenX: number, screenY: number) =>
        miniWindowController.dragMove(event.sender, { x: screenX, y: screenY })
    );
    ipcMain.on(IPC.WINDOW_DRAG_END, (event) =>
      miniWindowController.dragEnd(event.sender)
    );

    // IPC：将渲染进程日志转发到主进程日志
    ipcMain.handle(IPC.LOG, (_event, level: string, ...args: unknown[]) => {
      const logFn = log[level as keyof typeof log];
      if (typeof logFn === 'function') {
        logFn('[Renderer]', ...args);
      }
    });

    // IPC：运行时切换文件日志开关，与设置页的 enableLogging 联动
    ipcMain.handle(IPC.SET_LOGGING_ENABLED, (_event, enabled: boolean) => {
      setFileLogging(enabled);
    });

    // IPC：关闭驻留开关读写，事实由主进程 electron-store 持有，渲染层只经此通道
    ipcMain.handle(IPC.GET_CLOSE_TO_TRAY, () =>
      trayController.getCloseToTray()
    );
    ipcMain.handle(IPC.SET_CLOSE_TO_TRAY, (_event, enabled: boolean) => {
      trayController.setCloseToTray(enabled);
    });

    // IPC：小窗右键菜单里的退出，和托盘菜单的退出走同一条路
    ipcMain.handle(IPC.APP_QUIT, () => trayController.quit());

    // IPC：代理 HTTP 请求，绕过渲染进程的 CORS 限制
    // 主进程运行在 Node.js 环境，可以直接用全局 fetch
    ipcMain.handle(
      IPC.PROXY_FETCH,
      async (_event, url: string, options: ProxyFetchOptions) => {
        log.info(`[proxyFetch] ${options.method} ${url}`);
        try {
          const response = await fetch(url, {
            method: options.method,
            headers: options.headers,
            body: options.body,
          });
          const headers: Record<string, string> = {};
          response.headers.forEach((value, key) => {
            headers[key] = value;
          });
          const body = await response.arrayBuffer();
          log.info(
            `[proxyFetch] Response: status=${response.status}, bodySize=${body.byteLength}`
          );
          return { ok: response.ok, status: response.status, headers, body };
        } catch (err) {
          log.error(`[proxyFetch] Network error for ${url}:`, err);
          throw err;
        }
      }
    );

    ipcMain.handle(IPC.OPEN_EXTERNAL, (_event, url: string) =>
      openExternal(url)
    );

    ipcMain.handle(IPC.OPEN_PATH, async (_event, filePath: string) => {
      const resolved = filePath.replace(/^~/, homedir());
      log.info('[openPath] input:', filePath, 'resolved:', resolved);
      const result = await shell.openPath(resolved);
      if (result) {
        log.error('[openPath] failed:', result);
      }
      return result;
    });

    // 浏览器引擎经自己的连接挂到本机服务端，能力流量不过渲染层。引擎要等应用就绪才能建，
    // 订阅要早于本机连接的建立，第一次拿到本机地址就开始连，之后服务端重启换端口也跟着重连
    const engine = new BrowserEngine({
      createHostWindow: createBrowserHostWindow,
      getMainWindow: () => mainWindow,
      createOverlayView: createBrowserOverlayView,
    });
    browserEngine = engine;
    const engineConnection = new EngineConnection(engine);
    browserConnection = engineConnection;
    hostManager.subscribe((snapshot) => {
      if (snapshot.local.address) {
        engineConnection.connect(snapshot.local.address);
      }
    });

    // 启动编排：先建立本机连接，存储布局收敛与镜像库开合都在 HostManager 内完成
    await hostManager.ensureLocal();

    // 缓存与浏览器两套 IPC 注册一次不随切换与建窗重建，浏览器那套的状态只推给主窗口
    registerCacheIpc(() => hostManager.getCacheDb());
    registerBrowserIpc(engine, () => mainWindow);

    // 更新模块先于窗口就位，渲染层一挂载就要查询状态
    updateManager.start();
    createWindow();

    trayController.setupTray();

    // 上次小窗开着就照着开。主窗口这时已经建好，没存过位置时小窗挨着它摆
    miniWindowController.restoreAtLaunch();

    // macOS 设计惯例：点 Dock 图标在无窗口时重开窗口；closeToTray 驻留时窗口隐藏但存在，走唤回
    // 主窗口真关闭时小窗已连带关闭，不会出现只剩小窗的情况，所以直接问托盘控制器要主窗口
    app.on('activate', function () {
      trayController.showMainWindow();
    });
  });

  // macOS 设计惯例：关闭app所有窗口后，应用仍在 Dock 栏存活，用户点击 Dock 图标可以重新打开窗口。对于其他平台关闭是退出应用。
  // closeToTray 开启时关闭被拦截成隐藏，本事件不会触发；开关关闭或非 mac 与 win 平台时维持原语义。
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    // 置退出标志后所有 close 事件放行真关闭，托盘退出、快捷键退出与自动更新安装都经此覆盖
    trayController.markQuitting();
    hostManager.closeCache();
    // 先让浏览器引擎收掉名下标签与连接，再停服务端
    browserConnection?.close();
    localProvider.kill();
  });

  /**
   * 创建浏览器标签的宿主窗口，和 createWindow 并列，窗口创建只在这一个文件里
   * - 从不出现在屏幕上，agent 标签平时就住在这里，用户打开浏览器页时才把视图接进主窗口
   * - useContentSize 让这里的宽高就是内容区，agent 标签铺满它，没人观看时视口固定 1280 乘 800
   * - 不可聚焦也不进任务栏，标签里的页面抢不到用户的键盘焦点
   * - 最后一个标签关掉时由引擎销毁，不压住 window-all-closed
   */
  function createBrowserHostWindow(): BrowserWindow {
    return new BrowserWindow({
      show: false,
      skipTaskbar: true,
      focusable: false,
      width: 1280,
      height: 800,
      useContentSize: true,
    });
  }

  /** 蒙层页。整页透明，只留 5% 的深色与禁用光标，鼠标与滚动落在它身上到不了页面 */
  const BROWSER_OVERLAY_URL = `data:text/html;charset=utf-8,${encodeURIComponent(
    '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:transparent}body{background:rgba(28,37,48,0.05);cursor:not-allowed}</style></head><body></body></html>'
  )}`;

  /**
   * 创建盖在被锁标签上的蒙层视图，和 createBrowserHostWindow 并列，视图创建只在这一个文件里。
   * - 背景透明，底下被锁的页面照常可见、照常变化
   * - 页面是一段内联的 data 地址，不联网，也不挂 preload 不接 Node
   * - 引擎第一次要盖时才建，建过就一直留着
   */
  function createBrowserOverlayView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    view.setBackgroundColor('#00000000');
    void view.webContents.loadURL(BROWSER_OVERLAY_URL).catch((error: Error) => {
      log.error(`[browser] overlay page failed to load`, error);
    });
    return view;
  }

  /**
   * 创建主应用窗口
   * - 初始化 BrowserWindow、加载渲染进程内容、配置 WebPreferences
   * - 位置、大小、是否最大化和缩放倍数照 MainWindowState 存下来的来，没存过或者存的不能用就是默认值
   * - 上次是最大化时等首帧画完先最大化再显示，免得先闪一下普通大小
   */
  function createWindow(): BrowserWindow {
    const state = mainWindowState.load();
    const win = new BrowserWindow({
      x: state.x,
      y: state.y,
      width: state.width,
      height: state.height,
      minWidth: MAIN_WINDOW.minWidth,
      minHeight: MAIN_WINDOW.minHeight,
      show: false,
      autoHideMenuBar: true,
      ...(isMac
        ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 8, y: 12 } }
        : { frame: false }),
      webPreferences: {
        preload: join(__dirname, '../preload/index.cjs'),
        sandbox: false,
        nodeIntegration: false,
        contextIsolation: true,
        webviewTag: true,
        zoomFactor: state.zoomFactor,
      },
    });
    mainWindow = win;

    // 失焦存一次窗口状态，和 VS Code 一样，系统没正常关机也不丢上次的位子
    win.on('blur', () => mainWindowState.save(win, 'blur'));

    win.on('maximize', () => {
      win.webContents.send(IPC.WINDOW_MAXIMIZED_CHANGED, true);
    });

    win.on('unmaximize', () => {
      win.webContents.send(IPC.WINDOW_MAXIMIZED_CHANGED, false);
    });

    win.on('ready-to-show', () => {
      if (state.maximized) win.maximize();
      win.show();
    });

    // 真关闭后引用置空并连带关掉小窗。小窗跟着没了不算用户关的，开关不记。关闭驻留关着的时候用户关掉主窗口，小窗跟着关，window-all-closed 才能在 Windows 和 Linux 上触发退出
    win.on('closed', () => {
      mainWindow = null;
      miniWindowController.dispose();
      // 浏览器的页面视图挂在主窗口上，窗口没了先让它们回宿主窗口
      browserEngine?.mainWindowClosed();
      // 非 mac 上主窗口真关闭之后就是退出。浏览器的宿主窗口要一起收掉，它活着 window-all-closed 发不出来。
      // 这一步不走连接那条路，连接不在场时它不会叫引擎收尾
      if (process.platform !== 'darwin') {
        browserEngine?.dispose();
        browserConnection?.close();
      }
    });

    // 先把窗口状态存下来，真关闭、退出和转入驻留都经过这里
    // 关闭驻留：决策通过后拦截关闭转为隐藏，退出流程、安装更新、开关关闭、linux 与 mac 全屏放行原语义
    win.on('close', (event) => {
      mainWindowState.save(win, 'close');
      const hide = shouldHideOnClose({
        platform: process.platform,
        // 安装更新时放行，mac 上库先关窗口再发 before-quit，托盘的退出标志这时还没置上
        quitting:
          trayController.isQuitting() ||
          updateManager.getStatus().state === 'restarting',
        closeToTrayEnabled: trayController.getCloseToTray(),
        isFullScreen: win.isFullScreen(),
      });
      if (!hide) return;
      event.preventDefault();
      trayController.hideToTray(win);
    });

    if (process.platform === 'win32') {
      // 隐藏副作用兜底：Alt-Tab 等旁路恢复不经过托盘点击，透明度与任务栏条目在此复原
      const restoreAppearance = (): void => {
        win.setOpacity(1);
        win.setSkipTaskbar(false);
      };
      win.on('show', restoreAppearance);
      win.on('restore', restoreAppearance);
    }

    win.webContents.setWindowOpenHandler(handleWindowOpen);

    /**
     * 小手机的 webview 开了 allowpopups，页面里的新窗口请求才会送到主进程
     * guest 的 webContents 要等挂载后才拿得到，挂上同一条规则后 App 页面里的外链交给系统浏览器，不另建窗口
     */
    win.webContents.on('did-attach-webview', (_event, guest) =>
      guest.setWindowOpenHandler(handleWindowOpen)
    );

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      win.loadURL(process.env['ELECTRON_RENDERER_URL']);
    } else {
      win.loadFile(join(__dirname, '../renderer/index.html'));
    }

    return win;
  }

  /**
   * 创建小窗，和 createWindow 并列，窗口创建只在这一个文件里
   * - 透明和无边框是建窗参数，运行期改不了，所以一开始就带上
   * - 透明加可缩放在部分 Windows 10 上有冲突，小窗本来就不可缩放，顺手避开
   * - 置顶是设置，默认不置顶和普通窗口一样参与叠放，MiniWindowController 在建窗以后按记下来的值设。跨工作区可见
   * - 地址里带窗口身份的参数，渲染层据此分流到小窗自己的根组件
   * @param bounds - 位置和大小，由 MiniWindowController 算好传进来
   */
  function createMiniWindow(bounds: Electron.Rectangle): BrowserWindow {
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.cjs'),
        sandbox: false,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });

    // 等首帧画完再显示，透明窗口先显示会闪一下白底
    win.on('ready-to-show', () => {
      win.show();
    });

    // 回复里的链接用系统浏览器打开，不在小窗里导航走
    win.webContents.setWindowOpenHandler(handleWindowOpen);

    // 和主窗口同一个 bundle，地址多一个窗口身份的参数
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      win.loadURL(
        `${process.env['ELECTRON_RENDERER_URL']}?${MINI_WINDOW_PARAM}=${MINI_WINDOW_KIND}`
      );
    } else {
      win.loadFile(join(__dirname, '../renderer/index.html'), {
        query: { [MINI_WINDOW_PARAM]: MINI_WINDOW_KIND },
      });
    }

    return win;
  }
}
