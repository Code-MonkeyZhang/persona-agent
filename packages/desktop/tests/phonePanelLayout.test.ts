/**
 * @fileoverview 手机预览屏与聊天并排或盖住的布局规则测试：聊天下限的换算、并排布局的夹取范围、盖住态的判定与布局比较
 */

import { describe, it, expect } from 'vitest';
import { PHONE_PANEL_MIN_PX, PhonePanelLayout } from '@/lib/phonePanelLayout';

describe('PhonePanelLayout.chatFloorPercent', () => {
  /** 会话栏收起时舞台就是栏区，聊天至少占一半，手机预览屏因此最多占一半 */
  it('聊天至少占舞台的一半时会话栏收起', () => {
    expect(PhonePanelLayout.chatFloorPercent(0)).toBe(50);
  });

  /** 会话栏占到两成时聊天下限更紧，仍换算成舞台的一半 */
  it('会话栏占两成时聊天下限仍占舞台的一半', () => {
    expect(PhonePanelLayout.chatFloorPercent(20)).toBe(50);
  });

  /** 会话栏占比很小时手机预览屏的上限更紧，由它决定聊天下限 */
  it('会话栏占比很小时由手机预览屏上限决定聊天下限', () => {
    expect(PhonePanelLayout.chatFloorPercent(5)).toBeCloseTo(
      (45 * 100) / 95,
      8
    );
  });
});

describe('PhonePanelLayout.sideBySide', () => {
  /** 舞台 1000px，会话栏占两成，聊天下限 500px，手机预览屏允许 340 到 500px */
  const layout = new PhonePanelLayout(1000, 20);

  it('记住的宽度在允许范围内时原样采用', () => {
    expect(layout.sideBySide(40)).toEqual({ chat: 60, 'phone-panel': 40 });
  });

  it('记住的宽度超过上限时夹到上限', () => {
    expect(layout.sideBySide(70)).toEqual({ chat: 50, 'phone-panel': 50 });
  });

  it('记住的宽度低于最小像素时夹到最小像素', () => {
    expect(layout.sideBySide(10)).toEqual({ chat: 66, 'phone-panel': 34 });
  });

  /** 舞台不够宽时手机预览屏的最小像素优先，聊天下限让位 */
  it('舞台不够宽时手机预览屏的最小像素优先', () => {
    const narrow = new PhonePanelLayout(400, 20);
    expect(narrow.sideBySide(70)).toEqual({
      chat: 15,
      'phone-panel': 85,
    });
  });
});

describe('PhonePanelLayout 判定', () => {
  const layout = new PhonePanelLayout(1000, 20);

  it('聊天停在 500px 算停在下限，再宽就不算', () => {
    expect(layout.isAtFloor({ chat: 50 })).toBe(true);
    expect(layout.isAtFloor({ chat: 50.5 })).toBe(false);
  });

  it('聊天窄于 1px 算已经盖住', () => {
    expect(layout.isCovered({ chat: 0 })).toBe(true);
    expect(layout.isCovered({ chat: 0.05 })).toBe(true);
    expect(layout.isCovered({ chat: 0.2 })).toBe(false);
  });

  it('盖住态的布局是聊天为零、手机预览屏占满', () => {
    expect(layout.covered()).toEqual({ chat: 0, 'phone-panel': 100 });
  });

  it('收起态的布局是手机预览屏为零、聊天占满', () => {
    expect(layout.phoneCollapsed()).toEqual({ chat: 100, 'phone-panel': 0 });
  });

  it('手机预览屏最小像素与常量一致', () => {
    expect(layout.phonePxRange().min).toBe(PHONE_PANEL_MIN_PX);
  });

  it('isSame 容忍 0.01 以内的误差，缺了面板的值算不同', () => {
    const target = { chat: 60, 'phone-panel': 40 };
    expect(PhonePanelLayout.isSame(target, target)).toBe(true);
    expect(
      PhonePanelLayout.isSame({ chat: 60.005, 'phone-panel': 39.995 }, target)
    ).toBe(true);
    expect(
      PhonePanelLayout.isSame({ chat: 60.02, 'phone-panel': 39.98 }, target)
    ).toBe(false);
    expect(PhonePanelLayout.isSame({ chat: 60 }, target)).toBe(false);
  });
});
