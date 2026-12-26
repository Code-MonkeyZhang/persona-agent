/**
 * @fileoverview 设备管理页，设备清单浮层的管理入口进来。
 * 上半是设备条目，下方新建连接。
 * 连接过程按地址可达、握手识别、条目落位、切换同步推进。
 */
import { useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StatusDot } from '../ui/StatusDot';
import { ModalShell } from '../common/ModalShell';
import { InlineEdit } from '../ui/InlineEdit';
import { toast } from '../../stores/toastStore';
import {
  useConnectionStore,
  useDeviceProbing,
  deviceDisplayName,
  deviceStatus,
  type ConnectError,
} from '../../stores/connectionStore';
import { deviceStatusDot } from './DeviceListPopover';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { ActionButton } from '../ui/ActionButton';

interface DeviceManageModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const CONNECT_ERROR_KEYS: Record<ConnectError, string> = {
  unreachable: 'device.toast.unreachable',
  handshake_failed: 'device.toast.handshakeFailed',
  version_incompatible: 'device.toast.versionIncompatible',
  identity_mismatch: 'device.toast.identityMismatch',
  switch_failed: 'device.toast.switchFailed',
};

export function DeviceManageModal({ isOpen, onClose }: DeviceManageModalProps) {
  const { t } = useTranslation();
  const connectStage = useConnectionStore((s) => s.connectStage);
  const connectError = useConnectionStore((s) => s.connectError);
  const connectByAddress = useConnectionStore((s) => s.connectByAddress);

  /** 输入内容只在成功后清空，失败保留方便改正 */
  const [address, setAddress] = useState('');

  if (!isOpen) return null;

  const pending = connectStage !== 'idle';

  const handleConnect = () => {
    if (!address.trim() || pending) return;
    void connectByAddress(address).then((ok) => {
      if (ok) setAddress('');
    });
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title={t('server.deviceManageTitle')}
    >
      <div className="space-y-6">
        <DeviceSection />

        {/* 新建连接：握手 hostId 认主机，旧设备更新地址，新设备建立条目 */}
        <section>
          <div className="mb-2 text-xs text-muted-foreground">
            {t('device.newConnect')}
          </div>
          <div className="rounded-[16px] border border-border bg-white p-4">
            <div className="flex gap-2">
              <Input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
                placeholder={t('device.addressPlaceholder')}
                className="min-w-0 flex-1"
              />
              <Button
                onClick={handleConnect}
                disabled={!address.trim()}
                loading={pending}
                icon={<Plus className="h-3.5 w-3.5" />}
                size="sm"
                className="shrink-0 rounded-lg px-4"
              >
                {t('device.connectAction')}
              </Button>
            </div>
            {connectError && (
              <p className="mt-2 text-xs text-destructive">
                {t(CONNECT_ERROR_KEYS[connectError])}
              </p>
            )}
          </div>
        </section>
      </div>
    </ModalShell>
  );
}

/**
 * 设备条目区：每行名字、地址、上次连接齐全，改名改地址就地展开输入，本机置顶且不可删。
 * 删除当前连着的主机时先切回本机再删，删除会释放该主机的本地镜像。
 * 本区随清单打开挂载，探测轮询随之起停。
 */
