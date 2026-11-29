/**
 * @file src/renderer/components/shell/UpdateNotice.tsx
 * @description 右下角的更新卡片，以及两处更新卡片共用的小件
 * - 卡片在应用自己发现新版本以后出现，之后的下载、下载完成、正在重启和出错都在同一张卡片上变化
 * - 读的是 updateStore 里的同一份状态，设置页开着时不弹，那里的卡片就在眼前
 * - 卡片不会自己消失，没有关闭按钮，点卡片外面也不关。关掉它有两条路，点「忽略」记住这个版本，按 Esc 只是这一次运行里不再出
 * - 按钮都是普通按钮，不用主题蓝。「查看详情」打开这个版本的 Release 页面，应用里不显示更新日志
 * - ReleaseLink、UpdateProgress 与 failureText 通用设置的卡片也在用，放在这里两处不各写一遍
 */

import { useEffect } from 'react';
import {
  AlertCircle,
  CheckCircle,
  Download,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { UpdateFailure, UpdateStatus } from '@shared/api';
import appIcon from '../../assets/app-icon.png';
import { cn } from '../../lib/utils';
import { ActionButton } from '../ui/ActionButton';
import { useUpdateStore, releasePageUrl } from '../../stores/updateStore';
import { useViewStore } from '../../stores/viewStore';

/** 右下角会出卡片的几种状态，值是标题的文案键。正在重启时标题仍是下载完成，变的是按钮 */
const TITLE_KEY = {
  available: 'config.updateAvailable',
  downloading: 'config.downloading',
  downloaded: 'config.downloadComplete',
  restarting: 'config.downloadComplete',
  error: 'config.updateFailed',
} as const;

type NoticeState = keyof typeof TITLE_KEY;

type NoticeStatus = Extract<UpdateStatus, { state: NoticeState }>;

/** 右下角的卡片在这几种状态下出现，检查失败只写在设置的卡片上 */
function showsNotice(status: UpdateStatus): status is NoticeStatus {
  switch (status.state) {
    case 'available':
    case 'downloading':
    case 'downloaded':
    case 'restarting':
      return true;
    case 'error':
      return status.step !== 'check';
    default:
      return false;
  }
}

/** 「查看详情」，用系统浏览器打开这个版本的 Release 页面，应用里不显示更新说明 */
export function ReleaseLink({
  version,
  className,
}: {
  version: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const open = () => void window.api?.openExternal(releasePageUrl(version));

  return (
    <button
      type="button"
      onClick={open}
      className={cn('font-semibold text-primary hover:underline', className)}
    >
      {t('config.updateViewDetails')}
    </button>
  );
}

/** 下载进度条 */
export function UpdateProgress({
  progress,
  className,
}: {
  progress: number;
  className?: string;
}) {
  return (
    <div
      className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)}
    >
      <div
        className="h-full rounded-full bg-primary transition-all duration-300 ease-out"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

/** 出错原因的文案，库给的原文直接显示，超时和未打包按种类取 */
export function failureText(failure: UpdateFailure, t: TFunction): string {
  switch (failure.kind) {
    case 'library':
      return failure.message;
    case 'timeout':
      return t('config.updateTimeout');
    case 'unsupported':
      return t('config.updateUnsupported');
  }
}

/** 标题下面那一行。下载中带百分比，下载完成和正在重启只写新版本号，出错写真正的原因 */
function secondLine(notice: NoticeStatus, t: TFunction): string {
  switch (notice.state) {
    case 'downloading':
      return `${notice.version} · ${notice.progress}%`;
    case 'downloaded':
    case 'restarting':
      return notice.version;
    case 'error':
      return failureText(notice.failure, t);
    default:
      return '';
  }
}

/** 卡片最左边的图标，发现新版本时是应用头像，下载完成换成绿色对钩，出错换成红色感叹号，下载中转圈 */
function LeadIcon({ state }: { state: NoticeState }) {
  switch (state) {
    case 'available':
      return (
        <img
          src={appIcon}
          alt=""
          draggable={false}
          className="h-7 w-7 shrink-0"
        />
      );
    case 'downloaded':
    case 'restarting':
      return (
        <CheckCircle
          className="h-7 w-7 shrink-0 text-green-500"
          strokeWidth={1.8}
        />
      );
    case 'error':
      return (
        <AlertCircle
          className="h-7 w-7 shrink-0 text-red-500"
          strokeWidth={1.8}
        />
      );
    default:
      return (
        <Loader2
          className="h-7 w-7 shrink-0 animate-spin text-primary"
          strokeWidth={1.8}
        />
      );
  }
}

/**
 * 右下角的更新卡片。按钮里「忽略」只在发现新版本、正在下载、下载完成三种状态下有，
 * 正在重启只有变灰的正在重启，出错只有重试。Esc 的监听照 dsh-desktop，有弹窗开着时让给弹窗。
 */
export function UpdateNotice() {
  const { t } = useTranslation();
  const status = useUpdateStore((s) => s.status);
  const dismissed = useUpdateStore((s) => s.dismissed);
  const dismiss = useUpdateStore((s) => s.dismiss);
  const ignore = useUpdateStore((s) => s.ignore);
  const download = useUpdateStore((s) => s.download);
  const install = useUpdateStore((s) => s.install);
  const retry = useUpdateStore((s) => s.retry);
  const settingsOpen = useViewStore((s) => s.currentView === 'settings');

  /** 被收起的、设置页开着的时候都不出 */
  const notice =
    showsNotice(status) && !dismissed && !settingsOpen ? status : null;

  useEffect(() => {
    if (!notice) return;
    const onKey = (event: KeyboardEvent) => {
      // 有别的弹窗开着时 Esc 让给弹窗，正在重启时安装已经在进行，不理 Esc
      if (
        event.key !== 'Escape' ||
        document.querySelector('[role="dialog"]') ||
        notice.state === 'restarting'
      ) {
        return;
      }
      dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [notice, dismiss]);

  if (!notice) return null;

  const { state } = notice;
  const restarting = state === 'restarting';
  const ignorable =
    state === 'available' || state === 'downloading' || state === 'downloaded';

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[480px] max-w-[calc(100%-2rem)] animate-in rounded-xl border border-border bg-white p-4 shadow-pop duration-300 fade-in-0 slide-in-from-bottom-4">
      <div className="flex items-center gap-3">
        <LeadIcon state={state} />
        <div className="min-w-0 flex-1">
          {state === 'available' ? (
            <>
              <div className="text-content font-semibold text-foreground">
                {t(TITLE_KEY.available)} {notice.version}
              </div>
              <ReleaseLink version={notice.version} className="text-caption" />
            </>
          ) : (
            <>
              <div className="text-content font-semibold text-foreground">
                {t(TITLE_KEY[state])}
              </div>
              <div className="truncate text-caption text-muted-foreground">
                {secondLine(notice, t)}
              </div>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {ignorable && (
            <ActionButton variant="ghost" onClick={ignore}>
              {t('config.updateIgnore')}
            </ActionButton>
          )}
          {state === 'available' && (
            <ActionButton variant="outline" onClick={download}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {t('config.downloadUpdate')}
            </ActionButton>
          )}
          {(state === 'downloaded' || restarting) && (
            <ActionButton
              variant="outline"
              disabled={restarting}
              onClick={install}
            >
              {restarting ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="mr-1.5 h-3.5 w-3.5" />
              )}
              {restarting
                ? t('config.updateRestarting')
                : t('config.restartAndInstall')}
            </ActionButton>
          )}
          {state === 'error' && (
            <ActionButton variant="outline" onClick={retry}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              {t('config.retry')}
            </ActionButton>
          )}
        </div>
      </div>
      {state === 'downloading' && (
        <UpdateProgress progress={notice.progress} className="mt-3" />
      )}
    </div>
  );
}
