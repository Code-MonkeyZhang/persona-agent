/**
 * @fileoverview 手机屏内单个应用的打开态。顶栏走 PhoneAppBar，返回钮与 Esc 都回桌面。
 * 居中的应用名药丸是打开到浏览器的入口。
 * webview 元素命令式创建以避免 JSX 类型问题，加载与错误态由顶栏 footer 的进度线与红条承载。
 */

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { WifiOff } from 'lucide-react';
import { getBaseUrl } from '../../lib/api';
import { useAppPanelStore, type AppInfo } from '../../stores/appPanelStore';
import { useChatStore } from '../../stores/chatStore';
import { logger } from '../../lib/logger';
import { PhoneAppBar } from './PhoneAppBar';

/** 顶栏下的游走进度线，与加载进度数值无关，只在途与不在途两种观感。 */
function ProgressLine() {
  return (
    <div className="h-[2.5px] mx-3.5 rounded-[2px] bg-[rgba(22,32,46,0.08)] overflow-hidden">
      <motion.div
        className="h-full w-[38%] rounded-[2px] bg-primary"
        animate={{ x: ['-100%', '263%'] }}
        transition={{ duration: 1.1, ease: 'easeInOut', repeat: Infinity }}
      />
    </div>
  );
}

function ErrorStrip({
  text,
  onReload,
}: {
  text: string;
  onReload: () => void;
}) {
  return (
    <div
      onClick={onReload}
      className="min-h-[52px] bg-[#ff4444] flex items-center gap-2 px-4 py-2 cursor-pointer"
    >
      <WifiOff className="w-[18px] h-[18px] shrink-0 text-white" />
      <span className="flex-1 text-[14px] font-semibold text-white">
        {text}
      </span>
    </div>
  );
}

function MiniAppTile({ app }: { app: AppInfo }) {
  return (
    <div className="relative w-6 h-6 rounded-[6px] shrink-0 overflow-hidden flex items-center justify-center bg-white border border-[rgba(22,32,46,0.10)]">
      <span className="text-[10px] font-semibold text-muted-foreground">
        {app.displayName.charAt(0)}
      </span>
      {app.logoUrl && (
        <img
          src={app.logoUrl}
          alt=""
          className="absolute inset-0 w-full h-full object-cover"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      )}
    </div>
  );
}

export function PhoneAppView({ app }: { app: AppInfo }) {
  const { t } = useTranslation();
  const selectApp = useAppPanelStore((s) => s.selectApp);
  const agentId = useChatStore((s) => s.agentId);
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const [baseUrl, setBaseUrl] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const webviewRef = useRef<any>(null);

  useEffect(() => {
    void getBaseUrl().then(setBaseUrl);
  }, []);

  const handleBackToHome = () => {
    logger.info('PhonePanel: app bar back to home', { app: app.name });
    selectApp(null);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleBackToHome();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleBackToHome]);

  /**
   * 当前 agent 与 session 作为 query 参数透传给 App，使其在用户首次操作时就具备发送 app 通知所需的上下文
   */
  const context =
    agentId && currentSessionId
      ? `?agentId=${encodeURIComponent(agentId)}&sessionId=${encodeURIComponent(currentSessionId)}`
      : '';
  /** webview 与系统浏览器共用的应用地址 */
  const appUrl = `${baseUrl}/apps/${app.name}/${context}`;

  /** 点药丸把应用页交给系统浏览器，预览屏里的 webview 原样保留 */
  const handleOpenInBrowser = () => {
    logger.info('PhonePanel: open app in browser', { app: app.name });
    void window.api?.openExternal(appUrl);
  };

  /** partition 必须在 src 之前赋值，应用的重启态由此持久化。 */
  useEffect(() => {
    if (!baseUrl || !containerRef.current) return;

    setIsLoading(true);
    setHasError(false);

    const wv = document.createElement('webview') as any;
    wv.partition = 'persist:apps';
    /**
     * 不开 allowpopups 时页面里的新窗口请求到不了主进程就被拦掉
     * 这个属性没有反射到标签的 setter，赋属性不生效，必须走 setAttribute
     * 开了以后主进程挂的 setWindowOpenHandler 拒绝建窗，把地址交给系统浏览器
     */
    wv.setAttribute('allowpopups', '');
    wv.src = appUrl;
    wv.style.width = '100%';
    wv.style.height = '100%';

    wv.addEventListener('did-finish-load', () => {
      setIsLoading(false);
      logger.info('PhonePanel: webview loaded', { app: app.name });
    });
    wv.addEventListener('did-fail-load', () => {
      setIsLoading(false);
      setHasError(true);
      logger.error('PhonePanel: webview failed to load', { app: app.name });
    });

    containerRef.current.innerHTML = '';
    containerRef.current.appendChild(wv);
    webviewRef.current = wv;

    return () => {
      if (containerRef.current) containerRef.current.innerHTML = '';
      webviewRef.current = null;
    };
  }, [appUrl, app.name, baseUrl]);

  const handleReload = () => {
    logger.info('PhonePanel: reload from error strip', { app: app.name });
    setHasError(false);
    setIsLoading(true);
    webviewRef.current?.reload();
  };

  return (
    <div className="h-full flex flex-col bg-background">
      <PhoneAppBar
        title={app.displayName}
        tile={<MiniAppTile app={app} />}
        onBack={handleBackToHome}
        onTitleClick={handleOpenInBrowser}
        titleHint={t('phone.openInBrowser')}
        footer={
          isLoading ? (
            <ProgressLine />
          ) : hasError ? (
            <ErrorStrip
              text={t('phone.pageLoadFailed')}
              onReload={handleReload}
            />
          ) : undefined
        }
      />
      <div className="flex-1 relative min-h-0 bg-white">
        <div ref={containerRef} className="absolute inset-0" />
      </div>
    </div>
  );
}
