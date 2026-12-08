// @vitest-environment jsdom
/**
 * @fileoverview 组件去重前的 DOM 基线
 * 第一档十五组重复要提取共用件。提取前后这里每个快照必须一字不差，H4、H5、H6 与 M3 四组有可见变化，以它们的快照差异为唯一允许的改动。
 * 快照记标签、class、属性与文案键，图标 svg 只留外壳，radix 生成的 id 归一化，class 内部按字母排序，先后不影响样式。
 * store 用真的，只替换翻译、日志、接口层、平台判断与主进程桥。
 */
import { createElement, type ReactNode } from 'react';
import { Speech, Sparkles, Wrench } from 'lucide-react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandshakeInfo } from '@persona/shared';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'zh-CN', changeLanguage: vi.fn() },
  }),
}));

vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key, language: 'zh-CN' },
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

/** 平台判断在模块加载时读 window.electron，这里直接当 Windows，Git Bash 行才会渲染 */
vi.mock('@/lib/platform', () => ({
  isMac: false,
  isWin: true,
  isLinux: false,
  dataPath: (sub: string) => `~/.local/share/persona-agent/${sub}/`,
  dataRootPath: () => '~/.local/share/persona-agent/',
  configFilePath: () => '~/.local/share/persona-agent/config/config.yaml',
}));

/**
 * 图标注册表引到 @lobehub/icons，那个包在 Node 下的 JSON 导入缺类型属性，加载不起来。
 * 基线不测图标本身，注册表换成空的，品牌标走首字母兜底。
 */
vi.mock('@/lib/providerIcons', () => ({ PROVIDER_ICONS: {} }));
vi.mock('@/lib/modelIcons', () => ({ findModelIcon: () => null }));

/** 接口层的每个函数换成 vi.fn，类型与常量原样保留，各用例按需给返回值 */
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  const stubbed = Object.fromEntries(
    Object.entries(actual)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => [name, vi.fn()])
  );
  return { ...actual, ...stubbed };
});

import {
  fetchHandshake,
  getBashStatus,
  getPoseImageUrl,
  getSkill,
  getTtsConfig,
  getTtsModels,
  getTunnelStatus,
  getVoices,
  listMcpServers,
  listSkills,
  listTools,
} from '@/lib/api';
import type {
  McpServerInfo,
  SkillDetail,
  SkillInfo,
  TtsConfig,
  TtsModel,
  ToolEntryInfo,
  VoiceOption,
} from '@/lib/api';
import { VoiceCard } from '@/components/agent-editor/VoiceCard';
import { PoseImageCardList } from '@/components/agent-editor/PoseImageCardList';
import { MarketplaceLogo } from '@/components/marketplace/MarketplaceLogo';
import { LogoWithFallback } from '@/components/common/LogoWithFallback';
import { McpDetailPanel } from '@/components/mcp/McpDetailPanel';
import { SessionItem } from '@/components/shell/SessionItem';
import { DeviceManageModal } from '@/components/shell/DeviceManageModal';
import { ServerManagerModal } from '@/components/shell/ServerManagerModal';
import { UpdateProgress } from '@/components/shell/UpdateNotice';
import { ConfigForm } from '@/components/settings/ConfigForm';
import { EnvironmentCard } from '@/components/settings/EnvironmentCard';
import { McpListTab } from '@/components/settings/McpListTab';
import { SkillListTab } from '@/components/settings/SkillListTab';
import { VoiceConfigPanel } from '@/components/settings/VoiceConfigPanel';
import { ApiKeyCard } from '@/components/settings/ApiKeyCard';
import { SkillDetailPanel } from '@/components/skills/SkillDetailPanel';
import { SkillListPanel, SkillRow } from '@/components/skills/SkillListPanel';
import { SkillsView } from '@/components/skills/SkillsView';
import { AgentToolsView } from '@/components/tools/AgentToolsView';
import { ToolDetailPanel } from '@/components/tools/ToolDetailPanel';
import { ToolListPanel } from '@/components/tools/ToolListPanel';
import {
  BuiltinToolRow,
  ExternalToolRow,
} from '@/components/tools/toolRows';
import { Card } from '@/components/ui/Card';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import type { AgentConfig, PoseImage } from '@/types/agent';
import type { SessionMeta } from '@/types/session';
import { useAgentStore } from '@/stores/agentStore';
import { useConfigStore, type AppConfig } from '@/stores/configStore';
import { useConnectionStore } from '@/stores/connectionStore';
import { useMarketplaceStore } from '@/stores/marketplaceStore';
import { useMcpStore } from '@/stores/mcpStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTunnelStore } from '@/stores/tunnelStore';

