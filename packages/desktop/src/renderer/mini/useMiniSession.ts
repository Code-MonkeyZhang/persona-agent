/**
 * @file mini/useMiniSession.ts
 * @description 小窗固定绑定当前 agent 的常驻聊天。装配顺序是定 agent、设指针、读镜像、恢复表情、订阅、清未读，agent 列表变了或者换了 agent 就重新走一遍
 */

import { useEffect } from 'react';
import { getAgent } from '../lib/api';
import { logger } from '../lib/logger';
import { LAST_AGENT_KEY, useAgentStore } from '../stores/agentStore';
import { useChatStore } from '../stores/chatStore';
import { usePerformanceStore } from '../stores/performanceStore';
import { useSessionStore } from '../stores/sessionStore';
import { readStoredMiniAgentId, useMiniStore } from './miniStore';

/** 每个 agent 的常驻聊天会话 id，服务端启动时就建好了 */
export function chatSessionId(agentId: string): string {
  return `chat-${agentId}`;
}

/**
 * 把小窗绑到当前 agent 的常驻聊天上
 * - 定 agent。小窗上次选的还在列表里就用它，不在就读小窗存过的，再没有就读主窗口上次的，最后才是列表第一个
 * - 本窗口的 agentStore 也指到同一个 agent，立绘引擎取图读的是它。用 setState 不调 switchAgent，后者会把选择写进两个窗口共用的键
 * - 会话状态没初始化过就读镜像初始化，镜像里没有就先初始化成空，等缓存变更到了再补
 * - 恢复会话上记着的表情。表情每次绑定都恢复，引擎只记立绘名不记图属于哪个角色，不恢复的话换了 agent 屏幕上还是上一个角色的图
 * - 订阅事件流，把未读清掉
 */
export function useMiniSession(): void {
  const agents = useAgentStore((s) => s.agents);
  const miniAgentId = useMiniStore((s) => s.agentId);
  const setMiniAgentId = useMiniStore((s) => s.setAgentId);

  useEffect(() => {
    if (agents.length === 0) return;
    const inList = (id: string | null): id is string =>
      id !== null && agents.some((a) => a.id === id);
    if (miniAgentId !== null && !inList(miniAgentId)) {
      logger.warn(
        'mini-session',
        `agent ${miniAgentId} is gone, picking another`
      );
    }
    const miniStored = readStoredMiniAgentId();
    const mainLast = localStorage.getItem(LAST_AGENT_KEY);
    const agentId = inList(miniAgentId)
      ? miniAgentId
      : inList(miniStored)
        ? miniStored
        : inList(mainLast)
          ? mainLast
          : agents[0].id;
    // 定下来的 agent 先写回 store，让这次效果以定好的身份重跑，绑定只在一个地方做
    if (agentId !== miniAgentId) {
      setMiniAgentId(agentId);
      return;
    }

    let cancelled = false;
    const sessionId = chatSessionId(agentId);
    // 两个指针不依赖任何异步结果，先设好，按当前会话过滤的事件从现在起就是对的
    useChatStore.getState().setAgentId(agentId);
    useChatStore.getState().setCurrentSessionId(sessionId);

    void (async () => {
      // 拿不到完整档案时退回列表里的那一条，立绘引擎只要有 id 就能取图
      const full = await getAgent(agentId).catch(() => null);
      if (cancelled) return;
      useAgentStore.setState({
        currentAgent: full ?? agents.find((a) => a.id === agentId) ?? null,
      });

      let pose: string | undefined;
      let source: 'mirror' | 'memory';
      if (!useChatStore.getState().sessionStates.has(sessionId)) {
        const session = (await window.api?.cache.getSession(sessionId)) ?? null;
        if (cancelled) return;
        pose = session?.currentPose;
        source = 'mirror';
        const converted = session
          ? useSessionStore.getState().convertSessionMessages(session.messages)
          : [];
        useChatStore
          .getState()
          .initSessionState(sessionId, converted, session?.compressionLog);
      } else {
        // 消息已经在内存里，只读会话元数据拿立绘名，不把整段消息再搬一遍
        source = 'memory';
        const metas = await window.api?.cache.getSessions(agentId);
        if (cancelled) return;
        pose = metas?.find((meta) => meta.id === sessionId)?.currentPose;
      }
      // 引擎只记立绘名不记图属于哪个角色，换 agent 以后屏幕上还是上一个角色的图，每次绑定都瞬切一次让它按当前 agent 重新取图
      usePerformanceStore.getState().restore(pose ?? 'default');
      const chat = useChatStore.getState();
      chat.subscribeSession(sessionId);
      chat.wsClient?.viewed(sessionId);
      const count = chat.sessionStates.get(sessionId)?.messages.length ?? 0;
      logger.info(
        'mini-session',
        `bound agent=${agentId} session=${sessionId} messages=${count} pose=${pose ?? 'default'} source=${source}`
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [agents, miniAgentId, setMiniAgentId]);
}
