/**
 * @file 启动引导的落地视图，独占 Agent 栏右侧的内容区
 * 五页顺序：开场与选角 → 模型和供应商 → MiniMax 语音服务 → 角色卡片 → 一切就绪
 * 右区是页头贴顶、中段撑满、页脚贴底，页脚三栏，左栏「上一步」右栏主按钮，步骤点落在中栏对右区居中
 * 开场页没有上一步，其余每页都能退回上一页，模型页表单态先退回网格
 * 翻页按走向决定滑入方向，前进从右进，退回从左进
 * 角色按记录文件解析，角色存在读它自己的，否则读模板档案，两个都在时不请求模板
 * 角色栏按页序与验证结果推导表情，按页序取台本，每页进页说第一句，点立绘或气泡切下一句循环，密钥判为无效时换失败表情并用失败句盖住台本
 * 两页的密钥验证接真实接口，通过才落盘。模型页的继续按钮与提交时默认模型的携带共用凭据可信这一个判断
 * 声音页的试听只播样本，角色栏不出声浪，身份页的试听让栏顶气泡换成声浪，换主角与翻页立即停掉
 * 读出声只在身份页与一切就绪页，音色跟着主角当前的那把走，声音页与退回前几页都静音
 * 点开始对话把两个角色拼成一次提交发给提交接口，成功后交给 App 关引导、刷列表并落到主角，部分失败停在最后一页红字重试
 * 首次打开不设跳过，主动打开右上角可关闭，Esc 等价，关闭回到打开前的视图且不发任何请求
 * 引导自己持有主角，打开、换主角与关闭都不动全局当前 Agent
 */

import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'framer-motion';
import { ChevronLeft, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  INITIAL_AGENT_TEMPLATES,
  getLanguageBoost,
  type AgentSeedStatus,
  type LandingTemplateProfile,
  type VoiceOption,
} from '@persona/shared';
import {
  commitLanding,
  getLandingTemplates,
  getTtsConfig,
  getVoices,
  updateTtsConfig,
  verifyCredential,
  type VerifyResult,
} from '../../lib/api';
import { audioPlayer } from '../../lib/audio-player';
import { isTtsNetworkError, synthesize, verifyTtsApiKey } from '../../lib/tts';
import { pickPreviewSample } from '../../lib/voice-preview-samples';
import {
  LANDING_STEPS,
  buildLandingCommit,
  isCredentialTrusted,
  landingScriptKeys,
  landingTemplateProfile,
  resolveLandingCharacters,
  resolveLandingLang,
  resolveLandingPose,
  resolveModelPrefill,
} from '../../lib/landing';
import { logger } from '../../lib/logger';
import { cn } from '../../lib/utils';
import { useAgentStore } from '../../stores/agentStore';
import { useProviderStore } from '../../stores/providerStore';
import { useViewStore } from '../../stores/viewStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { Button } from '../ui/Button';
import { LandingStage } from './LandingStage';
import {
  LandingHighlightsPage,
  LandingIdentityPage,
  LandingModelPage,
  LandingOpenPage,
  LandingVoiceProviderPage,
} from './LandingPages';
import { initialLandingState, landingReducer } from './landingReducer';

/** 翻页的滑动，走向作为 custom 传入：前进从右进往左出，退回从左进往右出 */
const PAGE_SLIDE: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: 8 * dir }),
  center: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: -8 * dir }),
};

/** 记录文件还没读到时按两个角色都缺处理 */
const PENDING_STATUS: AgentSeedStatus = {
  onboarded: false,
  templates: [...INITIAL_AGENT_TEMPLATES],
  agentIds: INITIAL_AGENT_TEMPLATES.map(() => null),
};

type TemplateProfiles = Partial<Record<string, LandingTemplateProfile>>;

/** 声音页与读出声要用的 TTS 配置，打开时读一次，验证通过后更新 */
interface TtsRef {
  apiKey: string;
  model: string;
}

