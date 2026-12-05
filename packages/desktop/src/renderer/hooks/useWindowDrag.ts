/**
 * @file hooks/useWindowDrag.ts
 * @description 按住拖窗的 hook，按下没挪就松开算点击
 * - 按下只认左键，记下起点的客户端坐标，在 window 上挂移动和松开的监听
 * - 按下落在按钮或者链接上不管，它们只做自己的事，不拖窗也不算点击
 * - 移动离起点不到阈值什么都不做。到了阈值才算拖，调一次 dragStart，这次和之后每次移动都调 dragMove，同一帧里的多次移动用 requestAnimationFrame 合并成一次
 * - 松开拆掉监听，拖过就 dragEnd，没拖过就调 onClick，没传就不调
 * 不用 -webkit-app-region: drag。Chromium 的拖动区域吞掉鼠标事件，按下和松开分不开，设计要的是按下没挪就松开才算点击，只能由渲染层自己判阈值，过了再交给主进程挪窗口
 */

import { useCallback, useRef } from 'react';
import { logger } from '../lib/logger';

interface UseWindowDragOptions {
  /** 按下后挪动超过这个数才算拖 */
  threshold: number;
  /** 按下没挪就松开时调用，只拖窗不接点击的地方不传 */
  onClick?: () => void;
}

interface DragState {
  /** 按下时的客户端坐标 */
  startX: number;
  startY: number;
  /** 越过阈值以后为真 */
  dragging: boolean;
  /** 这一帧里最后一次的光标位置，帧末统一发给主进程 */
  pending: { screenX: number; screenY: number } | null;
  /** 排着的那一帧 */
  frame: number | null;
}

/** 返回一个挂在 pointerdown 上的处理器 */
export function useWindowDrag({
  threshold,
  onClick,
}: UseWindowDragOptions): (e: React.PointerEvent) => void {
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  const dragRef = useRef<DragState | null>(null);

  return useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      // 按在按钮或者链接上不管，点它们只做它们自己的事
      const target = e.target;
      if (target instanceof Element && target.closest('button, a')) return;
      // 按下就拦掉默认行为，防止选中立绘旁边的文字或者把图片拖出去
      e.preventDefault();
      const drag: DragState = {
        startX: e.clientX,
        startY: e.clientY,
        dragging: false,
        pending: null,
        frame: null,
      };
      dragRef.current = drag;

      const onMove = (ev: PointerEvent): void => {
        if (!drag.dragging) {
          if (
            Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) <
            threshold
          ) {
            return;
          }
          drag.dragging = true;
          logger.info('WindowDrag', 'drag start');
          window.api?.windowControls.dragStart(ev.screenX, ev.screenY);
        }
        drag.pending = { screenX: ev.screenX, screenY: ev.screenY };
        if (drag.frame !== null) return;
        drag.frame = requestAnimationFrame(() => {
          drag.frame = null;
          if (drag.pending) {
            window.api?.windowControls.dragMove(
              drag.pending.screenX,
              drag.pending.screenY
            );
            drag.pending = null;
          }
        });
      };

      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        dragRef.current = null;
        if (drag.frame !== null) cancelAnimationFrame(drag.frame);
        // 排在帧里还没发出去的最后一次移动先补发，窗口停在松手的地方
        if (drag.pending) {
          window.api?.windowControls.dragMove(
            drag.pending.screenX,
            drag.pending.screenY
          );
        }
        if (drag.dragging) {
          window.api?.windowControls.dragEnd();
          logger.info('WindowDrag', 'drag end');
        } else {
          logger.info('WindowDrag', 'click');
          onClickRef.current?.();
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [threshold]
  );
}
