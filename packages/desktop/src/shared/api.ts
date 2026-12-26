/**
 * @fileoverview 跨进程共享的 IPC 数据类型定义，主进程、预加载脚本、渲染层三方引用同一份类型
 */

import type {
  AgentConfig,
  LauncherSnapshot,
  Session,
  SessionChange,
  SessionMeta,
  SyncSnapshot,
} from '@persona/shared';
import type { MiniScale } from './mini-window';
import type { BrowserTravel, BrowserUiState, BrowserViewport } from './browser';

export type { BrowserTravel, BrowserUiState, BrowserViewport };

export interface SelectFolderOptions {
  title?: string;
  defaultPath?: string;
}

export interface ProxyFetchOptions {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

interface ProxyFetchResponse {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  body: ArrayBuffer;
}

/** 更新流程里出错时错在哪一步，重试做的是同一步 */
export type UpdateStep = 'check' | 'download' | 'install';

/**
 * 出错原因。
 * library 是更新库和网络层给的原文，界面直接显示不翻译。
 * timeout 是等待超过了上限，unsupported 是这份构建没打包所以更新库不工作，这两种由界面按种类取文案。
 */
export type UpdateFailure =
  | { kind: 'library'; message: string }
  | { kind: 'timeout' }
  | { kind: 'unsupported' };

/** 更新流程的状态，主进程一个地方记，每次变化整份推给所有窗口，界面只镜像 */
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'upToDate' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; progress: number }
  | { state: 'downloaded'; version: string }
  | { state: 'restarting'; version: string }
  | { state: 'error'; step: UpdateStep; failure: UpdateFailure };

/** 单条主机连接事实，address 为 null 表示尚未就绪 */
export interface HostConnection {
  hostId: string;
  address: string | null;
  status: 'connecting' | 'connected' | 'disconnected';
}

/** 连接事实快照，current 是当前连接，local 是本机常驻连接 */
export interface ConnectionSnapshot {
  current: HostConnection;
  local: HostConnection;
}

export type SwitchErrorCode =
  | 'unreachable'
  | 'handshake_failed'
  | 'identity_mismatch';

export type SwitchResult = { ok: true } | { ok: false; error: SwitchErrorCode };

/** 设备清单条目，主进程 devices.json 的单条形状 */
export interface DeviceEntry {
  /** 握手返回的真实主机号，本机条目在内置服务器握手后就位 */
  hostId: string;
  /** 本地标签，建档时取握手自称名作初始值，此后归用户所有 */
  name: string | null;
  /** 最近一次成功连接的地址，本机为 null */
  address: string | null;
  /** 最近一次成功连接的时间戳，毫秒 */
  lastConnectedAt: number | null;
  /** 本机内置服务器条目标记，界面据此区分本机行并拒绝删除 */
  local: boolean;
}

/**
 * 暴露给渲染进程的 window.api 接口
 * preload/index.ts 的实现和 renderer/types/window.d.ts 的声明共同引用此接口
 */
