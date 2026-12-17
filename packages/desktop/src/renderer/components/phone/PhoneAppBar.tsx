/**
 * @fileoverview 小手机应用内实体顶栏，PhoneAppView 与 PhoneSettingsView 共用。
 * 单颗深底圆钮承载返回，中间白瓷药丸装迷你图标与标题并保持居中。
 * 桌面端返回与回桌面同义，手机端的右钮不移植。
 * 传入 onTitleClick 时药丸成为按钮，点击后的去向由调用方决定，不传时药丸只是一块标题。
 */

import { useTranslation } from 'react-i18next';
import { ChevronLeft } from 'lucide-react';

interface PhoneAppBarProps {
  title: string;
  /** 药丸里的迷你图标，应用传 logo 图，设置传齿轮 */
  tile: React.ReactNode;
  /** 返回钮动作，应用页回桌面，设置页逐层退 */
  onBack: () => void;
  /** 药丸的点击动作，传入时药丸渲染为按钮 */
  onTitleClick?: () => void;
  /** 药丸作为按钮时的悬停提示 */
  titleHint?: string;
  /** 顶栏下方的附加行，加载进度线或失败红条 */
  footer?: React.ReactNode;
}

/** 白瓷药丸的外观，按钮态与标题态共用 */
const PILL_CLASS =
  'flex items-center gap-[7px] min-w-0 max-w-[190px] justify-self-center pl-[5px] pr-3 py-1 rounded-full bg-white/[0.82] border border-[rgba(22,32,46,0.08)] shadow-[0_3px_5px_rgba(22,32,46,0.1)]';

export function PhoneAppBar({
  title,
  tile,
  onBack,
  onTitleClick,
  titleHint,
  footer,
}: PhoneAppBarProps) {
  const { t } = useTranslation();
  const pill = (
    <>
      {tile}
      <span className="text-[13px] font-semibold text-[#16202e] truncate">
        {title}
      </span>
    </>
  );

  return (
    <div className="shrink-0 bg-background border-b border-border">
      <div className="grid grid-cols-[34px_1fr_34px] items-center px-3 pt-2 pb-2">
        <button
          onClick={onBack}
          title={t('phone.back')}
          className="w-[34px] h-[34px] rounded-full bg-[rgba(20,30,40,0.65)] flex items-center justify-center text-white hover:opacity-85 transition-opacity"
        >
          <ChevronLeft className="w-[22px] h-[22px]" />
        </button>
        {onTitleClick ? (
          <button
            type="button"
            onClick={onTitleClick}
            title={titleHint}
            className={`${PILL_CLASS} transition-[background-color,box-shadow,transform] duration-150 ease-out hover:bg-white hover:shadow-[0_5px_12px_rgba(22,32,46,0.18)] active:scale-[0.97]`}
          >
            {pill}
          </button>
        ) : (
          <div className={PILL_CLASS}>{pill}</div>
        )}
      </div>
      {footer}
    </div>
  );
}
