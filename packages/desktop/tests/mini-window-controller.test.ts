/**
 * @fileoverview MiniWindowController 的行为测试。
 * 假的窗口类用 EventEmitter 充并记录调用，electron 的 screen 用 mock，store 用 Map 充，去抖用假定时器推进。
 * 钉住开关的记录与启动时照着来、位置记忆、夹回工作区的时机与位置在别的显示器上时不夹、档位在开着和没开着两种情况下的表现、悬停显示与小窗置顶的读写与通知，以及拖窗的来源校验、位移算式、小数坐标的取整与写回去的宽高始终是档位算出来的值。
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
import { EventEmitter } from 'node:events';
import { screen } from 'electron';
import type { BrowserWindow, Rectangle, WebContents } from 'electron';
import type Store from 'electron-store';

const workArea = vi.hoisted(() => ({ x: 0, y: 0, width: 1440, height: 900 }));

vi.mock('electron', () => ({
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea })),
    getPrimaryDisplay: vi.fn(() => ({ workArea })),
    getAllDisplays: vi.fn(() => [{ workArea }]),
  },
}));

import { MiniWindowController } from '../src/main/mini-window';

const BOUNDS_KEY = 'miniWindowBounds';
const HOVER_REVEAL_KEY = 'miniHoverReveal';
const ALWAYS_ON_TOP_KEY = 'miniAlwaysOnTop';
const OPEN_KEY = 'miniOpen';
/** 置顶用的层级，建窗和改设置时都传它 */
const TOP_LEVEL = 'floating';
/** 主窗口摆在 100 100，右沿 1100，小窗放得下在它右侧 */
const MAIN = { x: 100, y: 100, width: 1000, height: 800 };
/** 档位 1 的小窗大小，拖动不改大小，每条拖动断言都带上它 */
const SIZE_AT_1 = { width: 250, height: 440 };
/** 没存过位置时首次建窗的结果，x 是主窗口右沿加 40，底边和主窗口对齐 */
const FIRST_OPEN = { x: 1140, y: 460, ...SIZE_AT_1 };

/** 假的小窗，事件走 EventEmitter，几个动作是探针，位置和大小只跟着 setBounds 变 */
interface FakeWindow extends EventEmitter {
  webContents: WebContents;
  bounds: Rectangle;
  show: Mock<[], void>;
  focus: Mock<[], void>;
  destroy: Mock<[], void>;
  getBounds: Mock<[], Rectangle>;
  setBounds: Mock<[next: Rectangle], void>;
  setAlwaysOnTop: Mock<[flag: boolean, level: string], void>;
}

function makeWindow(initial: Rectangle): FakeWindow {
  const win = new EventEmitter() as unknown as FakeWindow;
  win.webContents = {} as WebContents;
  win.bounds = { ...initial };
  win.show = vi.fn<[], void>();
  win.focus = vi.fn<[], void>();
  /** 真窗口销毁时会发 closed，这里同步发出来让控制器走同一条收尾路径 */
  win.destroy = vi.fn<[], void>(() => win.emit('closed'));
  win.getBounds = vi.fn<[], Rectangle>(() => ({ ...win.bounds }));
  win.setBounds = vi.fn<[next: Rectangle], void>((next) => {
    win.bounds = { ...next };
    win.emit('moved');
  });
  win.setAlwaysOnTop = vi.fn<[flag: boolean, level: string], void>();
  return win;
}

/** 假的 electron-store，两个方法是探针，get 的第二个参数是没存过时给的默认值 */
function makeStore() {
  const data = new Map<string, unknown>();
  return {
    get: vi.fn((key: string, fallback?: unknown) => data.get(key) ?? fallback),
    set: vi.fn((key: string, value: unknown) => {
      data.set(key, value);
    }),
  };
}

let store: ReturnType<typeof makeStore>;
let created: FakeWindow[];
let createMiniWindow: Mock<[bounds: Rectangle], BrowserWindow>;
let onChange: Mock<[open: boolean], void>;
let onHoverRevealChange: Mock<[enabled: boolean], void>;
let onAlwaysOnTopChange: Mock<[enabled: boolean], void>;
let getMainWindowBounds: Mock<[], Rectangle | null>;
let controller: MiniWindowController;

/** 用当前这组探针建一个控制器，读 store 的只有构造那一刻，要从存下来的值起步就再建一个 */
function makeController(): MiniWindowController {
  return new MiniWindowController({
    store: store as unknown as Store,
    getMainWindowBounds,
    createMiniWindow,
    onChange,
    onHoverRevealChange,
    onAlwaysOnTopChange,
  });
}

