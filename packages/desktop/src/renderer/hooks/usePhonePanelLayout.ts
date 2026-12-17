/**
 * @fileoverview 聊天与手机预览屏之间的布局接线
 * 两者住在舞台这一层 Group 里，舞台是会话栏以右的区域
 * 本 hook 只管时机。状态变了就把目标布局下发给库，用户拖完或按完键再把库里的结果写回状态
 * 规则本身在 PhonePanelLayout，这里不做计算
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { useGroupRef } from '../components/common/resizable';
import { useViewStore } from '../stores/viewStore';
import { PhonePanelLayout } from '../lib/phonePanelLayout';
import { logger } from '../lib/logger';

/** 盖住与让位时面板宽度的过渡时长，毫秒。样式表里的舞台过渡规则通过变量读它 */
export const STAGE_TRANSITION_MS = 200;

export function usePhonePanelLayout() {
  const stageGroupRef = useGroupRef();
  const stageElementRef = useRef<HTMLDivElement>(null);
  const rowElementRef = useRef<HTMLDivElement>(null);
  const phonePanelCollapsed = useViewStore((s) => s.phonePanelCollapsed);
  const phonePanelCover = useViewStore((s) => s.phonePanelCover);
  const coverTransition = useViewStore((s) => s.phonePanelCoverTransition);
  /** 会话栏占栏区的百分比，保留一位小数。它决定聊天下限，收起、拖动与窗口缩放都会改变它 */
  const [sessionPercent, setSessionPercent] = useState(0);

  /**
   * 按元素当前宽度取一份规则
   * 会话栏按像素保持宽度，窗口缩放与拖动会话栏都会改变它占栏区的比例，所以每次用到时现量，不缓存
   */
  const stageLayoutRules = useCallback(() => {
    const stageWidth = stageElementRef.current?.clientWidth ?? 0;
    const rowWidth = rowElementRef.current?.clientWidth ?? 0;
    const session = rowWidth > 0 ? (1 - stageWidth / rowWidth) * 100 : 0;
    return new PhonePanelLayout(stageWidth, session);
  }, []);

  /**
   * 舞台或栏区的宽度变了就重算会话栏占比，聊天下限随之更新
   * 拖舞台内分隔条时两者都不变，聊天面板的约束不会在拖拽中途变化
   */
  useLayoutEffect(() => {
    const stage = stageElementRef.current;
    const row = rowElementRef.current;
    if (!stage || !row) return;
    const update = () => {
      const next = Math.round(stageLayoutRules().sessionPercent * 10) / 10;
      setSessionPercent(next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    observer.observe(row);
    return () => observer.disconnect();
  }, [stageLayoutRules]);

  /**
   * 把一份舞台布局写回状态，盖住与收起在这里定稿
   * 手机预览屏折叠成零是收起，聊天折叠成零是盖住，否则把手机预览屏占舞台的百分比记下来
   * 指针松手与键盘折叠都会让库带着 isUserInteraction 回调到 handleStageLayoutChanged
   * 已收起面板的百分比值恒为零，收起分支靠当前态挡掉重复写入与日志
   */
  const settleStageLayout = useCallback(
    (layout: { [key: string]: number }) => {
      const view = useViewStore.getState();
      const chat = layout.chat;
      const phone = layout['phone-panel'];
      if (chat === undefined || phone === undefined) return;
      if (phone <= 0.5) {
        if (!view.phonePanelCollapsed) {
          logger.info('[App] phone panel collapsed by drag');
          view.setPhonePanelCollapsed(true);
        }
        return;
      }
      const rules = stageLayoutRules();
      if (!rules.stageWidth) return;
      if (rules.isCovered({ chat })) {
        if (!view.phonePanelCover) {
          logger.info(
            '[App] chat collapsed, phone panel covers the main content'
          );
          view.setPhonePanelCover(true);
        }
        return;
      }
      const percent = Math.round(phone);
      if (percent !== view.phonePanelSize) {
        view.setPhonePanelSize(percent);
        logger.info(`[App] phone panel size saved: ${percent}%`);
      }
    },
    [stageLayoutRules]
  );

  /** 舞台 Group 的布局回调。只有用户操作的结果才写回状态，挂载与重新注册产生的布局变化不算 */
  const handleStageLayoutChanged = useCallback(
    (
      layout: { [key: string]: number },
      meta: { isUserInteraction: boolean }
    ) => {
      if (meta.isUserInteraction) settleStageLayout(layout);
    },
    [settleStageLayout]
  );

  /**
   * 在舞台分隔条上按下后跟着指针，松开、取消或窗口失焦时把库里的布局定稿
   * 正常松手时库会带着 isUserInteraction 回调到 handleStageLayoutChanged，这里兜住失焦这类它来不及回调的情况
   * 定稿只认布局本身，重复调用不会写出不同的结果
   */
  const onSeparatorPointerDown = useCallback(() => {
    const settle = () => {
      window.removeEventListener('pointerup', settle);
      window.removeEventListener('pointercancel', settle);
      window.removeEventListener('blur', settle);
      settleStageLayout(stageGroupRef.current?.getLayout() ?? {});
    };
    window.addEventListener('pointerup', settle);
    window.addEventListener('pointercancel', settle);
    window.addEventListener('blur', settle);
  }, [settleStageLayout, stageGroupRef]);

  /**
   * 手机预览屏的形态变了，就把目标布局下发给舞台 Group
   * 展开时按记住的百分比并排出现，盖住时聊天折叠、手机预览屏占满舞台，收起时聊天占满舞台
   * 收起也走这里，是因为库不让一组面板全部折叠，聊天折叠着时 collapse 会被库忽略，只能把布局整体换掉
   * 记住的宽度不进依赖。拖拽中它每一步都在变，进了依赖就会和库抢布局
   * 过渡期间先让浏览器读到过渡属性再改布局，宽度变化才会走 transition
   */
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const stage = stageGroupRef.current;
      const stageElement = stageElementRef.current;
      if (!stage || !stageElement) return;
      const view = useViewStore.getState();
      const rules = stageLayoutRules();
      if (!rules.stageWidth) return;
      const target = view.phonePanelCollapsed
        ? rules.phoneCollapsed()
        : view.phonePanelCover
          ? rules.covered()
          : rules.sideBySide(view.phonePanelSize);
      if (PhonePanelLayout.isSame(stage.getLayout(), target)) return;
      if (view.phonePanelCoverTransition) {
        // 强制一次样式计算，让浏览器先把过渡属性认进当前样式，之后的宽度变化才会走 transition
        stageElement.getBoundingClientRect();
      }
      stage.setLayout(target);
      logger.info(
        `[App] phone panel layout applied: collapsed=${view.phonePanelCollapsed}, covered=${view.phonePanelCover}, transition=${view.phonePanelCoverTransition}`
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [
    phonePanelCollapsed,
    phonePanelCover,
    coverTransition,
    stageGroupRef,
    stageLayoutRules,
  ]);

  /** 过渡走完就把标记摘掉，期间被反向点击则重新计时 */
  useEffect(() => {
    if (!coverTransition) return;
    const timer = window.setTimeout(
      () => useViewStore.getState().setPhonePanelCoverTransition(false),
      STAGE_TRANSITION_MS + 50
    );
    return () => window.clearTimeout(timer);
  }, [coverTransition, phonePanelCover]);

  return {
    stageGroupRef,
    stageElementRef,
    rowElementRef,
    /** 聊天面板的 minSize，占舞台的百分比。只跟会话栏占比有关，不需要量舞台 */
    chatMinSize: `${PhonePanelLayout.chatFloorPercent(sessionPercent)}`,
    /** 舞台 Group 的行内样式，把过渡时长交给样式表里的舞台过渡规则 */
    stageStyle: {
      '--stage-transition': `${STAGE_TRANSITION_MS}ms`,
    } as CSSProperties,
    coverTransitioning: coverTransition,
    handleStageLayoutChanged,
    onSeparatorPointerDown,
  };
}