interface LandingViewProps {
  /** 提交全部成功后由 App 接手关引导、刷列表与切 Agent，参数是主角的编号 */
  onComplete: (agentId: string | null) => void;
}

export function LandingView({ onComplete }: LandingViewProps) {
  const { t, i18n } = useTranslation();
  const mode = useViewStore((s) => s.landing.mode);
  const status = useViewStore((s) => s.landing.status);
  const protagonist = useViewStore((s) => s.landing.character);
  const selectLandingCharacter = useViewStore((s) => s.selectLandingCharacter);
  const closeLanding = useViewStore((s) => s.closeLanding);
  const agents = useAgentStore((s) => s.agents);
  const providers = useProviderStore((s) => s.providers);

  const [state, dispatch] = useReducer(
    landingReducer,
    undefined,
    initialLandingState
  );
  /** 翻页方向，1 前进 -1 退回，与换页在同一次渲染里更新，退回时新页从左边滑入 */
  const [dir, setDir] = useState(1);
  const [templates, setTemplates] = useState<TemplateProfiles>({});
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  /** 提交进行中，防重入 */
  const [finishing, setFinishing] = useState(false);
  /** 上一次提交没完成，红字显示在页脚，再点一次时已建好的角色走更新 */
  const [finishFailed, setFinishFailed] = useState(false);
  const ttsRef = useRef<TtsRef>({ apiKey: '', model: '' });
  /** 异步验证回来时要比对最新的输入，闭包里的 state 是点击那一刻的 */
  const stateRef = useRef(state);

  const characters = useMemo(
    () => resolveLandingCharacters(status ?? PENDING_STATUS, agents, templates),
    [status, agents, templates]
  );
  const character =
    characters.find((c) => c.template === protagonist) ?? characters[0];
  const replay = mode === 'replay';
  const stepIndex = LANDING_STEPS.indexOf(state.step);
  /** 两个角色的底稿都到了才渲染页面，角色栏不等它 */
  const ready = characters.every((c) => c.profile !== null);
  const presetVoices = useMemo(
    () => voices.filter((v) => v.group === 'preset'),
    [voices]
  );

  useEffect(() => {
    const { landing } = useViewStore.getState();
    const atOpen = resolveLandingCharacters(
      landing.status ?? PENDING_STATUS,
      useAgentStore.getState().agents,
      {}
    );
    logger.info(`[Landing] view mounted: mode=${landing.mode}`, {
      characters: atOpen.map(
        (c) =>
          `${c.template}=${typeof c.source === 'string' ? c.source : 'template'}`
      ),
    });
  }, []);

  /** 有角色还没建时按界面语言拉一次模板档案，两个都在时安装目录里的模板完全不参与 */
  useEffect(() => {
    if (
      !characters.some((c) => c.agent === null) ||
      Object.keys(templates).length > 0
    )
      return;
    const lang = resolveLandingLang(i18n.language);
    logger.info('[Landing] template profiles requested', { lang });
    getLandingTemplates(lang)
      .then((list) => {
        setTemplates(
          Object.fromEntries(list.map(({ name, profile }) => [name, profile]))
        );
        logger.info('[Landing] template profiles arrived', {
          lang,
          count: list.length,
        });
      })
      .catch((error: unknown) =>
        logger.warn('[Landing] template profiles failed', {
          error: String(error),
        })
      );
  }, [characters, templates, i18n.language]);

  /** 打开时读一次 TTS 配置与音色清单。已保存的 MiniMax 密钥预填进声音页，仍要点一次验证 */
  useEffect(() => {
    getTtsConfig()
      .then((config) => {
        ttsRef.current = { apiKey: config.apiKey, model: config.model };
        if (config.apiKey)
          dispatch({ type: 'setVoiceApiKey', value: config.apiKey });
        logger.info('[Landing] tts config loaded', { hasKey: !!config.apiKey });
      })
      .catch((error: unknown) =>
        logger.warn('[Landing] tts config failed', { error: String(error) })
      );
    getVoices()
      .then((list) => {
        setVoices(list);
        logger.info('[Landing] voices loaded', { count: list.length });
      })
      .catch((error: unknown) =>
        logger.warn('[Landing] voices failed', { error: String(error) })
      );
  }, []);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  /** 换主角停掉上一个主角的试听并让台本回到第一句，挂载那一次不算换。日志由 store 的 selectLandingCharacter 落 */
  const lastProtagonistRef = useRef(protagonist);
  useEffect(() => {
    if (lastProtagonistRef.current === protagonist) return;
    lastProtagonistRef.current = protagonist;
    dispatch({ type: 'switchCharacter' });
  }, [protagonist]);

  useEffect(() => {
    logger.info(`[Landing] step: ${state.step}`);
  }, [state.step]);

  /** 主动打开时 Esc 等价于右上角的关闭。Radix 的下拉关掉自己时会先 preventDefault 再关，这样的 Esc 只关最上面那一层 */
  useEffect(() => {
    if (!replay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) closeLanding();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [replay, closeLanding]);

  /** 卸载时停掉所有音频，共享播放器的动画段一并复位 */
  useEffect(
    () => () => {
      useVoiceStore.getState().stopSpeaking();
      logger.info('[Landing] view unmounted');
    },
    []
  );

  /** 模型页当前选中的供应商。凭据可信：当次验证通过，或主动打开时这家供应商已配过密钥，首次打开的目录全是未配置 */
  const provider = state.providerId
    ? providers.find((p) => p.id === state.providerId)
    : undefined;
  const credentialTrusted = isCredentialTrusted(
    state.keyStatus === 'saved',
    replay ? provider?.hasAuth : undefined
  );

  /** 模型页的验证：真验证通过且输入没被中途改过才落盘，落盘走 providerStore，它会顺手刷新供应商列表 */
  const verifyKey = async () => {
    const { providerId, apiKey, keyStatus } = state;
    if (
      !providerId ||
      !apiKey.trim() ||
      keyStatus === 'verifying' ||
      keyStatus === 'saved'
    )
      return;
    const key = apiKey.trim();
    dispatch({ type: 'verifyStart' });
    logger.info('[Landing] key verify start', { provider: providerId });
    let result: VerifyResult;
    try {
      result = await verifyCredential(providerId, key);
    } catch (error) {
      logger.warn('[Landing] key verify unreachable', {
        provider: providerId,
        error: String(error),
      });
      dispatch({ type: 'verifyDone', ok: false, unreachable: true });
      return;
    }
    if (!result.valid) {
      logger.info('[Landing] key verify invalid', {
        provider: providerId,
        error: result.error,
      });
      dispatch({ type: 'verifyDone', ok: false });
      return;
    }
    // 用户中途改了输入，这次结果作废，不把已经不在输入框里的密钥写下去
    if (stateRef.current.apiKey.trim() !== key) {
      logger.info('[Landing] key verify discarded, input changed', {
        provider: providerId,
      });
      return;
    }
    const saved = await useProviderStore
      .getState()
      .setCredential(providerId, key)
      .catch(() => false);
    if (!saved) {
      logger.warn('[Landing] key verify ok but save failed', {
        provider: providerId,
      });
      dispatch({ type: 'verifyDone', ok: false, unreachable: true });
      return;
    }
    logger.info('[Landing] key verified and saved', { provider: providerId });
    dispatch({ type: 'verifyDone', ok: true });
  };

  /** 声音页的验证：MiniMax 真验证，通过后把密钥存进 TTS 配置。失败按网络与密钥无效分派 */
  const verifyVoiceKey = async () => {
    const key = state.voiceApiKey.trim();
    if (
      !key ||
      state.voiceKeyStatus === 'verifying' ||
      state.voiceKeyStatus === 'saved'
    )
      return;
    dispatch({ type: 'voiceVerifyStart' });
    logger.info('[Landing] voice key verify start');
    try {
      await verifyTtsApiKey(key, ttsRef.current.model);
    } catch (error) {
      const unreachable = isTtsNetworkError(error);
      logger.warn('[Landing] voice key verify failed', {
        unreachable,
        error: String(error),
      });
      dispatch({ type: 'voiceVerifyDone', ok: false, unreachable });
      return;
    }
    try {
      await updateTtsConfig({ apiKey: key });
    } catch (error) {
      logger.warn('[Landing] voice key ok but save failed', {
        error: String(error),
      });
      dispatch({ type: 'voiceVerifyDone', ok: false, unreachable: true });
      return;
    }
    ttsRef.current = { ...ttsRef.current, apiKey: key };
    logger.info('[Landing] voice key verified and saved');
    dispatch({ type: 'voiceVerifyDone', ok: true });
  };

  /** 声音页的试听：合成一句样本并播放，播完才停。换主角把 previewingVoiceId 清空时也走这里的清理，旧样本立刻停 */
  useEffect(() => {
    const voiceId = state.previewingVoiceId;
    if (!voiceId || state.step !== 'voice') return;
    const { apiKey, model } = ttsRef.current;
    let cancelled = false;
    if (!apiKey) {
      dispatch({ type: 'previewStop' });
      return;
    }
    const { text } = pickPreviewSample(undefined, i18n.language);
    logger.info('[Landing] voice preview start', { voiceId });
    synthesize(text, voiceId, apiKey, model)
      .then((audio) => (cancelled ? undefined : audioPlayer.play(audio)))
      .catch((error: unknown) =>
        logger.warn('[Landing] voice preview failed', { error: String(error) })
      )
      .finally(() => {
        if (cancelled) return;
        logger.info('[Landing] voice preview stop', { voiceId });
        dispatch({ type: 'previewStop' });
      });
    return () => {
      cancelled = true;
      audioPlayer.stop();
    };
  }, [state.previewingVoiceId, state.step, i18n.language]);

  /** 台词按页序与模型页的子状态取台本，进度取模循环。失败句在密钥判为无效时盖在台本上面，点一下角色栏就回到台本 */
  const scriptLines = useMemo(
    () => landingScriptKeys(state.step, state.providerId).map((key) => t(key)),
    [state.step, state.providerId, t]
  );
  const line = state.failLineShown
    ? t('landing.lineKeyFailed')
    : (scriptLines[state.scriptIndex % scriptLines.length] ?? null);
  /** 点角色栏切下一句，失败句盖着时这一下只收回失败句 */
  const onAdvance = () => {
    logger.info('[Landing] script advance', {
      step: state.step,
      from: state.failLineShown
        ? 'fail line'
        : state.scriptIndex % Math.max(scriptLines.length, 1),
    });
    dispatch({ type: 'scriptNext' });
  };
  const pose = resolveLandingPose(
    state.step,
    state.keyStatus,
    state.voiceKeyStatus,
    landingTemplateProfile(character.template).failPose
  );
  /** 声浪气泡只跟身份页的试听走，声音页点音色只播样本，立绘顶上不出气泡 */
  const speaking = state.step === 'identity' && !!state.previewingVoiceId;

  /** 读出声的音色与朗读语言跟主角当前的那把走，草稿优先于底稿 */
  const readVoiceId =
    state.drafts[character.template]?.voiceId ??
    character.profile?.voiceId ??
    '';
  const readLanguage =
    state.drafts[character.template]?.voiceLanguage ??
    character.profile?.voiceLanguage;

  /**
   * 读出声只在身份页与一切就绪页，声音页只显文字，退回到前几页也静音。
   * 换句即停旧音频。音色与朗读语言只在换句时取当次渲染的值，换音色不重读当前这句。
   * 失败只落日志，不打断流程。
   */
  useEffect(() => {
    if (
      (state.step !== 'identity' && state.step !== 'highlights') ||
      !line ||
      state.voiceKeyStatus !== 'saved'
    )
      return;
    const { apiKey, model } = ttsRef.current;
    if (!apiKey || !readVoiceId) return;
    const languageBoost = getLanguageBoost(readLanguage);
    let cancelled = false;
    logger.info('[Landing] line tts', { voiceId: readVoiceId, languageBoost });
    synthesize(line, readVoiceId, apiKey, model, languageBoost)
      .then((audio) => (cancelled ? undefined : audioPlayer.play(audio)))
      .catch((error: unknown) =>
        logger.warn('[Landing] line tts failed', { error: String(error) })
      )
      .finally(() => {
        if (!cancelled)
          logger.info('[Landing] line tts finished', { step: state.step });
      });
    return () => {
      cancelled = true;
      audioPlayer.stop();
    };
  }, [line, state.step, state.voiceKeyStatus]);

  /** 进表单的模型预填：角色存在时 defaultModel 是它自己的现值，所以主动打开时进它用的那家预填的就是现值 */
  const onOpenProvider = (providerId: string) => {
    const target = providers.find((p) => p.id === providerId);
    const prefillModel = resolveModelPrefill(
      mode === 'replay' ? 'replay' : 'first-run',
      providerId,
      target?.models ?? [],
      character.defaultModel
    );
    logger.info('[Landing] provider opened', {
      provider: providerId,
      prefillModel,
    });
    dispatch({ type: 'openProvider', providerId, prefillModel });
  };

  /**
   * 收尾：把两个角色拼成一次提交发给提交接口，这是唯一往电脑上写角色的时刻。
   * 主角以点开始对话那一刻为准。部分失败停在最后一页显示红字，引导保持打开，
   * 记录文件已存进 store，再点一次时 characters 按新记录重算，建好的角色带着编号走更新不再建一份。
   */
  const finish = async () => {
    if (finishing) return;
    setFinishing(true);
    setFinishFailed(false);
    const lang = resolveLandingLang(i18n.language);
    const input = buildLandingCommit({
      mode: replay ? 'replay' : 'first-run',
      lang,
      characters,
      drafts: state.drafts,
      model: {
        providerId: state.providerId,
        modelId: state.modelId,
        trusted: credentialTrusted,
        touched: state.modelTouched,
      },
      protagonist: character.template,
    });
    logger.info('[Landing] commit start', {
      mode,
      lang,
      characters: input.characters.map(
        (c) =>
          `${c.template}=${c.agentId ?? 'new'}, ${c.defaultModel ? 'model set' : 'model kept'}`
      ),
    });
    try {
      const result = await commitLanding(input);
      useViewStore.getState().setLandingStatus(result.status);
      if (result.errors.length > 0) {
        setFinishFailed(true);
        logger.warn('[Landing] commit partial failure', {
          errors: result.errors,
        });
        setFinishing(false);
        return;
      }
      const protagonistId =
        result.status.agentIds[
          INITIAL_AGENT_TEMPLATES.indexOf(character.template)
        ] ?? null;
      logger.info('[Landing] commit done', {
        onboarded: result.status.onboarded,
        agents: result.status.agentIds,
        landedOn: protagonistId,
      });
      onComplete(protagonistId);
    } catch (error) {
      setFinishFailed(true);
      logger.warn('[Landing] commit request failed', { error: String(error) });
      setFinishing(false);
    }
  };

  const mainLabel =
    state.step === 'open'
      ? t('landing.startSetup')
      : state.step === 'highlights'
        ? t('landing.finish')
        : t('landing.next');
  const onMain = () => {
    if (state.step === 'highlights') {
      void finish();
      return;
    }
    setDir(1);
    dispatch({ type: 'next' });
  };
  /** 身份页名字清空时主按钮禁用 */
  const identityNameEmpty =
    state.step === 'identity' &&
    !(state.drafts[character.template]?.name ?? character.profile?.name);
  /** 开场页没有上一步，模型页表单态退回网格，其余退回上一页 */
  const canBack = state.step !== 'open';
  const onBack = () => {
    setDir(-1);
    logger.info('[Landing] back', {
      step: state.step,
      to: state.step === 'model' && state.providerId ? 'providers' : 'previous',
    });
    dispatch({ type: 'back' });
  };

  const renderPage = () => {
    switch (state.step) {
      case 'open':
        return (
          <LandingOpenPage
            characters={characters}
            selected={character.template}
            onSelect={selectLandingCharacter}
          />
        );
      case 'model':
        return (
          <LandingModelPage
            state={state}
            dispatch={dispatch}
            providers={providers}
            replay={replay}
            onVerify={() => void verifyKey()}
            onOpenProvider={onOpenProvider}
          />
        );
      case 'voice':
        return (
          <LandingVoiceProviderPage
            state={state}
            dispatch={dispatch}
            character={character}
            voices={presetVoices}
            onVerify={() => void verifyVoiceKey()}
          />
        );
      case 'identity':
        return (
          <LandingIdentityPage
            character={character}
            draft={state.drafts[character.template]}
            voices={presetVoices}
            onPatch={(patch) => {
              if (character.profile) {
                dispatch({
                  type: 'patchDraft',
                  template: character.template,
                  patch,
                  baseline: character.profile,
                });
              }
            }}
            onPreviewingChange={(voiceId) =>
              dispatch({
                type: voiceId ? 'previewStart' : 'previewStop',
                voiceId: voiceId ?? '',
              })
            }
            previewDisabled={state.voiceKeyStatus !== 'saved'}
          />
        );
      case 'highlights':
        return <LandingHighlightsPage />;
    }
  };

  return (
    <div
      className="flex h-full min-w-0 flex-1 [container-type:inline-size]"
      data-testid="landing-view"
    >
      <LandingStage
        key={character.template}
        character={character}
        pose={pose}
        line={line}
        speaking={speaking}
        onAdvance={onAdvance}
        nextLabel={t('landing.nextLine')}
      />
      <div className="relative flex min-w-0 flex-1 flex-col px-14 pb-7 pt-10">
        {replay && (
          <button
            type="button"
            onClick={closeLanding}
            title={t('landing.close')}
            aria-label={t('landing.close')}
            className="header-no-drag absolute right-5 top-4 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        {/* 右区自己当容器，页内的网格按它的宽度决定几列，内容超出时正常滚动 */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto [container-type:inline-size]">
          {ready && (
            // custom 要同时给 AnimatePresence 与页面自己：前者管退出中的页，后者管新挂载的页
            <AnimatePresence mode="wait" initial={false} custom={dir}>
              <motion.div
                key={state.step}
                className="flex min-h-full flex-col"
                variants={PAGE_SLIDE}
                custom={dir}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.18 }}
              >
                {renderPage()}
              </motion.div>
            </AnimatePresence>
          )}
        </div>
        {/* 页脚三栏，步骤点落在中栏，对右区居中，不被两侧按钮的宽度带偏。模型页凭据不可信时主按钮禁用 */}
        <footer className="mt-6 grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-t border-border/60 pt-[22px]">
          {canBack && (
            <Button
              variant="ghost"
              className="col-start-1 justify-self-start pl-2 text-muted-foreground hover:text-foreground"
              onClick={onBack}
              data-testid="landing-back"
            >
              <ChevronLeft className="mr-1.5 h-4 w-4" />
              {t('landing.back')}
            </Button>
          )}
          <div
            className="col-start-2 flex justify-self-center gap-2"
            aria-hidden
            data-testid="landing-steps"
          >
            {LANDING_STEPS.map((step, i) => (
              <span
                key={step}
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  i <= stepIndex ? 'bg-primary' : 'bg-muted-foreground/25'
                )}
              />
            ))}
          </div>
          <div className="col-start-3 flex items-center justify-self-end gap-3">
            {finishFailed && (
              <p
                className="text-[12.5px] text-destructive"
                data-testid="landing-finish-failed"
              >
                {t('landing.finishFailed')}
              </p>
            )}
            <Button
              data-testid="landing-main"
              disabled={
                finishing ||
                (state.step === 'model' && !credentialTrusted) ||
                identityNameEmpty
              }
              onClick={onMain}
            >
              {mainLabel}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
