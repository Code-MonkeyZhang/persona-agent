/**
 * @file src/renderer/components/common/UninstallButton.tsx
 * @description 详情底部的红色危险卸载按钮，点击在按钮上方弹出二次确认菜单
 */

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ActionButton } from '../ui/ActionButton';

interface UninstallButtonProps {
  onUninstall: () => void;
  /** 确认菜单的提示文案，由调用方按场景给出 */
  hint: string;
}

export function UninstallButton({ onUninstall, hint }: UninstallButtonProps) {
  const { t } = useTranslation();
  /** 二次确认菜单的开关态，点遮罩或取消即收起 */
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="relative flex justify-center pt-1">
      <ActionButton
        onClick={() => setConfirming(true)}
        variant="outline"
        className="gap-1 rounded-lg px-3 text-caption text-destructive hover:text-destructive border-destructive/30 hover:border-destructive/45 hover:bg-destructive/10"
      >
        <Trash2 className="h-3.5 w-3.5" />
        {t('marketplace.uninstall')}
      </ActionButton>
      {confirming && (
        <>
          <div
            className="fixed inset-0 z-10"
            onClick={() => setConfirming(false)}
          />
          <div className="absolute bottom-full left-1/2 z-20 mb-2 w-60 -translate-x-1/2 rounded-lg border border-border bg-white p-3 shadow-lg">
            <p className="text-caption text-muted-foreground">{hint}</p>
            <div className="mt-2.5 flex justify-end gap-1">
              <ActionButton
                onClick={() => setConfirming(false)}
                variant="ghost"
                className="rounded-lg text-caption text-muted-foreground hover:text-muted-foreground hover:bg-muted"
              >
                {t('common.cancel')}
              </ActionButton>
              <ActionButton
                onClick={onUninstall}
                variant="destructive"
                className="rounded-lg text-caption"
              >
                {t('marketplace.uninstall')}
              </ActionButton>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
