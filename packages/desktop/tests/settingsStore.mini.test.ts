// @vitest-environment jsdom
/**
 * @fileoverview 小窗设置的测试：默认值、持久化、小窗呼吸和聊天呼吸互不影响、改档位会告诉主进程、开关悬停显示和小窗置顶三项只是报给主进程。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const setScale = vi.hoisted(() => vi.fn());
const setHoverReveal = vi.hoisted(() => vi.fn());
const setAlwaysOnTop = vi.hoisted(() => vi.fn());
const toggle = vi.hoisted(() => vi.fn());
const close = vi.hoisted(() => vi.fn());

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  setScale.mockClear();
  setHoverReveal.mockClear();
  setAlwaysOnTop.mockClear();
  toggle.mockClear();
  close.mockClear();
  window.api = {
    log: vi.fn(),
    miniWindow: { setScale, setHoverReveal, setAlwaysOnTop, toggle, close },
  } as unknown as Window['api'];
});

/** 每个用例重新加载 store，让它从空的 localStorage 起步 */
async function loadStore(): Promise<
  typeof import('../src/renderer/stores/settingsStore').useSettingsStore
> {
  const mod = await import('../src/renderer/stores/settingsStore');
  return mod.useSettingsStore;
}

function persisted(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem('settings-store')!).state;
}

describe('settingsStore 的小窗设置', () => {
  it('默认值是半身、呼吸开、悬停显示关、小窗置顶关、小窗关和档位 1', async () => {
    const s = (await loadStore()).getState();
    expect(s.miniSpriteCrop).toBe('half');
    expect(s.miniBreathEnabled).toBe(true);
    expect(s.miniHoverReveal).toBe(false);
    expect(s.miniAlwaysOnTop).toBe(false);
    expect(s.miniOpen).toBe(false);
    expect(s.miniScale).toBe(1);
  });

  it('调 setter 以后持久化的 JSON 含立绘形态、呼吸和档位三项', async () => {
    const store = await loadStore();
    store.getState().setMiniSpriteCrop('contain');
    store.getState().setMiniBreathEnabled(false);
    store.getState().setMiniScale(1.15);
    expect(persisted()).toMatchObject({
      miniSpriteCrop: 'contain',
      miniBreathEnabled: false,
      miniScale: 1.15,
    });
  });

  it('改悬停显示只是报给主进程，自己不先改也不存进 localStorage', async () => {
    const store = await loadStore();
    store.getState().setMiniHoverReveal(true);
    expect(setHoverReveal).toHaveBeenCalledWith(true);
    expect(store.getState().miniHoverReveal).toBe(false);
    expect(localStorage.getItem('settings-store')).toBeNull();
  });

  it('改小窗置顶只是报给主进程，自己不先改也不存进 localStorage', async () => {
    const store = await loadStore();
    store.getState().setMiniAlwaysOnTop(true);
    expect(setAlwaysOnTop).toHaveBeenCalledWith(true);
    expect(store.getState().miniAlwaysOnTop).toBe(false);
    expect(localStorage.getItem('settings-store')).toBeNull();
  });

  it('改小窗的开关只是报给主进程，开走切换关走隐藏，自己不先改', async () => {
    const store = await loadStore();
    store.getState().setMiniOpen(true);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    store.getState().setMiniOpen(false);
    expect(close).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(store.getState().miniOpen).toBe(false);
    expect(localStorage.getItem('settings-store')).toBeNull();
  });

  it('改小窗的呼吸不动聊天的呼吸，反过来也不动', async () => {
    const store = await loadStore();
    store.getState().setMiniBreathEnabled(false);
    expect(store.getState().breathEnabled).toBe(true);
    store.getState().setBreathEnabled(false);
    store.getState().setMiniBreathEnabled(true);
    expect(persisted()).toMatchObject({
      breathEnabled: false,
      miniBreathEnabled: true,
    });
  });

  it('主进程里的三项镜像都不进 localStorage', async () => {
    const store = await loadStore();
    store.getState().setMiniSpriteCrop('contain');
    expect(persisted()).not.toHaveProperty('miniHoverReveal');
    expect(persisted()).not.toHaveProperty('miniAlwaysOnTop');
    expect(persisted()).not.toHaveProperty('miniOpen');
  });

  it('改档位会把新档位报给主进程', async () => {
    const store = await loadStore();
    store.getState().setMiniScale(0.7);
    expect(setScale).toHaveBeenCalledWith(0.7);
    expect(store.getState().miniScale).toBe(0.7);
  });
});
