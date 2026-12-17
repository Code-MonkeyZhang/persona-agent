/**
 * @fileoverview 手机预览屏与聊天并排或盖住的布局规则
 * 两者住在舞台这一层 Group 里，舞台是会话栏以右的区域
 * 并排时聊天至少占栏区的一定比例，分隔条停在聊天下限处，指针再拉过下限的一半就当场盖住
 * 这个阈值不是另设的数值，来自 react-resizable-panels 对 collapsible 面板的中点规则，聊天面板的 minSize 就是这里的下限
 * 本类只做计算，不碰 React 与 DOM
 */

/** 并排时聊天至少占栏区的百分比。栏区是会话栏、聊天与手机预览屏合计的宽度 */
export const CHAT_MIN_ROW_PERCENT = 40;

/**
 * 并排时手机预览屏最多占栏区的百分比
 * 面板自身不设上限，由聊天下限守着，聊天折叠时多出的宽度才有面板接住
 */
export const PHONE_PANEL_MAX_ROW_PERCENT = 50;

/**
 * 手机预览屏最小宽度，单位像素。
 * 网格列宽等于面板宽度减 85 除以四，图标固定 56px：
 * - 340px 时列宽 64px，相邻图标边距约 16px，五字内名字完整放下
 * - 309px 为图标叠住线，340px 留有 31px 余量
 * - 下限值同时是收起触发线，拖到下限继续拖越线即收起
 */
export const PHONE_PANEL_MIN_PX = 340;

/** 像素级余量。聊天面板窄于它就算已经折叠，与下限相差不超过它就算停在下限，用来吸收百分比换算的误差 */
const PX_TOLERANCE = 1;

/** 舞台 Group 的布局，键是面板 id，值是占舞台宽度的百分比 */
export type StageLayout = { chat: number; 'phone-panel': number };

export class PhonePanelLayout {
  constructor(
    /** 舞台宽度，像素 */
    readonly stageWidth: number,
    /** 会话栏占栏区的百分比，收起时为 0 */
    readonly sessionPercent: number
  ) {}

  /**
   * 聊天并排时的最小宽度占舞台的百分比，作为聊天面板的 minSize 下发
   * 取聊天下限与手机预览屏上限两者中更紧的一个，手机预览屏因此占不到上限以外的地方，除非聊天整个折叠
   * 只跟会话栏占比有关，不需要量舞台宽度，所以是静态方法
   */
  static chatFloorPercent(sessionPercent: number): number {
    const rowPercent = Math.max(
      CHAT_MIN_ROW_PERCENT,
      100 - sessionPercent - PHONE_PANEL_MAX_ROW_PERCENT
    );
    return (rowPercent * 100) / (100 - sessionPercent);
  }

  /** 聊天并排时的最小宽度，像素 */
  get chatFloorPx(): number {
    return (
      (PhonePanelLayout.chatFloorPercent(this.sessionPercent) / 100) *
      this.stageWidth
    );
  }

  /** 并排时手机预览屏允许的像素范围。舞台不够宽时手机预览屏的最小宽度优先，聊天下限让位 */
  phonePxRange(): { min: number; max: number } {
    return {
      min: PHONE_PANEL_MIN_PX,
      max: Math.max(PHONE_PANEL_MIN_PX, this.stageWidth - this.chatFloorPx),
    };
  }

  /** 盖住态的布局，聊天折叠成零，手机预览屏占满舞台 */
  covered(): StageLayout {
    return { chat: 0, 'phone-panel': 100 };
  }

  /** 收起态的布局，手机预览屏折叠成零，聊天占满舞台 */
  phoneCollapsed(): StageLayout {
    return { chat: 100, 'phone-panel': 0 };
  }

  /** 并排态的布局，手机预览屏取记住的百分比并夹进允许范围，多出的宽度全给聊天 */
  sideBySide(rememberedPercent: number): StageLayout {
    const { min, max } = this.phonePxRange();
    const px = Math.min(
      Math.max((rememberedPercent / 100) * this.stageWidth, min),
      max
    );
    const phone = Math.min(100, (px / this.stageWidth) * 100);
    return { chat: 100 - phone, 'phone-panel': phone };
  }

  /** 一份布局里聊天面板的像素宽度 */
  chatPx(layout: { chat: number }): number {
    return (layout.chat / 100) * this.stageWidth;
  }

  /** 聊天面板是否已经停在下限，分隔条从这里开始不再跟手 */
  isAtFloor(layout: { chat: number }): boolean {
    return this.chatPx(layout) <= this.chatFloorPx + PX_TOLERANCE;
  }

  /** 聊天面板折叠成零就是盖住，盖住的真假只看布局 */
  isCovered(layout: { chat: number }): boolean {
    return this.chatPx(layout) < PX_TOLERANCE;
  }

  /** 库给出的布局是否已经是目标布局，缺了任一面板的值都算不同 */
  static isSame(
    current: { [id: string]: number },
    target: StageLayout
  ): boolean {
    const chat = current.chat;
    const phone = current['phone-panel'];
    if (chat === undefined || phone === undefined) return false;
    return (
      Math.abs(chat - target.chat) < 0.01 &&
      Math.abs(phone - target['phone-panel']) < 0.01
    );
  }
}
