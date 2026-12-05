// @vitest-environment jsdom
/**
 * @fileoverview 小窗四项设置的测试：默认值、持久化、小窗呼吸和聊天呼吸互不影响、改档位会告诉主进程、改悬停显示只是报给主进程。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const setScale = vi.hoisted(() => vi.fn());
const setHoverReveal = vi.hoisted(() => vi.fn());

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  setScale.mockClear();
  setHoverReveal.mockClear();
  window.api = {
    log: vi.fn(),
    miniWindow: { setScale, setHoverReveal },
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

describe('settingsStore 的小窗四项', () => {
  it('默认值是 half、true、true 和 1', async () => {
    const s = (await loadStore()).getState();
    expect(s.miniSpriteCrop).toBe('half');
    expect(s.miniBreathEnabled).toBe(true);
    expect(s.miniHoverReveal).toBe(true);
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
    store.getState().setMiniHoverReveal(false);
    expect(setHoverReveal).toHaveBeenCalledWith(false);
    expect(store.getState().miniHoverReveal).toBe(true);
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
    expect(persisted()).not.toHaveProperty('miniHoverReveal');
  });

  it('改档位会把新档位报给主进程', async () => {
    const store = await loadStore();
    store.getState().setMiniScale(0.7);
    expect(setScale).toHaveBeenCalledWith(0.7);
    expect(store.getState().miniScale).toBe(0.7);
  });
});
