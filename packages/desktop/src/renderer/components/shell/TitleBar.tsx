/**
 * @fileoverview 全宽顶部状态条，统一承载窗口控制、Session 栏开关、舞台面板的盖住开关，以及小手机与浏览器两个入口。
 * 整栏可拖拽移动窗口，按钮区域不可拖拽。
 * 启动引导期间整栏作为窗口外壳保留，只不渲染面板开关。
 */
import React from 'react';
import {
  Maximize2,
  MessageCircle,
  PanelLeft,
  PanelLeftClose,
  Smartphone,
  Compass,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCurrentDevice } from '../../stores/connectionStore';
import { useShownPhonePanelPage, useViewStore } from '../../stores/viewStore';
import type { PhonePanelPage } from '../../stores/viewStore';
import { activeBrowserTab, useBrowserStore } from '../../stores/browserStore';
import { BrowserFavicon } from '../browser/BrowserPage';
import { WindowControls } from './WindowControls';
import { isMac } from '../../lib/platform';
import { cn } from '../../lib/utils';

/**
 * 左侧为窗口红绿灯与 Session 栏开关，右侧从左到右是舞台面板的盖住开关、浏览器入口与小手机入口，
 * 开关与入口仅 chat 视图且启动引导没打开时显示。
 * 连着别的主机时不出浏览器入口，agent 用的是主机上的浏览器，本机的浏览器页对当前聊天没有用。
 * 引导不可跳过，Windows 与 Linux 的最小化与关闭键画在这里，所以引导期间整栏不能卸载。
 */
