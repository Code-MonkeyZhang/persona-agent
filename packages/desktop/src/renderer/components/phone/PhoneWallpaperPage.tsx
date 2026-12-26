/**
 * @fileoverview 手机屏内的壁纸选择页。
 * 三段式：当前壁纸大预览、我的壁纸、系统壁纸。
 * 上传走压图管线产出的主图与缩略图，壁纸只铺桌面层，此页保持浅底。
 */

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, X } from 'lucide-react';
import { IMAGE_INPUT_ACCEPT } from '@persona/shared';
import {
  DEFAULT_WALLPAPER_CSS,
  WALLPAPER_PRESETS,
  resolveWallpaper,
} from '../../data/wallpaperPresets';
import { getWallpaperFileUrl } from '../../lib/api';
import { useLauncherPrefsStore } from '../../stores/launcherPrefsStore';
import { cn } from '../../lib/utils';

interface WallpaperTileProps {
  css: string;
  name: string;
  selected: boolean;
  onSelect: () => void;
  /** 传入时视为自定义壁纸 */
  onDelete?: () => void;
}

function WallpaperTile({
  css,
  name,
  selected,
  onSelect,
  onDelete,
}: WallpaperTileProps) {
  return (
    <div
      onClick={onSelect}
      className={cn(
        'group relative aspect-[9/17] cursor-pointer overflow-hidden rounded-xl border-2 transition-all duration-150 hover:-translate-y-0.5',
        selected ? 'border-[#228be6]' : 'border-transparent'
      )}
    >
      <div className="absolute inset-0" style={{ background: css }} />
      {selected && (
        <span className="absolute right-1 top-1 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#228be6] text-white">
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      )}
      {onDelete && (
        <span
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="absolute left-1 top-1 hidden h-[17px] w-[17px] cursor-pointer items-center justify-center rounded-full bg-black/55 text-white group-hover:flex"
        >
          <X className="h-2.5 w-2.5" strokeWidth={3} />
        </span>
      )}
      <span className="absolute bottom-1 left-1.5 text-[10px] text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
        {name}
      </span>
    </div>
  );
}

function SectionLabel({ text }: { text: string }) {
  return (
    <div className="px-1 pb-2 pt-4 text-caption font-medium text-muted-foreground">
      {text}
    </div>
  );
}

export function PhoneWallpaperPage() {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const wallpaper = useLauncherPrefsStore((s) => s.wallpaper);
  const setWallpaper = useLauncherPrefsStore((s) => s.setWallpaper);
  const uploadWallpaper = useLauncherPrefsStore((s) => s.uploadWallpaper);
  const removeWallpaper = useLauncherPrefsStore((s) => s.removeWallpaper);
  const doc = wallpaper?.payload ?? null;
  const currentId = doc?.currentId ?? null;
  const customs = doc?.customs ?? [];
  const { background } = resolveWallpaper(doc);

  const handleUpload = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    try {
      await uploadWallpaper(file);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#f2f3f5]">
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <SectionLabel text={t('phone.wallpaperCurrent')} />
        <div
          className="mx-auto aspect-[9/17] w-[116px] rounded-2xl border border-black/10 shadow-soft"
          style={{ background: background ?? DEFAULT_WALLPAPER_CSS }}
        />

        <SectionLabel text={t('phone.wallpaperMine')} />
        <div className="grid grid-cols-3 gap-2.5">
          {customs.map((w) => (
            <WallpaperTile
              key={w.id}
              css={`center / cover no-repeat url("${getWallpaperFileUrl(w.thumbHash)}")`}
              name={w.name ?? t('phone.wallpaperCustom')}
              selected={currentId === w.id}
              onSelect={() => void setWallpaper(w.id)}
              onDelete={() => void removeWallpaper(w.id)}
            />
          ))}
          <div
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={cn(
              'flex aspect-[9/17] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-border text-muted-foreground transition-colors hover:border-[#228be6] hover:text-[#228be6]',
              uploading && 'pointer-events-none opacity-50'
            )}
          >
            <Plus className="h-5 w-5" strokeWidth={1.5} />
            <span className="text-[10.5px]">{t('phone.wallpaperUpload')}</span>
            <input
              ref={fileInputRef}
              type="file"
              accept={IMAGE_INPUT_ACCEPT}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUpload(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <SectionLabel text={t('phone.wallpaperPresets')} />
        <div className="grid grid-cols-3 gap-2.5">
          <WallpaperTile
            css={DEFAULT_WALLPAPER_CSS}
            name={t('phone.wallpaperDefault')}
            selected={currentId === null}
            onSelect={() => void setWallpaper(null)}
          />
          {WALLPAPER_PRESETS.map((p) => (
            <WallpaperTile
              key={p.id}
              css={p.css}
              name={t(p.nameKey)}
              selected={currentId === p.id}
              onSelect={() => void setWallpaper(p.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
