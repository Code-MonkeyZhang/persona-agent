/**
 * @file src/renderer/components/settings/VersionUpdateCard.tsx
 * @description 版本与更新卡片
 * - 卡片自己不记任何状态，全部读 updateStore，状态只在主进程一处记
 * - 发现新版本和下载完成两行的版本号后面带「查看详情」，打开这个版本的 Release 页面
 * - 出错的标题按检查和下载分开写，下面是真正的原因，重试做的是出错的那一步
 */

import { RefreshCw, Download, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SettingRow, HostChip } from '../common/SettingRow';
import { ActionButton } from '../ui/ActionButton';
import { Card } from '../ui/Card';
import { useCurrentDevice } from '../../stores/connectionStore';
import { useUpdateStore, releasePageUrl } from '../../stores/updateStore';
import type { UpdateStep } from '@shared/api';

/** 出错标题按错在哪一步分开写 */
const ERROR_TITLE_KEY: Record<UpdateStep, string> = {
  check: 'config.updateError',
  download: 'config.updateDownloadFailed',
  install: 'config.updateInstallFailed',
};

/** 我们自己判定的失败按种类取文案，库给的原文直接显示不翻译 */
const FAILURE_TEXT_KEY = {
  timeout: 'config.updateTimeout',
  unsupported: 'config.updateUnsupported',
} as const;

/** 「查看详情」，用系统浏览器打开这个版本的 Release 页面，应用里不显示更新说明 */
function ReleaseLink({ version }: { version: string }) {
  const { t } = useTranslation();
  const open = () => void window.api?.openExternal(releasePageUrl(version));

  return (
    <button
      type="button"
      onClick={open}
      className="font-semibold text-primary hover:underline"
    >
      {t('config.updateViewDetails')}
    </button>
  );
}

/** 下载进度条 */
function UpdateProgress({ progress }: { progress: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-primary transition-all duration-300 ease-out"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

/**
 * 版本与更新卡片，按主进程给的八种状态渲染
 */
export const VersionUpdateCard: React.FC = () => {
  const { t } = useTranslation();
  const { remote } = useCurrentDevice();
  const status = useUpdateStore((s) => s.status);
  const currentVersion = useUpdateStore((s) => s.currentVersion);
  const check = useUpdateStore((s) => s.check);
  const download = useUpdateStore((s) => s.download);
  const install = useUpdateStore((s) => s.install);
  const retry = useUpdateStore((s) => s.retry);
  const { state } = status;
  /** 下载完成与正在重启共用一行，标题和第二行一样，变的只有按钮 */
  const readyVersion =
    state === 'downloaded' || state === 'restarting' ? status.version : null;
  const restarting = state === 'restarting';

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
          <span className="text-body text-muted-foreground">
            v{currentVersion}
          </span>
        </SettingRow>

        {(state === 'idle' || state === 'upToDate') && (
          <SettingRow
            label={
              state === 'upToDate'
                ? t('config.upToDate')
                : t('config.checkUpdate')
            }
          >
            <ActionButton variant="outline" onClick={check}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              {t('config.checkUpdate')}
            </ActionButton>
          </SettingRow>
        )}

        {state === 'checking' && (
          <SettingRow
            label={t('config.checkingUpdate')}
            desc={t('config.checkingDesc')}
          >
            <span className="flex items-center gap-1.5 text-content text-primary">
              <Loader2 className="w-4 h-4 animate-spin" />
              {t('config.checkingUpdate')}
            </span>
          </SettingRow>
        )}

        {status.state === 'available' && (
          <SettingRow
            label={t('config.updateAvailable')}
            desc={
              <>
                v{status.version} <ReleaseLink version={status.version} />
              </>
            }
          >
            <ActionButton variant="default" onClick={download}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {t('config.downloadUpdate')}
            </ActionButton>
          </SettingRow>
        )}

        {status.state === 'downloading' && (
          <div className="flex flex-col gap-2 py-1">
            <div className="flex items-center justify-between text-body">
              <span className="text-muted-foreground">
                {t('config.downloading')}
              </span>
              <span className="text-foreground">{status.progress}%</span>
            </div>
            <UpdateProgress progress={status.progress} />
          </div>
        )}

        {readyVersion !== null && (
          <SettingRow
            label={t('config.downloadComplete')}
            desc={
              <>
                v{readyVersion} <ReleaseLink version={readyVersion} />
              </>
            }
          >
            <ActionButton
              variant="default"
              disabled={restarting}
              onClick={install}
            >
              {restarting ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5 mr-1.5" />
              )}
              {restarting
                ? t('config.updateRestarting')
                : t('config.restartAndInstall')}
            </ActionButton>
          </SettingRow>
        )}

        {status.state === 'error' && (
          <SettingRow
            label={t(ERROR_TITLE_KEY[status.step])}
            desc={
              status.failure.kind === 'library'
                ? status.failure.message
                : t(FAILURE_TEXT_KEY[status.failure.kind])
            }
            descClassName="break-all"
          >
            <ActionButton variant="outline" onClick={retry}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              {t('config.retry')}
            </ActionButton>
          </SettingRow>
        )}
      </div>
    </Card>
  );
};