export interface WindowAPI {
  selectFolder: (options?: SelectFolderOptions) => Promise<string | null>;
  getConnection: () => Promise<ConnectionSnapshot>;
  getDevices: () => Promise<DeviceEntry[]>;
  /** 条目落位，旧主机只更新地址，新主机用 hostName 作 name 初始值 */
  upsertDevice: (entry: {
    hostId: string;
    hostName: string;
    address: string;
  }) => Promise<void>;
  renameDevice: (hostId: string, name: string) => Promise<void>;
  removeDevice: (hostId: string) => Promise<boolean>;
  switchHost: (target: {
    hostId: string;
    address: string | null;
  }) => Promise<SwitchResult>;
  onConnectionChanged: (
    callback: (snapshot: ConnectionSnapshot) => void
  ) => () => void;
  log: (level: string, ...args: unknown[]) => Promise<void>;
  /** 运行时切换主进程文件日志开关，与 enableLogging 配置联动 */
  setLoggingEnabled: (enabled: boolean) => Promise<void>;
  /** 查询关闭驻留开关，事实由主进程 electron-store 持有 */
  getCloseToTray: () => Promise<boolean>;
  /** 更新关闭驻留开关，主进程同步更新内存缓存 */
  setCloseToTray: (enabled: boolean) => Promise<void>;
  /** 退出应用，小窗的右键菜单用，和托盘菜单里的退出走同一条路 */
  quitApp: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  openPath: (filePath: string) => Promise<string>;
  /** 把上传落定的附件字节种进当前连接设备的附件缓存 */
  attachmentSeed: (hash: string, data: Uint8Array) => Promise<boolean>;
  /** 按哈希经附件缓存打开文件，命中本地直开，未命中下载校验落盘后开 */
  attachmentOpen: (
    hash: string,
    name: string
  ) => Promise<{ ok: boolean; error?: string }>;
  proxyFetch: (
    url: string,
    options: ProxyFetchOptions
  ) => Promise<ProxyFetchResponse>;
  windowControls: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    unmaximize: () => Promise<void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizedChange: (callback: (isMaximized: boolean) => void) => () => void;
    /** 拖窗。按下并越过阈值时报光标的屏幕坐标，之后每次移动报一次，松开收尾，只对小窗生效 */
    dragStart: (screenX: number, screenY: number) => void;
    dragMove: (screenX: number, screenY: number) => void;
    dragEnd: () => void;
    /**
     * 把主窗口唤到前面，小窗右键菜单里的显示主窗口用。主窗口真关了就建，藏进托盘的就唤回
     */
    showMain: () => Promise<void>;
  };
  /** 小窗的开关、状态、悬停显示、小窗置顶与缩放档位，实现在主进程 mini-window */
  miniWindow: {
    /** 切换小窗的开关，返回操作以后开着没 */
    toggle: () => Promise<boolean>;
    /** 隐藏小窗，小窗右键菜单用，已经关着就什么都不做 */
    close: () => Promise<void>;
    /** 查询小窗现在开着没 */
    getState: () => Promise<boolean>;
    /** 开关变了推给所有窗口，返回退订函数 */
    onChanged: (callback: (open: boolean) => void) => () => void;
    /** 报当前缩放档位，小窗开着时主进程顺手改窗口大小 */
    setScale: (scale: MiniScale) => Promise<void>;
    /** 查询悬停显示开着没，事实由主进程 electron-store 持有 */
    getHoverReveal: () => Promise<boolean>;
    /** 改悬停显示，主进程持久化以后推给所有窗口 */
    setHoverReveal: (enabled: boolean) => Promise<void>;
    /** 悬停显示变了推给所有窗口，设置页、托盘菜单和小窗右键菜单改的都算，返回退订函数 */
    onHoverRevealChanged: (callback: (enabled: boolean) => void) => () => void;
    /** 查询小窗置顶着没，事实由主进程 electron-store 持有 */
    getAlwaysOnTop: () => Promise<boolean>;
    /** 改小窗置顶，主进程持久化并作用到小窗上，再推给所有窗口 */
    setAlwaysOnTop: (enabled: boolean) => Promise<void>;
    /** 小窗置顶变了推给所有窗口，返回退订函数 */
    onAlwaysOnTopChanged: (callback: (enabled: boolean) => void) => () => void;
  };
  updater: {
    getVersion: () => Promise<string>;
    /** 查询当前状态，窗口刚挂载时在订阅之后调 */
    getStatus: () => Promise<UpdateStatus>;
    checkForUpdates: () => Promise<void>;
    downloadUpdate: () => Promise<void>;
    installUpdate: () => Promise<void>;
    ignoreUpdate: () => Promise<void>;
    onStatusChange: (callback: (status: UpdateStatus) => void) => () => void;
  };
  /** 本地缓存读写与更新订阅，实现在主进程 cache-ipc */
  cache: {
    getSessions: (agentId: string) => Promise<SessionMeta[]>;
    getSession: (sessionId: string) => Promise<Session | null>;
    getAgents: () => Promise<AgentConfig[]>;
    getUnreadAgents: () => Promise<string[]>;
    getLauncherPrefs: () => Promise<LauncherSnapshot | null>;
    getCursor: () => Promise<number>;
    /** 写入携带数据来源主机身份，主进程据此拒掉错库写入 */
    applySnapshot: (snapshot: SyncSnapshot, hostId: string) => Promise<void>;
    applyChanges: (changes: SessionChange[], hostId: string) => Promise<void>;
    putAgents: (agents: AgentConfig[]) => Promise<void>;
    deleteAgent: (agentId: string) => Promise<void>;
    reset: () => Promise<void>;
    /** 缓存写操作后的更新通知，返回退订函数 */
    onChanged: (callback: () => void) => () => void;
  };
  /** 浏览器页的状态、动作与遮盖通知，实现在主进程 browser-ipc，状态的事实在引擎 */
  browser: {
    /** 查询界面状态，窗口刚挂载时在订阅之后调 */
    getState: () => Promise<BrowserUiState>;
    /** 状态变化推送，返回退订函数 */
    onChanged: (callback: (state: BrowserUiState) => void) => () => void;
    /**
     * 报页面区在窗口内容区里的位置。
     * 浏览器页不在屏幕上，或者被整窗图层与对话框遮住时传 null，原生视图挪回宿主窗口
     */
    setViewport: (viewport: BrowserViewport | null) => void;
    /** 整窗图层或对话框开合时通知。渲染层的图层盖不住原生视图，要由主进程换成截图 */
    setOccluded: (occluded: boolean) => void;
    /** 遮盖期间顶替原生视图的截图，恢复时为 null，返回退订函数 */
    onPlaceholder: (callback: (dataUrl: string | null) => void) => () => void;
    /** 新建用户标签并成为正在看的那个 */
    createTab: () => Promise<void>;
    closeTab: (id: string) => Promise<void>;
    activateTab: (id: string) => Promise<void>;
    /** 地址栏提交，输入不是网址时由主进程拼成搜索 */
    navigate: (input: string) => Promise<void>;
    /** 后退、前进与刷新 */
    travel: (id: string, action: BrowserTravel) => Promise<void>;
  };
}
