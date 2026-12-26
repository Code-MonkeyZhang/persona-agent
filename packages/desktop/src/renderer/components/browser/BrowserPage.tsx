/**
 * @fileoverview 舞台面板的浏览器页，自上而下是标签栏、地址栏与页面区。
 *
 * 布局、尺寸与样式照设计稿的 demo 移植，行为以实现计划为准，不照 demo 的 store。
 * 页面内容是主进程接进来的原生视图，这里只留一个空占位元素，量出它的位置报给主进程。
 * agent 操作期间被锁的标签上盖着原生蒙层，页面照样看得见但点不动，这里只把地址栏与导航按钮禁用。
 * 整窗图层与对话框盖不住原生视图，遮盖期间占位元素里画的是主进程给的定帧。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Loader2,
  Lock,
  Plus,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import type { BrowserTabInfo } from '@shared/browser';
import { activeBrowserTab, useBrowserStore } from '../../stores/browserStore';
import { useShownPhonePanelPage, useViewStore } from '../../stores/viewStore';
import { logger } from '../../lib/logger';
import { cn } from '../../lib/utils';

/** 标签的网站图标。页面给过图标地址就显示图片，没有或者加载不出来时露出底下的地球 */
export function BrowserFavicon({
  tab,
  className,
}: {
  tab: BrowserTabInfo | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'relative flex h-3 w-3 shrink-0 items-center justify-center',
        className
      )}
    >
      <Globe className="h-3 w-3" />
      {tab?.faviconUrl && (
        <img
          src={tab.faviconUrl}
          alt=""
          className="absolute inset-0 h-full w-full rounded-[3px]"
        />
      )}
    </span>
  );
}

interface BrowserTabItemProps {
  tab: BrowserTabInfo;
  active: boolean;
  /** agent 正在操作这个标签 */
  running: boolean;
  onSelect: () => void;
  onClose: () => void;
}

/** 标签栏上的一个标签，图标、标题与关闭按钮。关闭按钮只在当前标签和鼠标指上去时占位 */
function BrowserTabItem({
  tab,
  active,
  running,
  onSelect,
  onClose,
}: BrowserTabItemProps) {
  const { t } = useTranslation();
  return (
    <div
      role="tab"
      aria-selected={active}
      onClick={onSelect}
      className={cn(
        'group h-[25px] max-w-[180px] min-w-[72px] flex cursor-pointer select-none items-center gap-1.5 rounded-t-lg pl-2 pr-1 text-[12px] transition-colors',
        active
          ? 'border border-b-0 border-border bg-background font-medium text-foreground'
          : 'text-muted-foreground hover:bg-black/[0.04]'
      )}
    >
      <span className="relative flex h-3 w-3 shrink-0 items-center justify-center">
        {tab.loading ? (
          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
        ) : (
          <BrowserFavicon tab={tab} />
        )}
        {running && (
          <span
            data-browser-tab-running
            title={t('browser.tabRunningTip')}
            className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-success shadow-[0_0_0_1.5px_hsl(var(--background))]"
          />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">
        {tab.title || t('browser.newTab')}
      </span>
      <button
        type="button"
        aria-label={t('browser.closeTab')}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-black/[0.08] hover:text-foreground',
          active
            ? 'opacity-70 hover:opacity-100'
            : 'hidden group-hover:flex group-hover:opacity-70'
        )}
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

const TRAVEL_BUTTON =
  'flex h-6 w-6 items-center justify-center rounded-md text-foreground/65 hover:bg-black/[0.06] disabled:pointer-events-none disabled:opacity-35';

/** 地址栏左侧的后退、前进与刷新。没有标签或者标签被锁住时都不能点，历史里走不出去的方向也不能 */
function TravelButtons({
  tab,
  locked,
}: {
  tab: BrowserTabInfo | null;
  locked: boolean;
}) {
  const { t } = useTranslation();
  const travel = useBrowserStore((s) => s.travel);
  const blocked = locked || tab === null;
  const go = (action: 'back' | 'forward' | 'reload'): void => {
    if (tab) travel(tab.id, action);
  };
  return (
    <>
      <button
        type="button"
        aria-label={t('browser.back')}
        disabled={blocked || !tab.canGoBack}
        onClick={() => go('back')}
        className={TRAVEL_BUTTON}
      >
        <ArrowLeft className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label={t('browser.forward')}
        disabled={blocked || !tab.canGoForward}
        onClick={() => go('forward')}
        className={TRAVEL_BUTTON}
      >
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label={t('browser.reload')}
        disabled={blocked}
        onClick={() => go('reload')}
        className={TRAVEL_BUTTON}
      >
        <RotateCw className="h-3.5 w-3.5" />
      </button>
    </>
  );
}

/** 地址栏右侧的地址条。平时只读，点一下进入编辑，白底蓝描边。停在 agent 正在操作的标签上时只读且不能点 */
function AddressBar({
  tab,
  locked,
}: {
  tab: BrowserTabInfo | null;
  locked: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useBrowserStore((s) => s.navigate);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  /** 换了标签或者网址变了，没提交的输入作废 */
  useEffect(() => {
    setEditing(false);
    setDraft(tab?.url ?? '');
  }, [tab?.id, tab?.url]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  /** 提交输入。空的或者没变的输入不打开 */
  const commit = (): void => {
    setEditing(false);
    const input = draft.trim();
    if (input && input !== tab?.url) navigate(input);
  };

  /** 有标签时画锁，没有时画搜索 */
  const Icon = tab ? Lock : Search;

  return editing ? (
    <form
      className="min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
    >
      <div className="flex h-[26px] items-center gap-1.5 rounded-full border border-[#4d8dff] bg-white px-3 text-[12px] text-foreground ring-2 ring-[#4d8dff]/15">
        <Icon className="h-3 w-3 shrink-0 text-[#4d8dff]" />
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setEditing(false);
              setDraft(tab?.url ?? '');
            }
          }}
          placeholder={t('browser.addressPlaceholder')}
          className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none"
        />
      </div>
    </form>
  ) : (
    <button
      type="button"
      data-browser-address
      onClick={() => {
        setDraft(tab?.url ?? '');
        setEditing(true);
      }}
      disabled={locked}
      className={cn(
        'flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-full px-3 text-left text-[12px] transition-colors',
        locked
          ? 'cursor-not-allowed bg-muted/80 text-muted-foreground'
          : 'cursor-text bg-muted text-foreground hover:bg-muted/80'
      )}
    >
      <Icon className="h-3 w-3 shrink-0 text-muted-foreground" />
      <span className={cn('truncate', !tab?.url && 'text-muted-foreground')}>
        {tab?.url || t('browser.addressPlaceholder')}
      </span>
    </button>
  );
}

/**
 * 页面区的占位元素。原生视图由主进程摆在它的位置上，这里量出位置报上去。
 * 浏览器页不在屏幕上时报 null，视图挪回宿主窗口。连着别的主机时浏览器页不显示，同样报 null。
 * 被图层遮住时里面先画主进程给的定帧，等定帧上屏再报 null，中间不露出一瞬空白。
 */
function PageSlot() {
  const cover = useBrowserStore((s) => s.cover);
  const placeholder = useBrowserStore((s) => s.placeholder);
  const shownPage = useShownPhonePanelPage();
  const collapsed = useViewStore((s) => s.phonePanelCollapsed);
  const pageOnScreen = shownPage === 'browser' && !collapsed;
  const elementRef = useRef<HTMLDivElement>(null);

  // 卸载时页面区没了，视图跟着回宿主窗口
  useEffect(() => () => window.api?.browser.setViewport(null), []);

  useLayoutEffect(() => {
    const api = window.api?.browser;
    const element = elementRef.current;
    if (!api || !element) return;
    if (!pageOnScreen || cover === 'covered') {
      // 遮盖刚办妥时定帧这一帧才画上去，等它上屏再撤走原生视图。拍不到定帧就没有可等的
      if (cover !== 'covered' || placeholder === null) {
        api.setViewport(null);
        return;
      }
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => api.setViewport(null));
      });
      return () => cancelAnimationFrame(frame);
    }
    /**
     * 量一次报一次。宽或高为零时视图留在宿主窗口，
     * 否则主窗口上会多出一块看不见却挡点击的区域。
     */
    const report = (): void => {
      const { x, y, width, height } = element.getBoundingClientRect();
      if (width <= 0 || height <= 0) {
        logger.warn(
          `[BrowserPage] page area measured ${width} by ${height}, native view stays away`
        );
        api.setViewport(null);
        return;
      }
      api.setViewport({ x, y, width, height });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    observer.observe(document.body);
    // 这里只停止测量，报不报 null 由接下来跑的那一支决定
    return () => observer.disconnect();
  }, [pageOnScreen, cover, placeholder]);

  return (
    <div ref={elementRef} className="h-full w-full">
      {placeholder && (
        <img
          src={placeholder}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
      )}
    </div>
  );
}

