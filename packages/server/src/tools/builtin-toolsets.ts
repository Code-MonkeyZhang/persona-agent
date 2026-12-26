/**
 * @fileoverview 内置工具集定义，七组条目的声明式清单。
 *
 * 定义是静态的，条目顺序即定义顺序。
 * 执行体按会话构造，create 收会话依赖返回实例，功能全名在这里统一加条目前缀，
 * 前缀知识不散进各工具类，二十一个既有类的接口边界零改动。
 */

import * as fs from 'node:fs';
import type { Tool } from './base.js';
import { ReadTool, WriteTool, EditTool } from './file-tools.js';
import { BashTool, BashOutputTool, BashKillTool } from './bash-tool.js';
import { WebFetchTool } from './webfetch/index.js';
import { ShowPoseTool, GetCurrentPoseTool } from './pose-tools.js';
import {
  MemoryWriteTool,
  MemoryUpdateTool,
  MemoryForgetTool,
  MemorySearchTool,
} from './memory-tools.js';
import {
  TaskCreateTool,
  TaskListTool,
  TaskUpdateTool,
  TaskDeleteTool,
} from './task-tools.js';
import type { SessionManager } from '../session/session-manager.js';
import { getAgentAssetsPoseDir } from '../util/paths.js';
import { Logger } from '../util/logger.js';
import { errorMessage } from '../util/errors.js';
import { toolRegistry } from './registry.js';
import type { RegistryEntry, RegistryFunction } from './registry.js';
import {
  BROWSER_TOOLSET_ID,
  POSE_TOOLSET_ID,
  TASK_TOOLSET_ID,
} from './tool-ids.js';
import {
  BrowserClickTool,
  BrowserNavigateTool,
  BrowserReadTool,
  BrowserScreenshotTool,
  BrowserScrollTool,
  BrowserSnapshotTool,
  BrowserTypeTool,
  BrowserWaitTool,
} from './browser/browser-tools.js';

export {
  BUILTIN_TOOLSET_IDS,
  POSE_TOOLSET_ID,
  TASK_TOOLSET_ID,
  BROWSER_TOOLSET_ID,
  effectiveToolNames,
} from './tool-ids.js';

export interface BuiltinToolDeps {
  workspaceDir: string;
  bashPath?: string;
  agentId: string;
  sessionId: string;
  sessionManager: SessionManager;
}

/** 中文是基底字段，En 后缀是英文覆盖字段。 */
export interface ToolsetDefinition {
  id: string;
  name: string;
  nameEn?: string;
  description: string;
  descriptionEn?: string;
  /** 详情页文档，透出给前端渲染。 */
  instructions: string;
  instructionsEn?: string;
  functions: {
    shortName: string;
    description: string;
    descriptionEn?: string;
  }[];
  create(deps: BuiltinToolDeps): Tool[];
}

export function toFullName(entryId: string, shortName: string): string {
  return `${entryId}__${shortName}`;
}

/**
 * 与 toFullName 成对。无双下划线返回 undefined，调用方按无前缀名字处理。
 * @param fullName 功能全名或无前缀名字
 */
export function splitFullName(
  fullName: string
): { entryId: string; shortName: string } | undefined {
  const sep = fullName.indexOf('__');
  if (sep === -1) return undefined;
  return {
    entryId: fullName.slice(0, sep),
    shortName: fullName.slice(sep + 2),
  };
}

function prefixed(id: string, tools: Tool[]): Tool[] {
  for (const tool of tools) {
    tool.name = toFullName(id, tool.name);
  }
  return tools;
}

const TERMINAL_INSTRUCTIONS = `## 能力说明

在独立的 shell 进程里执行命令并取回输出，适合构建、脚本执行与系统排查。

## 执行方式

- 前台执行会在命令结束后一次性返回全部输出
- 后台执行立即返回任务号，长时命令不阻塞会话
- 输出包含标准流与错误流，超长时自动截断并保留首尾

## 安全边界

- 每条命令有独立的超时，超时自动终止进程
- 涉及删除或系统修改的命令会在会话内先请求确认`;

const TERMINAL_INSTRUCTIONS_EN = `## What it does

Runs commands in a separate shell process and returns the output, suited to builds, scripts, and system inspection.

## How to use it

- Foreground runs return the full output once the command finishes
- Background runs return a job id immediately, so long commands never block the session
- Output merges the standard and error streams, and very long output is truncated keeping head and tail

## Safety

- Each command has its own timeout, and the process is terminated when it expires
- Destructive or system changing commands ask for confirmation in the session first`;