/** 样例数据只填组件读到的字段，其余按类型留空 */
function fixture<T>(value: Partial<T>): T {
  return value as T;
}

const HOST = { hostId: 'local', address: 'http://127.0.0.1:3847' };

const AGENT = fixture<AgentConfig>({ id: 'a1', name: '小满', skillNames: ['pdf'] });

const SKILLS: SkillInfo[] = [
  fixture<SkillInfo>({
    name: 'pdf',
    displayName: 'PDF 处理',
    description: '读取与生成 PDF 文件',
    logoUrl: 'https://cdn.unit.test/pdf.png',
    author: 'persona',
    location: '~/.local/share/persona-agent/skills/pdf',
  }),
  fixture<SkillInfo>({ name: 'docx', description: '处理 Word 文档' }),
];

const SERVER: McpServerInfo = fixture<McpServerInfo>({
  name: 'fetch',
  displayName: 'Fetch',
  description: '抓取网页内容',
  logoUrl: 'https://cdn.unit.test/fetch.png',
  status: 'connected',
  tools: [
    { name: 'fetch_html', description: '取回页面 HTML' },
    { name: 'fetch_text', description: '取回页面纯文本' },
  ],
  instructions: '# 用法\n直接给地址即可。',
  url: 'https://mcp.unit.test/fetch',
});

const ENTRIES: ToolEntryInfo[] = [
  fixture<ToolEntryInfo>({
    id: 'terminal',
    name: '终端',
    description: '在本机执行命令',
    kind: 'builtin',
    status: 'connected',
    assigned: true,
    functions: [
      { name: 'run', shortName: 'run', description: '执行一条命令' },
      { name: 'kill', shortName: 'kill', description: '结束进程' },
    ],
    instructions: '## 注意\n命令有超时。',
  }),
  fixture<ToolEntryInfo>({
    id: 'server-fetch',
    name: 'Fetch',
    description: '抓取网页内容',
    kind: 'mcp',
    status: 'needs_auth',
    assigned: true,
    logoUrl: 'https://cdn.unit.test/fetch.png',
    functions: [{ name: 'fetch_html', shortName: 'fetch_html', description: '取回页面 HTML' }],
    url: 'https://mcp.unit.test/fetch',
    oauthUrl: 'https://mcp.unit.test/oauth',
  }),
  fixture<ToolEntryInfo>({
    id: 'app-notes',
    name: '笔记',
    description: '本地笔记应用',
    kind: 'app',
    status: 'failed',
    assigned: false,
    functions: [],
    error: '连接被拒绝',
  }),
];

const VOICES: VoiceOption[] = [
  fixture<VoiceOption>({ id: 'clone-1', name: '克隆音色一', group: 'cloned' }),
];

const MODELS: TtsModel[] = [fixture<TtsModel>({ id: 'speech-01', name: 'Speech 01' })];

const SESSION: SessionMeta = fixture<SessionMeta>({
  id: 's1',
  agentId: 'a1',
  title: '整理周报',
  updatedAt: 1767325445000,
});

/**
 * 把一棵 DOM 序列化成缩进文本。
 * 留标签、class、属性与文案，图标 svg 只留外壳，radix 按渲染顺序生成的 id 归一化。
 * class 内部按字母排序，Tailwind 不看类名先后，顺序不同不算差异。
 */
function tree(node: Node, depth: number, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent?.replace(/\s+/g, ' ').trim();
    if (text) out.push(`${'  '.repeat(depth)}${text}`);
    return;
  }
  if (!(node instanceof Element)) return;
  const attrs = [...node.attributes]
    .filter((a) => a.name !== 'class')
    .map((a) => ` ${a.name}="${a.value}"`)
    .join('');
  const className = node
    .getAttribute('class')
    ?.split(/\s+/)
    .sort()
    .join(' ');
  out.push(
    `${'  '.repeat(depth)}<${node.tagName.toLowerCase()}${className ? ` class="${className}"` : ''}${attrs}>`
  );
  if (node.tagName.toLowerCase() === 'svg') return;
  node.childNodes.forEach((child) => tree(child, depth + 1, out));
}

function domOf(node: Node): string {
  const out: string[] = [];
  tree(node, 0, out);
  return out.join('\n').replace(/:?r\d+:/g, 'radix-id');
}

