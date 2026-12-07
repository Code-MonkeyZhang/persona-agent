/**
 * @file mini/MiniConnection.tsx
 * @description 小窗的连接生命周期，和主窗口的 WebSocketProvider 并列，但只有客户端角，并且刻意少做几件事
 * - 不传 deviceInfo，WebSocketClient 就不发 register 帧，小窗不在设备列表里出现
 * - 不建同步引擎，镜像的写入只有主窗口一个来源，小窗只读
 * - 不连主机角那条连接，配对提示和手机上下线与小窗无关
 * - 不初始化 connectionStore 和 runtimeStore，那是设备管理页和环境安装用的
 */

import { useEffect } from 'react';
import { WebSocketClient, getBaseUrl, invalidateBaseUrl } from '../lib/api';
import { logger } from '../lib/logger';
import { useAgentStore } from '../stores/agentStore';
import { CACHE_REFRESH_DEBOUNCE_MS, useChatStore } from '../stores/chatStore';
import { useMiniStore } from './miniStore';
import { chatSessionId } from './useMiniSession';

interface MiniConnectionProps {
  children: React.ReactNode;
}

/** 小窗唯一的一条连接，所有业务事件经 chatStore.handleWsMessage 进来 */
export function MiniConnection({ children }: MiniConnectionProps) {
  useEffect(() => {
    const client = new WebSocketClient(getBaseUrl);
    /** 清单先按镜像拿一份保离线可用，连上服务端以后再按服务端的重取一次 */
    let reloadedFromServer = false;
    const unsubscribeMessage = client.onMessage((msg) => {
      useChatStore.getState().handleWsMessage(msg);
      // 事件体不带增量数据，角色清单变了整份重拉
      if (msg.type === 'change' && msg.change.kind === 'agents_invalidated') {
        void useAgentStore.getState().loadAgents();
      }
    });
    useChatStore.getState().setWsClient(client);

    const unsubscribeStatus = client.onConnectionChange((status) => {
      useChatStore.getState().setConnectionStatus(status);
      logger.info('MiniConnection', `connection ${status}`);
      if (status !== 'connected') return;
      if (!reloadedFromServer) {
        reloadedFromServer = true;
        void useAgentStore.getState().loadAgents();
      }
      // 补一次订阅和已读，首次连接和重连走同一条路
      const agentId = useMiniStore.getState().agentId;
      if (agentId) {
        const sessionId = chatSessionId(agentId);
        useChatStore.getState().subscribeSession(sessionId);
        client.viewed(sessionId);
      }
    });

    // 离线终态下点亮窗口就重连
    const handleWindowFocus = (): void => {
      if (useChatStore.getState().connectionStatus === 'disconnected') {
        logger.info(
          'MiniConnection',
          'window focus while offline, reconnecting'
        );
        client.connect();
      }
    };
    window.addEventListener('focus', handleWindowFocus);

    // 切主机时先断开，地址缓存回填后再连，角色清单也随新主机重拉
    const unsubscribeHost = window.api?.onConnectionChanged((snapshot) => {
      logger.info(
        'MiniConnection',
        `following connection to ${snapshot.current.hostId}`
      );
      client.disconnect();
      void invalidateBaseUrl().then(() => {
        client.connect();
        void useAgentStore.getState().loadAgents();
      });
    });

    // 镜像由主窗口维护，小窗只在绑定会话不在生成中时重载它的消息
    let cacheRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribeCache = window.api?.cache.onChanged(() => {
      if (cacheRefreshTimer) clearTimeout(cacheRefreshTimer);
      cacheRefreshTimer = setTimeout(() => {
        const agentId = useMiniStore.getState().agentId;
        if (!agentId) return;
        const sessionId = chatSessionId(agentId);
        const chat = useChatStore.getState();
        if (chat.sessionStates.get(sessionId)?.isLoading) return;
        void chat.refreshSessionMessages(sessionId).then(() => {
          const messages = useChatStore
            .getState()
            .sessionStates.get(sessionId)?.messages;
          logger.info(
            'MiniConnection',
            `messages reloaded from mirror, session=${sessionId} messages=${messages?.length ?? 0}`
          );
        });
      }, CACHE_REFRESH_DEBOUNCE_MS);
    });

    // 启动先拉一次角色清单，小窗才能定下 agent。连不上服务端时 loadAgents 自己会回退读镜像
    void useAgentStore.getState().loadAgents();
    client.connect();

    return () => {
      unsubscribeMessage();
      unsubscribeStatus();
      unsubscribeHost?.();
      unsubscribeCache?.();
      window.removeEventListener('focus', handleWindowFocus);
      if (cacheRefreshTimer) clearTimeout(cacheRefreshTimer);
      client.disconnect();
      useChatStore.getState().setWsClient(null);
    };
  }, []);

  return <>{children}</>;
}
