/**
 * @fileoverview show_pose 工具测试：三参数校验、回话文案与说明书口径。
 */

import { describe, it, expect, beforeAll, afterAll, mock } from 'bun:test';
import * as fs from 'node:fs';
import { rmTempDir } from './temp-cleanup.js';
import * as path from 'node:path';
import * as os from 'node:os';
import { BUBBLE_NAMES, MOTION_NAMES } from '@persona/shared';

/** 临时测试目录 */
let tempDir: string;

/** Mock 路径模块，pose 目录指向临时目录 */
mock.module('../src/util/paths.js', () => ({
  getAgentAssetsPoseDir: (id: string) =>
    path.join(tempDir, 'agents', id, 'pose'),
}));

import { GetCurrentPoseTool, ShowPoseTool } from '../src/tools/pose-tools.js';
import type { SessionManager } from '../src/session/session-manager.js';

/**
 * 构造返回固定 currentPose 的 SessionManager 桩。
 *
 * @param currentPose - 会话当前立绘，undefined 模拟无 session 记录
 * @returns 可直接传入 ShowPoseTool 的桩对象
 */
function fakeSessionManager(currentPose?: string): SessionManager {
  return {
    getSession: () => (currentPose === undefined ? undefined : { currentPose }),
  } as unknown as SessionManager;
}