/** 渲染后等异步请求落定再拍快照 */
async function snap(node: ReactNode, name: string) {
  const view = render(node);
  await act(async () => {});
  expect(domOf(view.container)).toMatchSnapshot(name);
  return view;
}

function installWindowApi() {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      log: vi.fn(),
      openPath: vi.fn(),
      openExternal: vi.fn(),
      getCloseToTray: vi.fn().mockResolvedValue(true),
      setCloseToTray: vi.fn().mockResolvedValue(undefined),
      setLoggingEnabled: vi.fn().mockResolvedValue(undefined),
      getDevices: vi.fn().mockResolvedValue([]),
      onConnectionChanged: vi.fn(() => () => undefined),
      removeDevice: vi.fn().mockResolvedValue(undefined),
      renameDevice: vi.fn().mockResolvedValue(undefined),
      switchHost: vi.fn().mockResolvedValue({ ok: true }),
      upsertDevice: vi.fn().mockResolvedValue(undefined),
    },
  });
}

function resetStores() {
  useAgentStore.setState({ agents: [], currentAgent: null, unreadAgentIds: [] });
  useMcpStore.setState({
    servers: null,
    loading: false,
    error: null,
    authorizing: null,
    retrying: null,
    entries: null,
    entriesError: null,
    assigning: new Map(),
  });
  useMarketplaceStore.setState({
    skillsManage: [],
    skillsManageLoading: false,
    skillsManageError: null,
  });
  useRuntimeStore.setState({ uv: null, install: null });
  useTunnelStore.getState().stopPolling();
  useTunnelStore.setState({
    status: 'stopped',
    url: null,
    error: null,
    health: 'unknown',
  });
  useConnectionStore.setState({
    snapshot: null,
    devices: [],
    probes: {},
    currentWsStatus: null,
    switching: false,
    connectStage: 'idle',
    connectError: null,
  });
  useConfigStore.setState({ config: null, loading: false, error: null });
}