const FILES_INSTRUCTIONS = `## 能力说明

覆盖读取、写入与精确局部修改，是所有文件类任务的基础设施。

## 使用方式

- 读取按路径返回文本内容，超长文件自动分段
- 写入整份覆盖目标文件，编辑只替换匹配到的片段
- 编辑要求给出唯一的锚文本，多处匹配时拒绝执行

## 安全边界

- 路径限制在工作区内，越界访问会被拒绝
- 二进制文件不做内容编辑，只返回占位信息`;

const FILES_INSTRUCTIONS_EN = `## What it does

Covers reading, writing, and precise partial edits, the foundation for every file task.

## How to use it

- Reading returns text content by path, and very long files are chunked automatically
- Writing replaces the whole file, while editing replaces only the matched fragment
- Editing requires a unique anchor text, and refuses to run when the anchor matches multiple places

## Safety

- Paths are confined to the workspace, and out of bounds access is rejected
- Binary files are never content edited, and only a placeholder is returned`;

const WEB_INSTRUCTIONS = `## 能力说明

抓取网页并把正文转为文本，适合查资料、读文档与提取链接。

## 使用方式

- 给出完整 URL，返回去噪后的正文文本
- 重定向自动跟随，超时与体积有上限保护

## 安全边界

- 内网地址与非常规协议会被 SSRF 防护拦截`;

const WEB_INSTRUCTIONS_EN = `## What it does

Fetches a web page and turns its body into readable text, suited to research, reading docs, and extracting links.

## How to use it

- Give a full URL and get back the denoised body text
- Redirects are followed automatically, with timeout and size caps as protection

## Safety

- Intranet addresses and unusual protocols are blocked by SSRF protection`;

const POSE_INSTRUCTIONS = `## 能力说明

驱动陪伴角色的演出，换脸、身体动作与情绪气泡可以在一次调用里同时指定，让对话里的情绪变化在形象上看得见。

## 使用方式

- show_pose 收三个可选参数，pose 换立绘表情，motion 播身体动作，bubble 冒情绪气泡，至少填一个
- 情绪有起伏的地方就调用，一轮回复里可以调用多次，每次调用立刻生效
- 重复调用同一个表情不会重复换脸，但动作和气泡会重新播放，可以用来强调情绪
- get_current_pose 查询当前正在显示的表情
- 推荐搭配：开心配弹跳加高兴，喜欢配心跳加心动，难过配下沉加流泪，生气配跺脚加生气
- 坏例是整段回复只在开头调用一次，情绪一路在变脸却不变

## 安全边界

- 表情名、动作名、气泡名不存在时调用会被拒绝，报错里附带可用名单`;

const POSE_INSTRUCTIONS_EN = `## What it does

Drives the companion performance. A face change, a body motion, and an emotion bubble can be requested in one call, so mood changes in the conversation become visible on the character.

## How to use it

- show_pose takes three optional parameters, pose for the expression, motion for the body motion, and bubble for the emotion bubble, and at least one is required
- Call it wherever the mood shifts, several times per reply is fine, and every call takes effect at once
- Repeating the same expression does not replay the face change, but the motion and bubble play again, which works for emphasis
- get_current_pose queries which expression is showing now
- Suggested pairs: happy with bounce and happy, affection with heartbeat and flutter, sad with sink and tears, angry with stomp and angry
- The bad pattern is calling once at the start of a long reply while the mood keeps changing

## Safety

- Unknown expression, motion, or bubble names are rejected, and the error lists the valid names`;

const MEMORY_INSTRUCTIONS = `## 能力说明

维护关于用户的长期记忆，条目跨会话持久保存。常驻条目每轮注入，触发条目在话题命中时自动送入对话。

## 使用方式

- write 新增一条记忆，content 是一句自含的事实
- update 按编号修改条目，只传要改的字段
- forget 按编号删除，立即生效
- search 按关键词检索，不知道编号时先查

## 安全边界

- 只记持久事实，不记一次性请求细节与本轮发生的事
- 同文条目会被查重拦截，重复内容走 update 修改已有条目`;

const MEMORY_INSTRUCTIONS_EN = `## What it does

Maintains long-term notes about the user, persisted across sessions. Pinned entries are injected every turn, and triggered entries enter the conversation when their topic comes up.

## How to use it

- write saves a new entry where content is one self-contained fact
- update changes an entry by number, passing only the fields to change
- forget deletes an entry by number and takes effect immediately
- search looks up entries by keyword, and is the first stop when the number is unknown

## Safety

- Only durable facts are stored, never one-off request details or things from the current turn
- Identical entries are rejected by dedup, and repeats should update the existing entry instead`;

