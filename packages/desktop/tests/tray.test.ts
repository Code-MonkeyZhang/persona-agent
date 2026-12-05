/**
 * @fileoverview TrayController 右键菜单的测试。
 * electron 整个换成假的，Menu.buildFromTemplate 记下每次拿到的模板，Tray 记下挂上去的菜单和注册的监听，小窗控制器与主窗口用探针对象。
 * 钉住菜单的项和顺序、小窗那一行的字跟着开着没换、悬停显示的勾和动作认主进程里的值、主窗口真关了先建回来再开小窗、状态变了菜单重建、mac 的菜单在右键那一刻现建。
 */

import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from 'vitest';
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';
import type Store from 'electron-store';

const fake = vi.hoisted(() => ({
  /** 每次建菜单拿到的模板，按建的时间排 */
  templates: [] as MenuItemConstructorOptions[][],
  setContextMenu: vi.fn(),
  popUpContextMenu: vi.fn(),
  handlers: new Map<string, () => void>(),
  locale: 'zh-CN',
}));

vi.mock('electron', () => ({
  app: {
    getLocale: () => fake.locale,
    quit: vi.fn(),
    dock: { hide: vi.fn(), show: vi.fn() },
    isPackaged: false,
  },
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) => {
      fake.templates.push(template);
      return { template };
    },
  },
  // 图标文件在测试环境里读不到，空的就行，控制器只记一条 error
  nativeImage: {
    createFromPath: () => ({ isEmpty: () => true }),
    createEmpty: () => ({ addRepresentation: vi.fn() }),
  },
  Tray: class {
    on(event: string, handler: () => void) {
      fake.handlers.set(event, handler);
    }
    setToolTip() {}
    setContextMenu = fake.setContextMenu;
    popUpContextMenu = fake.popUpContextMenu;
  },
}));

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { TrayController } from '../src/main/tray';

/** 菜单里的一项，测试只读这几个字段 */
interface Item {
  label?: string;
  type?: string;
  checked?: boolean;
  click?: () => void;
}

/** 第 build 次建的菜单，不传是最近一次。分隔线没有字，用 type 顶上 */
function items(build = fake.templates.length - 1): Item[] {
  return fake.templates[build] as unknown as Item[];
}

function labels(build?: number): (string | undefined)[] {
  return items(build).map((item) => item.label ?? item.type);
}

/** 假的主窗口，关闭驻留用到的几个方法是探针 */
function makeMainWindow() {
  return {
    isDestroyed: () => false,
    setOpacity: vi.fn(),
    setSkipTaskbar: vi.fn(),
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  };
}

let mini: {
  isOpen: Mock<[], boolean>;
  toggle: Mock<[], boolean>;
  getHoverReveal: Mock<[], boolean>;
  setHoverReveal: Mock<[enabled: boolean], void>;
};
let mainWindow: ReturnType<typeof makeMainWindow> | null;
let createMainWindow: Mock<[], BrowserWindow>;
let controller: TrayController;
/** 小窗在主进程里的状态，探针都读它，toggle 和 setHoverReveal 改它 */
const state = { open: false, hoverReveal: true };

const realPlatform = process.platform;

/** tray 按平台分两套做法，platform 是普通属性，只能整个换掉 */
function setPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value, configurable: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.templates.length = 0;
  fake.handlers.clear();
  fake.locale = 'zh-CN';
  state.open = false;
  state.hoverReveal = true;
  setPlatform('win32');
  mini = {
    isOpen: vi.fn(() => state.open),
    toggle: vi.fn(() => {
      state.open = !state.open;
      return state.open;
    }),
    getHoverReveal: vi.fn(() => state.hoverReveal),
    setHoverReveal: vi.fn((enabled: boolean) => {
      state.hoverReveal = enabled;
    }),
  };
  mainWindow = makeMainWindow();
  createMainWindow = vi.fn(() => {
    mainWindow = makeMainWindow();
    return mainWindow as unknown as BrowserWindow;
  });
  controller = new TrayController({
    store: { get: vi.fn(() => true), set: vi.fn() } as unknown as Store,
    getMainWindow: () => mainWindow as unknown as BrowserWindow | null,
    createMainWindow,
    miniWindow: mini as unknown as ConstructorParameters<
      typeof TrayController
    >[0]['miniWindow'],
  });
});

