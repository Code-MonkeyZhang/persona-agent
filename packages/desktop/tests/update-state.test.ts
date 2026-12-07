/**
 * @fileoverview 更新流程纯状态机的转移测试，每种事件各测接得住与接不住的分支，接不住时原样返回同一个对象。
 */

import { describe, it, expect } from 'vitest';
import { reduceUpdateStatus } from '../src/main/update-state';
import type { UpdateStatus } from '@shared/api';

const OFFLINE = {
  kind: 'library',
  message: 'net::ERR_INTERNET_DISCONNECTED',
} as const;

const idle: UpdateStatus = { state: 'idle' };
const checking: UpdateStatus = { state: 'checking' };
const upToDate: UpdateStatus = { state: 'upToDate' };
const available: UpdateStatus = { state: 'available', version: '1.21.0' };
const downloading: UpdateStatus = {
  state: 'downloading',
  version: '1.21.0',
  progress: 0,
};
const downloaded: UpdateStatus = { state: 'downloaded', version: '1.21.0' };
const restarting: UpdateStatus = { state: 'restarting', version: '1.21.0' };
const checkFailed: UpdateStatus = {
  state: 'error',
  step: 'check',
  failure: OFFLINE,
};
const downloadFailed: UpdateStatus = {
  state: 'error',
  step: 'download',
  failure: OFFLINE,
};
const installFailed: UpdateStatus = {
  state: 'error',
  step: 'install',
  failure: OFFLINE,
};