beforeEach(() => {
  installWindowApi();
  resetStores();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.mocked(getPoseImageUrl).mockImplementation(
    (_source, poseName) => `persona-image://${poseName}`
  );
  vi.mocked(getSkill).mockResolvedValue(
    fixture<SkillDetail>({ name: 'pdf', content: '# PDF 用法\n先给路径。' })
  );
  vi.mocked(getBashStatus).mockResolvedValue({
    ok: true,
    path: 'C:\\Program Files\\Git\\bin\\bash.exe',
  });
  vi.mocked(getTunnelStatus).mockResolvedValue({
    status: 'running',
    url: 'https://unit.test.trycloudflare.com',
    error: null,
    health: 'healthy',
    onlineDevices: [],
  });
  vi.mocked(listSkills).mockResolvedValue(SKILLS);
  vi.mocked(listMcpServers).mockResolvedValue([SERVER]);
  vi.mocked(listTools).mockResolvedValue(ENTRIES);
  vi.mocked(getTtsConfig).mockResolvedValue(
    fixture<TtsConfig>({
      apiKey: 'sk-unit',
      model: 'speech-01',
      summaryThreshold: 200,
    })
  );
  vi.mocked(getTtsModels).mockResolvedValue(MODELS);
  vi.mocked(getVoices).mockResolvedValue(VOICES);
  vi.mocked(fetchHandshake).mockResolvedValue(
    fixture<HandshakeInfo>({ hostId: 'remote', hostName: 'Mac', version: '1.0.0' })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('H1 弹窗外壳', () => {
  it('ServerManagerModal 隧道运行中', async () => {
    await snap(
      createElement(ServerManagerModal, { isOpen: true, onClose: vi.fn() }),
      'H1 ServerManagerModal'
    );
  });

  it('DeviceManageModal 有本机与一台远程设备', async () => {
    useConnectionStore.setState({
      snapshot: { current: { ...HOST, status: 'connected' }, local: { ...HOST, status: 'connected' } },
      devices: [
        { hostId: 'local', name: null, address: null, lastConnectedAt: null, local: true },
        {
          hostId: 'remote',
          name: 'MacBook Pro',
          address: 'https://remote.unit.test',
          lastConnectedAt: null,
          local: false,
        },
      ],
      probes: { local: true, remote: true },
      currentWsStatus: 'connected',
    });
    await snap(
      createElement(DeviceManageModal, { isOpen: true, onClose: vi.fn() }),
      'H1 DeviceManageModal'
    );
  });
});

describe('H2 与 M1 列表详情壳', () => {
  it('SkillListTab', async () => {
    await snap(createElement(SkillListTab), 'H2 SkillListTab');
  });

  it('McpListTab', async () => {
    await snap(createElement(McpListTab), 'H2 McpListTab');
  });

  it('SkillsView', async () => {
    useAgentStore.setState({ agents: [AGENT], currentAgent: AGENT });
    await snap(createElement(SkillsView), 'M1 SkillsView');
  });

  it('AgentToolsView', async () => {
    useAgentStore.setState({ agents: [AGENT], currentAgent: AGENT });
    const view = render(createElement(AgentToolsView));
    await act(async () => {});
    // 默认选中内置首条，再点两条外部条目各拍一张，覆盖三种详情形态
    expect(domOf(view.container)).toMatchSnapshot('M1 AgentToolsView 内置条目');
    const external = view.getAllByText('Fetch')[0];
    await act(async () => fireEvent.click(external));
    expect(domOf(view.container)).toMatchSnapshot('M1 AgentToolsView 需授权的服务');
    const app = view.getAllByText('笔记')[0];
    await act(async () => fireEvent.click(app));
    expect(domOf(view.container)).toMatchSnapshot('M1 AgentToolsView 失败的 App');
  });
});

describe('M4 行组件', () => {
  it('SkillRow 选中与未选中', async () => {
    const view = render(
      createElement('div', null, [
        createElement(SkillRow, {
          key: 'a',
          skill: SKILLS[0],
          selected: true,
          onClick: vi.fn(),
        }),
        createElement(SkillRow, {
          key: 'b',
          skill: SKILLS[1],
          selected: false,
          onClick: vi.fn(),
          action: createElement('button', null, '动作'),
        }),
      ])
    );
    expect(domOf(view.container)).toMatchSnapshot('M4 SkillRow');
  });

  it('ExternalToolRow 与 BuiltinToolRow', async () => {
    const view = render(
      createElement('div', null, [
        createElement(ExternalToolRow, {
          key: 'a',
          name: 'Fetch',
          status: 'needs_auth',
          logoUrl: 'https://cdn.unit.test/fetch.png',
          app: false,
          selected: false,
          onClick: vi.fn(),
          action: createElement('button', null, '动作'),
        }),
        createElement(BuiltinToolRow, {
          key: 'b',
          entry: ENTRIES[0],
          selected: true,
          onClick: vi.fn(),
        }),
      ])
    );
    expect(domOf(view.container)).toMatchSnapshot('M4 工具行');
  });
});

describe('M7 分配分组', () => {
  it('SkillListPanel', async () => {
    useAgentStore.setState({ agents: [AGENT] });
    await snap(
      createElement(SkillListPanel, {
        agentId: 'a1',
        entries: SKILLS,
        selection: 'pdf',
        onSelect: vi.fn(),
      }),
      'M7 SkillListPanel'
    );
  });

  it('ToolListPanel', async () => {
    await snap(
      createElement(ToolListPanel, {
        agentId: 'a1',
        entries: ENTRIES,
        selection: { id: 'terminal' },
        onSelect: vi.fn(),
      }),
      'M7 ToolListPanel'
    );
  });
});

describe('M6 详情外壳', () => {
  it('SkillDetailPanel', async () => {
    await snap(
      createElement(SkillDetailPanel, { skill: SKILLS[0], onUninstall: vi.fn() }),
      'M6 SkillDetailPanel'
    );
  });

  it('McpDetailPanel', async () => {
    useConnectionStore.setState({
      snapshot: { current: { ...HOST, status: 'connected' }, local: { ...HOST, status: 'connected' } },
    });
    await snap(
      createElement(McpDetailPanel, {
        server: SERVER,
        onAuthorize: vi.fn(),
        onRetry: vi.fn(),
        onUninstall: vi.fn(),
      }),
      'M6 McpDetailPanel'
    );
  });

  it('ToolDetailPanel 的两种形态', async () => {
    const view = render(createElement(ToolDetailPanel, { entry: ENTRIES[0] }));
    expect(domOf(view.container)).toMatchSnapshot('M6 ToolDetailPanel 内置');
    view.unmount();
    const external = render(createElement(ToolDetailPanel, { entry: ENTRIES[1] }));
    expect(domOf(external.container)).toMatchSnapshot('M6 ToolDetailPanel 外部');
  });
});

describe('H4 语言切换', () => {
  it('ConfigForm', async () => {
    useConfigStore.setState({
      config: fixture<AppConfig>({ enableLogging: true }),
    });
    useConnectionStore.setState({
      snapshot: { current: { ...HOST, status: 'connected' }, local: { ...HOST, status: 'connected' } },
    });
    await snap(createElement(ConfigForm), 'H4 ConfigForm');
  });

  it('SegmentedControl 现成件', async () => {
    const view = render(
      createElement(SegmentedControl, {
        value: 'zh-CN',
        options: [
          { value: 'zh-CN', label: '中文' },
          { value: 'en', label: 'English' },
        ],
        onChange: vi.fn(),
        'aria-label': '语言',
      })
    );
    expect(domOf(view.container)).toMatchSnapshot('H4 SegmentedControl');
  });
});

describe('H5 进度条', () => {
  it('UpdateProgress 现成件', async () => {
    const view = render(createElement(UpdateProgress, { progress: 42 }));
    expect(domOf(view.container)).toMatchSnapshot('H5 UpdateProgress');
  });

  it('EnvironmentCard 检测中', async () => {
    await snap(createElement(EnvironmentCard), 'H5 EnvironmentCard 检测中');
  });

  it('EnvironmentCard 已就绪', async () => {
    useRuntimeStore.setState({
      uv: { ok: true, source: 'system', path: '/usr/local/bin/uv' },
    });
    await snap(createElement(EnvironmentCard), 'H5 EnvironmentCard 已就绪');
  });

  it('EnvironmentCard 下载中', async () => {
    useRuntimeStore.setState({
      install: { status: 'running', step: 'uv', received: 4_200_000, total: 12_000_000 },
    });
    await snap(createElement(EnvironmentCard), 'H5 EnvironmentCard 下载中');
  });

  it('EnvironmentCard 连接中', async () => {
    useRuntimeStore.setState({
      install: { status: 'running', step: 'python', received: 0, total: null },
    });
    await snap(createElement(EnvironmentCard), 'H5 EnvironmentCard 连接中');
  });

  it('EnvironmentCard 安装失败', async () => {
    useRuntimeStore.setState({
      install: { status: 'failed', step: 'uv', received: 0, total: null, error: 'network' },
    });
    await snap(createElement(EnvironmentCard), 'H5 EnvironmentCard 安装失败');
  });
});

describe('H6 卡片标题', () => {
  it('Card 默认标题', async () => {
    const view = render(createElement(Card, { title: '标题', icon: Speech }));
    expect(domOf(view.container)).toMatchSnapshot('H6 Card 默认标题');
  });

  it('Card 带说明与行尾动作', async () => {
    const view = render(
      createElement(Card, {
        title: '标题',
        desc: '说明',
        action: createElement('button', null, '动作'),
      })
    );
    expect(domOf(view.container)).toMatchSnapshot('H6 Card 说明与动作');
  });
});

describe('H7 与 M8 设置卡片', () => {
  it('ApiKeyCard 带与不带外层样式', async () => {
    const props = {
      providerId: 'minimax',
      providerName: 'MiniMax',
      desc: '语音服务',
      docsUrl: 'https://docs.unit.test',
      apiKey: '',
      onApiKeyChange: vi.fn(),
      placeholder: '填入密钥',
      verifyLabel: '验证并保存',
      verifying: false,
      verified: true,
      onVerify: vi.fn(),
    };
    const bare = render(createElement(ApiKeyCard, props));
    expect(domOf(bare.container)).toMatchSnapshot('H7 ApiKeyCard 无外层样式');
    const boxed = render(
      createElement(ApiKeyCard, {
        ...props,
        card: true,
      })
    );
    expect(domOf(boxed.container)).toMatchSnapshot('H7 ApiKeyCard 白卡样式');
  });

  it('VoiceConfigPanel', async () => {
    await snap(createElement(VoiceConfigPanel), 'M8 VoiceConfigPanel');
  });

  it('VoiceConfigPanel 重命名克隆音色', async () => {
    const view = render(createElement(VoiceConfigPanel));
    await act(async () => {});
    const rename = view.getByTitle('common.rename');
    await act(async () => fireEvent.click(rename));
    expect(domOf(view.container)).toMatchSnapshot('M3 VoiceConfigPanel 行内重命名');
  });

  it('VoiceCard', async () => {
    await snap(
      createElement(VoiceCard, {
        voices: VOICES,
        voiceId: 'clone-1',
        onVoiceChange: vi.fn(),
        voiceLanguage: 'zh-CN',
        onVoiceLanguageChange: vi.fn(),
      }),
      'M8 VoiceCard'
    );
  });
});

describe('M2 图标', () => {
  it('MarketplaceLogo 三种状态', async () => {
    const missing = render(createElement(MarketplaceLogo, { name: 'PDF', fallbackIcon: Sparkles }));
    expect(domOf(missing.container)).toMatchSnapshot('M2 MarketplaceLogo 缺图');
    const loaded = render(
      createElement(MarketplaceLogo, {
        name: 'PDF',
        logoUrl: 'https://cdn.unit.test/pdf.png',
        fallbackIcon: Sparkles,
      })
    );
    expect(domOf(loaded.container)).toMatchSnapshot('M2 MarketplaceLogo 有图');
    await act(async () => fireEvent.error(loaded.getByRole('img')));
    expect(domOf(loaded.container)).toMatchSnapshot('M2 MarketplaceLogo 加载失败');
  });

  it('LogoWithFallback 三种状态', async () => {
    const logo = (logoUrl?: string) =>
      createElement(LogoWithFallback, {
        logoUrl,
        alt: '',
        fallbackIcon: Wrench,
        boxClass: 'h-11 w-11 shrink-0 rounded-lg border border-border bg-white',
        iconClass: 'h-5 w-5',
        imgClass: 'p-1',
      });
    const missing = render(logo());
    expect(domOf(missing.container)).toMatchSnapshot('M2 LogoWithFallback 缺图');
    const loaded = render(logo('https://cdn.unit.test/fetch.png'));
    expect(domOf(loaded.container)).toMatchSnapshot('M2 LogoWithFallback 有图');
    // alt 为空的图角色是 presentation，按标签取
    await act(async () =>
      fireEvent.error(loaded.container.querySelector('img') as HTMLImageElement)
    );
    expect(domOf(loaded.container)).toMatchSnapshot('M2 LogoWithFallback 加载失败');
  });
});

describe('M3 行内编辑', () => {
  it('SessionItem 浏览与重命名', async () => {
    const view = render(
      createElement(SessionItem, {
        session: SESSION,
        isActive: true,
        onSelect: vi.fn(),
        onDelete: vi.fn(),
        onRename: vi.fn(),
      })
    );
    expect(domOf(view.container)).toMatchSnapshot('M3 SessionItem 浏览');
    await act(async () => fireEvent.click(view.getByTitle('sessionItem.moreActions')));
    const rename = await view.findByText('sessionItem.rename');
    await act(async () => fireEvent.click(rename));
    expect(domOf(view.container)).toMatchSnapshot('M3 SessionItem 重命名');
  });

  it('PoseImageCardList 浏览与重命名', async () => {
    const images: PoseImage[] = [
      fixture<PoseImage>({ name: 'default', hash: 'h0' }),
      fixture<PoseImage>({ name: 'smile', hash: 'h1' }),
    ];
    const view = render(
      createElement(PoseImageCardList, {
        images,
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        onRename: vi.fn(),
        agentId: 'a1',
      })
    );
    expect(domOf(view.container)).toMatchSnapshot('M3 PoseImageCardList 浏览');
    const pencil = view.container.querySelector('.lucide-pen-line');
    expect(pencil).not.toBeNull();
    await act(async () => fireEvent.click(pencil as Element));
    expect(domOf(view.container)).toMatchSnapshot('M3 PoseImageCardList 重命名');
  });

  it('DeviceManageModal 改名字与改地址', async () => {
    useConnectionStore.setState({
      snapshot: { current: { ...HOST, status: 'connected' }, local: { ...HOST, status: 'connected' } },
      devices: [
        { hostId: 'local', name: null, address: null, lastConnectedAt: null, local: true },
        {
          hostId: 'remote',
          name: 'MacBook Pro',
          address: 'https://remote.unit.test',
          lastConnectedAt: null,
          local: false,
        },
      ],
      probes: { local: true, remote: true },
      currentWsStatus: 'connected',
    });
    const view = render(
      createElement(DeviceManageModal, { isOpen: true, onClose: vi.fn() })
    );
    await act(async () => {});
    await act(async () => fireEvent.click(view.getByTitle('device.rename')));
    expect(domOf(view.container)).toMatchSnapshot('M3 DeviceManageModal 改名字');
    await act(async () => fireEvent.keyDown(view.getByDisplayValue('MacBook Pro'), { key: 'Escape' }));
    await act(async () => fireEvent.click(view.getByTitle('device.editAddress')));
    expect(domOf(view.container)).toMatchSnapshot('M3 DeviceManageModal 改地址');
  });
});
