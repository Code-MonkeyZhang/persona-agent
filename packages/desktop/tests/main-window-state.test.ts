/**
 * @fileoverview 主窗口状态的测试：默认状态摆在显示器正中、单显示器收进工作区的几条规则、多显示器只查在不在屏幕上、工作区数值异常时退回整块屏幕、
 * 存取来回、存的位子不能用时退回默认、最大化时记还原以后的位置大小。
 * electron 的 screen 用 mock，store 用 Map 充，窗口用一个带探针的假对象。
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { screen } from 'electron';
import type { BrowserWindow, Display, Rectangle } from 'electron';
import type Store from 'electron-store';

vi.mock('electron', () => ({
  screen: {
    getAllDisplays: vi.fn(),
    getPrimaryDisplay: vi.fn(),
  },
}));

import {
  defaultWindowState,
  validateWindowState,
  MainWindowState,
} from '../src/main/main-window-state';

const STATE_KEY = 'mainWindowState';

/** 测试只看 bounds 和 workArea，Display 的其余字段用不到 */
function display(bounds: Rectangle, workArea = bounds): Display {
  return { bounds, workArea } as Display;
}

const FULL_HD = display(
  { x: 0, y: 0, width: 1920, height: 1080 },
  { x: 0, y: 0, width: 1920, height: 1040 }
);
/** GPD Pocket 1 在 X11 下的报告值，默认大小放不下 */
const POCKET = display(
  { x: 0, y: 0, width: 960, height: 600 },
  { x: 66, y: 32, width: 894, height: 568 }
);
const SECOND = display({ x: 1920, y: 0, width: 1920, height: 1080 });

/** 一条正常的存下来的状态，在 FULL_HD 上放得下 */
const STORED = {
  x: 100,
  y: 100,
  width: 1200,
  height: 800,
  maximized: false,
  zoomFactor: 1,
};

describe('defaultWindowState', () => {
  it('默认大小摆在显示器正中，不最大化，缩放是 1', () => {
    expect(defaultWindowState(FULL_HD)).toEqual({
      x: 360,
      y: 140,
      width: 1200,
      height: 800,
      maximized: false,
      zoomFactor: 1,
    });
  });

  it('按给定显示器的 bounds 算中点，显示器不在原点也摆在它的正中', () => {
    const left = display({ x: -1920, y: 0, width: 1920, height: 1080 });
    expect(defaultWindowState(left)).toMatchObject({ x: -1560, y: 140 });
  });
});

