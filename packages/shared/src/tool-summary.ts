/**
 * @fileoverview 工具调用参数的摘要与凭据掩码纯函数，desktop 与 server 共用
 * 掩码先于截断执行，Bash 命令可能携带凭据，顺序不能反
 */
import {
  BUBBLE_CN,
  MOTION_CN,
  isBubbleName,
  isMotionName,
} from './performance.js';
import { isSnapshotRef } from './browser.js';

/**
 * 浏览器条目 id，能力住在桌面端主进程的引擎里。
 * 追加在内置清单末尾，没改过分配的 Agent 自动获得。放在末尾是为了不打乱服务商的提示词缓存前缀。
 */
export const BROWSER_TOOLSET_ID = 'built_in_browser';

/**
 * 内置条目 id，顺序即工具页内置组的展示顺序。
 * built_in 前缀把内置与外部的名字空间结构性隔开，撞名从根上不可达。
 */
export const BUILTIN_TOOLSET_IDS = [
  'built_in_terminal',
  'built_in_files',
  'built_in_web',
  'built_in_pose',
  'built_in_memory',
  'built_in_task',
  BROWSER_TOOLSET_ID,
] as const;

/** 立绘条目 id，可见性按 Agent 资产现算 */
export const POSE_TOOLSET_ID = 'built_in_pose';

/** 定时任务条目 id，装配与分配解析都要单独认它 */
export const TASK_TOOLSET_ID = 'built_in_task';

/** 掩码替换用的固定星串，定长不泄露原始凭据长度 */
const MASK = '********';

const SENSITIVE_VALUE_RES: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bghp_[A-Za-z0-9]{20,}/g,
  /\bgho_[A-Za-z0-9]{20,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g,
];

const SENSITIVE_PAIR_RE =
  /(\b(?:token|password|api_key)\b["']?\s*[:=]\s*)(["']?)[^\s"',}]+\2/gi;

/**
 * 对文本里的凭据形态打码，值形态整段替换，键值对形态保留键只换值
 * @param text 待打码的原文
 */
export function maskSensitive(text: string): string {
  let out = text;
  for (const re of SENSITIVE_VALUE_RES) {
    out = out.replace(re, MASK);
  }
  return out.replace(SENSITIVE_PAIR_RE, `$1$2${MASK}$2`);
}

export function trunc(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

export function baseName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() || path;
}

function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * 剥掉工具全名的条目前缀，返回短名。
 * 全名格式为条目id__短名，按第一个双下划线切分，无前缀的原样返回。
 * @param toolName 工具全名或短名
 */
export function shortToolName(toolName: string): string {
  const sep = toolName.indexOf('__');
  return sep === -1 ? toolName : toolName.slice(sep + 2);
}

/**
 * 把工具入参对象压成一句参数摘要，供时间线行动向句与事件广播复用
 * 摘要只取关键参数字段，缺参返回空串由调用方走文案回退
 * @param toolName 工具实名
 * @param toolInput 解析后的入参对象
 * @param resolveRef 把快照编号换成元素名的回调，浏览器分组的点击与填写用它，缺省时摘要留编号
 */
export function summarizeToolInput(
  toolName: string,
  toolInput?: Record<string, unknown>,
  resolveRef?: (ref: string) => string | undefined
): string {
  if (!toolInput) return '';
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  let summary: string;
  switch (shortToolName(toolName)) {
    case 'read_file':
    case 'write_file':
    case 'edit_file':
      summary = str(toolInput['path']);
      break;
    case 'bash':
      summary = str(toolInput['command']);
      break;
    case 'bash_output':
    case 'bash_kill':
      summary = str(toolInput['bash_id']);
      break;
    case 'web_fetch':
      summary = hostnameFromUrl(str(toolInput['url']));
      break;
    case 'navigate':
      // 后退时没有网址，摘要为空，动向句只说正在打开
      summary = hostnameFromUrl(str(toolInput['url']));
      break;
    case 'snapshot':
    case 'read':
    case 'screenshot':
      summary = '';
      break;
    case 'click':
    case 'type': {
      // 换不到元素名时摘要留编号，动向句遇到裸编号退回通用文案
      const ref = str(toolInput['ref']);
      summary = resolveRef?.(ref) || ref;
      break;
    }
    case 'wait':
      summary = str(toolInput['text']);
      break;
    case 'scroll':
      summary = '';
      break;
    case 'show_pose': {
      const motion = toolInput['motion'];
      const bubble = toolInput['bubble'];
      summary = [
        str(toolInput['pose']),
        isMotionName(motion) ? MOTION_CN[motion] : str(motion),
        isBubbleName(bubble) ? BUBBLE_CN[bubble] : str(bubble),
      ]
        .filter(Boolean)
        .join(' ');
      break;
    }
    case 'get_current_pose':
      summary = '';
      break;
    default:
      summary = trunc(maskSensitive(JSON.stringify(toolInput)), 40);
      break;
  }
  return maskSensitive(summary);
}

