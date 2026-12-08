/**
 * @file 启动引导的声音页
 * 声音页是一张密钥卡加一块试听区，密钥验证通过前试听区置灰且页脚不能继续，通过后点一块播一段样本，只播样本不改默认音色，默认音色在身份页改，只列预设音色
 * 两页的密钥、验证状态、备忘与试听状态都在外壳的 reducer 里，页面只读状态派发动作，验证本身由外壳接真实接口
 */

/** 声音页密钥卡的品牌行：MiniMax 图标、名字、一句配置说明，右侧是文档外链，与设置页的语音服务面板同款 */
import { MINIMAX_DOCS_URL } from '../../lib/tts';
import { cn } from '../../lib/utils';
import { ProviderMark } from '../common/ProviderMark';
import { ApiKeyRow, PageHead, TWO_COLS } from './LandingPageKit';
import type { LandingAction, LandingState } from './landingReducer';
import type { VoiceOption } from '@persona/shared';
import { ExternalLink, Lock, Play, Square } from 'lucide-react';
import type { Dispatch } from 'react';
import { useTranslation } from 'react-i18next';

function ProviderHead({
  providerId,
  name,
  docUrl,
}: {
  providerId: string;
  name: string;
  docUrl: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3.5">
      <ProviderMark providerId={providerId} name={name} size={56} />
      <div className="min-w-0">
        <div className="text-xl font-bold text-foreground">{name}</div>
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

/** 预设音色的名字走文案表 */
function voiceName(voice: VoiceOption, t: (key: string) => string): string {
  return t(`voicePreset.${voice.id}`);
}

/** 声浪的根数与每根的起始延迟，错开之后才有波动感，声音页试听块里正在播的那块用它 */
const WAVE_BARS = [0, 0.15, 0.3, 0.45];

/** MiniMax 语音服务：一张密钥卡加一块试听区，密钥状态停在本页，验证通过前页脚不能继续。试听只播样本，不改默认音色，默认音色在身份页改 */
interface LandingVoiceProviderPageProps {
  state: LandingState;
  dispatch: Dispatch<LandingAction>;
  /** 只含预设音色，克隆留在设置页 */
  voices: VoiceOption[];
  onVerify: () => void;
}

export function LandingVoiceProviderPage({
  state,
  dispatch,
  voices,
  onVerify,
}: LandingVoiceProviderPageProps) {
  const { t } = useTranslation();
  const status = state.voiceKeyStatus;
  const unlocked = status === 'saved';

  /** 点一块：正在播的就停，否则从这一块开始播 */
  const togglePreview = (voiceId: string) => {
    const playing = state.previewingVoiceId === voiceId;
    dispatch({ type: playing ? 'previewStop' : 'previewStart', voiceId });
  };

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
          data-testid="voice-grid"
          className={cn(
            'mt-1 -mx-2 grid min-h-40 flex-1 auto-rows-[52px] grid-cols-1 content-start gap-2 overflow-y-auto px-2 pt-2',
            TWO_COLS,
            !unlocked && 'pointer-events-none opacity-[0.45]'
          )}
        >
          {voices.map((v) => {
            const playing = state.previewingVoiceId === v.id;
            return (
              <div
                key={v.id}
                role="button"
                tabIndex={0}
                data-testid="voice-tile"
                data-voice-id={v.id}
                onClick={() => togglePreview(v.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePreview(v.id);
                  }
                }}
                className="flex items-center gap-2.5 rounded-xl border border-border bg-white pl-3.5 pr-2 text-left transition-colors hover:border-primary/50"
              >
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
