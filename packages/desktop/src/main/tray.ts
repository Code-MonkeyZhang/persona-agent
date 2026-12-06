/**
 * @file main/tray.ts
 * @description 托盘控制器 - 管理托盘图标、关闭驻留开关的内存缓存、退出标志与窗口隐藏恢复，右键菜单里带着小窗的开关、悬停显示和小窗置顶
 */

import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import type Store from 'electron-store';
import log from 'electron-log';
import { join } from 'path';
import type { MiniWindowController } from './mini-window';

/** 菜单要用的那几个小窗动作，开关和两项设置的事实都在 MiniWindowController */
type MiniWindowAccess = Pick<
  MiniWindowController,
  | 'isOpen'
  | 'toggle'
  | 'getHoverReveal'
  | 'setHoverReveal'
  | 'getAlwaysOnTop'
  | 'setAlwaysOnTop'
>;

/** 托盘控制器的依赖，窗口获取与创建由入口注入，避免本模块反向依赖 index */
interface TrayControllerDeps {
  /** 持有 closeToTray 设置的持久化实例 */
  store: Store;
  /** 取当前主窗口，无窗口时返回 null */
  getMainWindow: () => BrowserWindow | null;
  /** 主窗口不存在时新建，保持入口 createWindow 的唯一创建路径 */
  createMainWindow: () => BrowserWindow;
  /** 小窗控制器，右键菜单里小窗的开关、悬停显示和小窗置顶都走它 */
  miniWindow: MiniWindowAccess;
}

/**
 * 托盘控制器
 * - 托盘随应用常驻，开关只控制关闭行为，避免开关切换产生孤儿隐藏窗口
 * - 退出标志是防误杀机关，before-quit 单点置位后所有退出路径放行真关闭
 */
export class TrayController {
  private readonly deps: TrayControllerDeps;
  private tray: Tray | null = null;
  private quitting = false;
  private closeToTray: boolean;

  constructor(deps: TrayControllerDeps) {
    this.deps = deps;
    this.closeToTray = deps.store.get('closeToTray', true) as boolean;
  }

  /** 创建托盘图标与菜单，在 app ready 后调用一次 */
  setupTray(): void {
    if (this.tray) return;

    const tray = new Tray(TrayController.loadIcon());
    tray.setToolTip('Persona');
    if (process.platform === 'darwin') {
      // mac 上 setContextMenu 会让左键弹菜单，改为左键唤回窗口右键弹菜单。菜单在右键那一刻现建，字是最新的状态
      tray.on('click', () => this.showMainWindow());
      tray.on('right-click', () => tray.popUpContextMenu(this.buildMenu()));
    } else {
      tray.setContextMenu(this.buildMenu());
      tray.on('click', () => this.showMainWindow());
    }
    this.tray = tray;
    log.info('[tray] tray created');
  }

  /**
   * 小窗开着没、悬停显示或者小窗置顶变了以后调用，让菜单跟上
   * mac 的菜单右键时现建，不用管。别的系统的菜单挂在图标上，整个重建再换上去
   */
  refreshMenu(): void {
    if (!this.tray || process.platform === 'darwin') return;
    this.tray.setContextMenu(this.buildMenu());
  }

  /** 查询关闭驻留开关的内存值 */
  getCloseToTray(): boolean {
    return this.closeToTray;
  }

  /** 更新关闭驻留开关，持久化与内存缓存同步落位 */
  setCloseToTray(enabled: boolean): void {
    this.closeToTray = enabled;
    this.deps.store.set('closeToTray', enabled);
    log.info(`[tray] closeToTray set to ${enabled}`);
  }

  /** 查询是否已弹过一次性关闭询问 */
  hasAskedCloseBehavior(): boolean {
    return this.deps.store.get('closeBehaviorAsked', false) as boolean;
  }

  /** 记下已询问，之后关闭不再弹窗 */
  markCloseBehaviorAsked(): void {
    this.deps.store.set('closeBehaviorAsked', true);
  }

  /** 查询是否已在退出流程，close 处理器据此放行真关闭 */
  isQuitting(): boolean {
    return this.quitting;
  }

  /** 置退出标志，before-quit 里调用一次覆盖托盘退出、快捷键退出与自动更新安装 */
  markQuitting(): void {
    if (this.quitting) return;
    this.quitting = true;
    log.info('[tray] quit marked, close events will pass through');
  }

  /** 退出应用。托盘菜单和小窗右键菜单里的退出都走这里 */
  quit(): void {
    this.markQuitting();
    app.quit();
  }