export function BrowserPage() {
  const { t } = useTranslation();
  const tabs = useBrowserStore((s) => s.tabs);
  const activeTabId = useBrowserStore((s) => s.activeTabId);
  const lockedTabId = useBrowserStore((s) => s.lockedTabId);
  const createTab = useBrowserStore((s) => s.createTab);
  const closeTab = useBrowserStore((s) => s.closeTab);
  const activateTab = useBrowserStore((s) => s.activateTab);

  const activeTab = activeBrowserTab({ tabs, activeTabId });
  /** 锁只落在 agent 正在操作的那个标签上，用户自己的标签照常能用 */
  const pageLocked = activeTab !== null && activeTab.id === lockedTabId;

  return (
    <div className="flex h-full flex-col border-l border-border bg-background">
      {/* 标签栏 30px，与 35px 的地址栏合起来正好对齐左边的表头线 */}
      <div className="flex h-[30px] shrink-0 items-end gap-1 overflow-x-auto scroll-hidden border-b border-border bg-[#f2f4f7] px-2">
        {tabs.map((tab) => (
          <BrowserTabItem
            key={tab.id}
            tab={tab}
            active={tab.id === activeTabId}
            running={tab.id === lockedTabId}
            onSelect={() => activateTab(tab.id)}
            onClose={() => closeTab(tab.id)}
          />
        ))}
        <button
          type="button"
          aria-label={t('browser.newTab')}
          onClick={createTab}
          className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 地址栏 35px：用户态点击进入编辑，agent 锁定态只读 */}
      <div className="flex h-[35px] shrink-0 items-center gap-1 border-b border-border bg-background px-2.5">
        <TravelButtons tab={activeTab} locked={pageLocked} />
        <AddressBar tab={activeTab} locked={pageLocked} />
      </div>

      {/* 页面区：空态居中引导，有标签时是占位元素，遮盖期间里面画着定帧 */}
      <div className="relative min-h-0 flex-1 bg-[#fafafa]">
        {activeTab ? (
          <PageSlot />
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-white text-muted-foreground shadow-sm">
              <Globe className="h-6 w-6" />
            </div>
            <div className="mt-3 text-[14px] font-semibold text-foreground">
              {t('browser.emptyTitle')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
