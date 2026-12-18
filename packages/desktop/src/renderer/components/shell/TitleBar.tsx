/**
 * @fileoverview 全宽顶部状态条，统一承载窗口控制、Session 栏开关，以及手机面板的盖住与收起两个开关。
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
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useViewStore } from '../../stores/viewStore';
import { WindowControls } from './WindowControls';
import { isMac } from '../../lib/platform';
import { cn } from '../../lib/utils';

/**
 * 左侧为窗口红绿灯与 Session 栏开关，右侧为手机面板的盖住与收起两个开关，开关仅 chat 视图且启动引导没打开时显示。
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
  const togglePhonePanel = useViewStore((s) => s.togglePhonePanel);
  const phonePanelCollapsed = useViewStore((s) => s.phonePanelCollapsed);
  const phonePanelCover = useViewStore((s) => s.phonePanelCover);
  const setPhonePanelMode = useViewStore((s) => s.setPhonePanelMode);

  const showSessionToggle = currentView === 'chat' && !landingOpen;

  return (
    <div className="h-9 shrink-0 flex items-center bg-muted border-b border-border header-drag select-none">
      <div
        className="header-no-drag flex items-center"
        style={{ paddingLeft: isMac ? '70px' : '12px', gap: '12px' }}
      >
        {/* Windows/Linux 自绘红绿灯；macOS 使用系统原生红绿灯，不渲染 */}
        {!isMac && <WindowControls />}
        {showSessionToggle && (
          <button
            onClick={toggleSessionSidebar}
            className="p-1.5 rounded-md hover:bg-black/[0.06] text-muted-foreground hover:text-foreground transition-colors"
            title={
              sessionSidebarCollapsed
                ? t('common.expandSidebar')
                : t('common.collapseSidebar')
            }
          >
            {sessionSidebarCollapsed ? (
              <PanelLeft className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}
      </div>
      {showSessionToggle && (
        <div
          className="header-no-drag flex items-center gap-1.5 ml-auto"
          style={{ paddingRight: isMac ? '12px' : '12px' }}
        >
          {!phonePanelCollapsed && (
            <button
              onClick={() =>
                setPhonePanelMode(phonePanelCover ? 'side' : 'cover')
              }
              className={cn(
                'h-7 px-1.5 rounded-md flex items-center justify-center transition-colors hover:bg-black/[0.06]',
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
                <MessageCircle className="w-4 h-4 shrink-0" />
              ) : (
                <Maximize2 className="w-4 h-4 shrink-0" />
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
          <button
            onClick={togglePhonePanel}
            className={cn(
              'p-1.5 rounded-md hover:bg-black/[0.06] transition-colors',
              phonePanelCollapsed
                ? 'text-muted-foreground hover:text-foreground'
                : 'text-primary'
            )}
            title={t('common.togglePhonePanel')}
          >
            <Smartphone className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
