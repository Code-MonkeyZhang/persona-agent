/**
 * @fileoverview 环境设置卡片，Git Bash 行仅 Windows 检测 bash.exe，工具环境行全平台，下载在服务端后台进行。
 * 行右侧只放动作或结果，进度和失败原因收进行名下面，用途说明只写在问号提示里。
 */

import React, { useEffect, useState } from 'react';
import {
  CheckCircle,
  AlertCircle,
  ExternalLink,
  Download,
  RotateCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RuntimeInstallState } from '@persona/shared';
import { SettingRow, RemoteHostChip } from '../common/SettingRow';
import { ActionButton } from '../ui/ActionButton';
import { Card } from '../ui/Card';
import { UpdateProgress } from '../shell/UpdateNotice';
import { getBashStatus, type BashStatus } from '../../lib/api';
import { isWin } from '../../lib/platform';
import {
  deriveUvState,
  FAILED_KEY,
  useRuntimeStore,
} from '../../stores/runtimeStore';

const GIT_BASH_DOWNLOAD_URL = 'https://git-scm.com/download/win';

/** 环境设置卡片，组装 Git Bash 行和工具环境行 */
export const EnvironmentCard: React.FC = () => {
  const { t } = useTranslation();

  return (
    <Card title={t('config.environment')} action={<RemoteHostChip />}>
      <div className="flex flex-col gap-4">
        {isWin && <GitBashRow />}
        <UvRow />
      </div>
    </Card>
  );
};

const ReadyMark: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex items-center gap-1.5 text-green-500">
    <CheckCircle className="w-4 h-4" />
    <span className="text-body">{label}</span>
  </div>
);

const CheckingMark: React.FC = () => {
  const { t } = useTranslation();
  return (
    <span className="text-body text-muted-foreground">
      {t('config.gitBashChecking')}
    </span>
  );
};

/** Git Bash 检测行，环境卡片只在 Windows 上渲染它 */
const GitBashRow: React.FC = () => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>(
    'loading'
  );
  const [bashPath, setBashPath] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getBashStatus()
      .then((result: BashStatus) => {
        if (cancelled) return;
        setBashPath(result.path);
        setStatus(result.ok ? 'ready' : 'missing');
      })
      .catch(() => {
        if (!cancelled) setStatus('missing');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <SettingRow
      label={t('config.gitBash')}
      desc={
        status === 'ready' && bashPath
          ? bashPath
          : status === 'missing'
            ? t('config.gitBashHint')
            : undefined
      }
      descClassName="font-mono truncate"
    >
      {status === 'ready' && <ReadyMark label={t('config.gitBashReady')} />}
      {status === 'missing' && (
        <div className="flex items-center gap-1.5 text-orange-500">
          <AlertCircle className="w-4 h-4" />
          <span className="text-body">{t('config.gitBashMissing')}</span>
          <ActionButton
            variant="outline"
            onClick={() => window.api?.openExternal(GIT_BASH_DOWNLOAD_URL)}
          >
            <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
            {t('config.gitBashDownload')}
          </ActionButton>
        </div>
      )}
      {status === 'loading' && <CheckingMark />}
    </SettingRow>
  );
};

function formatMb(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/**
 * 跟在行下面的安装进度块，与行右侧按钮里的转圈互不重复。
 * 进度条与更新卡片共用 UpdateProgress。
 */
function InstallProgress({ install }: { install: RuntimeInstallState }) {
  const { t } = useTranslation();

  if (install.step === 'setup') {
    return (
      <div className="text-caption text-muted-foreground">
        {t('config.uvStepSetup')}
      </div>
    );
  }

  const stepLabel =
    install.step === 'uv' ? t('config.uvStepUv') : t('config.uvStepPython');

  if (install.total === null) {
    return (
      <div className="flex flex-col gap-1.5">
        <div className="text-caption text-muted-foreground">{stepLabel}</div>
        <div className="h-1.5 rounded-full bg-muted" />
        <div className="text-micro text-muted-foreground">
          {t('config.uvConnecting')}
        </div>
      </div>
    );
  }

  const percent = Math.min(
    100,
    Math.round((install.received / install.total) * 100)
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-caption">
        <span className="text-muted-foreground">{stepLabel}</span>
        <span className="text-foreground tabular-nums">{percent}%</span>
      </div>
      <UpdateProgress progress={percent} />
      <div className="text-micro text-muted-foreground tabular-nums">
        {formatMb(install.received)} / {formatMb(install.total)}
      </div>
    </div>
  );
}

/** 工具环境行，各平台都显示，状态由 runtimeStore 推导 */
const UvRow: React.FC = () => {
  const { t } = useTranslation();
  const uv = useRuntimeStore((s) => s.uv);
  const install = useRuntimeStore((s) => s.install);
  const start = useRuntimeStore((s) => s.start);

  /** 四个显示态由数据推导，进行中的安装最优先，失败落回未安装，装好覆盖次之 */
  const state = deriveUvState(uv, install);

  const failedKind =
    state === 'missing' && install?.status === 'failed' ? install.error : null;

  /**
   * 图标 16 像素加 1 像素上边距正好对齐 12 号字的 17 像素行高，文字折行时图标留在第一行旁边。
   */
  const desc = failedKind ? (
    <span className="flex items-start gap-1.5">
      <AlertCircle className="w-4 h-4 mt-px flex-none" />
      {t(FAILED_KEY[failedKind])}
    </span>
  ) : undefined;

  return (
    <>
      <SettingRow
        label={t('config.uv')}
        desc={desc}
        descClassName="!text-destructive"
        tooltip={t('config.uvHint')}
      >
        {state === 'ready' && <ReadyMark label={t('config.uvReady')} />}
        {(state === 'missing' || state === 'installing') && !failedKind && (
          <ActionButton
            variant="outline"
            onClick={() => void start()}
            loading={state === 'installing'}
            icon={<Download className="w-3.5 h-3.5" />}
            className="disabled:opacity-100"
          >
            {t('config.uvDownload')}
          </ActionButton>
        )}
        {state === 'missing' && failedKind && (
          <ActionButton variant="outline" onClick={() => void start()}>
            <RotateCw className="w-3.5 h-3.5 mr-1.5" />
            {t('config.uvRetry')}
          </ActionButton>
        )}
        {state === 'loading' && <CheckingMark />}
      </SettingRow>

      {install?.status === 'running' && <InstallProgress install={install} />}
    </>
  );
};
