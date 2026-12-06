// @vitest-environment jsdom
/**
 * @fileoverview 设置跨窗口同步的测试：storage 事件的 key 对上哪个 store 就让哪个重读，key 不对不动，退订以后不再响应。
 * 小窗的开关、悬停显示和小窗置顶走主进程：推来的值和挂上时查到的值都写进 settingsStore，每一项先订阅再查，没有 window.api 时什么都不做。
 * 两个 store 用假对象，只带 persist 的两个方法，settingsStore 另带一个 setState。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const stores = vi.hoisted(() => ({
  settings: {
    getOptions: () => ({ name: 'settings-store' }),
    rehydrate: vi.fn(),
  },
  /** settingsStore 自己的 setState，主进程推来的小窗三项经它写进去 */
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
  bindMiniWindowSync,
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

/** 挂上小窗三项的同步，返回主进程那头的探针。查当前值的三条回的是开、开、关 */
function bindMini() {
  const probes = {
    onChanged: vi.fn(),
    onHoverRevealChanged: vi.fn(),
    onAlwaysOnTopChanged: vi.fn(),
    getState: vi.fn(() => Promise.resolve(true)),
    getHoverReveal: vi.fn(() => Promise.resolve(true)),
    getAlwaysOnTop: vi.fn(() => Promise.resolve(false)),
  };
  window.api = { miniWindow: probes } as unknown as Window['api'];
  bindMiniWindowSync();
  return probes;
}

describe('bindMiniWindowSync', () => {
  it('挂上时三项各查一次当前值，查到的写进 settingsStore', async () => {
    const probes = bindMini();
    await vi.waitFor(() =>
      expect(stores.settingsSetState).toHaveBeenCalledTimes(3)
    );
    expect(stores.settingsSetState).toHaveBeenCalledWith({ miniOpen: true });
    expect(stores.settingsSetState).toHaveBeenCalledWith({
      miniHoverReveal: true,
    });
    expect(stores.settingsSetState).toHaveBeenCalledWith({
      miniAlwaysOnTop: false,
    });
    expect(probes.getState).toHaveBeenCalledTimes(1);
    expect(probes.getHoverReveal).toHaveBeenCalledTimes(1);
    expect(probes.getAlwaysOnTop).toHaveBeenCalledTimes(1);
  });

  it('主进程推来哪一项，哪一项的新值写进 settingsStore', async () => {
    const probes = bindMini();
    await vi.waitFor(() =>
      expect(stores.settingsSetState).toHaveBeenCalledTimes(3)
    );
    probes.onChanged.mock.calls[0][0](false);
    probes.onHoverRevealChanged.mock.calls[0][0](false);
    probes.onAlwaysOnTopChanged.mock.calls[0][0](true);
    expect(stores.settingsSetState).toHaveBeenNthCalledWith(4, {
      miniOpen: false,
    });
    expect(stores.settingsSetState).toHaveBeenNthCalledWith(5, {
      miniHoverReveal: false,
    });
    expect(stores.settingsSetState).toHaveBeenNthCalledWith(6, {
      miniAlwaysOnTop: true,
    });
  });

  it('每一项都先订阅再查，查和订阅之间那一段的变化不会漏', () => {
    const probes = bindMini();
    expect(probes.onChanged.mock.invocationCallOrder[0]).toBeLessThan(
      probes.getState.mock.invocationCallOrder[0]
    );
    expect(
      probes.onHoverRevealChanged.mock.invocationCallOrder[0]
    ).toBeLessThan(probes.getHoverReveal.mock.invocationCallOrder[0]);
    expect(
      probes.onAlwaysOnTopChanged.mock.invocationCallOrder[0]
    ).toBeLessThan(probes.getAlwaysOnTop.mock.invocationCallOrder[0]);
  });

  it('没有 window.api 时什么都不做', () => {
    window.api = undefined;
    expect(() => bindMiniWindowSync()).not.toThrow();
    expect(stores.settingsSetState).not.toHaveBeenCalled();
  });
});
