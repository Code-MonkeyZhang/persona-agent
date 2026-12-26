/**
 * @fileoverview 浏览器页的界面状态与 IPC 载荷，主进程、预加载脚本与渲染层三方引用同一份形状。
 * 主进程每次变化把状态整份推给渲染层，界面只镜像不计算。
 */

/** 标签的归属。agent 开的归一次运行，运行结束就关。用户开的与运行无关 */
export type BrowserTabOwner = 'user' | 'agent';

export interface BrowserTabInfo {
  /** 界面里的标签编号，取全局的开标签次序，agent 的与用户的混在一起也唯一。模型手里的编号按会话各数各的，不在这里用 */
  id: string;
  owner: BrowserTabOwner;
  /** 空白页时为空串 */
  title: string;
  /** 空白页时为空串 */
  url: string;
  /** 页面给的网站图标地址，没有时为空 */
  faviconUrl: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface BrowserUiState {
  /** 按打开顺序 */
  tabs: BrowserTabInfo[];
  /** 用户正在看的标签 */
  activeTabId: string | null;
  /** 有请求在执行、在排队，或者锁还没解开 */
  agentBusy: boolean;
  /** agent 最近一次新开或操作的标签，运行点落在它上面 */
  agentCurrentTabId: string | null;
  /** 被锁住的标签，没锁时为空 */
  lockedTabId: string | null;
}

/** 页面区在窗口内容区里的位置，渲染层量出来的 CSS 像素 */
export interface BrowserViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 地址栏右侧的三个导航按钮 */
export type BrowserTravel = 'back' | 'forward' | 'reload';

/** 地址栏输入不是网址时拼去的搜索地址 */
export const BROWSER_SEARCH_URL = 'https://www.bing.com/search?q=';

const HTTP_PORT_RE =
  /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[::1\])(:\d+)?([/?#].*)?$/i;
/** 主机名要带点，最后一段以字母开头 */
const HOST_RE = /^[^\s/?#:]+\.[a-z][a-z\d-]*$/i;
/** 输入开头的「主机名或主机名加端口」，后面跟路径或者直接到头 */
const HOST_PART_RE = /^([^\s/?#:]+)(?::\d+)?(?=[/?#]|$)/i;

/**
 * 把地址栏的输入变成要打开的网址，空输入返回 null。
 * - 带协议的原样交给页面
 * - localhost 与 IP 地址补 http，别的看着像主机名的补 https
 * - 其余都当关键词交给搜索
 */
export function toBrowserUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/:]+:\d+(\/|$)/.test(text)) {
    return text;
  }
  if (HTTP_PORT_RE.test(text)) return `http://${text}`;
  const host = text.match(HOST_PART_RE)?.[1] ?? '';
  // 带空格的一律当关键词，哪怕前半截长得像主机名
  if (!/\s/.test(text) && HOST_RE.test(host)) return `https://${text}`;
  return BROWSER_SEARCH_URL + encodeURIComponent(text);
}

/** 判断任意值是不是一份合法的页面区位置，IPC 收到的矩形进引擎前先过这一道 */
export function isBrowserViewport(value: unknown): value is BrowserViewport {
  if (typeof value !== 'object' || value === null) return false;
  const { x, y, width, height } = value as Record<string, unknown>;
  return [x, y, width, height].every(
    (field) => typeof field === 'number' && Number.isFinite(field)
  );
}

/** 判断任意值是不是一个导航动作，IPC 收到的动作进引擎前先过这一道 */
export function isBrowserTravel(value: unknown): value is BrowserTravel {
  return value === 'back' || value === 'forward' || value === 'reload';
}
