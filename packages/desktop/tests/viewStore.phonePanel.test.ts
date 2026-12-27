// @vitest-environment jsdom
/**
 * @fileoverview 手机预览屏盖住态、主内容区让位与舞台面板分页的 store 层测试
 * 钉住按钮、拖拽定稿与收起三条路径写出的盖住态和过渡标记，换页、打开编辑器时主内容区让位，
 * 以及切页时展开、收起与只换页的规则，连着别的主机时按显示的那一页判断收起还是换页
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/i18n', () => ({
  default: { t: (key: string) => key },
}));

import { useConnectionStore } from '@/stores/connectionStore';
import { shownPhonePanelPage, useViewStore } from '@/stores/viewStore';

/** 每例前回到手机预览屏展开、并排、停在小手机页、连着本机的起点，避免 zustand 单例状态串例 */
beforeEach(() => {
  useConnectionStore.setState({ snapshot: null });
  useViewStore.setState({
    phonePanelCollapsed: false,
    phonePanelPage: 'phone',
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
    useViewStore.getState().selectPhonePanelPage('phone');
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: true,
      phonePanelCover: false,
    });
    useViewStore.getState().selectPhonePanelPage('phone');
    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelCover: false,
    });
  });
});

describe('舞台面板分页', () => {
  it('面板收起时切页会展开面板并停到那一页', () => {
    useViewStore.getState().setPhonePanelCollapsed(true);

    useViewStore.getState().selectPhonePanelPage('browser');

    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
    });
  });

  it('已经停在那一页时收起', () => {
    useViewStore.getState().selectPhonePanelPage('phone');

    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: true,
      phonePanelPage: 'phone',
    });
  });

  it('停在别的页时只换页，面板形态与记住的宽度都不动', () => {
    useViewStore.getState().setPhonePanelMode('cover');
    useViewStore.getState().setPhonePanelSize(40);

    useViewStore.getState().selectPhonePanelPage('browser');

    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: false,
      phonePanelPage: 'browser',
      phonePanelCover: true,
      phonePanelSize: 40,
    });
  });

  it('停在哪一页进持久化，初始值是小手机', () => {
    expect(useViewStore.getInitialState().phonePanelPage).toBe('phone');
    useViewStore.getState().selectPhonePanelPage('browser');

    const persisted = useViewStore.persist
      .getOptions()
      .partialize?.(useViewStore.getState());
    expect(persisted).toMatchObject({
      phonePanelPage: 'browser',
      phonePanelSize: useViewStore.getState().phonePanelSize,
    });
  });
});

describe('连着别的主机时显示哪一页', () => {
  /** 把当前连接指到一台主机，与本机是不是同一台决定连着的是本机还是别的主机 */
  function connectTo(hostId: string): void {
    useConnectionStore.setState({
      snapshot: {
        current: { hostId, address: null, status: 'connected' },
        local: { hostId: 'local', address: null, status: 'connected' },
      },
    });
  }

  it('规则函数在连着别的主机时一律给小手机页，其余情况原样返回', () => {
    expect(shownPhonePanelPage('browser', true)).toBe('phone');
    expect(shownPhonePanelPage('browser', false)).toBe('browser');
    expect(shownPhonePanelPage('phone', false)).toBe('phone');
  });

  it('保存的分页是浏览器页时点小手机入口一下就收起，保存的分页不动', () => {
    connectTo('remote');
    useViewStore.setState({ phonePanelPage: 'browser' });

    useViewStore.getState().selectPhonePanelPage('phone');

    expect(useViewStore.getState()).toMatchObject({
      phonePanelCollapsed: true,
      phonePanelPage: 'browser',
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
