/**
 * @fileoverview 小窗自己的界面状态和 agent 指针。两个窗口是两个页面各有一份 store，小窗记住的 agent 和主窗口的各管各的
 */

import { create } from 'zustand';
import { logger } from '../lib/logger';

/** 主窗口用的是另一个键 */
const MINI_LAST_AGENT_KEY = 'mini-last-agent-id';

export function readStoredMiniAgentId(): string | null {
  return localStorage.getItem(MINI_LAST_AGENT_KEY);
}

interface MiniStore {
  /** 当前绑定的 agent，列表加载完之前是 null */
  agentId: string | null;
  /** 回复气泡开还是藏，开着时聊天按钮亮 */
  bubbleVisible: boolean;
  /** 字长过了气泡的最高，只决定鼠标挪上去出不出小箭头 */
  bubbleOverflow: boolean;
  bubbleExpanded: boolean;
  setAgentId: (id: string) => void;
  setBubbleVisible: (visible: boolean) => void;
  toggleBubble: () => void;
  setBubbleOverflow: (overflow: boolean) => void;
  setBubbleExpanded: (expanded: boolean) => void;
}

export const useMiniStore = create<MiniStore>((set, get) => ({
  agentId: null,
  bubbleVisible: true,
  bubbleOverflow: false,
  bubbleExpanded: false,

  /** 换 agent 并记下来，下次打开小窗还是它 */
  setAgentId: (id) => {
    const from = useMiniStore.getState().agentId;
    localStorage.setItem(MINI_LAST_AGENT_KEY, id);
    set({ agentId: id });
    logger.info('Mini', `agent switched from=${from ?? 'none'} to=${id}`);
  },

  setBubbleVisible: (visible) => {
    if (visible === get().bubbleVisible) return;
    set({ bubbleVisible: visible });
    logger.info('MiniBubble', `bubble ${visible ? 'shown' : 'hidden'}`);
  },

  toggleBubble: () => get().setBubbleVisible(!get().bubbleVisible),

  setBubbleOverflow: (overflow) => {
    if (overflow === useMiniStore.getState().bubbleOverflow) return;
    set({ bubbleOverflow: overflow });
    logger.info('MiniBubble', `bubble overflow ${overflow}`);
  },

  setBubbleExpanded: (expanded) => set({ bubbleExpanded: expanded }),
}));