function DeviceSection() {
  const { t } = useTranslation();
  const devices = useConnectionStore((s) => s.devices);
  const snapshot = useConnectionStore((s) => s.snapshot);
  const probes = useConnectionStore((s) => s.probes);
  const currentWsStatus = useConnectionStore((s) => s.currentWsStatus);
  const renameDevice = useConnectionStore((s) => s.renameDevice);
  const removeDevice = useConnectionStore((s) => s.removeDevice);
  const updateDeviceAddress = useConnectionStore((s) => s.updateDeviceAddress);

  useDeviceProbing();
  const [editing, setEditing] = useState<{
    hostId: string;
    field: 'name' | 'address';
  } | null>(null);
  const [draft, setDraft] = useState('');

  const startEdit = (
    hostId: string,
    field: 'name' | 'address',
    value: string
  ) => {
    setEditing({ hostId, field });
    setDraft(value);
  };

  const commit = () => {
    if (!editing) return;
    const clean = draft.trim();
    if (clean) {
      if (editing.field === 'name') {
        void renameDevice(editing.hostId, clean);
      } else {
        void updateDeviceAddress(editing.hostId, clean);
      }
    }
    setEditing(null);
  };

  const handleRemove = (hostId: string) => {
    if (!window.confirm(t('device.deleteConfirm'))) return;
    void removeDevice(hostId).then((ok) => {
      if (!ok) toast.error(t('device.toast.removeFailed'));
    });
  };

  return (
    <section>
      <div className="mb-2 text-xs text-muted-foreground">
        {t('device.title')}
      </div>
      <div className="divide-y divide-border rounded-[16px] border border-border bg-white">
        {devices.map((device) => {
          const editingThis =
            editing?.hostId === device.hostId ? editing.field : null;
          const isLocal = device.local;
          return (
            <div key={device.hostId} className="space-y-1.5 px-4 py-3">
              <div className="flex items-center gap-3">
                <StatusDot
                  color={
                    deviceStatusDot[
                      deviceStatus(device, snapshot, probes, currentWsStatus)
                    ]
                  }
                />
                <div className="min-w-0 flex-1">
                  {editingThis === 'name' ? (
                    <div className="flex gap-1.5">
                      <InlineEdit
                        value={draft}
                        onChange={setDraft}
                        onConfirm={commit}
                        onCancel={() => setEditing(null)}
                        className="min-w-0 flex-1 rounded-lg border border-border bg-white px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-primary/40"
                      />
                      <ActionButton
                        onClick={commit}
                        className="shrink-0 rounded-lg text-xs"
                      >
                        {t('device.save')}
                      </ActionButton>
                    </div>
                  ) : (
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {isLocal
                          ? t('device.local')
                          : deviceDisplayName(device)}
                      </span>
                      {!isLocal && !editingThis && (
                        <button
                          onClick={() =>
                            startEdit(
                              device.hostId,
                              'name',
                              device.name ?? deviceDisplayName(device)
                            )
                          }
                          title={t('device.rename')}
                          className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {!isLocal && !editingThis && (
                  <button
                    onClick={() => handleRemove(device.hostId)}
                    title={t('device.delete')}
                    className="shrink-0 rounded p-1 text-destructive/80 transition-colors hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* 本机没有地址，直连本地服务；远程设备的地址可看可改 */}
              {isLocal ? (
                <div className="pl-[26px] text-xs text-muted-foreground">
                  {t('device.localMeta')}
                </div>
              ) : editingThis === 'address' ? (
                <div className="flex gap-1.5 pl-[26px]">
                  <InlineEdit
                    value={draft}
                    onChange={setDraft}
                    onConfirm={commit}
                    onCancel={() => setEditing(null)}
                    placeholder={t('device.addressPlaceholder')}
                    className="min-w-0 flex-1 rounded-lg border border-border bg-white px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-primary/40"
                  />
                  <ActionButton
                    onClick={commit}
                    className="shrink-0 rounded-lg text-xs"
                  >
                    {t('device.save')}
                  </ActionButton>
                </div>
              ) : (
                <div className="space-y-0.5 pl-[26px]">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <code className="min-w-0 break-all font-mono text-xs text-muted-foreground">
                      {device.address}
                    </code>
                    {!editingThis && (
                      <button
                        onClick={() =>
                          startEdit(
                            device.hostId,
                            'address',
                            device.address ?? ''
                          )
                        }
                        title={t('device.editAddress')}
                        className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t('device.lastConnected')}{' '}
                    {formatLastConnected(device.lastConnectedAt, t)}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** 上次连接时间的相对文案，没有记录时返回空串 */
function formatLastConnected(
  ts: number | null,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  if (!ts) return '';
  const minutes = Math.floor((Date.now() - ts) / 60000);
  if (minutes < 1) return t('device.justNow');
  if (minutes < 60) return t('device.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('device.hoursAgo', { count: hours });
  return t('device.daysAgo', { count: Math.floor(hours / 24) });
}