const TASK_INSTRUCTIONS = `## 能力说明

管理这个 Agent 的定时任务，建、列出、修改、删除各一个功能，Agent 在对话里就能替用户安排到点执行的事。

## 使用方式

- create 新建任务，参数和任务页的表单一一对应
- list 列出全部任务，每个任务带编号和全部字段，拿不准有没有类似的任务先列一次
- update 按编号修改，只传要改的字段，用户要改时间、暂停、重新打开都用它
- 用户说先别提醒了是把任务关掉，不是删掉
- delete 只在用户明确说不要这个任务时用

## 安全边界

- 只在用户要求时建任务，用户没有说要定时做的事不自己决定建
- 定时任务执行的那一轮里不建也不改任务
- 每个 Agent 最多四十个任务，开着、暂停、结束的都算在内`;

const TASK_INSTRUCTIONS_EN = `## What it does

Manages this agent's scheduled tasks with one function each to create, list, update, and delete, so the agent can arrange recurring work for the user from the conversation.

## How to use it

- create saves a task, and its parameters match the task form on the tasks page
- list returns every task with its number and all fields, so run it first when a similar task may exist
- update changes a task by its number and takes only the fields that change, and it covers changing the time, pausing, and resuming
- When the user says to stop reminding for now, turn the task off instead of deleting it
- Use delete only when the user clearly wants the task gone

## Safety

- Create a task only when the user asks for it, never on your own
- Never create or change a task from inside a scheduled run
- Each agent has at most forty tasks, including paused and finished ones`;

const BROWSER_INSTRUCTIONS = `## 能力说明

打开网页、读取内容、点击填写并截图。页面要等脚本渲染完才有正文时用它，也能用上已经登录的状态。桌面程序在线时才可用。

## 使用方式

- navigate 打开网页，默认在当前标签里跳转，加载最多等 30 秒
- snapshot 取页面的结构文本，可操作元素带编号，read 把正文转成 Markdown，screenshot 对当前标签截图
- click 与 type 按 snapshot 里的编号定位元素，wait 等一段文字或一个元素出现，scroll 向上或向下滚动
- 点击、填写、滚动之后页面可能变了，先重新取一次 snapshot 再决定下一步
- 静态页面优先用 web_fetch，打不开、内容不全或者需要登录态时再用浏览器
- 打开后先取一次 snapshot 或 read，再决定下一步

## 安全边界

- 只能打开 http 与 https 的公网网址，内网地址与其余协议会被拦截
- 不要点击发布、提交订单、支付、发送这类撤不回的按钮，密码和验证码不要替用户填
- 遇到人机验证页或登录墙不要重试，直接换别的来源`;

const BROWSER_INSTRUCTIONS_EN = `## What it does

Opens pages, reads their content, clicks and types, and takes screenshots. Use it when a page only shows its content after scripts run, or when a login state is needed. It works only while the desktop app is online.

## How to use it

- navigate opens a page in the current tab by default and waits up to 30 seconds for it to load
- snapshot returns the page structure with refs on interactive elements, read extracts the content as Markdown, and screenshot captures the current tab
- click and type target the element a snapshot ref points to, wait waits for text or an element to appear, and scroll moves the page up or down
- The page may change after click, type, or scroll, so take a new snapshot before deciding the next step
- Prefer web_fetch for static pages, and fall back to the browser when it fails, misses content, or a login state is needed
- After opening a page, run snapshot or read once before deciding the next step

## Safety

- Only public http and https pages open, intranet addresses and other protocols are blocked
- Never click irreversible buttons such as publish, place order, pay, or send, and never type passwords or verification codes for the user
- When a page shows a bot check or a login wall, do not retry, switch to another source`;

