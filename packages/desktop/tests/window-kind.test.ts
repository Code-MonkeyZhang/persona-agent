// @vitest-environment jsdom
/**
 * @fileoverview 窗口身份与发起者身份的测试。
 * 窗口身份看地址带不带 window=mini，发起者身份在主窗口是设备 id，在小窗是设备 id 加后缀。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

beforeEach(() => {
  vi.resetModules();
});

/** 改地址以后重新加载模块，窗口身份是模块加载时算的 */
async function loadWindowKind(search: string): Promise<'main' | 'mini'> {
  window.history.replaceState(null, '', `/${search}`);
  vi.resetModules();
  const mod = await import('../src/renderer/lib/window-kind');
  return mod.WINDOW_KIND;
}

describe('WINDOW_KIND', () => {
  it('地址没有参数时是主窗口', async () => {
    expect(await loadWindowKind('')).toBe('main');
  });

  it('地址带 window=mini 时是小窗', async () => {
    expect(await loadWindowKind('?window=mini')).toBe('mini');
  });

  it('地址带别的值时算主窗口', async () => {
    expect(await loadWindowKind('?window=other')).toBe('main');
  });

  it('参数混在别的参数里也认得出来', async () => {
    expect(await loadWindowKind('?foo=1&window=mini&bar=2')).toBe('mini');
  });
});

describe('getInitiatorDeviceId', () => {
  it('主窗口里就是设备 id', async () => {
    await loadWindowKind('');
    const { getOrCreateDeviceId, getInitiatorDeviceId } =
      await import('../src/renderer/lib/device-id');
    expect(getInitiatorDeviceId()).toBe(getOrCreateDeviceId());
  });

  it('小窗里是设备 id 加后缀，设备 id 本身不变', async () => {
    await loadWindowKind('?window=mini');
    const { getOrCreateDeviceId, getInitiatorDeviceId } =
      await import('../src/renderer/lib/device-id');
    expect(getInitiatorDeviceId()).toBe(`${getOrCreateDeviceId()}:mini`);
    expect(localStorage.getItem('deviceId')).toBe(getOrCreateDeviceId());
  });
});
