/**
 * @fileoverview 关闭驻留决策测试：退出标志旁路、开关关闭、平台差异与 mac 全屏放行。
 */

import { describe, it, expect } from 'vitest';
import {
  applyCloseChoice,
  CLOSE_PROMPT_BUTTON,
  shouldHideOnClose,
  shouldPromptOnClose,
} from '../src/main/close-behavior';

describe('shouldHideOnClose', () => {
  it('hides on mac when the toggle is on and the window is normal', () => {
    expect(
      shouldHideOnClose({
        platform: 'darwin',
        quitting: false,
        closeToTrayEnabled: true,
        isFullScreen: false,
      })
    ).toBe(true);
  });

  it('hides on windows regardless of fullscreen state', () => {
    expect(
      shouldHideOnClose({
        platform: 'win32',
        quitting: false,
        closeToTrayEnabled: true,
        isFullScreen: true,
      })
    ).toBe(true);
  });

  it('allows the real close while quitting even when everything else would hide', () => {
    expect(
      shouldHideOnClose({
        platform: 'win32',
        quitting: true,
        closeToTrayEnabled: true,
        isFullScreen: false,
      })
    ).toBe(false);
  });

  it('keeps the original close semantics when the toggle is off', () => {
    expect(
      shouldHideOnClose({
        platform: 'darwin',
        quitting: false,
        closeToTrayEnabled: false,
        isFullScreen: false,
      })
    ).toBe(false);
  });

  it('never hides on linux so closing still quits the app', () => {
    expect(
      shouldHideOnClose({
        platform: 'linux',
        quitting: false,
        closeToTrayEnabled: true,
        isFullScreen: false,
      })
    ).toBe(false);
  });

  it('allows the real close on mac fullscreen to avoid restore glitches', () => {
    expect(
      shouldHideOnClose({
        platform: 'darwin',
        quitting: false,
        closeToTrayEnabled: true,
        isFullScreen: true,
      })
    ).toBe(false);
  });
});

describe('shouldPromptOnClose', () => {
  it('prompts once when the close is being hidden and not asked before', () => {
    expect(shouldPromptOnClose(true, false)).toBe(true);
  });

  it('does not prompt after the user has answered once', () => {
    expect(shouldPromptOnClose(true, true)).toBe(false);
  });

  it('does not prompt when the close is not hidden', () => {
    expect(shouldPromptOnClose(false, false)).toBe(false);
  });
});

describe('applyCloseChoice', () => {
  function fakeEffects() {
    const calls: string[] = [];
    let closeToTray: boolean | undefined;
    return {
      calls,
      get closeToTray() {
        return closeToTray;
      },
      effects: {
        setCloseToTray: (enabled: boolean) => {
          closeToTray = enabled;
          calls.push(`setCloseToTray:${enabled}`);
        },
        markAsked: () => calls.push('markAsked'),
        hide: () => calls.push('hide'),
        quit: () => calls.push('quit'),
      },
    };
  }

  it('hide choice writes closeToTray=true, records the answer and hides', () => {
    const f = fakeEffects();
    applyCloseChoice(CLOSE_PROMPT_BUTTON.HIDE, f.effects);
    expect(f.calls).toEqual(['setCloseToTray:true', 'markAsked', 'hide']);
  });

  it('quit choice writes closeToTray=false, records the answer and quits', () => {
    const f = fakeEffects();
    applyCloseChoice(CLOSE_PROMPT_BUTTON.QUIT, f.effects);
    expect(f.calls).toEqual(['setCloseToTray:false', 'markAsked', 'quit']);
  });

  it('decide later (dismissal) changes nothing and is not recorded', () => {
    const f = fakeEffects();
    applyCloseChoice(CLOSE_PROMPT_BUTTON.LATER, f.effects);
    expect(f.calls).toEqual([]);
    expect(f.closeToTray).toBeUndefined();
  });
});
