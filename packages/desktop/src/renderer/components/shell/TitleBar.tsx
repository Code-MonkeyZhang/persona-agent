/**
 * @file src/renderer/components/shell/TitleBar.tsx
 * @description 全宽顶部状态条，统一承载窗口控制和 Session 栏收起/展开开关。
 * 整栏可拖拽移动窗口，按钮区域不可拖拽。
 * macOS 使用系统原生红绿灯，Windows/Linux 自绘红绿灯。
 * 启动引导期间整栏作为窗口外壳保留，只不渲染两个面板开关。
 */
import React from 'react';
import { PanelLeft, PanelLeftClose, Smartphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useViewStore } from '../../stores/viewStore';
import { WindowControls } from './WindowControls';
import { isMac } from '../../lib/platform';
import { cn } from '../../lib/utils';

/**
 * 顶部状态条组件。
 * 左侧为窗口红绿灯 + Session 栏开关，仅 chat 视图且启动引导没打开时显示开关。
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
          className="header-no-drag flex items-center ml-auto"
          style={{ paddingRight: isMac ? '12px' : '12px' }}
        >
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
