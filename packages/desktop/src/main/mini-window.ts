/**
 * @fileoverview 小窗控制器，管开关、位置记忆、缩放档位、悬停显示、小窗置顶、拖动与状态变更通知
 */

import { screen } from 'electron';
import type { BrowserWindow, Point, Rectangle, WebContents } from 'electron';
import type Store from 'electron-store';
import log from 'electron-log';
import type { MiniScale } from '@shared/mini-window';
import {
  clampToWorkArea,
  initialMiniBounds,
  isOnAnyWorkArea,
  miniWindowSize,
  rescaleKeepingBottomCenter,
} from './mini-window-layout';

/** 位置记在 store 里的键，只存 x 和 y */
const BOUNDS_KEY = 'miniWindowBounds';

const HOVER_REVEAL_KEY = 'miniHoverReveal';

const ALWAYS_ON_TOP_KEY = 'miniAlwaysOnTop';

const OPEN_KEY = 'miniOpen';

/** 置顶用的层级。floating 浮在普通窗口上面，压不过菜单栏和 Dock */
const ALWAYS_ON_TOP_LEVEL = 'floating';

/** 拖动过程中 moved 连续触发，停这么多毫秒没再动才写盘 */
const SAVE_DEBOUNCE_MS = 300;

/** 拖动的起点，按下时的光标位置和窗口位置 */
interface DragOrigin {
  cursor: Point;
  bounds: Rectangle;
}

interface MiniWindowControllerDeps {
  /** 持久化实例，存上一次的位置、开关和两项设置 */
  store: Store;
  /** 主窗口的位置，首次打开时小窗摆在它旁边，没有主窗口时返回 null */
  getMainWindowBounds: () => Rectangle | null;
  /** 创建窗口，建窗细节留在入口 */
  createMiniWindow: (bounds: Rectangle) => BrowserWindow;
  /** 开着还是关着变了以后通知外面，由入口负责广播给所有窗口 */
  onChange: (open: boolean) => void;
  /** 悬停显示变了以后通知外面，由入口负责广播给所有窗口 */
  onHoverRevealChange: (enabled: boolean) => void;
  /** 小窗置顶变了以后通知外面，由入口负责广播给所有窗口 */
  onAlwaysOnTopChange: (enabled: boolean) => void;
}

/** 从 store 读上一次的位置，没存过或者存的不是两个数就当没有 */
function readStoredPosition(store: Store): Point | null {
  const value = store.get(BOUNDS_KEY);
  if (typeof value !== 'object' || value === null) return null;
  const { x, y } = value as Record<string, unknown>;
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : null;
}

/** 位置的日志写法，和主进程其它日志一样用等号 */
function describeBounds(bounds: Rectangle): string {
  return `x=${bounds.x} y=${bounds.y} w=${bounds.width} h=${bounds.height}`;
}

/**
 * 小窗控制器
 * - 位置只存 x 和 y，宽高由档位算出来。档位只记在内存里不持久化，渲染层启动时会推过来
 * - 每次写窗口都带上档位算出来的宽高，窗口报出来的宽高只拿来算位置，不写回去
 * - 关就是销毁，不做关闭驻留，下次开重建
 * - 开关记在 store 里，启动时照上次的来。只有用户的开关动作才记，应用退出和主窗口真关闭带走小窗都不算
 * - 悬停显示和小窗置顶的事实只在这里持久化。托盘菜单在主进程，设置页和小窗的右键菜单在渲染层，几处都能改，所以不放在渲染层的 localStorage 里，渲染层只经 IPC 读写
 * - 窗口的引用只有这里一份，拖窗的消息也只有这里认
 */
export class MiniWindowController {
  private readonly deps: MiniWindowControllerDeps;
  private win: BrowserWindow | null = null;
  private scale: MiniScale = 1;
  private hoverReveal: boolean;
  private alwaysOnTop: boolean;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dragOrigin: DragOrigin | null = null;

  constructor(deps: MiniWindowControllerDeps) {
    this.deps = deps;
    this.hoverReveal = deps.store.get(HOVER_REVEAL_KEY, false) as boolean;
    this.alwaysOnTop = deps.store.get(ALWAYS_ON_TOP_KEY, false) as boolean;
  }

  isOpen(): boolean {
    return this.win !== null;
  }

  /** 打开小窗。是用户的动作，开关记成开着 */
  open(): void {
    this.saveOpenState(true);
    this.openWindow();
  }