describe('validateWindowState', () => {
  it('放得下时数值不变', () => {
    expect(validateWindowState(STORED, [FULL_HD])).toEqual(STORED);
  });

  it('宽高超过工作区时收到工作区大小，位置本来就在工作区里就不动', () => {
    expect(validateWindowState(STORED, [POCKET])).toEqual({
      x: 100,
      y: 100,
      width: 894,
      height: 568,
      maximized: false,
      zoomFactor: 1,
    });
  });

  it('左沿或者上沿出了工作区时拉回工作区的左上角', () => {
    expect(
      validateWindowState({ ...STORED, x: -50, y: -20 }, [FULL_HD])
    ).toMatchObject({ x: 0, y: 0 });
  });

  it('右沿露出的不到 128 时贴到工作区右边', () => {
    expect(
      validateWindowState({ ...STORED, x: 1900, width: 400 }, [FULL_HD])
    ).toMatchObject({ x: 1520, width: 400 });
  });

  it('底沿露出的不到 128 时贴到工作区底下，底边算的是工作区不是整块屏幕', () => {
    expect(
      validateWindowState({ ...STORED, y: 1000, height: 270 }, [FULL_HD])
    ).toMatchObject({ y: 770, height: 270 });
  });

  it('宽高或者缩放倍数不是正数时不能用', () => {
    expect(
      validateWindowState({ ...STORED, width: 0 }, [FULL_HD])
    ).toBeUndefined();
    expect(
      validateWindowState({ ...STORED, height: -1 }, [FULL_HD])
    ).toBeUndefined();
    expect(
      validateWindowState({ ...STORED, zoomFactor: 0 }, [FULL_HD])
    ).toBeUndefined();
  });

  it('多显示器时落在任一块上就原样返回，不收数值', () => {
    const wide = { ...STORED, width: 3000 };
    expect(validateWindowState(wide, [FULL_HD, SECOND])).toEqual(wide);
  });

  it('多显示器时哪一块都不在就不能用', () => {
    expect(
      validateWindowState({ ...STORED, x: 9999, y: 9999 }, [FULL_HD, SECOND])
    ).toBeUndefined();
  });

  it('工作区数值不是正数时拿整块屏幕当工作区', () => {
    const broken = display(FULL_HD.bounds, {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    expect(
      validateWindowState({ ...STORED, width: 2000, height: 1100 }, [broken])
    ).toMatchObject({ width: 1920, height: 1080 });
  });

  it('工作区和整块屏幕都没有数时不动数值', () => {
    const dead = display({ x: 0, y: 0, width: 0, height: 0 });
    expect(validateWindowState(STORED, [dead])).toEqual(STORED);
  });
});

/** 假的主窗口，三个读数是探针，save 只用到它们 */
interface FakeWindow {
  isMaximized: Mock<[], boolean>;
  getNormalBounds: Mock<[], Rectangle>;
  webContents: { getZoomFactor: Mock<[], number> };
}

function makeWindow(
  bounds: Rectangle,
  { maximized = false, zoomFactor = 1 } = {}
): FakeWindow {
  return {
    isMaximized: vi.fn(() => maximized),
    getNormalBounds: vi.fn(() => ({ ...bounds })),
    webContents: { getZoomFactor: vi.fn(() => zoomFactor) },
  };
}

/** 假的 electron-store，get 的第二个参数是没存过时给的默认值 */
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
let state: MainWindowState;

beforeEach(() => {
  store = makeStore();
  state = new MainWindowState(store as unknown as Store);
  vi.mocked(screen.getAllDisplays).mockReturnValue([FULL_HD]);
  vi.mocked(screen.getPrimaryDisplay).mockReturnValue(FULL_HD);
});

describe('MainWindowState', () => {
  it('没存过时 load 给默认状态', () => {
    expect(state.load()).toEqual(defaultWindowState(FULL_HD));
  });

  it('存过时 load 给回存的值，最大化和缩放倍数都带着', () => {
    const saved = {
      ...STORED,
      width: 800,
      height: 600,
      maximized: true,
      zoomFactor: 1.21,
    };
    store.set(STATE_KEY, saved);
    expect(state.load()).toEqual(saved);
  });

  it('存的位子超出工作区时 load 收进来', () => {
    vi.mocked(screen.getAllDisplays).mockReturnValue([POCKET]);
    vi.mocked(screen.getPrimaryDisplay).mockReturnValue(POCKET);
    store.set(STATE_KEY, STORED);
    expect(state.load()).toMatchObject({
      x: 100,
      y: 100,
      width: 894,
      height: 568,
    });
  });

  it('没存过而且屏幕放不下默认大小时，默认状态收进工作区', () => {
    vi.mocked(screen.getAllDisplays).mockReturnValue([POCKET]);
    vi.mocked(screen.getPrimaryDisplay).mockReturnValue(POCKET);
    expect(state.load()).toEqual({
      x: 66,
      y: 32,
      width: 894,
      height: 568,
      maximized: false,
      zoomFactor: 1,
    });
  });

  it('存的不是一条完整的状态时 load 用默认状态', () => {
    store.set(STATE_KEY, { x: 100, y: 100, width: 1200 });
    expect(state.load()).toEqual(defaultWindowState(FULL_HD));
  });

  it('多显示器时存的位子哪块都不在，load 用默认状态', () => {
    vi.mocked(screen.getAllDisplays).mockReturnValue([FULL_HD, SECOND]);
    store.set(STATE_KEY, { ...STORED, x: 9999, y: 9999 });
    expect(state.load()).toEqual(defaultWindowState(FULL_HD));
  });

  it('save 记下位置大小、是否最大化和缩放倍数', () => {
    state.save(
      makeWindow(
        { x: 100, y: 100, width: 800, height: 600 },
        { zoomFactor: 1.1 }
      ) as unknown as BrowserWindow,
      'close'
    );
    expect(store.set).toHaveBeenCalledWith(STATE_KEY, {
      x: 100,
      y: 100,
      width: 800,
      height: 600,
      maximized: false,
      zoomFactor: 1.1,
    });
  });

  it('最大化时 save 记的是还原以后的位置大小', () => {
    const normal = { x: 100, y: 100, width: 800, height: 600 };
    state.save(
      makeWindow(normal, { maximized: true }) as unknown as BrowserWindow,
      'blur'
    );
    expect(store.set).toHaveBeenCalledWith(STATE_KEY, {
      ...normal,
      maximized: true,
      zoomFactor: 1,
    });
  });
});
