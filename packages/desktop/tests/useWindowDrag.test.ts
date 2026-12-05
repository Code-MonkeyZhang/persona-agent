// @vitest-environment jsdom
/**
 * @fileoverview 拖窗与点击分流的测试：阈值两侧、非左键、同帧合并、松开时补发、按钮和链接上按下不管、没传点击处理。
 * window.api 用记录调用的假对象，requestAnimationFrame 用手动的帧队列代替。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

/** jsdom 没有 PointerEvent，带坐标字段的最小实现够这个 hook 用 */
class FakePointerEvent extends Event {
  clientX: number;
  clientY: number;
  screenX: number;
  screenY: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.screenX = init.screenX ?? 0;
    this.screenY = init.screenY ?? 0;
  }
}
import { useWindowDrag } from '../src/renderer/hooks/useWindowDrag';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const controls = { dragStart: vi.fn(), dragMove: vi.fn(), dragEnd: vi.fn() };
let nextFrameId = 1;
let frames = new Map<number, FrameRequestCallback>();

beforeEach(() => {
  vi.clearAllMocks();
  nextFrameId = 1;
  frames = new Map();
  window.api = {
    windowControls: controls,
    log: vi.fn(),
  } as unknown as Window['api'];
  vi.stubGlobal('PointerEvent', FakePointerEvent);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextFrameId++;
    frames.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 把排着的那一帧跑完 */
function flushFrames(): void {
  const callbacks = [...frames.values()];
  frames.clear();
  for (const cb of callbacks) cb(0);
}

/** 在 window 上发一个指针事件，屏幕坐标比客户端坐标整体偏 100 */
function emit(type: string, x: number, y: number): void {
  window.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      screenX: x + 100,
      screenY: y + 100,
      bubbles: true,
    })
  );
}

/** 在 element 上按下，hook 的处理器直接调 */
function press(
  onPointerDown: (e: React.PointerEvent) => void,
  button = 0
): void {
  onPointerDown({
    button,
    clientX: 0,
    clientY: 0,
    preventDefault: vi.fn(),
  } as unknown as React.PointerEvent);
}

function mount(): {
  onPointerDown: (e: React.PointerEvent) => void;
  onClick: ReturnType<typeof vi.fn>;
} {
  const onClick = vi.fn();
  const { result } = renderHook(() => useWindowDrag({ threshold: 5, onClick }));
  return { onPointerDown: result.current, onClick };
}

describe('useWindowDrag', () => {
  it('按下后挪动不到阈值就松开算点击，不拖', () => {
    const { onPointerDown, onClick } = mount();
    press(onPointerDown);
    emit('pointermove', 3, 0);
    emit('pointerup', 3, 0);
    expect(controls.dragStart).not.toHaveBeenCalled();
    expect(controls.dragEnd).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('越过阈值以后开始拖，每次移动发一次，松开结束，不算点击', () => {
    const { onPointerDown, onClick } = mount();
    press(onPointerDown);
    emit('pointermove', 6, 0);
    flushFrames();
    emit('pointermove', 12, 0);
    flushFrames();
    emit('pointerup', 12, 0);
    expect(controls.dragStart).toHaveBeenCalledTimes(1);
    expect(controls.dragStart).toHaveBeenCalledWith(106, 100);
    expect(controls.dragMove).toHaveBeenCalledTimes(2);
    expect(controls.dragMove).toHaveBeenNthCalledWith(1, 106, 100);
    expect(controls.dragMove).toHaveBeenNthCalledWith(2, 112, 100);
    expect(controls.dragEnd).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('按下时不是左键什么都不发生', () => {
    const { onPointerDown, onClick } = mount();
    press(onPointerDown, 2);
    emit('pointermove', 20, 0);
    emit('pointerup', 20, 0);
    expect(controls.dragStart).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it.each(['button', 'a'])('按在 %s 里面的元素上，不拖也不算点击', (tag) => {
    const { onPointerDown, onClick } = mount();
    const outer = document.createElement(tag);
    const inner = document.createElement('span');
    outer.append(inner);
    const preventDefault = vi.fn();
    // 按在按钮里的图标上也算按在按钮上
    onPointerDown({
      button: 0,
      clientX: 0,
      clientY: 0,
      target: inner,
      preventDefault,
    } as unknown as React.PointerEvent);
    emit('pointermove', 20, 0);
    emit('pointerup', 20, 0);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(controls.dragStart).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('同一帧内移动多次只发最后一次', () => {
    const { onPointerDown } = mount();
    press(onPointerDown);
    emit('pointermove', 6, 0);
    emit('pointermove', 10, 0);
    emit('pointermove', 20, 0);
    expect(controls.dragMove).not.toHaveBeenCalled();
    flushFrames();
    expect(controls.dragMove).toHaveBeenCalledTimes(1);
    expect(controls.dragMove).toHaveBeenCalledWith(120, 100);
    emit('pointerup', 20, 0);
  });

  it('松开时还排着的那一帧先补发，窗口停在松手的地方', () => {
    const { onPointerDown } = mount();
    press(onPointerDown);
    emit('pointermove', 6, 0);
    emit('pointerup', 6, 0);
    expect(controls.dragMove).toHaveBeenCalledTimes(1);
    expect(controls.dragMove).toHaveBeenCalledWith(106, 100);
    expect(controls.dragEnd).toHaveBeenCalledTimes(1);
  });

  it('松开以后监听拆干净，再移动不再发消息', () => {
    const { onPointerDown } = mount();
    press(onPointerDown);
    emit('pointermove', 6, 0);
    flushFrames();
    emit('pointerup', 6, 0);
    emit('pointermove', 30, 0);
    flushFrames();
    expect(controls.dragMove).toHaveBeenCalledTimes(1);
  });

  it('没传 onClick 时按下没挪就松开什么都不发生', () => {
    const { result } = renderHook(() => useWindowDrag({ threshold: 5 }));
    press(result.current);
    emit('pointermove', 3, 0);
    emit('pointerup', 3, 0);
    expect(controls.dragStart).not.toHaveBeenCalled();
    expect(controls.dragEnd).not.toHaveBeenCalled();
  });
});