  /** 关闭小窗。是用户的动作，开关记成关着 */
  close(): void {
    this.dispose();
    this.saveOpenState(false);
  }

  /** 切换开关，返回操作以后开着没 */
  toggle(): boolean {
    if (this.win) {
      this.close();
    } else {
      this.open();
    }
    return this.isOpen();
  }

  /**
   * 小窗跟着主窗口一起没了，不算用户关的
   * 主窗口真关闭时调用，位置照存，开关不记，下次启动照用户上次的开关来
   */
  dispose(): void {
    const win = this.win;
    if (!win) return;
    this.clearSaveTimer();
    this.savePosition();
    win.destroy();
  }

  /**
   * 启动时照上次记下的开关来，没记过当开着
   * 在主窗口建好以后调，没存过位置时小窗挨着主窗口摆
   */
  restoreAtLaunch(): void {
    const open = this.deps.store.get(OPEN_KEY, true) as boolean;
    log.info(`[mini-window] launch restore, stored open=${open}`);
    if (open) this.openWindow();
  }

  getHoverReveal(): boolean {
    return this.hoverReveal;
  }

  /** 改悬停显示，写盘以后通知外面。值没变就什么都不做 */
  setHoverReveal(enabled: boolean): void {
    if (enabled === this.hoverReveal) return;
    this.hoverReveal = enabled;
    this.deps.store.set(HOVER_REVEAL_KEY, enabled);
    log.info(`[mini-window] hover reveal set to ${enabled}`);
    this.deps.onHoverRevealChange(enabled);
  }

  getAlwaysOnTop(): boolean {
    return this.alwaysOnTop;
  }

  /**
   * 改小窗置顶，写盘、作用到小窗上以后通知外面。值没变就什么都不做
   * 小窗没开着只记值，下次开按新值设
   */
  setAlwaysOnTop(enabled: boolean): void {
    if (enabled === this.alwaysOnTop) return;
    this.alwaysOnTop = enabled;
    this.deps.store.set(ALWAYS_ON_TOP_KEY, enabled);
    this.win?.setAlwaysOnTop(enabled, ALWAYS_ON_TOP_LEVEL);
    log.info(`[mini-window] always on top set to ${enabled}`);
    this.deps.onAlwaysOnTopChange(enabled);
  }

  /**
   * 记下缩放档位
   * - 新旧相同直接返回
   * - 小窗没开着只记档位，下次开按新档位建窗
   * - 小窗开着就把窗口改成新大小，底边中点留在原地，长出工作区的部分夹回来
   */
  setScale(scale: MiniScale): void {
    if (scale === this.scale) return;
    log.info(`[mini-window] scale ${this.scale} -> ${scale}`);
    this.scale = scale;
    const win = this.win;
    if (!win) return;
    const before = win.getBounds();
    const after = rescaleKeepingBottomCenter(
      before,
      miniWindowSize(scale),
      screen.getDisplayMatching(before).workArea
    );
    win.setBounds(after);
    log.info(
      `[mini-window] resized, before=${describeBounds(before)}, ` +
        `after=${describeBounds(after)}`
    );
  }

  /**
   * 拖窗的三步，渲染层判过拖动阈值才调
   * - start 记下光标和窗口的位置
   * - move 挪窗口，取整的做法写在 dragMove 上
   * - end 清掉起点
   * 只有小窗自己的页面能拖它，别的来源记一条 warn 后忽略。算不出有效的位置同样记一条 warn 忽略，主进程不因一条消息抛出未捕获的异常
   */
  dragStart(sender: WebContents, cursor: Point): void {
    const win = this.ownWindow(sender);
    if (!win) return;
    const bounds = win.getBounds();
    this.dragOrigin = { cursor, bounds };
    log.info(`[mini-window] drag start, bounds=${describeBounds(bounds)}`);
  }

  /**
   * 拖窗的第二步，按光标相对起点的位移挪窗口
   * - 不用 setPosition。它会在内部读出窗口当前的大小再写回去，Windows 上显示缩放比是分数时读出来的值偏大，窗口越拖越大
   * - 指针事件的屏幕坐标会带小数，窗口坐标只能是整数，算出来的位置四舍五入以后再交过去
   */
  dragMove(sender: WebContents, cursor: Point): void {
    const win = this.ownWindow(sender);
    if (!win || !this.dragOrigin) return;
    const { cursor: start, bounds } = this.dragOrigin;
    const x = Math.round(bounds.x + cursor.x - start.x);
    const y = Math.round(bounds.y + cursor.y - start.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      log.warn(
        `[mini-window] drag move ignored, cursor x=${String(cursor.x)} y=${String(cursor.y)}`
      );
      return;
    }
    win.setBounds({ x, y, ...miniWindowSize(this.scale) });
  }