export const TitleBar: React.FC = () => {
  const { t } = useTranslation();
  const currentView = useViewStore((s) => s.currentView);
  const landingOpen = useViewStore((s) => s.landing.mode !== null);
  const sessionSidebarCollapsed = useViewStore(
    (s) => s.sessionSidebarCollapsed
  );
  const toggleSessionSidebar = useViewStore((s) => s.toggleSessionSidebar);
  const phonePanelCollapsed = useViewStore((s) => s.phonePanelCollapsed);
  const shownPage = useShownPhonePanelPage();
  const phonePanelCover = useViewStore((s) => s.phonePanelCover);
  const setPhonePanelMode = useViewStore((s) => s.setPhonePanelMode);
  const selectPhonePanelPage = useViewStore((s) => s.selectPhonePanelPage);
  const { remote } = useCurrentDevice();

  const tabs = useBrowserStore((s) => s.tabs);
  const activeTabId = useBrowserStore((s) => s.activeTabId);
  const agentBusy = useBrowserStore((s) => s.agentBusy);
  const activeTab = activeBrowserTab({ tabs, activeTabId });

  const showPanelControls = currentView === 'chat' && !landingOpen;

  /** 舞台面板的入口图标只在面板展开且显示的是同一页时才亮起 */
  const pageActive = (page: PhonePanelPage): boolean =>
    !phonePanelCollapsed && shownPage === page;
  /** 有打开的标签或 agent 正忙时是 chip，显示当前标签的图标与标题，否则是一枚罗盘图标 */
  const showBrowserChip = activeTab !== null || agentBusy;

  /**
   * 点浏览器入口的落点。agent 忙且用户没在看它的标签时先切到那个标签，点一下就能看到实况。
   * 已经停在浏览器页时只换标签，不走会把面板收起的换页。
   */
  const openBrowser = (): void => {
    const browser = useBrowserStore.getState();
    if (
      browser.agentBusy &&
      browser.agentCurrentTabId &&
      browser.activeTabId !== browser.agentCurrentTabId
    ) {
      browser.activateTab(browser.agentCurrentTabId);
      if (pageActive('browser')) return;
    }
    selectPhonePanelPage('browser');
  };

  return (
    <div className="header-drag flex h-9 shrink-0 select-none items-center border-b border-border bg-muted">
      <div
        className="header-no-drag flex items-center"
        style={{ paddingLeft: isMac ? '70px' : '12px', gap: '12px' }}
      >
        {/* Windows/Linux 自绘红绿灯；macOS 使用系统原生红绿灯，不渲染 */}
        {!isMac && <WindowControls />}
        {showPanelControls && (
          <button
            onClick={toggleSessionSidebar}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground"
            title={
              sessionSidebarCollapsed
                ? t('common.expandSidebar')
                : t('common.collapseSidebar')
            }
          >
            {sessionSidebarCollapsed ? (
              <PanelLeft className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        )}
      </div>
      {showPanelControls && (
        <div
          className="header-no-drag ml-auto flex items-center gap-1.5"
          style={{ paddingRight: isMac ? '12px' : '12px' }}
        >
          {!phonePanelCollapsed && (
            <button
              onClick={() =>
                setPhonePanelMode(phonePanelCover ? 'side' : 'cover')
              }
              className={cn(
                'flex h-7 items-center justify-center rounded-md px-1.5 transition-colors hover:bg-black/[0.06]',
                phonePanelCover
                  ? 'text-primary'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              title={
                phonePanelCover
                  ? t('common.showChat')
                  : t('common.coverWithPhonePanel')
              }
            >
              {phonePanelCover ? (
                <MessageCircle className="h-4 w-4 shrink-0" />
              ) : (
                <Maximize2 className="h-4 w-4 shrink-0" />
              )}
              {/* 文字放在一行网格列里，字号与字重写在文字自己身上。并排时列宽为零只剩图标，
                  盖住时撑开，按钮宽度随之过渡，文字在收起的过程中不会变大小 */}
              <span
                aria-hidden={!phonePanelCover}
                className="grid transition-[grid-template-columns,margin-left,opacity] duration-200 ease-panel"
                style={{
                  gridTemplateColumns: phonePanelCover ? '1fr' : '0fr',
                  marginLeft: phonePanelCover ? 6 : 0,
                  opacity: phonePanelCover ? 1 : 0,
                }}
              >
                <span className="min-w-0 overflow-hidden whitespace-nowrap text-xs">
                  {t('common.showChat')}
                </span>
              </span>
            </button>
          )}
          {!remote &&
            (showBrowserChip ? (
              <button
                onClick={openBrowser}
                data-browser-chip
                className={cn(
                  'flex h-[26px] min-w-0 max-w-[186px] items-center gap-1.5 rounded-[8px] border px-2 text-[11.5px] font-medium transition-colors',
                  pageActive('browser')
                    ? 'border-[#9dc2f7] bg-[#e9effa] text-[#2f6fd8]'
                    : 'border-[#cfe0fb] bg-[#f2f4f8] text-[#2a3442] hover:bg-[#e9effa]/70'
                )}
                title={
                  activeTab
                    ? `${t('rightPanel.browser')} · ${activeTab.title}`
                    : t('rightPanel.browser')
                }
              >
                <BrowserFavicon tab={activeTab} />
                <span className="truncate">
                  {activeTab?.title || t('rightPanel.browser')}
                </span>
                {agentBusy && (
                  <span
                    data-browser-spinner
                    aria-label={t('browser.lockedTip')}
                    className="h-3 w-3 shrink-0 animate-spin rounded-full border-[1.75px] border-[#b6d0fb] border-t-[#2f6fd8]"
                  />
                )}
              </button>
            ) : (
              <button
                onClick={openBrowser}
                data-browser-chip
                className={cn(
                  'flex h-[26px] w-[30px] items-center justify-center rounded-md transition-colors',
                  pageActive('browser')
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-black/[0.06] hover:text-foreground'
                )}
                title={t('rightPanel.browser')}
              >
                <Compass className="h-4 w-4" />
              </button>
            ))}
          <button
            onClick={() => selectPhonePanelPage('phone')}
            className={cn(
              'rounded-md p-1.5 transition-colors hover:bg-black/[0.06]',
              pageActive('phone')
                ? 'text-primary'
                : 'text-muted-foreground hover:text-foreground'
            )}
            title={t('common.togglePhonePanel')}
          >
            <Smartphone className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
};
