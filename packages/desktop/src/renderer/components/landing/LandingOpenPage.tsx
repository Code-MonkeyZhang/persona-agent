/**
 * @file 启动引导的开场与选角页
 * 开场与选角 → 模型和供应商 → MiniMax 语音服务 → 角色卡片 → 一切就绪
 * 角色来自外壳按记录文件解析出的两个 LandingCharacter，角色存在时读它自己的，否则读模板档案
 */

import type { LandingCharacter } from '../../lib/landing';
import { cn } from '../../lib/utils';
import { AgentAvatar } from '../common/AgentAvatar';
import { PageHead, TWO_COLS } from './LandingPageKit';
import type { InitialAgentTemplate } from '@persona/shared';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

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
