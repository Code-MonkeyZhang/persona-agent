// @vitest-environment jsdom
/**
 * @fileoverview 手机预览屏盖住态与主内容区让位的 store 层测试
 * 钉住按钮、拖拽定稿与收起三条路径写出的盖住态和过渡标记，以及换页、打开编辑器时主内容区让位
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

import { useViewStore } from '@/stores/viewStore';

/** 每例前回到手机预览屏展开、并排、停在聊天页的起点，避免 zustand 单例状态串例 */
beforeEach(() => {
  useViewStore.setState({
    phonePanelCollapsed: false,
    phonePanelCover: false,
    phonePanelCoverTransition: false,
    activeNav: 'chat',
    agentDraft: null,
  });
});

describe('手机预览屏的盖住与收起', () => {
  it('从并排切到盖住时带上过渡标记', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCover: true,
      phonePanelCoverTransition: true,
    });
  });

  it('从盖住切回并排时带上过渡标记', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    useViewStore.getState().setPhonePanelCoverTransition(false);
    useViewStore.getState().setPhonePanelMode('side');
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCover: false,
      phonePanelCoverTransition: true,
    });
  });

  it('已经是目标形态时没有布局变化，不标记过渡', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    useViewStore.getState().setPhonePanelCoverTransition(false);
    useViewStore.getState().setPhonePanelMode('cover');
    expect(useViewStore.getState().phonePanelCoverTransition).toBe(false);
  });

  it('拖拽与键盘的定稿直接写盖住态，不走过渡', () => {
    useViewStore.getState().setPhonePanelCover(true);
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCover: true,
      phonePanelCoverTransition: false,
    });
  });

  it('手机预览屏收起时不接受盖住态', () => {
    useViewStore.setState({ phonePanelCollapsed: true });
    useViewStore.getState().setPhonePanelCover(true);
    expect(useViewStore.getState().phonePanelCover).toBe(false);
  });

  it('收起时顺带退出盖住态，再打开回到并排', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    useViewStore.getState().togglePhonePanel();
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: true,
      phonePanelCover: false,
    });
    useViewStore.getState().togglePhonePanel();
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelCover: false,
    });
  });
});

describe('主内容区让位', () => {
  it('盖住时换页回到并排', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    useViewStore.getState().setActiveNav('memory');
    expect(useViewStore.getState()).toMatchObject({
      activeNav: 'memory',
      phonePanelCover: false,
      phonePanelCoverTransition: true,
    });
  });

  it('盖住时打开 Agent 编辑器回到并排', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    useViewStore.getState().openAgentEditor(null);
    expect(useViewStore.getState()).toMatchObject({
      activeNav: 'agent-settings',
      phonePanelCover: false,
      phonePanelCoverTransition: true,
    });
  });

  it('盖住时切换 Agent 调用让位，回到并排', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    useViewStore.getState().revealMainContent();
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCover: false,
      phonePanelCoverTransition: true,
    });
  });

  it('没有盖住时换页与让位都不动手机预览屏', () => {
    useViewStore.getState().setActiveNav('tasks');
    useViewStore.getState().revealMainContent();
    expect(useViewStore.getState()).toMatchObject({
      activeNav: 'tasks',
      phonePanelCover: false,
      phonePanelCoverTransition: false,
    });
  });
});
