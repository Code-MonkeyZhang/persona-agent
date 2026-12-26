/**
 * @fileoverview 远程访问页，只管本机隧道的起停与展示，被人连的方向与设备管理互不重叠。
 * 本机服务端常驻，隧道随时可操作，与当前连着哪台主机无关。
 */

import React from 'react';
import { Loader2, Router, AlertTriangle, RotateCcw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslation } from 'react-i18next';
import { useTunnelStore } from '../../stores/tunnelStore';
import { CopyButton } from '../ui/CopyButton';
import { StatusDot } from '../ui/StatusDot';
import { cn } from '../../lib/utils';
import { ModalShell } from '../common/ModalShell';
import { Button } from '../ui/Button';

interface ServerManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** 远程访问页组件，展示 Cloudflare 隧道控制、公网地址与配对二维码。 */
export const ServerManagerModal: React.FC<ServerManagerModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { t } = useTranslation();

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title={t('server.remoteAccessTitle')}
    >
      <TunnelSection />
    </ModalShell>
  );
};

/**
 * Cloudflare 隧道控制区，提供隧道的启动、停止、健康状态展示和重试
 */
function TunnelSection() {
  const { t } = useTranslation();
  const { status, url, error, health, start, stop, refreshStatus } =
    useTunnelStore();

  React.useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const isEnabled = status === 'running' || status === 'starting';
  const isUnhealthy = status === 'running' && health === 'unhealthy';

  const handleToggle = () => {
    if (isEnabled) {
      stop();
    } else {
      start();
    }
  };

  /**
   * 重启隧道以获取新的公网地址
   */
  const handleRetry = () => {
    stop().then(() => start());
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-content font-medium text-foreground">
            {t('server.remoteAccess')}
          </p>
          <p className="text-body text-muted-foreground">
            {t('server.tunnelDesc')}
          </p>
        </div>
        <Button
          onClick={handleToggle}
          disabled={status === 'starting'}
          size="sm"
          className={cn(
            'rounded-xl',
            status === 'running'
              ? 'bg-destructive/20 text-destructive hover:bg-destructive/30'
              : 'bg-foreground/10 text-foreground hover:bg-foreground/20'
          )}
        >
          {status === 'starting'
            ? t('server.tunnelConnecting')
            : isEnabled
              ? t('server.stopTunnel')
              : t('server.startTunnel')}
        </Button>
      </div>

      {status === 'starting' && (
        <div className="flex items-center gap-2 rounded-[16px] border border-border p-3">
          <Loader2 className="h-4 w-4 animate-spin text-yellow-500" />
          <span className="text-content text-muted-foreground">
            {t('server.tunnelConnectingMsg')}
          </span>
        </div>
      )}

      {status === 'running' && url && isUnhealthy && (
        <div className="space-y-3 rounded-[16px] border border-orange-500/30 bg-orange-500/10 p-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-orange-500" />
            <span className="text-content text-orange-500">
              {t('server.tunnelUnreachable')}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <code className="rounded-[12px] bg-white px-2 py-1 text-body text-orange-500">
              {url}
            </code>
            <Button
              onClick={handleRetry}
              size="sm"
              className="gap-1 rounded-xl bg-orange-500/20 text-orange-500 hover:bg-orange-500/30"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t('server.retry')}
            </Button>
          </div>
        </div>
      )}

      {status === 'running' && url && !isUnhealthy && (
        <div className="rounded-[16px] border border-green-500/30 bg-green-500/10 p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Router className="h-4 w-4 text-green-500" />
              <span className="text-content text-green-500">
                {t('server.publicUrl')}
              </span>
              <StatusDot color="bg-green-500" />
            </div>
            <div className="flex items-center gap-2">
              <code className="rounded-[12px] bg-white px-2 py-1 text-body text-green-500">
                {url}
              </code>
              <CopyButton
                text={url}
                className="text-green-500/80 hover:text-green-500"
              />
            </div>
          </div>
          <div className="mt-3 flex flex-col items-center gap-2">
            <QRCodeSVG value={url} size={180} />
            <span className="text-body text-muted-foreground">
              {t('server.scanToConnect')}
            </span>
          </div>
        </div>
      )}

      {status === 'error' && error && (
        <div className="rounded-[16px] border border-destructive/30 bg-destructive/10 p-3">
          <p className="text-content text-destructive">
            {t('server.tunnelFailed')}: {error}
          </p>
        </div>
      )}
    </div>
  );
}