  dragEnd(sender: WebContents): void {
    const win = this.ownWindow(sender);
    if (!win || !this.dragOrigin) return;
    this.dragOrigin = null;
    log.info(
      `[mini-window] drag end, bounds=${describeBounds(win.getBounds())}`
    );
  }

  /** 消息是小窗自己的页面发来的就返回小窗，否则记一条 warn 返回 null */
  private ownWindow(sender: WebContents): BrowserWindow | null {
    const win = this.win;
    if (win && win.webContents === sender) return win;
    log.warn(
      '[mini-window] drag message ignored, sender is not the mini window'
    );
    return null;
  }

  /**
   * 建窗，已经开着就只唤到前面
   * - 存过位置就按存下来的建窗，落在所有显示器之外时夹回主窗口所在的显示器
   * - 没存过就摆在主窗口右侧贴底
   * - 建好以后按记下来的置顶设一次
   */
  private openWindow(): void {
    if (this.win) {
      this.win.show();
      this.win.focus();
      log.info('[mini-window] already open, brought to front');
      return;
    }
    const size = miniWindowSize(this.scale);
    const main = this.deps.getMainWindowBounds();
    const workArea = this.workAreaOf(main);
    const stored = readStoredPosition(this.deps.store);
    const bounds = stored
      ? this.restoreBounds({ x: stored.x, y: stored.y, ...size }, workArea)
      : initialMiniBounds(main ?? workArea, workArea, size);
    log.info(
      `[mini-window] opening, source=${stored ? 'stored' : 'computed'}, ` +
        `scale=${this.scale}, bounds=${describeBounds(bounds)}`
    );
    const win = this.deps.createMiniWindow(bounds);
    this.win = win;
    // 置顶是设置，建窗参数里不带，建好以后按记下来的值设一次
    win.setAlwaysOnTop(this.alwaysOnTop, ALWAYS_ON_TOP_LEVEL);
    win.on('closed', () => this.handleClosed());
    win.on('moved', () => this.scheduleSave());
    this.deps.onChange(true);
  }

  /** 恢复存下来的位置，落在所有显示器之外时夹回主窗口所在的显示器并记一条 */
  private restoreBounds(bounds: Rectangle, workArea: Rectangle): Rectangle {
    const onScreen = isOnAnyWorkArea(
      bounds,
      screen.getAllDisplays().map((display) => display.workArea)
    );
    const restored = onScreen ? bounds : clampToWorkArea(bounds, workArea);
    if (restored.x !== bounds.x || restored.y !== bounds.y) {
      log.info(
        `[mini-window] restored bounds were off screen, ` +
          `before=${describeBounds(bounds)}, after=${describeBounds(restored)}`
      );
    }
    return restored;
  }

  /** 窗口销毁后的收尾，引用清掉，没到期的写盘取消，并通知外面 */
  private handleClosed(): void {
    this.clearSaveTimer();
    this.win = null;
    this.dragOrigin = null;
    this.deps.onChange(false);
    log.info('[mini-window] closed');
  }

  private scheduleSave(): void {
    this.clearSaveTimer();
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.savePosition();
    }, SAVE_DEBOUNCE_MS);
  }

  private clearSaveTimer(): void {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
  }

  private savePosition(): void {
    const win = this.win;
    if (!win) return;
    const { x, y } = win.getBounds();
    this.deps.store.set(BOUNDS_KEY, { x, y });
    log.info(`[mini-window] position saved, x=${x} y=${y}`);
  }

  /** 把开关写进 store，下次启动照着来 */
  private saveOpenState(open: boolean): void {
    this.deps.store.set(OPEN_KEY, open);
    log.info(`[mini-window] open state saved, open=${open}`);
  }

  private workAreaOf(main: Rectangle | null): Rectangle {
    if (main) return screen.getDisplayMatching(main).workArea;
    return screen.getPrimaryDisplay().workArea;
  }
}
