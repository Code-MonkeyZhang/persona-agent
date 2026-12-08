/**
 * @file 启动引导的模型页
 * 模型页分两步，先在网格里点一家，再进密钥表单，表单从 API Key 输入开始，可用模型清单撑满卡片剩余高度，行与聊天页的模型选择器同一个样子，报错内联在输入框下方，凭据可信才能继续，首次打开的目录全是未配置，主动打开才认已配置
 * 两页的密钥、验证状态、备忘与试听状态都在外壳的 reducer 里，页面只读状态派发动作，验证本身由外壳接真实接口
 */

/** 返回上一状态的链接，左侧一个小方块箭头，右侧是目标的名字 */
import { orderProviders } from '../../lib/providerOrder';
import { cn } from '../../lib/utils';
import { ModelRow } from '../common/ModelRow';
import { ModelMark, ProviderMark } from '../common/ProviderMark';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/Select';
import { ApiKeyRow, PageHead, TWO_COLS } from './LandingPageKit';
import type { LandingAction, LandingState } from './landingReducer';
import type { ProviderStatus } from '@persona/shared';
import { ArrowLeft } from 'lucide-react';
import type { Dispatch } from 'react';
import { useTranslation } from 'react-i18next';

function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="header-no-drag inline-flex shrink-0 items-center gap-1.5 text-body font-medium text-foreground transition-colors hover:text-primary"
    >
      <span className="grid h-6 w-7 place-items-center rounded-lg bg-secondary">
        <ArrowLeft className="h-3.5 w-3.5" />
      </span>
      {label}
    </button>
  );
}

/** 模型和供应商：供应商网格，点一家进密钥表单。首次打开全是未配置按字母序，主动打开配过的整组置顶带绿勾 */
function ProviderGrid({
  providers,
  onPick,
}: {
  providers: ProviderStatus[];
  onPick: (providerId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn('grid flex-1 grid-cols-1 content-start gap-2', TWO_COLS)}
    >
      {providers.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onPick(p.id)}
          data-testid="provider-row"
          className="flex h-[54px] items-center gap-3 rounded-xl border border-border bg-white px-3 text-left transition-colors hover:border-primary/50"
        >
          <ProviderMark providerId={p.id} name={p.name} size={36} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-foreground">
              {p.name}
            </span>
            {p.hasAuth ? (
              <span className="block text-[12px] text-emerald-600">
                ✓ {t('landing.configured')}
              </span>
            ) : (
              <span className="block text-[12px] text-muted-foreground">
                {t('landing.notConfigured')}
              </span>
            )}
          </span>
          <span className="text-content text-muted-foreground/50">›</span>
        </button>
      ))}
    </div>
  );
}

/** 模型和供应商：网格与密钥表单同框切换，验证状态在外壳的 reducer 里。表单从 API Key 输入开始，没有品牌行，占位符说明是哪家供应商 */
interface LandingModelPageProps {
  state: LandingState;
  dispatch: Dispatch<LandingAction>;
  providers: ProviderStatus[];
  /** 主动打开时配过的供应商置顶并带绿勾，首次打开的目录全是未配置，顺序不变 */
  replay: boolean;
  onVerify: () => void;
  /** 点网格里的一家，模型预填与备忘恢复都由外壳和 reducer 处理，这里只转发 */
  onOpenProvider: (providerId: string) => void;
}

export function LandingModelPage({
  state,
  dispatch,
  providers,
  replay,
  onVerify,
  onOpenProvider,
}: LandingModelPageProps) {
  const { t } = useTranslation();
  const provider = providers.find((p) => p.id === state.providerId);

  if (!provider) {
    const configured = new Set(
      providers.filter((p) => p.hasAuth).map((p) => p.id)
    );
    const list = orderProviders(
      providers,
      undefined,
      replay ? configured : new Set()
    );
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="landing-page">
        <PageHead title={t('landing.modelTitle')} sub={t('landing.modelSub')} />
        <div className="mt-6 flex min-h-0 flex-1 flex-col">
          <ProviderGrid providers={list} onPick={onOpenProvider} />
        </div>
      </div>
    );
  }

  const models = provider.models;
  return (
    <div className="flex flex-1 flex-col" data-testid="landing-page">
      <BackLink
        label={t('landing.providers')}
        onClick={() => dispatch({ type: 'backToProviders' })}
      />
      <section className="mt-4 flex flex-1 flex-col rounded-2xl border border-border bg-white px-7 pb-5 pt-6">
        <ApiKeyRow
          providerName={provider.name}
          apiKey={state.apiKey}
          status={state.keyStatus}
          onApiKeyChange={(value) => dispatch({ type: 'setApiKey', value })}
          onVerify={onVerify}
          docUrl={provider.docUrl}
        />

        <div className="mb-2 mt-[22px] text-[15px] font-bold text-foreground">
          {t('landing.modelLabel')}
        </div>
        <Select
          value={state.modelId}
          onValueChange={(modelId) => dispatch({ type: 'setModel', modelId })}
        >
          <SelectTrigger className="h-10 w-full rounded-[10px] text-body">
            <SelectValue>
              <span className="flex min-w-0 items-center gap-2.5">
                <ModelMark
                  modelId={state.modelId}
                  providerId={provider.id}
                  name={provider.name}
                  size={18}
                />
                <span className="truncate">{state.modelId}</span>
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {models.map((m) => (
              <SelectItem
                key={m}
                value={m}
                className="group h-[58px] py-0 pr-2.5"
              >
                <ModelRow provider={provider} modelId={m} check />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="mb-2 mt-[22px] flex items-baseline justify-between">
          <span className="text-[15px] font-bold text-foreground">
            {t('landing.availableModels')}
          </span>
          <span className="text-[12px] text-muted-foreground">
            {t('landing.availableModelsCount', { count: models.length })}
          </span>
        </div>
        {/* 清单撑满卡片剩余的高度，在内部滚动。行与聊天页的模型选择器同一个，只读，选默认模型走上面的下拉。
            外壳撑住最小两行，清单本体绝对定位铺满外壳，窗口矮到两行都放不下时卡片不再缩，改为整页滚动 */}
        <div
          data-testid="landing-model-list"
          className="relative min-h-[118px] flex-1 rounded-[10px] border border-border/60"
        >
          <div className="absolute inset-0 overflow-y-auto">
            {models.map((m) => (
              <div key={m} className="flex h-[58px] items-center px-3">
                <ModelRow provider={provider} modelId={m} />
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
