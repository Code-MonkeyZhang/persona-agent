/**
 * @file 启动引导五页的页面主体，外壳负责角色栏、页脚与页序
 * 开场与选角 → 模型和供应商 → MiniMax 语音服务 → 角色卡片 → 一切就绪
 * 每页都是页头贴顶、中段撑满、页脚贴底，中段的内容区按容器的宽度决定单列还是双列
 * 角色来自外壳按记录文件解析出的两个 LandingCharacter，角色存在时读它自己的，否则读模板档案
 * 模型页分两步，先在网格里点一家，再进密钥表单，报错内联在输入框下方，凭据可信才能继续，首次打开的目录全是未配置，主动打开才认已配置
 * 声音页是一张密钥卡加一块音色区，密钥验证通过前音色区置灰，通过后可以挑音色、点试听，只列预设音色，带对勾的块进页时滚到可视区中间
 * 两页的密钥、验证状态、备忘与试听状态都在外壳的 reducer 里，页面只读状态派发动作，验证本身由外壳接真实接口
 * 身份页按主角的底稿预填，草稿按模板名存在 reducer 里，收尾时只把与底稿不同的字段写回
 * 一切就绪页是四条亮点，出口只有页脚的开始对话
 */

import { useEffect, useRef, type Dispatch } from 'react';
import {
  ArrowLeft,
  BookHeart,
  Bot,
  Check,
  ExternalLink,
  Loader2,
  Lock,
  Play,
  Smartphone,
  Square,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  VOICE_LANGUAGES,
  type InitialAgentTemplate,
  type ProviderStatus,
  type VoiceOption,
} from '@persona/shared';
import { MINIMAX_DOCS_URL } from '../../lib/tts';
import { orderProviders } from '../../lib/providerOrder';
import { cn } from '../../lib/utils';
import { AgentAvatar } from '../common/AgentAvatar';
import { ModelMark, ProviderMark } from '../common/ProviderMark';
import { VoiceSelector } from '../common/VoiceSelector';
import { PasswordInput } from '../ui/PasswordInput';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/Select';
import { Textarea } from '../ui/Textarea';
import type {
  IdentityDraft,
  KeyStatus,
  LandingCharacter,
} from '../../lib/landing';
import { WAVE_BARS } from './LandingStage';
import type { LandingAction, LandingState } from './landingReducer';

/** 容器宽度够时的双列，容器是外壳给右区的 inline-size 容器 */
const TWO_COLS = '[@container(min-width:448px)]:grid-cols-2';

/** 页头：标题与一句说明，五页共用同一尺寸 */
export function PageHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="shrink-0">
      <h1 className="font-semibold text-title-page text-foreground">{title}</h1>
      <p className="mt-2 text-content text-muted-foreground">{sub}</p>
    </div>
  );
}

interface LandingOpenPageProps {
  characters: LandingCharacter[];
  /** 引导当前的主角 */
  selected: InitialAgentTemplate;
  onSelect: (template: InitialAgentTemplate) => void;
}

