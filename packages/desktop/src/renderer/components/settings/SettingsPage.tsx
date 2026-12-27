/**
 * @fileoverview 设置中心页面组件，嵌入主窗口右侧内容区域
 * 包含通用设置、聊天设置、模型供应商、MCP 服务、Skills 和语音服务六个标签页
 */

import React, { useEffect } from 'react';
import {
  Key,
  MessageCircle,
  Speech,
  Wrench,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ProviderConfigPanel } from './ProviderConfigPanel';
import { ConfigForm } from './ConfigForm';
import { ChatSettingsForm } from './ChatSettingsForm';
import { McpListTab } from './McpListTab';
import { SkillListTab } from './SkillListTab';
import { VoiceConfigPanel } from './VoiceConfigPanel';
import { useConfigStore } from '../../stores/configStore';
import { useProviderStore } from '../../stores/providerStore';
import { useViewStore, type SettingsTab } from '../../stores/viewStore';
import { useUpdatePending } from '../../stores/updateStore';
import { cn } from '../../lib/utils';
import { BackButton } from '../ui/BackButton';
import { UnreadDot } from '../ui/StatusDot';

const tabs: {
  key: SettingsTab;
  label: string;
  description: string;
  icon: React.ReactNode;
}[] = [
  {
    key: 'general',
    label: 'settings.tabs.general',
    description: 'settings.tabs.generalDesc',
    icon: <Settings className="h-4 w-4" />,
  },
  {
    key: 'chat',
    label: 'settings.tabs.chat',
    description: 'settings.tabs.chatDesc',
    icon: <MessageCircle className="h-4 w-4" />,
  },
  {
    key: 'providers',
    label: 'settings.tabs.providers',
    description: 'settings.tabs.providersDesc',
    icon: <Key className="h-4 w-4" />,
  },
  {
    key: 'voice',
    label: 'settings.tabs.voice',
    description: 'settings.tabs.voiceDesc',
    icon: <Speech className="h-4 w-4" />,
  },
  {
    key: 'mcp',
    label: 'settings.tabs.mcp',
    description: 'settings.tabs.mcpDesc',
    icon: <Wrench className="h-4 w-4" />,
  },
  {
    key: 'skills',
    label: 'settings.tabs.skills',
    description: 'settings.tabs.skillsDesc',
    icon: <Sparkles className="h-4 w-4" />,
  },
];

export const SettingsPage: React.FC = () => {
  const { t } = useTranslation();
  const { loading, error, loadConfig } = useConfigStore();
  const { saveAllPending } = useProviderStore();
  const setView = useViewStore((s) => s.setView);
  const activeTab = useViewStore((s) => s.settingsTab);
  const setActiveTab = useViewStore((s) => s.setSettingsTab);
  /** 通用设置那一行在有新版本或下载完成时行尾亮未读点 */
  const updatePending = useUpdatePending();

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleClose = async () => {
    await saveAllPending();
    setView('chat');
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-muted/30">
        <div className="text-muted-foreground">{t('common.loading')}</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center bg-muted/30">
        <div className="text-destructive">
          {t('settings.loadError')}：{error}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full bg-muted/30">
      <div className="flex w-52 shrink-0 flex-col border-r border-border bg-white">
        <div className="flex items-center gap-2 px-4 py-4">
          <BackButton onClick={handleClose} />
          <h1 className="text-title-section font-semibold text-foreground">
            {t('settings.title')}
          </h1>
        </div>

        <nav className="flex-1 px-2 pb-1 pt-3">
          {tabs.map((tab, index) => (
            <div
              key={tab.key}
              className="settings-item"
              data-selected={activeTab === tab.key || undefined}
            >
              {index > 0 && (
                <div className="settings-separator ml-10 mr-4 h-px bg-border" />
              )}
              <button
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-lg px-3 py-3 text-left transition-[background-color] duration-75',
                  activeTab === tab.key ? 'bg-secondary' : 'hover:bg-muted'
                )}
              >
                <span
                  className={cn(
                    'mt-px shrink-0',
                    activeTab === tab.key
                      ? 'text-foreground'
                      : 'text-muted-foreground'
                  )}
                >
                  {tab.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block truncate text-content font-medium',
                      activeTab === tab.key
                        ? 'text-foreground'
                        : 'text-foreground/80'
                    )}
                  >
                    {t(tab.label)}
                  </span>
                  <span className="mt-0.5 block truncate text-caption text-muted-foreground">
                    {t(tab.description)}
                  </span>
                </span>
                {tab.key === 'general' && updatePending && (
                  <UnreadDot className="mt-1.5" />
                )}
              </button>
            </div>
          ))}
        </nav>
      </div>

      <div className="relative min-w-0 flex-1 overflow-y-auto">
        {activeTab === 'providers' && <ProviderConfigPanel />}
        {activeTab === 'mcp' && <McpListTab />}
        {activeTab === 'skills' && <SkillListTab />}
        {activeTab === 'general' && <ConfigForm />}
        {activeTab === 'chat' && <ChatSettingsForm />}
        {activeTab === 'voice' && <VoiceConfigPanel />}
      </div>
    </div>
  );
};