afterEach(() => {
  setPlatform(realPlatform);
});

describe('TrayController 的右键菜单', () => {
  it('小窗关着时是显示 Persona、显示小窗、带勾的鼠标悬停显示、退出', () => {
    controller.setupTray();
    expect(fake.setContextMenu).toHaveBeenCalledTimes(1);
    expect(labels(0)).toEqual([
      '显示 Persona',
      'separator',
      '显示小窗',
      '鼠标悬停显示',
      'separator',
      '退出',
    ]);
    expect(items(0)[3]).toMatchObject({ type: 'checkbox', checked: true });
  });

  it('点显示 Persona 是唤回主窗口', () => {
    controller.setupTray();
    items(0)[0].click?.();
    expect(mainWindow?.show).toHaveBeenCalledTimes(1);
    expect(mainWindow?.focus).toHaveBeenCalledTimes(1);
  });

  it('小窗开着时中间那一行换成隐藏小窗', () => {
    state.open = true;
    controller.setupTray();
    expect(labels(0)[2]).toBe('隐藏小窗');
  });

  it('悬停显示在主进程里是关时勾不上', () => {
    state.hoverReveal = false;
    controller.setupTray();
    expect(items(0)[3].checked).toBe(false);
  });

  it('系统语言不是中文时菜单用英文', () => {
    fake.locale = 'en-US';
    controller.setupTray();
    expect(labels(0)).toEqual([
      'Show Persona',
      'separator',
      'Show mini window',
      'Reveal on hover',
      'separator',
      'Quit',
    ]);
  });

  it('点显示小窗，主窗口活着就只开小窗，不建也不唤回主窗口', () => {
    controller.setupTray();
    items(0)[2].click?.();
    expect(mini.toggle).toHaveBeenCalledTimes(1);
    expect(createMainWindow).not.toHaveBeenCalled();
    expect(mainWindow?.show).not.toHaveBeenCalled();
  });

  it('主窗口真关了，点显示小窗先把主窗口建回来再开小窗', () => {
    mainWindow = null;
    controller.setupTray();
    items(0)[2].click?.();
    expect(createMainWindow).toHaveBeenCalledTimes(1);
    expect(mini.toggle).toHaveBeenCalledTimes(1);
    expect(createMainWindow.mock.invocationCallOrder[0]).toBeLessThan(
      mini.toggle.mock.invocationCallOrder[0]
    );
  });

  it('点隐藏小窗是关小窗，不动主窗口', () => {
    state.open = true;
    controller.setupTray();
    items(0)[2].click?.();
    expect(mini.toggle).toHaveBeenCalledTimes(1);
    expect(state.open).toBe(false);
    expect(createMainWindow).not.toHaveBeenCalled();
    expect(mainWindow?.show).not.toHaveBeenCalled();
  });

  it('点悬停显示是把反过来那个值报回主进程，不从菜单项上读', () => {
    state.hoverReveal = false;
    controller.setupTray();
    items(0)[3].click?.();
    expect(mini.setHoverReveal).toHaveBeenCalledWith(true);
  });

  it('refreshMenu 把菜单整个重建换上去，勾是最新的', () => {
    controller.setupTray();
    state.hoverReveal = false;
    controller.refreshMenu();
    expect(fake.setContextMenu).toHaveBeenCalledTimes(2);
    expect(items(1)[3].checked).toBe(false);
  });

  it('mac 上菜单在右键那一刻现建，refreshMenu 不去动图标上的菜单', () => {
    setPlatform('darwin');
    controller.setupTray();
    expect(fake.setContextMenu).not.toHaveBeenCalled();
    expect(fake.templates).toHaveLength(0);
    state.hoverReveal = false;
    fake.handlers.get('right-click')?.();
    expect(fake.popUpContextMenu).toHaveBeenCalledTimes(1);
    expect(items(0)[3].checked).toBe(false);
    controller.refreshMenu();
    expect(fake.setContextMenu).not.toHaveBeenCalled();
  });
});
