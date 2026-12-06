/**
 * @file src/renderer/components/ui/calendar.tsx
 * @description 日期选择日历，单选一天。
 * 月份切换、日期格与键盘操作由 react-day-picker 提供，这里只定四条规矩：星期从周日排起并且只写一个字，
 * 今天之前的日期不选，打开时停在选中日所在的月份并露出上下月的几天，月份标题与星期按界面语言用 Intl 现算。
 */

import { DayPicker } from 'react-day-picker';
import i18n from '../../i18n';

interface CalendarProps {
  /** 选中的那一天 */
  value: Date;
  onChange: (date: Date) => void;
  className?: string;
}

export function Calendar({ value, onChange, className }: CalendarProps) {
  const locale = i18n.language;
  const caption = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
  });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  return (
    <DayPicker
      mode="single"
      selected={value}
      onSelect={(date) => {
        if (date) onChange(date);
      }}
      disabled={{ before: today }}
      startMonth={today}
      defaultMonth={value}
      showOutsideDays
      weekStartsOn={0}
      navLayout="around"
      formatters={{
        formatCaption: (month) => caption.format(month),
        formatWeekdayName: (day) => weekday.format(day),
      }}
      className={className}
    />
  );
}
