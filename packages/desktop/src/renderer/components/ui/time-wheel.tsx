/**
 * @file src/renderer/components/ui/time-wheel.tsx
 * @description 时间滚轮，从左到右是小时、分钟两列，二十四小时制。
 * 滚动吸附、点选项选中与鼠标滚轮都由 react-mobile-picker 提供，选中带与上下渐隐也是它自带的。
 * 库的拖动只认触摸事件，桌面端的鼠标拖动在这里换算成整格的滚轮事件交给它。
 * 这里只负责一件事：把两列的选中项拼成 HH:mm。
 */

import type { MouseEvent as ReactMouseEvent } from 'react';
import Picker from 'react-mobile-picker';
import { cn } from '../../lib/utils';

/** 每个选项的高度。滚轮总高是它的五倍，选中行居中，上下各露出两行 */
const ITEM_HEIGHT = 36;
/** 两列的选项都是两位数，小时从 00 到 23，分钟从 00 到 59，一格一分钟 */
const HOURS = Array.from({ length: 24 }, (_, hour) =>
  String(hour).padStart(2, '0')
);
const MINUTES = Array.from({ length: 60 }, (_, minute) =>
  String(minute).padStart(2, '0')
);

interface TimeWheelProps {
  /** HH:mm */
  value: string;
  onChange: (time: string) => void;
  className?: string;
}

export function TimeWheel({ value, onChange, className }: TimeWheelProps) {
  const [hour, minute] = value.split(':');
  const columns = [
    { name: 'hour', options: HOURS },
    { name: 'minute', options: MINUTES },
  ];

  /** 任何一列变了都拼回 HH:mm */
  const handleChange = (next: Record<string, string | number>) =>
    onChange(`${next.hour}:${next.minute}`);

  /**
   * 鼠标在某一列上按下后跟着移动，每攒够一格的高度就给这一列发一个滚轮事件，松手后由库自己吸附。
   * 往下拖与手指往下拨一样，内容跟着鼠标走，前一项进入选中带。
   */
  const dragColumn = (e: ReactMouseEvent<HTMLDivElement>) => {
    // 按下时拦掉默认行为，拖动才不会顺手选中文字
    e.preventDefault();
    const column = e.currentTarget;
    let lastY = e.clientY;
    let travel = 0;
    const onMove = (ev: MouseEvent) => {
      travel += ev.clientY - lastY;
      lastY = ev.clientY;
      while (Math.abs(travel) >= ITEM_HEIGHT) {
        const step = Math.sign(travel) * ITEM_HEIGHT;
        travel -= step;
        column.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: step,
            bubbles: true,
            cancelable: true,
          })
        );
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <Picker
      value={{ hour, minute }}
      onChange={handleChange}
      height={ITEM_HEIGHT * 5}
      itemHeight={ITEM_HEIGHT}
      wheelMode="natural"
      className={cn(
        'relative before:absolute before:left-0 before:right-0 before:top-1/2 before:-z-10 before:h-9 before:-translate-y-1/2 before:rounded-lg before:bg-muted before:content-[""]',
        className
      )}
    >
      {columns.map(({ name, options }) => (
        <Picker.Column
          key={name}
          name={name}
          onMouseDown={dragColumn}
          className="cursor-grab active:cursor-grabbing"
        >
          {options.map((option) => (
            <Picker.Item key={option} value={option}>
              {({ selected }) => (
                <span
                  className={cn(
                    'text-title-section tabular-nums transition-colors',
                    selected
                      ? 'font-semibold text-foreground'
                      : 'text-muted-foreground'
                  )}
                >
                  {option}
                </span>
              )}
            </Picker.Item>
          ))}
        </Picker.Column>
      ))}
    </Picker>
  );
}