describe('ShowPoseTool', () => {
  /** 初始化临时目录并造三个立绘资产 */
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pose-tools-test-'));
    const poseDir = path.join(tempDir, 'agents', 'a1', 'pose');
    fs.mkdirSync(poseDir, { recursive: true });
    fs.writeFileSync(path.join(poseDir, 'default.png'), 'x');
    fs.writeFileSync(path.join(poseDir, '开心.png'), 'x');
    fs.writeFileSync(path.join(poseDir, '非常开心.png'), 'x');
  });

  /** 清理临时目录 */
  afterAll(() => {
    rmTempDir(tempDir);
  });

  /** 测试：说明书写明每轮设立绘、情绪过去后回到 default、不反复设定，三行名单齐备，旧的克制措辞已退场 */
  it('should describe per-turn usage with three rosters', () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager('开心'), 's1');
    expect(tool.description).toContain('调用 show_pose 把立绘设成这一轮的情绪');
    expect(tool.description).toContain(
      '情绪过去了、话题换了、事情说完了，或者只是普通的问答和闲聊，就回到 default'
    );
    expect(tool.description).toContain('同一轮里不要反复设定同一个立绘');
    expect(tool.description).not.toContain('只在情绪发生变化时调用一次');
    expect(tool.description).not.toContain('无需重复切换');
    expect(tool.description).toContain(
      '当前可用的立绘：default、开心、非常开心'
    );
    expect(tool.description).toContain(
      `当前可用的动作：${MOTION_NAMES.join(' · ')}`
    );
    expect(tool.description).toContain(
      `当前可用的情绪气泡：${BUBBLE_NAMES.join(' · ')}`
    );
    for (const name of MOTION_NAMES) {
      expect(tool.description).toContain(name);
    }
  });

  /** 测试：参数定义的动作与气泡枚举直接取自 shared 名单 */
  it('should derive parameter enums from shared rosters', () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager(), 's1');
    expect(tool.parameters.properties).toMatchObject({
      motion: { enum: MOTION_NAMES },
      bubble: { enum: BUBBLE_NAMES },
    });
    expect(tool.parameters).not.toHaveProperty('required');
  });

  /** 测试：三参数全空时报错并说明用法 */
  it('should reject an empty call with usage hint', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager(), 's1');
    const result = await tool.execute({});
    expect(result.success).toBe(false);
    expect(result.error).toContain('三个参数至少填一个');
  });

  /** 测试：设立绘加动作加情绪气泡时回话道出全部演出 */
  it('should narrate every requested effect on success', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager('开心'), 's1');
    const result = await tool.execute({
      pose: '非常开心',
      motion: 'heart-beat',
      bubble: 'flutter',
    });
    expect(result.success).toBe(true);
    expect(result.content).toBe(
      '已切换立绘为非常开心，播放动作 heart-beat，冒情绪气泡 flutter。演出已生效，请继续用文字回复用户。'
    );
  });

  /** 测试：只设立绘时回话只道设立绘 */
  it('should narrate only the face change when no effect is requested', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager('开心'), 's1');
    const result = await tool.execute({ pose: '非常开心' });
    expect(result.success).toBe(true);
    expect(result.content).toBe(
      '已切换立绘为非常开心。演出已生效，请继续用文字回复用户。'
    );
  });

  /** 测试：不设立绘只播演出时回话不提立绘 */
  it('should narrate effects only when pose is omitted', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager('开心'), 's1');
    const result = await tool.execute({
      motion: 'happy-bounce',
      bubble: 'happy',
    });
    expect(result.success).toBe(true);
    expect(result.content).toBe(
      '播放动作 happy-bounce，冒情绪气泡 happy。演出已生效，请继续用文字回复用户。'
    );
  });

  /** 测试：请求立绘与当前一致时说明立绘保持不变且动作气泡已重播，裸同名回话引导继续写文字 */
  it('should keep the pose and replay effects for a same-pose call', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager('开心'), 's1');
    const replay = await tool.execute({
      pose: '开心',
      motion: 'happy-bounce',
      bubble: 'happy',
    });
    expect(replay.success).toBe(true);
    expect(replay.content).toBe(
      '当前立绘已是开心，保持不变，重新播放了动作 happy-bounce 与 情绪气泡 happy。'
    );

    const bare = await tool.execute({ pose: '开心' });
    expect(bare.content).toBe(
      '当前立绘已是开心，保持不变，本轮立绘已设定。请继续用文字回复用户。'
    );
  });

  /** 测试：session 无记录时默认立绘视为当前立绘 */
  it('should treat default as current when session has no pose record', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager(undefined), 's1');
    const result = await tool.execute({ pose: '开心' });
    expect(result.success).toBe(true);
    expect(result.content).toContain('已切换立绘为开心');
  });

  /** 测试：查询当前立绘时回话带立绘名，无记录时回落 default */
  it('should report the current pose name', async () => {
    const known = await new GetCurrentPoseTool(
      fakeSessionManager('无奈'),
      's1'
    ).execute({});
    expect(known.content).toBe('当前立绘：无奈');

    const fallback = await new GetCurrentPoseTool(
      fakeSessionManager(undefined),
      's1'
    ).execute({});
    expect(fallback.content).toBe('当前立绘：default');
  });

  /** 测试：未知立绘返回带可用列表的错误 */
  it('should reject unknown pose with available list', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager(), 's1');
    const result = await tool.execute({ pose: '难过' });
    expect(result.success).toBe(false);
    expect(result.error).toBe(
      '立绘 "难过" 不存在。可用立绘：default、开心、非常开心'
    );
  });

  /** 测试：未知动作返回带枚举名单的错误 */
  it('should reject unknown motion with enum list', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager(), 's1');
    const result = await tool.execute({ motion: 'angry-jump' });
    expect(result.success).toBe(false);
    expect(result.error).toBe(
      `动作 "angry-jump" 不存在。可用动作：${MOTION_NAMES.join('、')}`
    );
  });

  /** 测试：未知情绪气泡返回带名单的错误，名单只列英文名 */
  it('should reject unknown bubble with english-only roster', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager(), 's1');
    const result = await tool.execute({ bubble: 'star' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('情绪气泡 "star" 不存在');
    expect(result.error).toContain(`可用情绪气泡：${BUBBLE_NAMES.join(' · ')}`);
    expect(result.error).not.toContain('thinking');
  });

  /** 测试：校验顺序是立绘、动作、情绪气泡，先错先报 */
  it('should report the first failing parameter in order', async () => {
    const tool = new ShowPoseTool('a1', fakeSessionManager(), 's1');
    const result = await tool.execute({
      pose: '难过',
      motion: 'angry-jump',
      bubble: 'star',
    });
    expect(result.error).toContain('立绘 "难过" 不存在');
  });

  /** 测试：无立绘资产时设立绘报错，只播演出不受影响 */
  it('should fail pose change but allow effects when agent has no pose assets', async () => {
    const tool = new ShowPoseTool('a2', fakeSessionManager(), 's1');
    const face = await tool.execute({ pose: '开心' });
    expect(face.success).toBe(false);
    expect(face.error).toContain('没有配置任何立绘');

    const effect = await tool.execute({ motion: 'sad-sink' });
    expect(effect.success).toBe(true);
  });
});
