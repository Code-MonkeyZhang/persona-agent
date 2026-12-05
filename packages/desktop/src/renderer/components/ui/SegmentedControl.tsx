/**
 * @file components/ui/SegmentedControl.tsx
 * @description 几项里选一项的分段控件，样式照通用设置里选语言的那一排
 */

import { cn } from '../../lib/utils';

export interface SegmentedControlOption<T extends string | number> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string | number> {
  value: T;
  options: readonly SegmentedControlOption<T>[];
  onChange: (value: T) => void;
  'aria-label': string;
}

/** 一排贴着的按钮，选中的那一个是主色实底，其余是白底灰字 */
export function SegmentedControl<T extends string | number>({
  value,
  options,
  onChange,
  'aria-label': ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex rounded-lg border border-border overflow-hidden"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              'px-3 py-1 text-body transition-colors',
              selected
                ? 'bg-primary text-primary-foreground'
                : 'bg-white text-muted-foreground hover:bg-muted'
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
