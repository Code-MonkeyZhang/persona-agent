/**
 * @file 启动引导的身份页
 * 身份页按主角的底稿预填，草稿按模板名存在 reducer 里，收尾时只把与底稿不同的字段写回
 */

/**
 * 角色卡片：左栏身份卡放头像、名字、简介、音色与朗读语言，右栏系统提示词撑满整栏。
 * 预填是 draft ?? character.profile，profile 是外壳从角色自己或模板取的那份底稿，这是与 demo 的差别，demo 没有模板预览这条路。
 * 任一字段改动经 onPatch 回传改过的字段，音色与朗读语言也走这条路，五个字段在同一格草稿里。
 */
import type { IdentityDraft, LandingCharacter } from '../../lib/landing';
import { cn } from '../../lib/utils';
import { AgentAvatar } from '../common/AgentAvatar';
import { VoiceSelector } from '../common/VoiceSelector';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/Select';
import { Textarea } from '../ui/Textarea';
import { PageHead } from './LandingPageKit';
import { VOICE_LANGUAGES } from '@persona/shared';
import type { VoiceOption } from '@persona/shared';
import { useTranslation } from 'react-i18next';

interface LandingIdentityPageProps {
  character: LandingCharacter;
  /** 表单草稿，按模板名存在 reducer 里，没有时按底稿预填 */
  draft: IdentityDraft | undefined;
  voices: VoiceOption[];
  onPatch: (patch: Partial<IdentityDraft>) => void;
}

/** 音色行试听按钮的宽度，朗读语言行右侧留同样宽的空位，两个下拉的右缘才对齐 */
const PREVIEW_SLOT = 'w-10';

export function LandingIdentityPage({
  character,
  draft,
  voices,
  onPatch,
}: LandingIdentityPageProps) {
  const { t } = useTranslation();
  const form = draft ?? character.profile;
  if (!form) return null;

  /** 名字输入框没有写宽度时按 size 与字体平均字宽取固有宽度，Windows 的字体比 Mac 宽几像素会伸出卡片，所以撑满所在轨道并允许收到 0 */
  const inputClass =
    'h-8 w-full min-w-0 rounded-lg border border-border px-3 text-body focus:outline-none focus:ring-2 focus:ring-primary/40';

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
            {/* 标签列取最宽标签，两行控件左缘对齐。控件列的轨道下限是 0，不随内容的固有宽度撑开。名字是单行输入，简介是多行文本域，高度随内容长，标签贴首行对齐 */}
            <div className="grid min-w-0 flex-1 grid-cols-[max-content_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5">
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
                className="min-h-0 min-w-0 resize-none rounded-lg border-border px-3 py-1.5 text-[13px] leading-[1.5] [field-sizing:content] focus-visible:ring-primary/40"
                value={form.description}
                onChange={(e) => onPatch({ description: e.target.value })}
              />
            </div>
          </div>
          <hr className="my-4 border-border/60" />
          <h3 className="mb-1 text-[15px] font-bold text-foreground">
            {t('landing.voiceSection')}
          </h3>
          {/* 两行都是标签 64 宽加控件，无分隔线，用上边距保持行距。音色行的下拉右侧是试听按钮，朗读语言行的下拉与音色下拉同宽，右侧留出同样宽的空位，两个下拉的右缘对齐 */}
          <div className="mt-2 flex items-center gap-3">
            <span className="w-16 shrink-0 text-[13px] text-[#444]">
              {t('landing.voiceLabel')}
            </span>
            <VoiceSelector
              voices={voices}
              voiceId={form.voiceId}
              onChange={(voiceId) => onPatch({ voiceId })}
              voiceLanguage={form.voiceLanguage}
              className="min-w-0 flex-1"
              triggerClassName="h-10 w-full rounded-[10px]"
              buttonClassName={cn(
                'h-10 rounded-[10px] text-primary',
                PREVIEW_SLOT
              )}
            />
          </div>
          <div className="mt-2.5 flex items-center gap-3">
            <span className="w-16 shrink-0 text-[13px] text-[#444]">
              {t('landing.voiceLanguage')}
            </span>
            <div className="flex min-w-0 flex-1 items-center gap-2">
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
              {/* 试听按钮的空位，宽度与音色行的按钮一致 */}
              <span className={cn('shrink-0', PREVIEW_SLOT)} aria-hidden />
            </div>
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
