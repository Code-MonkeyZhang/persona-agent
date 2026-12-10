/**
 * @fileoverview Agent App 清账记录测试
 * 覆盖记录与除名的读写回路、回收跳过已死编号、
 * 回收杀掉命令行匹配的活进程、身份对不上时只除名不杀、
 * 写入者还活着时进程与记录都保留、旧版记录按原规则回收。
 */
import { describe, it, expect, beforeAll, afterAll, mock } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

/** 临时 mcp 目录，清账记录落在里面 */
let mcpDir: string;

mock.module('../src/util/paths.js', () => ({
  getMcpDir: () => mcpDir,
}));

mock.module('../src/util/logger.js', () => ({
  Logger: {
    log: () => {},
  },
}));

import {
  recordAppPid,
  removeAppPids,
  readAppPidEntries,
  sweepStaleAppPids,
} from '../src/mcp/app-pid-ledger.js';

describe('app-pid-ledger', () => {
  beforeAll(() => {
    mcpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-pid-test-'));
  });

  afterAll(() => {
    fs.rmSync(mcpDir, { recursive: true, force: true });
  });

  it('records then removes entries by name', () => {
    recordAppPid('pomodoro-timer', 111, {
      command: 'uv',
      args: ['run', '--directory', '/srv/pomodoro'],
    });
    recordAppPid('health-manager', 222, { command: 'uv', cwd: '/srv/health' });

    expect(readAppPidEntries().map((e) => e.name).sort()).toEqual([
      'health-manager',
      'pomodoro-timer',
    ]);
    expect(readAppPidEntries().map((e) => e.hostPid)).toEqual([
      process.pid,
      process.pid,
    ]);

    removeAppPids(['pomodoro-timer']);
    expect(readAppPidEntries().map((e) => e.name)).toEqual(['health-manager']);

    removeAppPids(['health-manager']);
    expect(readAppPidEntries()).toEqual([]);
  });

  it('drops dead pid records without killing anything', async () => {
    recordAppPid('gone', 4194304, { command: 'uv', cwd: '/srv/gone' }, 4194304);

    await sweepStaleAppPids();

    expect(readAppPidEntries()).toEqual([]);
  });

  let sleeperSeq = 0;

  /**
   * 跨平台的活进程探子，用当前 bun 可执行文件跑一段内联待命脚本。
   * 身份标记直接写进脚本文本，命令行里原样可见，不依赖路径形态。
   * Windows 上 WMI 登记新进程的命令行有延迟，先等它稳定再进入回收。
   */
  async function spawnSleeper(): Promise<{ proc: Bun.Subprocess; marker: string }> {
    const marker = `app-pid-sleeper-${++sleeperSeq}`;
    const proc = Bun.spawn([
      process.execPath,
      '-e',
      `const marker = '${marker}'; setTimeout(() => process.exit(0), 60000);`,
    ]);
    await Bun.sleep(1500);
    return { proc, marker };
  }

  it('reaps a live process whose host is gone and command line matches the recorded dir', async () => {
    const { proc, marker } = await spawnSleeper();
    recordAppPid('sleeper', proc.pid, { command: 'uv', cwd: marker }, 4194304);

    await sweepStaleAppPids();

    expect(readAppPidEntries()).toEqual([]);
    const code = await Promise.race([
      proc.exited,
      new Promise((_, reject) => setTimeout(() => reject(new Error('still alive')), 3000)),
    ]);
    expect(code).toBeDefined();
  }, 15000);

  it('skips a live process whose identity does not match', async () => {
    const { proc } = await spawnSleeper();
    recordAppPid(
      'stranger',
      proc.pid,
      {
        command: 'uv',
        cwd: '/definitely/not/ours',
      },
      4194304
    );

    await sweepStaleAppPids();

    expect(readAppPidEntries()).toEqual([]);
    expect(proc.exitCode === null && proc.signalCode === null).toBe(true);
    proc.kill();
    await proc.exited;
  }, 15000);

  it('keeps a live process and its record while the host that recorded it is alive', async () => {
    const { proc, marker } = await spawnSleeper();
    recordAppPid('mine', proc.pid, { command: 'uv', cwd: marker });

    await sweepStaleAppPids();

    expect(readAppPidEntries()).toEqual([
      { name: 'mine', pid: proc.pid, dir: marker, hostPid: process.pid },
    ]);
    expect(proc.exitCode === null && proc.signalCode === null).toBe(true);
    proc.kill();
    await proc.exited;
    removeAppPids(['mine']);
  }, 15000);

  it('reaps a live process from a legacy record that carries no host pid', async () => {
    const { proc, marker } = await spawnSleeper();
    const runDir = path.join(mcpDir, 'run');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(
      path.join(runDir, 'app-pids.json'),
      JSON.stringify([{ name: 'legacy', pid: proc.pid, dir: marker }])
    );

    await sweepStaleAppPids();

    expect(readAppPidEntries()).toEqual([]);
    const code = await Promise.race([
      proc.exited,
      new Promise((_, reject) => setTimeout(() => reject(new Error('still alive')), 3000)),
    ]);
    expect(code).toBeDefined();
  }, 15000);
});
