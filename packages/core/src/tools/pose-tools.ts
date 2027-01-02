/**
 * @fileoverview AI 陪伴形象的演出工具。
 *
 * 提供两个工具供 Agent 在对话中自主驱动演出：
 * - ShowPoseTool: 一次调用同时指定立绘、动作与情绪气泡，立绘每轮必填
 * - GetCurrentPoseTool: 从 session 查询当前正在显示的立绘
 *
 * 术语统一为立绘、动作、情绪气泡三个词，分别对应 pose、motion、bubble 三个参数。
 * 立绘的持久化与演出事件的广播由 chat-service 在 show_pose 成功后处理，
 * 工具本身不维护任何运行时状态。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BUBBLE_NAMES,
  MOTION_NAMES,
  isBubbleName,
  isMotionName,
  type BubbleName,
  type MotionName,
} from '@persona/shared';
import { getAgentAssetsPoseDir } from '../util/paths.js';
import type { SessionManager } from '../session/session-manager.js';
import type { Tool, ToolResult } from './base.js';

/** 模型传入的原始参数，三个值在校验前都只是未知值 */
type ShowPoseInput = {
  pose?: unknown;
  motion?: unknown;
  bubble?: unknown;
};

type GetCurrentPoseInput = Record<string, unknown>;

/** 情绪气泡名单的一行展示，只列英文名，说明书与校验报错共用 */
const BUBBLE_ROSTER = BUBBLE_NAMES.join(' · ');

/** 动作名单的一行展示，只列英文名，与情绪气泡名单同构 */
const MOTION_ROSTER = MOTION_NAMES.join(' · ');

/** 工具说明原文，三份名单在构造时拼在末尾 */
const INSTRUCTIONS = `你的立绘显示在陪伴界面上，用户每一轮都能看到。你可以切换陪伴界面上的立绘，并可以同时播放动作和情绪气泡，让角色的情绪变化有可见的演出。你要确保当前的立绘、动作和情绪气泡能够反映你在当前对话中的情绪。

什么时候调用：
你当前的立绘、动作和情绪气泡要反映你的情绪，当你需要展示情绪时可以调用。

每轮怎么做：
- 先看上下文里的「当前立绘」，再判断这一轮你的情绪是什么
- 调用 show_pose 把立绘设成这一轮的情绪
- default 属于最正常的中性立绘，当你需要回归正常状态的时候就选择这个
- 情绪过去了、话题换了、事情说完了，或者只是普通的问答和闲聊，就回到 default
- 越夸张的立绘停留得越短，下一轮没有同样强的情绪就回到 default
- 同一轮里不要反复设定同一个立绘

参数怎么填：
- pose 填立绘的文件名字，从下方立绘清单里选
- motion 填动作，动作会让你的立绘动起来
- bubble 填情绪气泡，从下方情绪气泡名单里选，情绪气泡是头顶冒出的漫画情绪符号，显示约两秒自动消失
- 总的来说，pose 是你表达情绪的主要方式，motion 和 bubble 是在表达情绪的时候，可以作为立绘的辅助`;

/**
 * 从文件系统读取指定 Agent 所有可用的立绘名称。
 *
 * @returns 立绘名称数组，目录不存在时返回空数组
 */
function getAvailablePoses(agentId: string): string[] {
  const poseDir = getAgentAssetsPoseDir(agentId);
  if (!fs.existsSync(poseDir)) return [];

  return fs
    .readdirSync(poseDir)
    .filter((f) => /\.(png|jpg|jpeg|gif|webp)$/i.test(f))
    .sort()
    .map((f) => path.parse(f).name);
}

/**
 * 驱动陪伴演出的工具。
 *
 * 初始化时读取该 Agent 目录下的所有立绘文件，与 shared 的动作、情绪气泡名单一起拼进 description，
 * 使 LLM 在工具列表里就能看到完整说明书与三份名单。
 */
export class ShowPoseTool implements Tool<ShowPoseInput> {
  public name = 'show_pose';
  public description: string;
  public parameters = {
    type: 'object' as const,
    properties: {
      pose: {
        type: 'string',
        description:
          '本轮要显示的立绘名，从工具说明底部的立绘名单里选。每轮必填，情绪没变时填和上一轮相同的立绘名。',
      },
      motion: {
        type: 'string',
        enum: MOTION_NAMES,
        description: `同时播放的动作。${MOTION_NAMES.join('、')}四选一，不需要时省略。`,
      },
      bubble: {
        type: 'string',
        enum: BUBBLE_NAMES,
        description:
          '同时在头顶冒出的情绪气泡，显示约两秒自动消失。从工具说明底部的情绪气泡名单里选英文名，不需要时省略。',
      },
    },
  };

