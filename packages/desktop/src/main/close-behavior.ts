/**
 * @file main/close-behavior.ts
 * @description 关闭驻留的纯决策函数，不依赖 Electron，供主进程 close 处理与单测共用
 */

export interface CloseBehaviorInput {
  platform: NodeJS.Platform;
  quitting: boolean;
  closeToTrayEnabled: boolean;
  isFullScreen: boolean;
}

/**
 * 判定一次窗口关闭是否应转为隐藏驻留
 * - 退出流程中放行真关闭，防止 quit 被拦截成隐藏导致进程挂住
 * - 开关关闭或非 mac 与 win 平台时维持原有关闭语义
 * - mac 全屏时不拦截，避免恢复时全屏状态错乱
 */
export function shouldHideOnClose(input: CloseBehaviorInput): boolean {
  if (input.quitting || !input.closeToTrayEnabled) return false;
  if (input.platform === 'darwin') return !input.isFullScreen;
  return input.platform === 'win32';
}

/**
 * 判定本次拦截的关闭是否需要弹一次性询问
 * - 只在决定走隐藏路径时询问，mac 全屏、linux 与退出流程不询问
 * - 用户选过一次（无论选哪个）后不再询问，改口走设置页开关
 */
export function shouldPromptOnClose(
  hideDecision: boolean,
  askedBefore: boolean
): boolean {
  return hideDecision && !askedBefore;
}

/** 询问弹窗的按钮下标，cancelId 指向 LATER，Esc 或关窗按钮不记录选择 */
export const CLOSE_PROMPT_BUTTON = {
  HIDE: 0,
  QUIT: 1,
  LATER: 2,
} as const;

export interface CloseChoiceEffects {
  setCloseToTray(enabled: boolean): void;
  markAsked(): void;
  hide(): void;
  quit(): void;
}

/**
 * 把询问弹窗的选择落到副作用上
 * - 隐藏或退出都写回 closeToTray 并记为已询问
 * - 稍后决定不写任何状态，下次关闭仍会再问
 */
export function applyCloseChoice(
  response: number,
  effects: CloseChoiceEffects
): void {
  if (response === CLOSE_PROMPT_BUTTON.LATER) return;
  const hide = response === CLOSE_PROMPT_BUTTON.HIDE;
  effects.setCloseToTray(hide);
  effects.markAsked();
  if (hide) effects.hide();
  else effects.quit();
}