/** create 里的构造参数与各工具类的既有签名一致。 */
export const BUILTIN_TOOLSETS: ToolsetDefinition[] = [
  {
    id: 'built_in_terminal',
    name: '终端操作',
    nameEn: 'Terminal',
    description: '执行命令，支持前台与后台',
    descriptionEn: 'Run commands, foreground or background',
    instructions: TERMINAL_INSTRUCTIONS,
    instructionsEn: TERMINAL_INSTRUCTIONS_EN,
    functions: [
      {
        shortName: 'bash',
        description: '在 shell 里执行命令并取回输出',
        descriptionEn: 'Run a command in the shell and return its output',
      },
      {
        shortName: 'bash_output',
        description: '取回后台命令的增量输出',
        descriptionEn: 'Fetch incremental output of a background command',
      },
      {
        shortName: 'bash_kill',
        description: '终止指定的后台命令',
        descriptionEn: 'Terminate a background command',
      },
    ],
    create: (deps) =>
      prefixed('built_in_terminal', [
        new BashTool(deps.bashPath),
        new BashOutputTool(),
        new BashKillTool(),
      ]),
  },
  {
    id: 'built_in_files',
    name: '文件操作',
    nameEn: 'Files',
    description: '读取、写入与局部编辑文件',
    descriptionEn: 'Read, write, and edit files locally',
    instructions: FILES_INSTRUCTIONS,
    instructionsEn: FILES_INSTRUCTIONS_EN,
    functions: [
      {
        shortName: 'read_file',
        description: '读取指定路径的文件内容',
        descriptionEn: 'Read the file at a given path',
      },
      {
        shortName: 'write_file',
        description: '将内容写入指定路径',
        descriptionEn: 'Write full content to a given path',
      },
      {
        shortName: 'edit_file',
        description: '对文件做精确的局部修改',
        descriptionEn: 'Apply a precise anchored edit to a file',
      },
    ],
    create: (deps) =>
      prefixed('built_in_files', [
        new ReadTool(deps.workspaceDir),
        new WriteTool(deps.workspaceDir),
        new EditTool(deps.workspaceDir),
      ]),
  },
  {
    id: 'built_in_web',
    name: '网页',
    nameEn: 'Web',
    description: '抓取网页并转为可读文本',
    descriptionEn: 'Fetch a page and turn it into readable text',
    instructions: WEB_INSTRUCTIONS,
    instructionsEn: WEB_INSTRUCTIONS_EN,
    functions: [
      {
        shortName: 'web_fetch',
        description: '抓取指定 URL 的网页内容',
        descriptionEn: 'Fetch the page at a URL as readable text',
      },
    ],
    create: () => prefixed('built_in_web', [new WebFetchTool()]),
  },
  {
    id: POSE_TOOLSET_ID,
    name: '立绘演出',
    nameEn: 'Performance',
    description: '换脸并播放身体动作与情绪气泡',
    descriptionEn:
      'Change the expression with body motions and emotion bubbles',
    instructions: POSE_INSTRUCTIONS,
    instructionsEn: POSE_INSTRUCTIONS_EN,
    functions: [
      {
        shortName: 'show_pose',
        description: '换脸并同时播放身体动作与情绪气泡',
        descriptionEn:
          'Change the expression with an optional motion and bubble',
      },
      {
        shortName: 'get_current_pose',
        description: '查询当前正在显示的表情',
        descriptionEn: 'Query the currently shown expression',
      },
    ],
    create: (deps) =>
      prefixed(POSE_TOOLSET_ID, [
        new ShowPoseTool(deps.agentId, deps.sessionManager, deps.sessionId),
        new GetCurrentPoseTool(deps.sessionManager, deps.sessionId),
      ]),
  },
  {
    id: 'built_in_memory',
    name: '记忆',
    nameEn: 'Memory',
    description: '读写关于用户的长期记忆条目',
    descriptionEn: 'Store and recall long-term entries about the user',
    instructions: MEMORY_INSTRUCTIONS,
    instructionsEn: MEMORY_INSTRUCTIONS_EN,
    functions: [
      {
        shortName: 'write',
        description: '保存一条新记忆条目',
        descriptionEn: 'Save a new memory entry',
      },
      {
        shortName: 'update',
        description: '按编号修改既有条目',
        descriptionEn: 'Update an entry by its number',
      },
      {
        shortName: 'forget',
        description: '按编号删除一条条目',
        descriptionEn: 'Delete an entry by its number',
      },
      {
        shortName: 'search',
        description: '按关键词查找条目',
        descriptionEn: 'Search entries by keyword',
      },
    ],
    create: (deps) =>
      prefixed('built_in_memory', [
        new MemoryWriteTool(deps.agentId),
        new MemoryUpdateTool(deps.agentId),
        new MemoryForgetTool(deps.agentId),
        new MemorySearchTool(deps.agentId),
      ]),
  },
  {
    id: TASK_TOOLSET_ID,
    name: '定时任务',
    nameEn: 'Scheduled Tasks',
    description: '建、列出、修改、删除定时任务',
    descriptionEn: 'Create, list, update, and delete scheduled tasks',
    instructions: TASK_INSTRUCTIONS,
    instructionsEn: TASK_INSTRUCTIONS_EN,
    functions: [
      {
        shortName: 'create',
        description: '新建一个定时任务',
        descriptionEn: 'Create a scheduled task',
      },
      {
        shortName: 'list',
        description: '列出当前 Agent 的全部任务',
        descriptionEn: 'List every task of this agent',
      },
      {
        shortName: 'update',
        description: '按编号修改任务或者开关它',
        descriptionEn: 'Update a task by its number or turn it on or off',
      },
      {
        shortName: 'delete',
        description: '按编号删除任务',
        descriptionEn: 'Delete a task by its number',
      },
    ],
    create: (deps) =>
      prefixed(TASK_TOOLSET_ID, [
        new TaskCreateTool(deps),
        new TaskListTool(deps),
        new TaskUpdateTool(deps),
        new TaskDeleteTool(deps),
      ]),
  },
  {
    id: BROWSER_TOOLSET_ID,
    name: '浏览器',
    nameEn: 'Browser',
    description: '打开网页、读取内容、点击填写、截图',
    descriptionEn: 'Open pages, read content, click and type, take screenshots',
    instructions: BROWSER_INSTRUCTIONS,
    instructionsEn: BROWSER_INSTRUCTIONS_EN,
    functions: [
      {
        shortName: 'navigate',
        description: '在浏览器里打开一个网页并等它加载',
        descriptionEn: 'Open a page in the browser and wait for it to load',
      },
      {
        shortName: 'snapshot',
        description: '取当前页面的结构文本，可操作元素带编号',
        descriptionEn:
          'Read the page structure with refs on interactive elements',
      },
      {
        shortName: 'read',
        description: '抽取当前页面的正文并转成 Markdown',
        descriptionEn: 'Extract the page content as Markdown',
      },
      {
        shortName: 'screenshot',
        description: '对当前标签截图',
        descriptionEn: 'Take a screenshot of the current tab',
      },
      {
        shortName: 'click',
        description: '点击结构里某个编号对应的元素',
        descriptionEn: 'Click the element a snapshot ref points to',
      },
      {
        shortName: 'type',
        description: '向某个编号对应的输入框填写文本',
        descriptionEn: 'Type text into the input a snapshot ref points to',
      },
      {
        shortName: 'wait',
        description: '等页面上出现一段文字或某个元素',
        descriptionEn: 'Wait for text or an element to appear on the page',
      },
      {
        shortName: 'scroll',
        description: '把当前页面向上或向下滚动',
        descriptionEn: 'Scroll the page up or down',
      },
    ],
    create: (deps) =>
      prefixed(BROWSER_TOOLSET_ID, [
        new BrowserNavigateTool(deps),
        new BrowserSnapshotTool(deps),
        new BrowserReadTool(deps),
        new BrowserScreenshotTool(deps),
        new BrowserClickTool(deps),
        new BrowserTypeTool(deps),
        new BrowserWaitTool(deps),
        new BrowserScrollTool(deps),
      ]),
  },
];

