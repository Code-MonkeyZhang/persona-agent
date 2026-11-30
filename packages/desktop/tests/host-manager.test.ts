/**
 * @fileoverview HostManager.restartLocal 的测试，假的 provider 给地址，握手打不到真服务，临时目录充数据目录。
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
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HostManager } from '../src/main/host/host-manager';
import type { LocalHostProvider } from '../src/main/host/local-host-provider';

const FIRST = 'http://localhost:40001';
const SECOND = 'http://localhost:40002';
const REMOTE = { hostId: 'remote-1', address: 'http://10.0.0.5:3000' };

let dataDir: string;
let start: Mock<[], Promise<string | null>>;
let manager: HostManager;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'persona-host-'));
  // 握手打不到真服务，直接给失败，本机身份退回清单里的空值
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
  start = vi.fn<[], Promise<string | null>>().mockResolvedValue(FIRST);
  manager = new HostManager(
    { start } as unknown as LocalHostProvider,
    dataDir,
    () => {}
  );
});

afterEach(() => {
  manager.closeCache();
  vi.unstubAllGlobals();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('HostManager.restartLocal', () => {
  it('当前连着本机时当前连接跟着换到新地址', async () => {
    await manager.ensureLocal();
    expect(manager.getSnapshot().current.address).toBe(FIRST);

    start.mockResolvedValueOnce(SECOND);
    await manager.restartLocal();

    const { current, local } = manager.getSnapshot();
    expect(local).toEqual({ hostId: '', address: SECOND, status: 'connected' });
    expect(current).toBe(local);
  });

  it('连着远程主机时只换本机那条，当前连接不动', async () => {
    await manager.ensureLocal();
    await manager.switchHost(REMOTE.hostId, REMOTE.address);
    expect(manager.getSnapshot().current.hostId).toBe(REMOTE.hostId);

    start.mockResolvedValueOnce(SECOND);
    await manager.restartLocal();

    const { current, local } = manager.getSnapshot();
    expect(current.hostId).toBe(REMOTE.hostId);
    expect(current.address).toBe(REMOTE.address);
    expect(local.address).toBe(SECOND);
  });

  it('服务拉不起来时本机连接落到断连', async () => {
    await manager.ensureLocal();

    start.mockResolvedValueOnce(null);
    await manager.restartLocal();

    expect(manager.getSnapshot().local).toEqual({
      hostId: '',
      address: null,
      status: 'disconnected',
    });
  });
});