describe('reduceUpdateStatus', () => {
  describe('check', () => {
    it.each([
      ['idle', idle],
      ['upToDate', upToDate],
      ['available', available],
      ['checkFailed', checkFailed],
    ])('从 %s 进入检查中', (_, status) => {
      expect(reduceUpdateStatus(status, { type: 'check' })).toEqual({
        state: 'checking',
      });
    });

    it.each([
      ['checking', checking],
      ['downloading', downloading],
      ['downloaded', downloaded],
      ['restarting', restarting],
      ['downloadFailed', downloadFailed],
      ['installFailed', installFailed],
    ])('从 %s 拦下', (_, status) => {
      expect(reduceUpdateStatus(status, { type: 'check' })).toBe(status);
    });
  });

  describe('available 与 upToDate', () => {
    it.each([
      ['checking', checking],
      ['idle', idle],
      ['upToDate', upToDate],
      ['checkFailed', checkFailed],
    ])('检查的结果从 %s 落到发现新版本', (_, status) => {
      expect(
        reduceUpdateStatus(status, { type: 'available', version: '1.21.0' })
      ).toEqual(available);
    });

    it.each([
      ['checking', checking],
      ['idle', idle],
      ['upToDate', upToDate],
      ['checkFailed', checkFailed],
    ])('检查的结果从 %s 落到已是最新', (_, status) => {
      expect(reduceUpdateStatus(status, { type: 'upToDate' })).toEqual(
        upToDate
      );
    });

    it('已是最新再查到已是最新不算一次变化', () => {
      expect(reduceUpdateStatus(upToDate, { type: 'upToDate' })).toBe(upToDate);
    });

    it.each([
      ['available', available],
      ['downloading', downloading],
      ['downloaded', downloaded],
      ['restarting', restarting],
      ['downloadFailed', downloadFailed],
      ['installFailed', installFailed],
    ])('用户手里没处理完时从 %s 拦下', (_, status) => {
      expect(
        reduceUpdateStatus(status, { type: 'available', version: '1.22.0' })
      ).toBe(status);
      expect(reduceUpdateStatus(status, { type: 'upToDate' })).toBe(status);
    });
  });

  describe('ignored', () => {
    it.each([
      ['available', available],
      ['downloading', downloading],
      ['downloaded', downloaded],
    ])('从 %s 回到未检查', (_, status) => {
      expect(reduceUpdateStatus(status, { type: 'ignored' })).toEqual({
        state: 'idle',
      });
    });

    it.each([
      ['idle', idle],
      ['checking', checking],
      ['upToDate', upToDate],
      ['restarting', restarting],
      ['checkFailed', checkFailed],
      ['downloadFailed', downloadFailed],
      ['installFailed', installFailed],
    ])('从 %s 拦下', (_, status) => {
      expect(reduceUpdateStatus(status, { type: 'ignored' })).toBe(status);
    });
  });

  describe('download', () => {
    it('从发现新版本开始下载，进度从零起', () => {
      expect(
        reduceUpdateStatus(available, { type: 'download', version: '1.21.0' })
      ).toEqual(downloading);
    });

    it('下载失败后重新下载', () => {
      expect(
        reduceUpdateStatus(downloadFailed, {
          type: 'download',
          version: '1.21.0',
        })
      ).toEqual(downloading);
    });

    it.each([
      ['idle', idle],
      ['checking', checking],
      ['upToDate', upToDate],
      ['downloading', downloading],
      ['downloaded', downloaded],
      ['restarting', restarting],
      ['checkFailed', checkFailed],
      ['installFailed', installFailed],
    ])('从 %s 拦下', (_, status) => {
      expect(
        reduceUpdateStatus(status, { type: 'download', version: '1.21.0' })
      ).toBe(status);
    });
  });

  describe('progress', () => {
    it('取整后推进进度', () => {
      expect(
        reduceUpdateStatus(downloading, { type: 'progress', percent: 42.4 })
      ).toEqual({ state: 'downloading', version: '1.21.0', progress: 42 });
    });

    it('取整后没变时返回同一个对象', () => {
      const current: UpdateStatus = { ...downloading, progress: 42 };
      expect(
        reduceUpdateStatus(current, { type: 'progress', percent: 42.4 })
      ).toBe(current);
    });

    it.each([
      [-5, 0],
      [150, 100],
      [Number.NaN, 0],
      [Number.POSITIVE_INFINITY, 0],
    ])('%s 夹成 %s', (percent, expected) => {
      expect(
        reduceUpdateStatus(downloading, { type: 'progress', percent })
      ).toEqual({
        state: 'downloading',
        version: '1.21.0',
        progress: expected,
      });
    });

    it('不在下载中时拦下', () => {
      expect(
        reduceUpdateStatus(downloaded, { type: 'progress', percent: 50 })
      ).toBe(downloaded);
    });
  });

  describe('downloaded', () => {
    it('带着版本号落到下载完成', () => {
      expect(
        reduceUpdateStatus(
          { ...downloading, progress: 100 },
          { type: 'downloaded' }
        )
      ).toEqual(downloaded);
    });

    it.each([
      ['idle', idle],
      ['available', available],
      ['downloaded', downloaded],
      ['restarting', restarting],
      ['downloadFailed', downloadFailed],
    ])('不在下载中时从 %s 拦下', (_, status) => {
      expect(reduceUpdateStatus(status, { type: 'downloaded' })).toBe(status);
    });
  });

  describe('restart', () => {
    it.each([
      ['downloaded', downloaded],
      ['installFailed', installFailed],
    ])('从 %s 进入正在重启', (_, status) => {
      expect(
        reduceUpdateStatus(status, { type: 'restart', version: '1.21.0' })
      ).toEqual(restarting);
    });

    it.each([
      ['idle', idle],
      ['checking', checking],
      ['upToDate', upToDate],
      ['available', available],
      ['downloading', downloading],
      ['restarting', restarting],
      ['checkFailed', checkFailed],
      ['downloadFailed', downloadFailed],
    ])('从 %s 拦下', (_, status) => {
      expect(
        reduceUpdateStatus(status, { type: 'restart', version: '1.21.0' })
      ).toBe(status);
    });
  });

  describe('failed', () => {
    it.each([
      ['check', checking, checkFailed],
      ['download', downloading, downloadFailed],
      ['install', restarting, installFailed],
    ] as const)('%s 中失败落到对应步骤的失败', (step, status, expected) => {
      expect(
        reduceUpdateStatus(status, { type: 'failed', step, failure: OFFLINE })
      ).toEqual(expected);
    });

    it.each([
      ['检查失败落在下载中', downloading, 'check'],
      ['下载失败落在检查中', checking, 'download'],
      ['安装失败落在下载完成', downloaded, 'install'],
      ['检查失败落在未检查', idle, 'check'],
      ['下载失败落在发现新版本', available, 'download'],
    ] as const)('%s 时拦下', (_, status, step) => {
      expect(
        reduceUpdateStatus(status, { type: 'failed', step, failure: OFFLINE })
      ).toBe(status);
    });
  });
});