/** stepPhrase 的文案函数最小形状，两端 i18n 的 t 都满足 */
export type NarrationTranslate = (
  key: string,
  opts?: Record<string, unknown>
) => string;

/** stepPhrase 的入参最小形状，两端 LiveStep 与 Thought 适配都结构兼容 */
export interface NarrationStep {
  tool: string;
  detail: string;
  toolTitle?: string;
}

/**
 * 单个步骤的自然语言动向句，三级取值链，模型自写短标题优先，
 * 查表翻译次之，未登记的第三方工具回退 正在执行 加短名，
 * 全名先剥条目前缀再查表，截断口径只剩 Bash 24。
 * 这是双端时间线动向句的唯一权威版本，desktop 直接 import，
 * mobile 在 react-native/src/lib/tool-summary.ts 维护整块镜像，两处改动需同步。
 * @param t 文案函数
 * @param step 待叙述的步骤
 */
export function stepPhrase<T extends NarrationStep>(
  t: NarrationTranslate,
  step: T
): string {
  if (step.toolTitle) return step.toolTitle;
  switch (shortToolName(step.tool)) {
    case '':
      return t('live.thinking');
    case 'read_file':
      return step.detail
        ? `${t('live.read')} ${baseName(step.detail)}`
        : t('live.readFallback');
    case 'write_file':
      return step.detail
        ? `${t('live.write')} ${baseName(step.detail)}`
        : t('live.writeFallback');
    case 'edit_file':
      return step.detail
        ? `${t('live.edit')} ${baseName(step.detail)}`
        : t('live.editFallback');
    case 'bash':
      return step.detail
        ? `${t('live.bash')} ${trunc(step.detail, 24)}`
        : t('live.bashFallback');
    case 'bash_output':
      return t('live.bashOutput');
    case 'bash_kill':
      return t('live.bashKill');
    case 'web_fetch':
      return step.detail
        ? `${t('live.webfetch')} ${step.detail}`
        : t('live.webfetchFallback');
    case 'navigate':
      return step.detail
        ? `${t('live.browserOpen')} ${step.detail}`
        : t('live.browserOpen');
    case 'snapshot':
      return t('live.browserSnapshot');
    case 'read':
      return t('live.browserRead');
    case 'screenshot':
      return t('live.browserScreenshot');
    case 'click':
      return clickOrType('live.browserClick', 'live.browserClickFallback');
    case 'type':
      return clickOrType('live.browserType', 'live.browserTypeFallback');
    case 'wait':
      return t('live.browserWait');
    case 'scroll':
      return t('live.browserScroll');
    case 'show_pose':
      return t('live.showPose');
    case 'get_current_pose':
      return t('live.getPose');
    default:
      return `${t('live.executing')} ${shortToolName(step.tool)}`;
  }

  /**
   * 点击与填写的动向句。摘要已是元素名时接在动词后面，
   * 摘要为空或还是裸编号时用通用文案，历史行没有编号表就是这种情况。
   */
  function clickOrType(verb: string, fallback: string): string {
    return step.detail && !isSnapshotRef(step.detail)
      ? `${t(verb)} ${step.detail}`
      : t(fallback);
  }
}
