/**
 * @file mini/MiniContextMenu.tsx
 * @description 小窗上的右键菜单，把小窗的内容整个包起来，在立绘、透明的地方和左边按钮上点右键都出它
 * - 「显示主窗口」唤回主窗口，「隐藏小窗」关小窗，「退出 Persona」退出应用，三件事都在主进程，经 IPC 调
 * - 「置顶小窗」和「鼠标悬停显示」是两个设置，和主窗口设置页小窗模式卡片上的两行是同一个值。不打勾，字跟着开没开换，
 *   写的都是点了以后发生的事，开着时换成「取消置顶」和「取消悬停显示」，和「隐藏小窗」一个做法
 * - 项目和顺序照托盘图标上的菜单。那份是系统的菜单，两处只能各画各的，MINI_MENU_ITEMS 是两边共用的清单
 * - 回复气泡和输入框上的右键不走这里，气泡上是复制菜单，输入框留着系统自己的文字菜单
 * 用 radix 的 ContextMenu，出在鼠标旁边，靠到小窗边上翻到另一边，点别处、按 Esc 或者选了一项就关
 * 文字靠左，没有打勾的项，也不给图标留位子
 */

import * as ContextMenu from '@radix-ui/react-context-menu';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '../stores/settingsStore';

/** 各项共用的样子 */
const ITEM_CLASS =
  'w-full rounded-[7px] px-2 py-1.5 text-caption text-left text-white outline-none cursor-pointer data-[highlighted]:bg-white/10';

/** 两组之间那条线 */
const SEPARATOR_CLASS = 'my-1 mx-2 h-px bg-white/10';

interface MiniContextMenuProps {
  /** 小窗的内容，右键落在它上面才出菜单，只能有一个根元素 */
  children: ReactElement;
}

export function MiniContextMenu({ children }: MiniContextMenuProps) {
  const { t } = useTranslation();
  const hoverReveal = useSettingsStore((s) => s.miniHoverReveal);
  const setHoverReveal = useSettingsStore((s) => s.setMiniHoverReveal);
  const alwaysOnTop = useSettingsStore((s) => s.miniAlwaysOnTop);
  const setAlwaysOnTop = useSettingsStore((s) => s.setMiniAlwaysOnTop);

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          aria-label={t('mini.contextMenu')}
          className="mini-surface min-w-[112px] rounded-[10px] p-1 z-50"
        >
          <ContextMenu.Item
            className={ITEM_CLASS}
            onSelect={() => void window.api?.windowControls.showMain()}
          >
            {t('mini.showMain')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={SEPARATOR_CLASS} />
          {/* 点得到菜单说明小窗开着，所以这一项写的永远是隐藏 */}
          <ContextMenu.Item
            className={ITEM_CLASS}
            onSelect={() => void window.api?.miniWindow.close()}
          >
            {t('mini.hideMini')}
          </ContextMenu.Item>
          {/* 两个设置的字写着点了以后发生的事，开着时换成取消 */}
          <ContextMenu.Item
            className={ITEM_CLASS}
            onSelect={() => setAlwaysOnTop(!alwaysOnTop)}
          >
            {t(alwaysOnTop ? 'mini.unpin' : 'mini.pin')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={ITEM_CLASS}
            onSelect={() => setHoverReveal(!hoverReveal)}
          >
            {t(hoverReveal ? 'mini.stopHoverReveal' : 'mini.hoverReveal')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={SEPARATOR_CLASS} />
          <ContextMenu.Item
            className={ITEM_CLASS}
            onSelect={() => void window.api?.quitApp()}
          >
            {t('mini.quit')}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