  /** 把窗口隐藏进托盘，平台分支各走原生正确通道 */
  hideToTray(win: BrowserWindow): void {
    if (process.platform === 'win32') {
      // minimize 让系统把焦点还给下层窗口，透明度置零压掉最小化动画，跳过任务栏移除条目
      win.setOpacity(0);
      win.setSkipTaskbar(true);
      win.minimize();
    } else {
      app.dock?.hide();
      win.hide();
    }
    log.info(`[tray] window hidden to tray on ${process.platform}`);
  }

  /** 活着的主窗口，没有或者已经销毁时返回 null */
  private liveMainWindow(): BrowserWindow | null {
    const win = this.deps.getMainWindow();
    return win && !win.isDestroyed() ? win : null;
  }

  /** 唤回主窗口，隐藏副作用逆向清理，窗口不存在时走注入的创建路径 */
  showMainWindow(): void {
    const win = this.liveMainWindow();
    if (!win) {
      log.info('[tray] no live window, creating main window');
      this.deps.createMainWindow();
      return;
    }

    if (process.platform === 'win32') {
      // 先恢复透明度再还原，避免还原瞬间闪出全透明窗口
      win.setOpacity(1);
      win.setSkipTaskbar(false);
      if (win.isMinimized()) win.restore();
    } else {
      app.dock?.show();
    }
    win.show();
    win.focus();
    log.info('[tray] main window shown from tray');
  }

  /**
   * 托盘菜单里小窗那一行的动作
   * - 开着就关，没开着就开
   * - 小窗不能没有主窗口。主窗口真关了的先把它建回来再开，只是藏进托盘的不动
   */
  private toggleMiniWindow(): void {
    const mini = this.deps.miniWindow;
    if (!mini.isOpen() && !this.liveMainWindow()) this.showMainWindow();
    mini.toggle();
    log.info(`[tray] mini window toggled from tray, open=${mini.isOpen()}`);
  }

  /**
   * 托盘右键菜单，语言跟随系统 locale
   * - 唤回主窗口
   * - 小窗的开关只有一行，字跟着开着没换，关着写显示，开着写隐藏
   * - 小窗置顶和鼠标悬停显示各一行，不打勾，字也跟着开没开换，写的都是点了以后发生的事。字和动作都认主进程里的值，不从菜单项上读
   * - 退出
   * 项目和顺序照 MINI_MENU_ITEMS，和小窗自己的右键菜单一样
   */
  private buildMenu(): Menu {
    const zh = app.getLocale().startsWith('zh');
    /** 中文和英文各给一句，按系统 locale 取 */
    const tr = (zhText: string, enText: string): string =>
      zh ? zhText : enText;
    const mini = this.deps.miniWindow;
    /** 不打勾的一行设置。off 是关着时写的，on 是开着时写的，点了把反过来那个值报回去 */
    const toggle = (
      texts: { off: [string, string]; on: [string, string] },
      get: () => boolean,
      set: (next: boolean) => void
    ): MenuItemConstructorOptions => ({
      label: tr(...(get() ? texts.on : texts.off)),
      click: () => set(!get()),
    });
    return Menu.buildFromTemplate([
      {
        label: tr('显示主窗口', 'Show main window'),
        click: () => this.showMainWindow(),
      },
      { type: 'separator' },
      {
        label: mini.isOpen()
          ? tr('隐藏小窗', 'Hide mini window')
          : tr('显示小窗', 'Show mini window'),
        click: () => this.toggleMiniWindow(),
      },
      toggle(
        {
          off: ['置顶小窗', 'Pin mini window'],
          on: ['取消置顶', 'Unpin mini window'],
        },
        () => mini.getAlwaysOnTop(),
        (next) => mini.setAlwaysOnTop(next)
      ),
      toggle(
        {
          off: ['鼠标悬停显示', 'Reveal on hover'],
          on: ['取消悬停显示', 'Always show controls'],
        },
        () => mini.getHoverReveal(),
        (next) => mini.setHoverReveal(next)
      ),
      { type: 'separator' },
      {
        label: tr('退出 Persona', 'Quit Persona'),
        click: () => this.quit(),
      },
    ]);
  }

  /** 从应用主图标缩放出 16 与 32 两个尺寸，覆盖普通屏与 retina */
  private static loadIcon(): Electron.NativeImage {
    const iconPath = app.isPackaged
      ? join(process.resourcesPath, 'tray-icon.png')
      : join(__dirname, '../../build/icon-mac.png');
    const base = nativeImage.createFromPath(iconPath);
    if (base.isEmpty()) {
      log.error(`[tray] tray icon missing at ${iconPath}`);
      return base;
    }
    const icon = nativeImage.createEmpty();
    icon.addRepresentation({
      scaleFactor: 1,
      buffer: base.resize({ width: 16 }).toPNG(),
    });
    icon.addRepresentation({
      scaleFactor: 2,
      buffer: base.resize({ width: 32 }).toPNG(),
    });
    return icon;
  }
}
