/**
 * @fileoverview 浏览器工具与引擎共用的纯契约，不依赖运行环境。
 *
 * 错误码是引擎应答与工具层固定文案之间的约定。
 * 快照编号的识别与解析，引擎用它拼动作结果，时间线用它把编号换成元素名。
 */

/**
 * 引擎应答里会出现的错误码。
 * 前六个来自设计稿，failed 兜底引擎内部异常与入参错误。
 */
export const BROWSER_ERROR_CODES = [
  'unavailable',
  'stale_ref',
  'element_not_ready',
  'tab_closed',
  'outcome_unknown',
  'busy',
  'failed',
] as const;

export type BrowserErrorCode = (typeof BROWSER_ERROR_CODES)[number];

/** AI 快照里的编号的形状，形如 e12，iframe 里的形如 f1e3 */
const REF_SHAPE = String.raw`(?:f\d+)?e\d+`;

/** 快照行里编号的写法，形如 [ref=e12] */
const REF_IN_LINE = new RegExp(String.raw`\[ref=(${REF_SHAPE})\]`, 'g');

const BARE_REF = new RegExp(`^${REF_SHAPE}$`);

/** 这一行里的全部编号，没有编号时为空数组 */
export function snapshotRefsOf(line: string): string[] {
  return [...line.matchAll(REF_IN_LINE)].map((match) => match[1]!);
}

/** 值是不是一个裸的快照编号 */
export function isSnapshotRef(value: string): boolean {
  return BARE_REF.test(value);
}

/**
 * 解析编号所在的那一行，取元素的角色与名字。
 * 行形如 `- button "搜索" [ref=e12]:`，没有名字时名字为空串。
 * @param line - 编号所在的行
 */
export function parseRefLine(line: string): {
  role: string;
  name: string;
} {
  const match = /^\s*-\s*([a-z-]+)(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(line);
  if (!match) return { role: '', name: '' };
  return {
    role: match[1]!,
    // 名字按 JSON 的规则转义过，原样交回 JSON 解析
    name: match[2] ? (JSON.parse(`"${match[2]}"`) as string) : '',
  };
}
