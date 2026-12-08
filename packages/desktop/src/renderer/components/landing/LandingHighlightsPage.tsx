/**
 * @file 启动引导的一切就绪页
 * 一切就绪页是四条亮点，出口只有页脚的开始对话
 */

/** 一切就绪页的四条亮点，一句定稿文案配一枚图标，记忆那枚与侧栏记忆入口是同一枚 BookHeart */
import { cn } from '../../lib/utils';
import { PageHead } from './LandingPageKit';
import { BookHeart, Bot, Smartphone, Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const HIGHLIGHTS = [
  { icon: Bot, key: 'landing.hlCreate' },
  { icon: Smartphone, key: 'landing.hlMobile' },
  { icon: Wrench, key: 'landing.hlTools' },
  { icon: BookHeart, key: 'landing.hlMemory' },
];

/** 亮点块的句子比别的卡片长，双列时每块要留得下一截带逗号的话，所以这页的断点比别的页高；之下改单列，图标在左句子在右的横排 */
/** 双列时两行按内容定高，整块在中段垂直居中。safe 让中段不够高时退回顶对齐，上面那行不会被裁掉 */
const HL_GRID_TWO_COLS =
  '[@container(min-width:640px)]:grid-cols-2 [@container(min-width:640px)]:[align-content:safe_center]';

const HL_TILE_TWO_COLS =
  '[@container(min-width:640px)]:min-h-[168px] [@container(min-width:640px)]:flex-col [@container(min-width:640px)]:items-stretch [@container(min-width:640px)]:justify-center [@container(min-width:640px)]:gap-0 [@container(min-width:640px)]:px-7 [@container(min-width:640px)]:py-6';

/** 一切就绪：四条亮点各配一枚图标与一句定稿文案，双列时两行两列按内容定高并在中段垂直居中，单列时四行横排，出口只有页脚的开始对话 */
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
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-[#F5FAFF] text-primary">
              <Icon className="h-[22px] w-[22px]" />
            </span>
            {/* 句子只在逗号后折行不拆词，窄窗口下一截放不下才兜底硬断 */}
            <p className="text-[17px] font-semibold leading-[1.6] text-foreground [word-break:keep-all] [overflow-wrap:anywhere] [@container(min-width:640px)]:mt-[14px]">
              {t(key)}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