/**
 * 定时任务自己执行的那一轮里不给 Agent 的工具。
 * 任务不会在自己执行的时候再建出新的任务，也不会把自己改掉，只留 list。
 */
export const TASK_RUN_WITHHELD_TOOLS: ReadonlySet<string> = new Set([
  toFullName(TASK_TOOLSET_ID, 'create'),
  toFullName(TASK_TOOLSET_ID, 'update'),
  toFullName(TASK_TOOLSET_ID, 'delete'),
]);

/**
 * 立绘条目可见性。
 * 装配与 API 投影共用，注入与展示同源。
 */
export function hasPoseAssets(agentId: string): boolean {
  try {
    const dir = getAgentAssetsPoseDir(agentId);
    return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/**
 * 启动时把七个内置条目登记进注册表。
 *
 * 幂等，重复调用只登记一次。模块装载时自动执行，
 * 任何导入方跑起装配或 API 前内置条目必然在表，不依赖 http-server 的启动顺序。
 * 内置 id 是固定七个，登记失败按错误落日志不阻断启动。
 */
export function registerBuiltinToolsets(): void {
  for (const def of BUILTIN_TOOLSETS) {
    if (toolRegistry.get(def.id)) continue;
    const functions: RegistryFunction[] = def.functions.map((fn) => ({
      name: toFullName(def.id, fn.shortName),
      shortName: fn.shortName,
      description: fn.description,
      descriptionEn: fn.descriptionEn,
    }));
    const entry: RegistryEntry = {
      id: def.id,
      kind: 'builtin',
      name: def.name,
      nameEn: def.nameEn,
      description: def.description,
      descriptionEn: def.descriptionEn,
      status: 'connected',
      functions,
      meta: {
        instructions: def.instructions,
        instructionsEn: def.instructionsEn,
      },
    };
    try {
      toolRegistry.register(entry);
    } catch (error) {
      Logger.log(
        'ERROR',
        `Failed to register builtin toolset '${def.id}': ${errorMessage(error)}`
      );
    }
  }
}

registerBuiltinToolsets();
