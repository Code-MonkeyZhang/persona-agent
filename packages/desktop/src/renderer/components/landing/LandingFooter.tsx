/** @fileoverview 启动引导右区的页脚，三栏网格，步骤点落在中栏 */

import { ChevronLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LANDING_STEPS } from '../../lib/landing';
import { cn } from '../../lib/utils';
import { Button } from '../ui/Button';

interface LandingFooterProps {
  /** 决定几枚步骤点点亮 */
  stepIndex: number;
  /** 开场页没有上一步 */
  canBack: boolean;
  onBack: () => void;
  mainLabel: string;
  finishing: boolean;
  identityNameEmpty: boolean;
  /** 提交部分失败 */
  finishFailed: boolean;
  onMain: () => void;
}

export function LandingFooter({
  stepIndex,
  canBack,
  onBack,
  mainLabel,
  finishing,
  identityNameEmpty,
  finishFailed,
  onMain,
}: LandingFooterProps) {
  const { t } = useTranslation();
  return (
    // 步骤点对右区居中，不被两侧按钮的宽度带偏。密钥不是翻页的条件，模型页与声音页不配置也能继续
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
          disabled={finishing || identityNameEmpty}
          onClick={onMain}
        >
          {mainLabel}
        </Button>
      </div>
    </footer>
  );
}
