/**
 * @fileoverview LLM 提供商密钥的存取。
 *
 * 凭证存在 ~/.local/share/persona-agent/config/auth.json，全局共用。
 */

import { getAuthPath } from '../util/paths.js';
import { readJsonFile, writeJsonFile } from '../util/fs-helpers.js';
import { models } from '../agent/pi-models.js';
import type { Auth, AuthStore, Provider, KnownProvider } from './types.js';
import type { ProviderStatus } from '@persona/shared';

/**
 * 支持简单 API key 鉴权的提供商白名单。
 * Azure、AWS Bedrock、Google Vertex 等走 OAuth 的提供商不在内。
 */
const SUPPORTED_PROVIDERS: KnownProvider[] = [
  'anthropic',
  'google',
  'openai',
  'xai',
  'openrouter',
  'zai',
  'minimax',
  'minimax-cn',
  'opencode-go',
  'kimi-coding',
  'deepseek',
  'huggingface',
  'openai-codex',
  'xiaomi',
  'moonshotai',
  'moonshotai-cn',
  'xiaomi-token-plan-cn',
];

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: 'Anthropic',
  google: 'Google',
  openai: 'OpenAI',
  xai: 'xAI',
  openrouter: 'OpenRouter',
  zai: 'Z.AI',
  minimax: 'MiniMax',
  'minimax-cn': 'MiniMax-CN',
  'opencode-go': 'OpenCode Go',
  'kimi-coding': 'Kimi Coding',
  deepseek: 'DeepSeek',
  huggingface: 'HuggingFace',
  'openai-codex': 'OpenAI Codex',
  xiaomi: 'Xiaomi',
  moonshotai: 'Moonshot AI',
  'moonshotai-cn': 'Moonshot AI CN',
  'xiaomi-token-plan-cn': 'Xiaomi Token Plan CN',
};

/**
 * 提供商 ID 到官方文档入口的映射。
 * 取值抄自 models.dev 的提供商级 doc 字段，kimi-coding 与 openai-codex 没有自己的条目，回落到母品牌入口。
 */
const PROVIDER_DOCS: Record<string, string> = {
  anthropic: 'https://docs.anthropic.com/en/docs/about-claude/models',
  google: 'https://ai.google.dev/gemini-api/docs/models',
  openai: 'https://platform.openai.com/docs/models',
  xai: 'https://docs.x.ai/docs/models',
  openrouter: 'https://openrouter.ai/models',
  zai: 'https://docs.z.ai/guides/overview/pricing',
  minimax: 'https://platform.minimax.io/docs/guides/quickstart',
  'minimax-cn': 'https://platform.minimaxi.com/docs/guides/quickstart',
  'opencode-go': 'https://opencode.ai/docs/zen',
  'kimi-coding': 'https://platform.moonshot.cn/docs/api/chat',
  deepseek: 'https://api-docs.deepseek.com/quick_start/pricing',
  huggingface: 'https://huggingface.co/docs/inference-providers',
  'openai-codex': 'https://platform.openai.com/docs/models',
  xiaomi: 'https://platform.xiaomimimo.com/#/docs',
  moonshotai: 'https://platform.moonshot.ai/docs/api/chat',
  'moonshotai-cn': 'https://platform.moonshot.cn/docs/api/chat',
  'xiaomi-token-plan-cn': 'https://platform.xiaomimimo.com/#/docs',
};

function readAuthStore(): AuthStore {
  return readJsonFile<AuthStore>(getAuthPath(), {});
}

/** 写入或更新提供商密钥，立即落盘。 */
export function setAuth(provider: Provider, auth: Auth): Auth {
  const store = readAuthStore();
  store[provider] = auth;
  writeJsonFile(getAuthPath(), store);
  return auth;
}

/**
 * 删除提供商密钥。
 * @throws 密钥不存在时抛出 Error
 */
export function deleteAuth(provider: Provider): void {
  const store = readAuthStore();
  if (!store[provider]) {
    throw new Error(`Auth not found for provider: ${provider}`);
  }
  delete store[provider];
  writeJsonFile(getAuthPath(), store);
}

export function getAuth(provider: Provider): Auth | undefined {
  return readAuthStore()[provider];
}

/**
 * 用数字排序让 5.10 排在 5.9 之后，locale 固定，保证每次运行同一份目录排得一致。
 */
const modelNameCollator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * 取模型所属代数。
 * 目录数据没有发布日期，用模型 ID 里开头的数字代指代数。
 * @returns ID 开头的数字，没有数字时为 0
 */
function generationOf(modelId: string): number {
  return Number(modelId.match(/\d+/)?.[0] ?? 0);
}

/**
 * 代数新的排前面，同代数按名称倒序的自然顺序排。
 * @returns a 更新时返回负数
 */
function compareModelsNewestFirst(a: string, b: string): number {
  return generationOf(b) - generationOf(a) || modelNameCollator.compare(b, a);
}

/**
 * 已配置密钥的提供商按密钥文件里的出现顺序排前，也就是用户配置它们的顺序，其余按白名单顺序排在后。
 */
function orderProviderIds(store: AuthStore): KnownProvider[] {
  const configured = Object.keys(store).filter((id) =>
    SUPPORTED_PROVIDERS.includes(id as KnownProvider)
  ) as KnownProvider[];
  const unconfigured = SUPPORTED_PROVIDERS.filter((p) => !store[p]);
  return [...configured, ...unconfigured];
}

export function listProvidersWithAuth(): ProviderStatus[] {
  const store = readAuthStore();
  return orderProviderIds(store).map((p) => {
    const providerModels = models.getModels(p);
    const hasAuthFlag = !!store[p];
    return {
      id: p,
      name: PROVIDER_NAMES[p] || p,
      models: providerModels.map((m) => m.id).sort(compareModelsNewestFirst),
      hasAuth: hasAuthFlag,
      docUrl: PROVIDER_DOCS[p] ?? '',
      visionModelIds: providerModels
        .filter((m) => m.input.includes('image'))
        .map((m) => m.id),
      contextWindows: Object.fromEntries(
        providerModels.map((m) => [m.id, m.contextWindow])
      ),
    };
  });
}
