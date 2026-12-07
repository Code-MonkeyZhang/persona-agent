/**
 * @file mini/MiniApp.tsx
 * @description 小窗的根组件。自己连服务端，固定绑定当前 agent 的常驻聊天，主窗口切到别的会话不影响它
 */

import { useEffect, useRef } from 'react';
import { useChatStore } from '../stores/chatStore';
import { logger } from '../lib/logger';
import { toast } from '../stores/toastStore';
import { MiniConnection } from './MiniConnection';
import { MiniWindow } from './MiniWindow';
import { useMiniSession } from './useMiniSession';

export function MiniApp() {
  useMiniSession();
  useReplyErrorNotice();
  return (
    <MiniConnection>
      <MiniWindow />
    </MiniConnection>
  );
}

/** 最后一条消息的 id，它是 error 消息时才给 */
function lastErrorId(
  messages: readonly { id: string; type: string }[] | undefined
): string | null {
  const last = messages?.[messages.length - 1];
  return last && last.type === 'error' ? last.id : null;
}

/**
 * 会话里新出现一条 error 消息就提示出来
 * 发不出去的原因是以 error 消息放进会话的，小窗的气泡只认 assistant 消息，不提示的话用户点了发送什么都没发生
 * 只看最后一条，历史里的 error 不提示。会话的消息第一次到位时最后一条就是 error 也不提示，那是镜像里的旧消息
 * 断线时 chatStore 自己已经弹了一条提示，这里不再弹第二条
 */
function useReplyErrorNotice(): void {
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const messages = useChatStore((s) =>
    currentSessionId
      ? s.sessionStates.get(currentSessionId)?.messages
      : undefined
  );
  /** 消息第一次到位的那个会话，换会话以后重新认一次 */
  const hydratedRef = useRef<string | null>(null);
  /** 上一次提示过的 error 消息 id */
  const noticedRef = useRef<string | null>(null);

  useEffect(() => {
    if (messages && hydratedRef.current !== currentSessionId) {
      hydratedRef.current = currentSessionId;
      noticedRef.current = lastErrorId(messages);
    }
  }, [messages, currentSessionId]);

  useEffect(() => {
    const id = lastErrorId(messages);
    if (!id || noticedRef.current === id) return;
    noticedRef.current = id;
    if (useChatStore.getState().connectionStatus !== 'connected') return;
    const content = messages?.[messages.length - 1]?.content ?? '';
    logger.info('Mini', `reply error noticed: ${content.slice(0, 20)}`);
    toast.info(content);
  }, [messages]);
}