/** 开场与选角：两个角色各一张紧凑的卡，头像 64，下面是名字与一句简介，点卡即换引导的主角 */
export function LandingOpenPage({
  characters,
  selected,
  onSelect,
}: LandingOpenPageProps) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="landing-page">
      <PageHead title={t('landing.openTitle')} sub={t('landing.openSub')} />
      {/* 两张紧凑的角色卡在中段垂直居中，页头与其余四页同尺寸，中段不加底板 */}
      <div
        className={cn(
          'mt-6 grid flex-1 grid-cols-1 gap-4',
          TWO_COLS,
          '[@container(min-width:448px)]:content-center'
        )}
      >
        {characters.map((character) => {
          const { profile } = character;
          if (!profile) return null;
          const isSelected = character.template === selected;
          return (
            <button
              key={character.template}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(character.template)}
              data-testid="landing-character-card"
              className={cn(
                'relative flex flex-col items-center rounded-[18px] border-[1.5px] bg-white px-5 pb-8 pt-9 text-center transition-colors',
                isSelected
                  ? 'border-primary shadow-[0_0_0_3px_rgba(44,127,221,0.14)]'
                  : 'border-border hover:border-primary/50'
              )}
            >
              {isSelected && (
                <span
                  className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-primary text-white shadow-[0_0_0_3px_rgba(255,255,255,0.9)]"
                  aria-label={t('landing.selected')}
                >
                  <Check className="h-4 w-4" strokeWidth={3} />
                </span>
              )}
              <AgentAvatar
                agent={{
                  id: character.source,
                  name: profile.name,
                  avatarHash: character.avatarHash,
                }}
                size="lg"
                className="h-16 w-16 ring-2 ring-white shadow-[0_0_0_1px_rgba(30,70,130,0.10),0_4px_12px_rgba(30,70,130,0.12)]"
              />
              <span className="mt-3.5 block text-[17px] font-bold leading-6 text-foreground">
                {profile.name}
              </span>
              <span className="mt-1.5 block text-[13px] leading-[1.55] text-muted-foreground">
                {profile.description}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 返回上一状态的链接，左侧一个小方块箭头，右侧是目标的名字 */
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

/** 密钥卡的品牌行：供应商图标、名字、一句配置说明，右侧是文档外链，模型页与声音页共用 */
function ProviderHead({
  providerId,
  name,
  size,
  nameClass,
  docUrl,
}: {
  providerId: string;
  name: string;
  size: number;
  nameClass: string;
  docUrl: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3.5">
      <ProviderMark providerId={providerId} name={name} size={size} />
      <div className="min-w-0">
        <div className={cn('font-bold text-foreground', nameClass)}>{name}</div>
        <div className="mt-0.5 text-[12.5px] text-muted-foreground">
          {t('landing.configureKey', { name })}
        </div>
      </div>
      <a
        href={docUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={t('provider.officialDocs')}
        aria-label={t('provider.officialDocs')}
        className="ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-border bg-white text-muted-foreground transition-colors hover:text-foreground"
      >
        <ExternalLink className="h-4 w-4" />
      </a>
    </div>
  );
}

/** 密钥输入、验证并保存与常驻一行的反馈位，模型与声音两页共用。通过后按钮换成已验证的绿标，没应答与密钥无效都走同一行红字 */
interface ApiKeyRowProps {
  providerName: string;
  apiKey: string;
  status: KeyStatus;
  onApiKeyChange: (value: string) => void;
  onVerify: () => void;
}

function ApiKeyRow({
  providerName,
  apiKey,
  status,
  onApiKeyChange,
  onVerify,
}: ApiKeyRowProps) {
  const { t } = useTranslation();
  return (
    <div>
      <label className="mb-2 block text-[15px] font-bold text-foreground">
        {t('landing.apiKeyLabel')}
      </label>
      <div className="flex gap-2.5">
        <div className="min-w-0 flex-1">
          <PasswordInput
            className="h-11 w-full rounded-[10px] border-border px-3.5 text-body"
            placeholder={t('landing.apiKeyPlaceholder', { name: providerName })}
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
          />
        </div>
        {status === 'saved' ? (
          <span className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-[10px] bg-[#EEF9F1] px-4 text-body font-semibold text-[#16A34A]">
            <Check className="h-4 w-4" strokeWidth={3} />
            {t('landing.verifiedBadge')}
          </span>
        ) : (
          <button
            type="button"
            className="h-11 shrink-0 rounded-[10px] border border-border px-5 text-body font-medium text-foreground transition-colors hover:border-primary/60 disabled:opacity-40"
            disabled={!apiKey.trim() || status === 'verifying'}
            onClick={onVerify}
          >
            {status === 'verifying' && (
              <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" />
            )}
            {status === 'verifying'
              ? t('landing.verifying')
              : t('landing.verifySave')}
          </button>
        )}
      </div>
      {/* 反馈位常驻一行，失败红字写原因 */}
      <div className="mt-2 min-h-[18px]">
        {(status === 'failed' || status === 'unreachable') && (
          <p className="flex items-center gap-1.5 text-[12.5px] text-destructive">
            <XCircle className="h-3.5 w-3.5" />
            {t('landing.verifyFailed')}
          </p>
        )}
      </div>
    </div>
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

/** 模型和供应商：网格与密钥表单同框切换，验证状态在外壳的 reducer 里 */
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
  const vision = new Set(provider.visionModelIds ?? []);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="landing-page">
      <BackLink
        label={t('landing.providers')}
        onClick={() => dispatch({ type: 'backToProviders' })}
      />
      <section className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-border bg-white px-7 pb-5 pt-7">
        <ProviderHead
          providerId={provider.id}
          name={provider.name}
          size={48}
          nameClass="text-lg"
          docUrl={provider.docUrl}
        />
        <div className="mt-5">
          <ApiKeyRow
            providerName={provider.name}
            apiKey={state.apiKey}
            status={state.keyStatus}
            onApiKeyChange={(value) => dispatch({ type: 'setApiKey', value })}
            onVerify={onVerify}
          />
        </div>

        <label className="mb-2 mt-[22px] block text-[15px] font-bold text-foreground">
          {t('landing.modelLabel')}
        </label>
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
              <SelectItem key={m} value={m}>
                <span className="flex items-center gap-2.5">
                  <ModelMark
                    modelId={m}
                    providerId={provider.id}
                    name={provider.name}
                    size={18}
                  />
                  {m}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <label className="mb-2 mt-[22px] block text-[15px] font-bold text-foreground">
          {t('landing.availableModels')}
        </label>
        <div className="max-h-28 divide-y divide-border/60 overflow-y-auto rounded-[10px] border border-border/60">
          {models.map((m) => (
            <div
              key={m}
              className="flex h-10 items-center gap-2.5 px-3 font-mono text-[12.5px] text-foreground"
            >
              <ModelMark
                modelId={m}
                providerId={provider.id}
                name={provider.name}
                size={18}
              />
              <span className="truncate">{m}</span>
              {vision.has(m) && (
                <span className="ml-auto rounded-full bg-secondary px-2 py-0.5 font-sans text-[11px] text-muted-foreground">
                  {t('landing.visionPill')}
                </span>
              )}
            </div>
          ))}
        </div>
        <p className="mt-auto pt-3.5 text-caption text-muted-foreground/75">
          {t('landing.keyNote')}
        </p>
      </section>
    </div>
  );
}

/** 预设音色的名字走文案表 */
function voiceName(voice: VoiceOption, t: (key: string) => string): string {
  return t(`voicePreset.${voice.id}`);
}

/** MiniMax 语音服务：一张密钥卡加一块音色区，密钥状态只停在本页不门控，音色写进主角的草稿，与身份页同源 */
interface LandingVoiceProviderPageProps {
  state: LandingState;
  dispatch: Dispatch<LandingAction>;
  character: LandingCharacter;
  /** 只含预设音色，克隆留在设置页 */
  voices: VoiceOption[];
  onVerify: () => void;
}

export function LandingVoiceProviderPage({
  state,
  dispatch,
  character,
  voices,
  onVerify,
}: LandingVoiceProviderPageProps) {
  const { t } = useTranslation();
  const gridRef = useRef<HTMLDivElement>(null);
  const { template, profile } = character;
  const status = state.voiceKeyStatus;
  const unlocked = status === 'saved';
  /** 当前音色先看草稿，没有草稿看底稿，不在预设清单时退到清单第一把 */
  const chosen = state.drafts[template]?.voiceId ?? profile?.voiceId ?? '';
  const selectedVoiceId = voices.some((v) => v.id === chosen)
    ? chosen
    : (voices[0]?.id ?? '');

  /** 进页与换主角时把带对勾的那块滚到可视区中间。默认音色排在预设表中段，网格停在顶部就看不到对勾。只滚网格自己，不动外层 */
  useEffect(() => {
    const grid = gridRef.current;
    const tile = grid?.querySelector<HTMLElement>(
      '[data-testid=voice-tile][aria-pressed="true"]'
    );
    if (!grid || !tile) return;
    const top =
      tile.getBoundingClientRect().top -
      grid.getBoundingClientRect().top +
      grid.scrollTop;
    grid.scrollTop = top - (grid.clientHeight - tile.offsetHeight) / 2;
  }, [selectedVoiceId]);

  /** 点试听：正在播的就停，否则从这一块开始播，顺手把它选为音色 */
  const togglePreview = (voiceId: string) => {
    const playing = state.previewingVoiceId === voiceId;
    if (profile)
      dispatch({
        type: 'patchDraft',
        template,
        patch: { voiceId },
        baseline: profile,
      });
    dispatch({ type: playing ? 'previewStop' : 'previewStart', voiceId });
  };

  if (!profile) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="landing-page">
      <PageHead
        title={t('landing.voiceProviderTitle')}
        sub={t('landing.voiceProviderSub')}
      />
      <section className="mt-6 rounded-2xl border border-border bg-white px-7 pb-[18px] pt-[22px]">
        <ProviderHead
          providerId="minimax"
          name="MiniMax"
          size={56}
          nameClass="text-xl"
          docUrl={MINIMAX_DOCS_URL}
        />
        <div className="mt-[18px]">
          <ApiKeyRow
            providerName="MiniMax"
            apiKey={state.voiceApiKey}
            status={status}
            onApiKeyChange={(value) =>
              dispatch({ type: 'setVoiceApiKey', value })
            }
            onVerify={onVerify}
          />
        </div>
        <p className="mt-3 text-caption text-muted-foreground/75">
          {t('landing.voiceKeyNote')}
        </p>
      </section>
      <section className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-border bg-white px-6 pb-5 pt-[18px]">
        <div className="flex shrink-0 items-center gap-2.5">
          <h3 className="text-[15px] font-bold text-foreground">
            {t('landing.voicePickTitle')}
          </h3>
          {!unlocked && (
            <span className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
              <Lock className="h-3.5 w-3.5" />
              {t('landing.voiceLocked')}
            </span>
          )}
        </div>
        <div
          ref={gridRef}
          data-testid="voice-grid"
          className={cn(
            'mt-1 -mx-2 grid min-h-40 flex-1 auto-rows-[52px] grid-cols-1 content-start gap-2 overflow-y-auto px-2 pt-2',
            TWO_COLS,
            !unlocked && 'pointer-events-none opacity-[0.45]'
          )}
        >
          {voices.map((v) => {
            const selected = v.id === selectedVoiceId;
            const playing = state.previewingVoiceId === v.id;
            return (
              <div
                key={v.id}
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                data-testid="voice-tile"
                data-voice-id={v.id}
                onClick={() =>
                  dispatch({
                    type: 'patchDraft',
                    template,
                    patch: { voiceId: v.id },
                    baseline: profile,
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    dispatch({
                      type: 'patchDraft',
                      template,
                      patch: { voiceId: v.id },
                      baseline: profile,
                    });
                  }
                }}
                className={cn(
                  'relative flex items-center gap-2.5 rounded-xl border-[1.5px] bg-white pl-3.5 pr-2 text-left transition-colors hover:border-primary/50',
                  selected
                    ? 'border-primary shadow-[0_0_0_3px_rgba(44,127,221,0.14)]'
                    : 'border-border'
                )}
              >
                {selected && (
                  <span className="absolute -left-[7px] -top-[7px] grid h-5 w-5 place-items-center rounded-full bg-primary text-white shadow-[0_0_0_2px_white]">
                    <Check className="h-3 w-3" strokeWidth={3.5} />
                  </span>
                )}
                <span className="min-w-0">
                  <span className="block truncate text-body font-semibold text-foreground">
                    {voiceName(v, t)}
                  </span>
                  <span className="block text-[12px] text-muted-foreground">
                    {v.gender === 'female'
                      ? t('landing.voiceGenderFemale')
                      : v.gender === 'male'
                        ? t('landing.voiceGenderMale')
                        : ''}
                  </span>
                </span>
                {playing && (
                  <span
                    className="flex h-3.5 shrink-0 items-center gap-[2px]"
                    data-testid="voice-wave"
                  >
                    {WAVE_BARS.map((delay) => (
                      <i
                        key={delay}
                        className="block h-2.5 w-[3px] origin-center rounded-full bg-primary animate-[landing-wave_1s_ease-in-out_infinite]"
                        style={{ animationDelay: `${delay}s` }}
                      />
                    ))}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={
                    playing ? t('landing.stopPreview') : t('landing.preview')
                  }
                  title={
                    playing ? t('landing.stopPreview') : t('landing.preview')
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePreview(v.id);
                  }}
                  className={cn(
                    'ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full border transition-colors',
                    playing
                      ? 'border-primary bg-primary text-white'
                      : 'border-border bg-white text-primary hover:border-primary/60'
                  )}
                >
                  {playing ? (
                    <Square className="h-3.5 w-3.5" fill="currentColor" />
                  ) : (
                    <Play className="h-4 w-4" fill="currentColor" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/**
 * 角色卡片：左栏身份卡放头像、名字、简介、音色与朗读语言，右栏系统提示词撑满整栏。
 * 预填是 draft ?? character.profile，profile 是外壳从角色自己或模板取的那份底稿，这是与 demo 的差别，demo 没有模板预览这条路。
 * 任一字段改动经 onPatch 回传改过的字段，音色与朗读语言也走这条路，五个字段在同一格草稿里。
 */
interface LandingIdentityPageProps {
  character: LandingCharacter;
  /** 表单草稿，按模板名存在 reducer 里，没有时按底稿预填 */
  draft: IdentityDraft | undefined;
  voices: VoiceOption[];
  onPatch: (patch: Partial<IdentityDraft>) => void;
  /** 试听开始与结束时回传正在试听的音色 id，结束时为 null */
  onPreviewingChange: (voiceId: string | null) => void;
  /** 语音密钥未验证时禁用试听，否则点了会弹设置页的缺 Key 提示 */
  previewDisabled: boolean;
}

export function LandingIdentityPage({
  character,
  draft,
  voices,
  onPatch,
  onPreviewingChange,
  previewDisabled,
}: LandingIdentityPageProps) {
  const { t } = useTranslation();
  const form = draft ?? character.profile;
  if (!form) return null;

  const inputClass =
    'h-8 rounded-lg border border-border px-3 text-body focus:outline-none focus:ring-2 focus:ring-primary/40';

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="landing-page">
      <PageHead
        title={t('landing.identityVoiceTitle')}
        sub={t('landing.identityVoiceSub')}
      />
      <div className="mt-6 grid min-h-0 flex-1 grid-cols-1 gap-4 [@container(min-width:560px)]:grid-cols-[356px_1fr]">
        <section className="flex flex-col rounded-2xl border border-border bg-white px-[22px] pb-5 pt-5">
          <h3 className="mb-3.5 text-[15px] font-bold text-foreground">
            {t('landing.identityCard')}
          </h3>
          <div className="flex items-start gap-4">
            <AgentAvatar
              agent={{
                id: character.source,
                name: form.name,
                avatarHash: character.avatarHash,
              }}
              size="lg"
              className="h-24 w-24 shrink-0 border border-border"
            />
            {/* 标签列取最宽标签，两行控件左缘对齐。名字是单行输入，简介是多行文本域，高度随内容长，标签贴首行对齐 */}
            <div className="grid min-w-0 flex-1 grid-cols-[max-content_1fr] items-start gap-x-3 gap-y-2.5">
              <span className="pt-[6px] text-body text-muted-foreground">
                {t('landing.nameLabel')}
              </span>
              <input
                className={inputClass}
                value={form.name}
                onChange={(e) => onPatch({ name: e.target.value })}
              />
              <span className="pt-[6px] text-body text-muted-foreground">
                {t('landing.descLabel')}
              </span>
              <Textarea
                data-testid="identity-desc"
                rows={2}
                className="min-h-0 resize-none rounded-lg border-border px-3 py-1.5 text-[13px] leading-[1.5] [field-sizing:content] focus-visible:ring-primary/40"
                value={form.description}
                onChange={(e) => onPatch({ description: e.target.value })}
              />
            </div>
          </div>
          <hr className="my-4 border-border/60" />
          <h3 className="mb-1 text-[15px] font-bold text-foreground">
            {t('landing.voiceSection')}
          </h3>
          {/* 两行都是标签 64 宽加控件撑满，无分隔线，用上边距保持行距 */}
          <div className="mt-2 flex items-center gap-3">
            <span className="w-16 shrink-0 text-[13px] text-[#444]">
              {t('landing.voiceLabel')}
            </span>
            <VoiceSelector
              voices={voices}
              voiceId={form.voiceId}
              onChange={(voiceId) => onPatch({ voiceId })}
              onPreviewingChange={onPreviewingChange}
              previewDisabled={previewDisabled}
              voiceLanguage={form.voiceLanguage}
              className="min-w-0 flex-1"
              triggerClassName="h-10 w-full rounded-[10px]"
            />
          </div>
          <div className="mt-2.5 flex items-center gap-3">
            <span className="w-16 shrink-0 text-[13px] text-[#444]">
              {t('landing.voiceLanguage')}
            </span>
            <Select
              value={form.voiceLanguage}
              onValueChange={(voiceLanguage) => onPatch({ voiceLanguage })}
            >
              <SelectTrigger className="h-10 w-full rounded-[10px] text-body">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VOICE_LANGUAGES.map((l) => (
                  <SelectItem key={l.value} value={l.value}>
                    {t(l.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </section>

        <section className="flex min-h-0 flex-col rounded-2xl border border-border bg-white px-[22px] pb-5 pt-5">
          <h3 className="mb-3 text-[15px] font-bold text-foreground">
            {t('landing.promptCard')}
          </h3>
          <Textarea
            data-testid="identity-prompt"
            className="min-h-[160px] flex-1 resize-none rounded-[10px] text-[13px] leading-[1.65]"
            placeholder={t('agentEditor.systemPromptPlaceholder')}
            value={form.systemPrompt}
            onChange={(e) => onPatch({ systemPrompt: e.target.value })}
          />
        </section>
      </div>
    </div>
  );
}

/** 一切就绪页的四条亮点，一句定稿文案配一枚图标，记忆那枚与侧栏记忆入口是同一枚 BookHeart */
const HIGHLIGHTS = [
  { icon: Bot, key: 'landing.hlCreate' },
  { icon: Smartphone, key: 'landing.hlMobile' },
  { icon: Wrench, key: 'landing.hlTools' },
  { icon: BookHeart, key: 'landing.hlMemory' },
];

/** 亮点块的句子比别的卡片长，双列时每块要留得下一截带逗号的话，所以这页的断点比别的页高；之下改单列，图标在左句子在右的横排 */
const HL_GRID_TWO_COLS =
  '[@container(min-width:640px)]:grid-cols-2 [@container(min-width:640px)]:grid-rows-2';
const HL_TILE_TWO_COLS =
  '[@container(min-width:640px)]:min-h-[200px] [@container(min-width:640px)]:flex-col [@container(min-width:640px)]:items-stretch [@container(min-width:640px)]:justify-center [@container(min-width:640px)]:gap-0 [@container(min-width:640px)]:px-8 [@container(min-width:640px)]:py-7';

/** 一切就绪：四条亮点各配一枚图标与一句定稿文案，双列时两行两列撑满中段，单列时四行横排，出口只有页脚的开始对话 */
export function LandingHighlightsPage() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="landing-page">
      <PageHead
        title={t('landing.highlightsTitle')}
        sub={t('landing.highlightsSub')}
      />
      <div
        className={cn(
          'mt-6 grid min-h-0 flex-1 grid-cols-1 gap-4',
          HL_GRID_TWO_COLS
        )}
      >
        {HIGHLIGHTS.map(({ icon: Icon, key }) => (
          <div
            key={key}
            className={cn(
              'flex flex-row items-center gap-5 rounded-2xl border border-border bg-white px-6 py-5',
              HL_TILE_TWO_COLS
            )}
          >
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#F5FAFF] text-primary">
              <Icon className="h-[26px] w-[26px]" />
            </span>
            {/* 句子只在逗号后折行不拆词，窄窗口下一截放不下才兜底硬断 */}
            <p className="text-[18px] font-semibold leading-[1.6] text-foreground [word-break:keep-all] [overflow-wrap:anywhere] [@container(min-width:640px)]:mt-[18px]">
              {t(key)}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