  /**
   * @param agentId - 关联的 Agent 唯一标识，用于读取可用立绘列表
   * @param sessionManager - Session 管理器，用于读取当前立绘做同名比对
   */
  constructor(
    private agentId: string,
    private sessionManager: SessionManager,
    private sessionId: string
  ) {
    const poses = getAvailablePoses(agentId);
    const poseList = poses.length > 0 ? poses.join('、') : '（无可用立绘）';
    this.description = `${INSTRUCTIONS}\n\n当前可用的立绘：${poseList}\n当前可用的动作：${MOTION_ROSTER}\n当前可用的情绪气泡：${BUBBLE_ROSTER}`;
  }

  /**
   * 执行三参数校验并拼装回话。
   *
   * 校验顺序是立绘存在性、动作枚举、情绪气泡名单，各自报错并列出可用名单。
   * 请求立绘与 session 当前立绘一致时回话说明立绘保持不变，
   * 动作与情绪气泡无论同名与否都说明已播放。
   *
   * @param params - 包含立绘、动作与情绪气泡的参数对象，三者至少一个
   * @returns 操作结果，成功时 content 道出本次实际发生的全部演出
   */
  async execute(params: ShowPoseInput): Promise<ToolResult> {
    const poseArg: unknown = params.pose;
    const pose = typeof poseArg === 'string' && poseArg ? poseArg : undefined;
    const motionArg: unknown = params.motion;
    const motion = typeof motionArg === 'string' ? motionArg : undefined;
    const bubbleArg: unknown = params.bubble;
    const bubble = typeof bubbleArg === 'string' ? bubbleArg : undefined;

    if (!pose && !motion && !bubble) {
      return {
        success: false,
        content: '',
        error:
          '三个参数至少填一个：pose 设立绘，motion 播动作，bubble 冒情绪气泡。',
      };
    }

    if (pose) {
      const available = getAvailablePoses(this.agentId);
      if (!available.includes(pose)) {
        return {
          success: false,
          content: '',
          error:
            available.length === 0
              ? '当前 Agent 没有配置任何立绘'
              : `立绘 "${pose}" 不存在。可用立绘：${available.join('、')}`,
        };
      }
    }

    if (motion !== undefined && !isMotionName(motion)) {
      return {
        success: false,
        content: '',
        error: `动作 "${motion}" 不存在。可用动作：${MOTION_NAMES.join('、')}`,
      };
    }

    if (bubble !== undefined && !isBubbleName(bubble)) {
      return {
        success: false,
        content: '',
        error: `情绪气泡 "${bubble}" 不存在。可用情绪气泡：${BUBBLE_ROSTER}`,
      };
    }

    return {
      success: true,
      content: this.reply(pose, motion, bubble),
    };
  }

  /**
   * 拼装成功回话，道出本次实际发生的全部演出。
   *
   * 同名回话只确认本轮立绘已设定并引导模型继续写文字，不出现劝阻再次调用的措辞。
   * 动作与情绪气泡一律道出英文名，与名单、参数值保持同一套写法。
   *
   * @param pose - 已校验的立绘名，缺省代表本次不设立绘
   * @returns 回话文本
   */
  private reply(
    pose: string | undefined,
    motion: MotionName | undefined,
    bubble: BubbleName | undefined
  ): string {
    const effects = [
      motion ? { done: `播放动作 ${motion}`, replay: `动作 ${motion}` } : null,
      bubble
        ? { done: `冒情绪气泡 ${bubble}`, replay: `情绪气泡 ${bubble}` }
        : null,
    ].filter(
      (effect): effect is { done: string; replay: string } => effect !== null
    );

    const session = this.sessionManager.getSession(this.sessionId);
    if (pose && pose === (session?.currentPose ?? 'default')) {
      const replayed = effects.map((effect) => effect.replay).join(' 与 ');
      return replayed
        ? `当前立绘已是${pose}，保持不变，重新播放了${replayed}。`
        : `当前立绘已是${pose}，保持不变，本轮立绘已设定。请继续用文字回复用户。`;
    }

    const parts = [
      ...(pose ? [`已切换立绘为${pose}`] : []),
      ...effects.map((effect) => effect.done),
    ];
    return `${parts.join('，')}。演出已生效，请继续用文字回复用户。`;
  }
}

/**
 * 查询当前立绘的工具。
 *
 * 从 session 元数据读取当前正在显示的立绘名称。
 * session 中无记录时 fallback 到 'default'。
 */
export class GetCurrentPoseTool implements Tool<GetCurrentPoseInput> {
  public name = 'get_current_pose';
  public description = '查询当前正在显示的立绘名。调用后返回当前立绘的名字。';
  public parameters = {
    type: 'object' as const,
    properties: {},
  };

  /** @param sessionManager - Session 管理器，用于读取 session 元数据 */
  constructor(
    private sessionManager: SessionManager,
    private sessionId: string
  ) {}

  /**
   * 执行立绘查询。
   *
   * @param _params - 无实际参数
   * @returns 操作结果，成功时 content 包含当前立绘名称
   */
  async execute(_params: GetCurrentPoseInput): Promise<ToolResult> {
    const session = this.sessionManager.getSession(this.sessionId);
    const current = session?.currentPose ?? 'default';

    return {
      success: true,
      content: `当前立绘：${current}`,
    };
  }
}
