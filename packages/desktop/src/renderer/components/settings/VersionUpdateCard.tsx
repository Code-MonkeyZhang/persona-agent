/**
 * @file src/renderer/components/settings/VersionUpdateCard.tsx
 * @description 版本与更新卡片
 * - 显示当前版本号
 * - 手动检查更新：检查 → 下载 → 重启安装
 * - 通过 IPC 与主进程的 electron-updater 交互
 */

import React, { useEffect, useState } from 'react';
import { RefreshCw, Download, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SettingRow, HostChip } from '../common/SettingRow';
import { ActionButton } from '../ui/ActionButton';
import { Card } from '../ui/Card';
import { logger } from '../../lib/logger';
import { useCurrentDevice } from '../../stores/connectionStore';
import type { UpdateStatus } from '@shared/api';

/** 卡片内部状态，由主进程推送的 UpdateStatus 映射而来 */
type CardState =
  | { type: 'idle' }
  | { type: 'checking' }
  | { type: 'available'; version: string }
  | { type: 'upToDate' }
  | { type: 'downloading'; percent: number }
  | { type: 'downloaded' }
  | { type: 'error' };

export const VersionUpdateCard: React.FC = () => {
  const { t } = useTranslation();
  const { remote } = useCurrentDevice();
  const [version, setVersion] = useState('');
  const [state, setState] = useState<CardState>({ type: 'idle' });

  useEffect(() => {
    /** 把主进程的 UpdateStatus 映射为卡片状态 */
    const applyStatus = (status: UpdateStatus): void => {
      switch (status.type) {
        case 'checking':
          setState({ type: 'checking' });
          break;
        case 'update-available':
          setState({ type: 'available', version: status.version });
          break;
        case 'update-not-available':
          setState({ type: 'upToDate' });
          break;
        case 'downloading':
          setState({ type: 'downloading', percent: status.percent });
          break;
        case 'downloaded':
          setState({ type: 'downloaded' });
          break;
        case 'error':
          setState({ type: 'error' });
          break;
      }
    };

    window.api?.updater.getVersion().then(setVersion);

    const unsubStatus = window.api?.updater.onStatusChange(applyStatus);

    const unsubProgress = window.api?.updater.onDownloadProgress((progress) => {
      setState({ type: 'downloading', percent: progress.percent });
    });

    // 挂载时拉取主进程保存的当前状态，恢复离开设置页期间错过的更新事件
    window.api?.updater.getState().then((status) => {
      if (status) applyStatus(status);
    });

    return () => {
      unsubStatus?.();
      unsubProgress?.();
    };
  }, []);

  const handleCheck = () => {
    logger.info('updater', 'user triggered update check');
    setState({ type: 'checking' });
    window.api?.updater.checkForUpdates();
  };

  const handleDownload = () => {
    logger.info('updater', 'user started update download');
    setState({ type: 'downloading', percent: 0 });
    window.api?.updater.downloadUpdate();
  };

  const handleInstall = () => {
    logger.info('updater', 'user requested install and restart');
    window.api?.updater.installUpdate();
  };

  return (
    <Card
      title={t('config.versionAndUpdate')}
      titleClassName="text-title-section font-semibold"
      action={
        remote ? (
          <HostChip label={t('config.hostLocal')} remote={false} />
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        <SettingRow label={t('config.currentVersion')} desc="Persona Desktop">
          <span className="font-mono text-body text-muted-foreground">
            v{version}
          </span>
        </SettingRow>

        {state.type === 'idle' && (
          <SettingRow label={t('config.checkUpdate')}>
            <ActionButton variant="outline" onClick={handleCheck}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              {t('config.checkUpdate')}
            </ActionButton>
          </SettingRow>
        )}

        {state.type === 'checking' && (
          <SettingRow
            label={t('config.checkingUpdate')}
            desc={t('config.checkingDesc')}
          >
            <ActionButton
              variant="outline"
              disabled
              className="disabled:opacity-100"
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              {t('config.checkingUpdate')}
            </ActionButton>
          </SettingRow>
        )}

        {state.type === 'upToDate' && (
          <SettingRow label={t('config.upToDate')}>
            <ActionButton variant="outline" onClick={handleCheck}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              {t('config.checkUpdate')}
            </ActionButton>
          </SettingRow>
        )}

        {state.type === 'available' && (
          <SettingRow
            label={t('config.updateAvailable')}
            desc={`v${state.version}`}
          >
            <ActionButton variant="default" onClick={handleDownload}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {t('config.downloadUpdate')}
            </ActionButton>
          </SettingRow>
        )}

        {state.type === 'downloading' && (
          <div className="flex flex-col gap-2 py-1">
            <div className="flex items-center justify-between text-body">
              <span className="text-muted-foreground">
                {t('config.downloading')}
              </span>
              <span className="font-mono text-foreground">
                {Math.round(state.percent)}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300 ease-out"
                style={{ width: `${state.percent}%` }}
              />
            </div>
          </div>
        )}

        {state.type === 'downloaded' && (
          <SettingRow label={t('config.downloadComplete')} desc={`v${version}`}>
            <ActionButton variant="default" onClick={handleInstall}>
              <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
              {t('config.restartAndInstall')}
            </ActionButton>
          </SettingRow>
        )}

        {state.type === 'error' && (
          <SettingRow
            label={t('config.updateError')}
            desc={t('config.updateErrorDesc')}
          >
            <ActionButton variant="outline" onClick={handleCheck}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              {t('config.retry')}
            </ActionButton>
          </SettingRow>
        )}
      </div>
    </Card>
  );
};
