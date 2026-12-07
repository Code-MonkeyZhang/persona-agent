/**
 * @file src/renderer/components/settings/ConfigForm.tsx
 * @description 应用通用配置表单，包括语言切换、日志开关、关闭驻留、启动引导重放入口和存储路径展示
 * 压缩偏好与思考过程入口开关已迁入同级的 ChatSettingsForm
 * 使用卡片分组 + Switch 组件 + SettingRow 统一行布局
 */

import React, { useEffect, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useConfigStore } from '../../stores/configStore';
import { useAgentStore } from '../../stores/agentStore';
import { useViewStore } from '../../stores/viewStore';
import { hasMissingLandingCharacter } from '../../lib/landing';
import {
  useConnectionStore,
  useCurrentDevice,
} from '../../stores/connectionStore';
import { Switch } from '../ui/Switch';
import { ActionButton } from '../ui/ActionButton';
import { Card } from '../ui/Card';
import { SettingRow, HostChip } from '../common/SettingRow';
import { EnvironmentCard } from './EnvironmentCard';
import { VersionUpdateCard } from './VersionUpdateCard';
import { configFilePath, dataPath, dataRootPath } from '../../lib/platform';

const STORAGE_PATHS = [
  { labelKey: 'config.dataDir', path: dataRootPath() },
  { labelKey: 'config.configFile', path: configFilePath() },
  { labelKey: 'config.agentDir', path: dataPath('agents') },
  { labelKey: 'config.skillDir', path: dataPath('skills') },
  { labelKey: 'config.mcpDir', path: dataPath('mcp') },
  { labelKey: 'config.logDir', path: dataPath('logs') },
] as const;

function PathRow({ label, path }: { label: string; path: string }) {
  const handleOpen = () => {
    window.api?.openPath(path);
  };

  return (
    <SettingRow label={label} desc={path} descClassName="font-mono truncate">
      <button
        onClick={handleOpen}
        className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
      >
        <FolderOpen className="w-3.5 h-3.5" />
      </button>
    </SettingRow>
  );
}

/**
 * 通用配置表单组件，提供日志启用开关和存储路径展示
 */
export const ConfigForm: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { config, updateField, saveConfig } = useConfigStore();
  const agents = useAgentStore((s) => s.agents);
  const landingStatus = useViewStore((s) => s.landing.status);
  /** 关闭驻留开关，事实在主进程 electron-store，此处只持展示镜像 */
  const [closeToTray, setCloseToTray] = useState(true);
  useEffect(() => {
    window.api?.getCloseToTray().then(setCloseToTray);
  }, []);
  /**
   * 重放引导会向所连 server 写角色与凭据，闸门与首次打开同口径，仅本机连接可用
   * 连远程时该行整行不渲染
   */
  const isLocalConnection = useConnectionStore(
    (s) => !!s.snapshot && s.snapshot.current.hostId === s.snapshot.local.hostId
  );
  /** 卡头归属标记走当前设备解析，快照未就绪视为本机，不亮标记 */
  const { remote } = useCurrentDevice();

  if (!config) return null;

  /**
   * 切换开关并即时持久化到后端，成功后同步主进程日志开关，失败时回滚
   */
  const handleToggle = async (field: 'enableLogging', value: boolean) => {
    const prev = config[field];
    updateField(field, value);
    try {
      await saveConfig({ ...config, [field]: value });
      await window.api?.setLoggingEnabled(value);
    } catch {
      updateField(field, prev);
    }
  };

  /**
   * 切换关闭驻留开关并即时持久化到主进程，失败时回滚展示值
   */
  const handleToggleCloseToTray = async (value: boolean) => {
    const prev = closeToTray;
    setCloseToTray(value);
    try {
      await window.api?.setCloseToTray(value);
    } catch {
      setCloseToTray(prev);
    }
  };

  return (
    <div className="p-5 flex flex-col gap-4">
      <Card
        title={t('config.basic')}
        titleClassName="text-title-section font-semibold"
      >
        <div className="flex flex-col gap-4">
          <SettingRow label={t('config.language')}>
            <div className="flex rounded-lg border border-border overflow-hidden">
              <button
                onClick={() => i18n.changeLanguage('zh-CN')}
                className={`px-3 py-1 text-body transition-colors ${
                  i18n.language === 'zh-CN'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-white text-muted-foreground hover:bg-muted'
                }`}
              >
                中文
              </button>
              <button
                onClick={() => i18n.changeLanguage('en')}
                className={`px-3 py-1 text-body transition-colors border-l border-border ${
                  i18n.language?.startsWith('en')
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-white text-muted-foreground hover:bg-muted'
                }`}
              >
                English
              </button>
            </div>
          </SettingRow>
          <SettingRow
            label={t('config.enableLogging')}
            tooltip={t('config.enableLoggingDesc')}
          >
            <Switch
              checked={config.enableLogging}
              onCheckedChange={(checked) =>
                handleToggle('enableLogging', checked)
              }
            />
          </SettingRow>
          {/* 关闭驻留开关：开启时点关闭只是隐藏到托盘，服务端与会话后台继续 */}
          <SettingRow
            label={t('config.closeToTray')}
            tooltip={t('config.closeToTrayDesc')}
          >
            <Switch
              checked={closeToTray}
              onCheckedChange={handleToggleCloseToTray}
            />
          </SettingRow>
          {/* 重看启动引导：远程主机上的引导要在那台主机本机重看，连远程时整行不渲染，说明只在初始角色缺失时出现 */}
          {isLocalConnection && (
            <SettingRow
              label={t('config.replayLanding')}
              desc={
                landingStatus &&
                hasMissingLandingCharacter(landingStatus, agents)
                  ? t('config.replayLandingMissingDesc')
                  : undefined
              }
            >
              <ActionButton
                variant="secondary"
                onClick={() => useViewStore.getState().openLanding('replay')}
              >
                {t('config.replayLandingOpen')}
              </ActionButton>
            </SettingRow>
          )}
        </div>
      </Card>

      <EnvironmentCard />

      <VersionUpdateCard />

      <Card
        title={t('config.storagePaths')}
        titleClassName="text-title-section font-semibold"
        action={
          remote ? (
            <HostChip label={t('config.hostLocal')} remote={false} />
          ) : undefined
        }
      >
        <div className="flex flex-col gap-4">
          {STORAGE_PATHS.map((item) => (
            <PathRow
              key={item.labelKey}
              label={t(item.labelKey)}
              path={item.path}
            />
          ))}
        </div>
      </Card>
    </div>
  );
};
