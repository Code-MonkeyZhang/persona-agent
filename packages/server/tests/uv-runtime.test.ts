/**
 * @fileoverview uv-runtime 单元测试。
 * 覆盖 uv 的版本表、就绪判定和不依赖网络的纯函数。
 * 整条安装链路依赖网络和真实二进制，留真机验收。
 * 就绪判定用假的进程启动函数来测，不真的启动程序，每个平台的 CI 跑的都是同一条路。
 */

import { describe, it, expect } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildSyncArgs,
  canFindPython,
  type SpawnFn,
} from '../src/util/uv-runtime.js';
import {
  UV_RELEASES,
  findUvBinary,
  findUvRelease,
} from '../src/util/uv-installer.js';

describe('uv release table', () => {
  /** Node 报出的芯片名和系统名，对应到 uv 发布物文件名里的写法 */
  const archOf: Record<string, string> = { arm64: 'aarch64', x64: 'x86_64' };
  const osOf: Record<string, string> = {
    darwin: 'apple-darwin',
    win32: 'pc-windows-msvc',
    linux: 'unknown-linux-gnu',
  };

  it('covers exactly the six supported platform and arch combinations', () => {
    expect([...UV_RELEASES.keys()].sort()).toEqual([
      'darwin-arm64',
      'darwin-x64',
      'linux-arm64',
      'linux-x64',
      'win32-arm64',
      'win32-x64',
    ]);
  });

  it('names each file after its platform and records a 64 digit hex sha256', () => {
    for (const key of UV_RELEASES.keys()) {
      const [os, arch] = key.split('-');
      const release = findUvRelease(os, arch);
      expect(release).not.toBeNull();
      expect(release?.file).toMatch(/^uv-.+\.(tar\.gz|zip)$/);
      expect(release?.file).toContain(`uv-${archOf[arch]}-${osOf[os]}.`);
      expect(release?.file.endsWith('.zip')).toBe(os === 'win32');
      expect(release?.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('finds a release for the machine running the test', () => {
    const release = findUvRelease(process.platform, process.arch);
    expect(UV_RELEASES.get(`${process.platform}-${process.arch}`)).toBe(
      release
    );
  });

  it('returns null for a combination that is not in the table', () => {
    expect(findUvRelease('freebsd', 'x64')).toBeNull();
    expect(findUvRelease('linux', 'arm')).toBeNull();
  });
});

/**
 * 就绪判定把启动进程的函数当参数接收，这里传假的，只记下调用并按给定的退出码结束。
 * 不靠真的启动一个脚本冒充 uv，Windows 上没有 shell 也能跑同样的断言。
 */
describe('canFindPython', () => {
  /** 就绪判定发给 uv 的命令行，不让 uv 联网，也不让它认项目目录 */
  const PROBE_ARGS = [
    '--no-python-downloads',
    'python',
    'find',
    '3.12',
    '--no-project',
  ];
  /** 一个不存在的路径，假的启动函数不会真的用它启动程序 */
  const BIN = path.join(os.tmpdir(), 'fake-uv');

  /** 假的启动函数，记下每一次调用，并按给定的退出码和错误输出结束 */
  function fakeSpawn(code: number | null, stderr = '') {
    const calls: Array<{ bin: string; args: string[] }> = [];
    const fn: SpawnFn = async (bin, args) => {
      calls.push({ bin, args });
      return { code, stdout: '', stderr };
    };
    return { fn, calls };
  }

  it('is true when uv finds Python and exits with code 0', async () => {
    const spawn = fakeSpawn(0);
    expect(await canFindPython(BIN, spawn.fn)).toBe(true);
    expect(spawn.calls).toEqual([{ bin: BIN, args: PROBE_ARGS }]);
  });

  it('is false when uv cannot find Python and exits with a non-zero code', async () => {
    const spawn = fakeSpawn(2, 'No interpreter found for Python 3.12');
    expect(await canFindPython(BIN, spawn.fn)).toBe(false);
  });

  it('is false when uv is too old to know the command', async () => {
    // 老版本的 uv 不认识这条命令，报参数错误并以 2 退出
    const spawn = fakeSpawn(2, 'error: unexpected argument');
    expect(await canFindPython(BIN, spawn.fn)).toBe(false);
  });

  it('is false when the process cannot be started', async () => {
    const fn: SpawnFn = async () => {
      throw new Error('spawn uv ENOENT');
    };
    expect(await canFindPython(BIN, fn)).toBe(false);
  });

  it('is false when there is no uv at the given path', async () => {
    expect(
      await canFindPython(path.join(os.tmpdir(), 'no-such-uv'))
    ).toBe(false);
  });
});

describe('buildSyncArgs', () => {
  /** 建一个临时目录，测试结束统一清理。 */
  const makeTempDir = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uv-sync-args-'));
    return dir;
  };

  it('returns bare sync when .python-version exists in the MCP dir', () => {
    const dir = makeTempDir();
    try {
      fs.writeFileSync(path.join(dir, '.python-version'), '3.12\n');
      expect(buildSyncArgs(dir)).toEqual(['sync']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('appends the default python pin when .python-version is missing', () => {
    const dir = makeTempDir();
    try {
      expect(buildSyncArgs(dir)).toEqual(['sync', '--python', '3.12']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('findUvBinary', () => {
  /** uv 程序在本机的文件名 */
  const binName = process.platform === 'win32' ? 'uv.exe' : 'uv';
  /** 建一个临时目录，测试结束统一清理。 */
  const makeTempDir = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uv-binary-'));
    return dir;
  };

  it('finds uv at the top level, where the Windows zip puts it', () => {
    const dir = makeTempDir();
    try {
      fs.writeFileSync(path.join(dir, binName), '');
      expect(findUvBinary(dir, 'uv-x86_64-pc-windows-msvc.zip')).toBe(
        path.join(dir, binName)
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('finds uv inside the folder that a tar.gz extracts into', () => {
    const dir = makeTempDir();
    try {
      const inner = path.join(dir, 'uv-x86_64-unknown-linux-gnu');
      fs.mkdirSync(inner);
      fs.writeFileSync(path.join(inner, binName), '');
      expect(findUvBinary(dir, 'uv-x86_64-unknown-linux-gnu.tar.gz')).toBe(
        path.join(inner, binName)
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns null when the archive was extracted without uv', () => {
    const dir = makeTempDir();
    try {
      // 压缩包里还有 uvx，应用不用它，只认 uv
      fs.writeFileSync(
        path.join(dir, process.platform === 'win32' ? 'uvx.exe' : 'uvx'),
        ''
      );
      expect(findUvBinary(dir, 'uv-x86_64-pc-windows-msvc.zip')).toBeNull();
      expect(
        findUvBinary(dir, 'uv-x86_64-unknown-linux-gnu.tar.gz')
      ).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