/** 拖动只改位置。最近一次 setBounds 收到的就是这个位置，宽高是档位算出来的大小，不传就是档位 1 */
function expectMovedTo(
  win: FakeWindow,
  x: number,
  y: number,
  size = SIZE_AT_1
): void {
  expect(win.setBounds).toHaveBeenLastCalledWith({ x, y, ...size });
}

beforeEach(() => {
  vi.useFakeTimers();
  store = makeStore();
  created = [];
  createMiniWindow = vi.fn((bounds: Rectangle) => {
    const win = makeWindow(bounds);
    created.push(win);
    return win as unknown as BrowserWindow;
  });
  onChange = vi.fn();
  onHoverRevealChange = vi.fn();
  onAlwaysOnTopChange = vi.fn();
  getMainWindowBounds = vi.fn<[], Rectangle | null>(() => MAIN);
  controller = makeController();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MiniWindowController', () => {
  it('没开过时 open 建窗一次，摆在主窗口右侧贴底，宽高是常量乘档位，onChange 收到 true', () => {
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledTimes(1);
    expect(createMiniWindow).toHaveBeenCalledWith(FIRST_OPEN);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(controller.isOpen()).toBe(true);
  });

  it('开着时 open 不再建窗，只 show 加 focus', () => {
    controller.open();
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledTimes(1);
    expect(created[0].show).toHaveBeenCalledTimes(1);
    expect(created[0].focus).toHaveBeenCalledTimes(1);
  });

  it('存过位置时按存下来的建窗', () => {
    store.set(BOUNDS_KEY, { x: 300, y: 200 });
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledWith({
      x: 300,
      y: 200,
      width: 250,
      height: 440,
    });
  });

  it('存下来的位置落在所有显示器之外时夹回工作区', () => {
    store.set(BOUNDS_KEY, { x: 5000, y: 5000 });
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledWith({
      x: 1190,
      y: 460,
      width: 250,
      height: 440,
    });
  });

  it('存下来的位置在另一块显示器上时原样建窗，不夹回', () => {
    const second = { x: 1440, y: 0, width: 1920, height: 1080 };
    vi.mocked(screen.getAllDisplays).mockReturnValueOnce([
      { workArea },
      { workArea: second },
    ] as ReturnType<typeof screen.getAllDisplays>);
    store.set(BOUNDS_KEY, { x: 1600, y: 300 });
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledWith({
      x: 1600,
      y: 300,
      width: 250,
      height: 440,
    });
  });

  it('存下来的不是两个数时当没存过', () => {
    store.set(BOUNDS_KEY, { x: 'a', y: 200 });
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledWith(FIRST_OPEN);
  });

  it('没有主窗口时用主显示器的工作区，小窗落在右下角', () => {
    getMainWindowBounds.mockReturnValue(null);
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledWith({
      x: 1190,
      y: 460,
      width: 250,
      height: 440,
    });
  });

  it('open 是用户的动作，开关记成开着。窗口自己 closed 不改记录', () => {
    controller.open();
    expect(store.set).toHaveBeenCalledWith(OPEN_KEY, true);
    store.set.mockClear();
    created[0].emit('closed');
    expect(store.set).not.toHaveBeenCalled();
  });

  it('close 先存位置再销毁，开关记成关，onChange 收到 false', () => {
    controller.open();
    const win = created[0];
    win.setBounds({ x: 300, y: 200, width: 250, height: 440 });
    store.set.mockClear();
    controller.close();
    expect(store.set).toHaveBeenCalledWith(BOUNDS_KEY, { x: 300, y: 200 });
    expect(store.set).toHaveBeenCalledWith(OPEN_KEY, false);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(store.set.mock.invocationCallOrder[0]).toBeLessThan(
      win.destroy.mock.invocationCallOrder[0]
    );
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(controller.isOpen()).toBe(false);
  });

  it('dispose 是主窗口真关闭时连带关小窗，存位置、销毁窗口，开关不动', () => {
    controller.open();
    const win = created[0];
    store.set.mockClear();
    controller.dispose();
    expect(store.set).toHaveBeenCalledTimes(1);
    expect(store.set).toHaveBeenCalledWith(BOUNDS_KEY, {
      x: FIRST_OPEN.x,
      y: FIRST_OPEN.y,
    });
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(controller.isOpen()).toBe(false);
  });

  it('toggle 连续两次，开关先记开后记关，返回值先 true 后 false', () => {
    expect(controller.toggle()).toBe(true);
    expect(store.set).toHaveBeenLastCalledWith(OPEN_KEY, true);
    expect(controller.toggle()).toBe(false);
    expect(store.set).toHaveBeenLastCalledWith(OPEN_KEY, false);
    expect(controller.isOpen()).toBe(false);
  });

  it('启动时没记过当开着，照上次存的位置建窗', () => {
    store.set(BOUNDS_KEY, { x: 300, y: 200 });
    controller.restoreAtLaunch();
    expect(createMiniWindow).toHaveBeenCalledTimes(1);
    expect(createMiniWindow).toHaveBeenCalledWith({
      x: 300,
      y: 200,
      width: 250,
      height: 440,
    });
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('启动时上次记着关着就不建窗', () => {
    store.set(OPEN_KEY, false);
    controller.restoreAtLaunch();
    expect(createMiniWindow).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('toggle 连续两次，返回值先 true 后 false', () => {
    expect(controller.toggle()).toBe(true);
    expect(controller.toggle()).toBe(false);
    expect(controller.isOpen()).toBe(false);
  });

  it('窗口自己 closed 以后 isOpen 为 false，onChange 收到 false', () => {
    controller.open();
    created[0].emit('closed');
    expect(controller.isOpen()).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('悬停显示没存过时是关，store 里存着开时一启动读到的就是开', () => {
    expect(controller.getHoverReveal()).toBe(false);
    store.set(HOVER_REVEAL_KEY, true);
    controller = makeController();
    expect(controller.getHoverReveal()).toBe(true);
  });

  it('setHoverReveal 写 store，onHoverRevealChange 收到新值', () => {
    controller.setHoverReveal(true);
    expect(controller.getHoverReveal()).toBe(true);
    expect(store.set).toHaveBeenCalledWith(HOVER_REVEAL_KEY, true);
    expect(onHoverRevealChange).toHaveBeenCalledWith(true);
  });

  it('setHoverReveal 传和现在一样的值，不写 store 也不通知', () => {
    store.set.mockClear();
    controller.setHoverReveal(false);
    expect(store.set).not.toHaveBeenCalled();
    expect(onHoverRevealChange).not.toHaveBeenCalled();
  });

  it('改悬停显示不动小窗，没开着的不建，开着的不关', () => {
    controller.setHoverReveal(true);
    expect(createMiniWindow).not.toHaveBeenCalled();
    controller.open();
    controller.setHoverReveal(false);
    expect(created[0].destroy).not.toHaveBeenCalled();
    expect(controller.isOpen()).toBe(true);
  });

  it('小窗置顶没存过时是关，store 里存着开时一启动读到的就是开', () => {
    expect(controller.getAlwaysOnTop()).toBe(false);
    store.set(ALWAYS_ON_TOP_KEY, true);
    controller = makeController();
    expect(controller.getAlwaysOnTop()).toBe(true);
  });

  it('开着的小窗改置顶，写 store、当场设成新层级、通知外面', () => {
    controller.open();
    store.set.mockClear();
    controller.setAlwaysOnTop(true);
    expect(store.set).toHaveBeenCalledWith(ALWAYS_ON_TOP_KEY, true);
    expect(created[0].setAlwaysOnTop).toHaveBeenLastCalledWith(true, TOP_LEVEL);
    expect(onAlwaysOnTopChange).toHaveBeenCalledWith(true);
  });

  it('小窗没开着时改置顶只记值不建窗，之后建出来的窗带着置顶', () => {
    controller.setAlwaysOnTop(true);
    expect(createMiniWindow).not.toHaveBeenCalled();
    controller.open();
    expect(created[0].setAlwaysOnTop).toHaveBeenCalledTimes(1);
    expect(created[0].setAlwaysOnTop).toHaveBeenCalledWith(true, TOP_LEVEL);
  });

  it('setAlwaysOnTop 传和现在一样的值，不写 store、不动窗也不通知', () => {
    controller.open();
    store.set.mockClear();
    created[0].setAlwaysOnTop.mockClear();
    controller.setAlwaysOnTop(false);
    expect(store.set).not.toHaveBeenCalled();
    expect(created[0].setAlwaysOnTop).not.toHaveBeenCalled();
    expect(onAlwaysOnTopChange).not.toHaveBeenCalled();
  });

  it('窗口自己 closed 以后没到期的写盘取消', () => {
    controller.open();
    created[0].emit('moved');
    created[0].emit('closed');
    store.set.mockClear();
    vi.advanceTimersByTime(1000);
    expect(store.set).not.toHaveBeenCalled();
  });

  it('moved 连续触发多次，停下来以后 store 只写一次', () => {
    controller.open();
    const win = created[0];
    win.bounds = { ...win.bounds, x: 500, y: 500 };
    store.set.mockClear();
    for (let i = 0; i < 5; i++) {
      win.emit('moved');
      vi.advanceTimersByTime(100);
    }
    expect(store.set).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(store.set).toHaveBeenCalledTimes(1);
    expect(store.set).toHaveBeenCalledWith(BOUNDS_KEY, { x: 500, y: 500 });
  });

  it('没开着时 setScale 不建窗不动窗，之后 open 建出来的是新档位的大小', () => {
    controller.setScale(1.3);
    expect(createMiniWindow).not.toHaveBeenCalled();
    controller.open();
    expect(createMiniWindow).toHaveBeenCalledWith({
      x: 1115,
      y: 328,
      width: 325,
      height: 572,
    });
  });

  it('开着时 setScale 调一次 setBounds，底边中点和原来一样', () => {
    controller.open();
    const win = created[0];
    const before = win.getBounds();
    controller.setScale(1.3);
    expect(win.setBounds).toHaveBeenCalledTimes(1);
    const after = win.setBounds.mock.calls[0][0];
    expect(after.x + after.width / 2).toBe(before.x + before.width / 2);
    expect(after.y + after.height).toBe(before.y + before.height);
    expect(after).toMatchObject({ width: 325, height: 572 });
  });

  it('开着时 setScale 传和现在一样的档位，不调 setBounds', () => {
    controller.open();
    controller.setScale(1);
    expect(created[0].setBounds).not.toHaveBeenCalled();
  });

  it('放大后顶上出了工作区时夹回工作区里面', () => {
    controller.open();
    const win = created[0];
    win.setBounds({ x: 100, y: 0, width: 250, height: 440 });
    win.setBounds.mockClear();
    controller.setScale(1.3);
    expect(win.setBounds).toHaveBeenCalledWith({
      x: 62.5,
      y: 0,
      width: 325,
      height: 572,
    });
  });

  it('拖动按光标相对起点的位移挪窗口，松开后清掉起点', () => {
    controller.open();
    const win = created[0];
    controller.dragStart(win.webContents, { x: 100, y: 100 });
    controller.dragMove(win.webContents, { x: 130, y: 60 });
    expectMovedTo(win, 1170, 420);
    controller.dragMove(win.webContents, { x: 150, y: 60 });
    expectMovedTo(win, 1190, 420);
    controller.dragEnd(win.webContents);
    controller.dragMove(win.webContents, { x: 200, y: 200 });
    expect(win.setBounds).toHaveBeenCalledTimes(2);
  });

  it('光标坐标带小数时挪到最近的整数位置', () => {
    controller.open();
    const win = created[0];
    controller.dragStart(win.webContents, { x: 100.5, y: 100 });
    controller.dragMove(win.webContents, { x: 130.5, y: 60.5 });
    expectMovedTo(win, 1170, 421);
  });

  it('光标坐标不是有效的数时不挪窗', () => {
    controller.open();
    const win = created[0];
    controller.dragStart(win.webContents, { x: 100, y: 100 });
    controller.dragMove(win.webContents, { x: Number.NaN, y: 60 });
    expect(win.setBounds).not.toHaveBeenCalled();
  });

  it('不是小窗发来的拖动消息被忽略，起点也没记下', () => {
    controller.open();
    const win = created[0];
    controller.dragStart({} as WebContents, { x: 0, y: 0 });
    controller.dragMove(win.webContents, { x: 50, y: 50 });
    controller.dragEnd({} as WebContents);
    expect(win.setBounds).not.toHaveBeenCalled();
  });

  it('窗口报出来的宽高比档位算出来的大时，拖动写回去的宽高还是档位算出来的', () => {
    controller.open();
    const win = created[0];
    /** Windows 上显示缩放比是分数时窗口报出来的宽高偏大，这里直接把假窗口改大 */
    win.bounds = { x: FIRST_OPEN.x, y: FIRST_OPEN.y, width: 252, height: 442 };
    controller.dragStart(win.webContents, { x: 100, y: 100 });
    controller.dragMove(win.webContents, { x: 130, y: 60 });
    expectMovedTo(win, 1170, 420);
  });

  it('改过档位以后拖动，写回去的宽高是新档位的大小', () => {
    controller.setScale(1.3);
    controller.open();
    const win = created[0];
    controller.dragStart(win.webContents, { x: 100, y: 100 });
    controller.dragMove(win.webContents, { x: 130, y: 60 });
    expectMovedTo(win, 1145, 288, { width: 325, height: 572 });
  });

  it('小窗没开着时拖动消息不抛错也不建窗', () => {
    controller.dragStart({} as WebContents, { x: 0, y: 0 });
    controller.dragMove({} as WebContents, { x: 0, y: 0 });
    controller.dragEnd({} as WebContents);
    expect(createMiniWindow).not.toHaveBeenCalled();
  });
});
