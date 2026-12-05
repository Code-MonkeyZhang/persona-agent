// @vitest-environment jsdom
/**
 * @fileoverview 设置跨窗口同步的测试：storage 事件的 key 对上哪个 store 就让哪个重读，key 不对不动，退订以后不再响应。
 * 悬停显示走主进程：推来的值和挂上时查到的值都写进 settingsStore，先订阅再查，没有 window.api 时什么都不做。
 * 两个 store 用假对象，只带 persist 的两个方法，settingsStore 另带一个 setState。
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

const stores = vi.hoisted(() => ({
  settings: {
    getOptions: () => ({ name: 'settings-store' }),
    rehydrate: vi.fn(),
  },
  /** settingsStore 自己的 setState，主进程推来的悬停显示经它写进去 */
  settingsSetState: vi.fn(),
  voice: {
    getOptions: () => ({ name: 'voice-store' }),
    rehydrate: vi.fn(),
  },
}));

vi.mock('../src/renderer/stores/settingsStore', () => ({
  useSettingsStore: {
    persist: stores.settings,
    setState: stores.settingsSetState,
  },
}));

vi.mock('../src/renderer/stores/voiceStore', () => ({
  useVoiceStore: { persist: stores.voice },
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  bindCrossWindowStorageSync,
  bindHoverRevealSync,
} from '../src/renderer/lib/cross-window-storage';

function emitStorage(key: string | null): void {
  window.dispatchEvent(new StorageEvent('storage', { key }));
}

let unsubscribe: () => void;

beforeEach(() => {
  vi.clearAllMocks();
  unsubscribe = bindCrossWindowStorageSync();
});

/** 每个用例绑的监听用完就拆，不然调用次数会跨用例累加 */
afterEach(() => {
  unsubscribe();
});

describe('bindCrossWindowStorageSync', () => {
  it('key 等于某个 store 的名字时只有那个 store 重读', () => {
    emitStorage('voice-store');
    expect(stores.voice.rehydrate).toHaveBeenCalledTimes(1);
    expect(stores.settings.rehydrate).not.toHaveBeenCalled();
  });

  it('另一个 store 的名字对应另一个 store', () => {
    emitStorage('settings-store');
    expect(stores.settings.rehydrate).toHaveBeenCalledTimes(1);
    expect(stores.voice.rehydrate).not.toHaveBeenCalled();
  });

  it('key 不匹配时都不动', () => {
    emitStorage('some-other-key');
    expect(stores.settings.rehydrate).not.toHaveBeenCalled();
    expect(stores.voice.rehydrate).not.toHaveBeenCalled();
  });

  it('整个 localStorage 被清了时所有 store 都重读', () => {
    emitStorage(null);
    expect(stores.settings.rehydrate).toHaveBeenCalledTimes(1);
    expect(stores.voice.rehydrate).toHaveBeenCalledTimes(1);
  });

  it('退订以后再派发不响应', () => {
    unsubscribe();
    emitStorage('settings-store');
    emitStorage('voice-store');
    expect(stores.settings.rehydrate).not.toHaveBeenCalled();
    expect(stores.voice.rehydrate).not.toHaveBeenCalled();
  });
});

/** 挂上悬停显示的同步，返回主进程那头收到的两个探针。查当前值的那一个回的是开 */
function bindHover(): {
  onHoverRevealChanged: Mock;
  getHoverReveal: Mock;
} {
  const onHoverRevealChanged = vi.fn();
  const getHoverReveal = vi.fn(() => Promise.resolve(true));
  window.api = {
    miniWindow: { onHoverRevealChanged, getHoverReveal },
  } as unknown as Window['api'];
  bindHoverRevealSync();
  return { onHoverRevealChanged, getHoverReveal };
}

describe('bindHoverRevealSync', () => {
  it('挂上时查一次当前值，查到的写进 settingsStore', async () => {
    const { getHoverReveal } = bindHover();
    await vi.waitFor(() =>
      expect(stores.settingsSetState).toHaveBeenCalledWith({
        miniHoverReveal: true,
      })
    );
    expect(getHoverReveal).toHaveBeenCalledTimes(1);
  });

  it('主进程推来的值写进 settingsStore', async () => {
    const { onHoverRevealChanged } = bindHover();
    await vi.waitFor(() => expect(stores.settingsSetState).toHaveBeenCalled());
    expect(onHoverRevealChanged).toHaveBeenCalledTimes(1);
    onHoverRevealChanged.mock.calls[0][0](false);
    expect(stores.settingsSetState).toHaveBeenLastCalledWith({
      miniHoverReveal: false,
    });
  });

  it('先订阅再查，查和订阅之间那一段的变化不会漏', () => {
    const { onHoverRevealChanged, getHoverReveal } = bindHover();
    expect(onHoverRevealChanged.mock.invocationCallOrder[0]).toBeLessThan(
      getHoverReveal.mock.invocationCallOrder[0]
    );
  });

  it('没有 window.api 时什么都不做', () => {
    window.api = undefined;
    expect(() => bindHoverRevealSync()).not.toThrow();
    expect(stores.settingsSetState).not.toHaveBeenCalled();
  });
});
