/**
 * @file src/renderer/components/ui/Select.tsx
 * @description 下拉选择组件，封装 Radix UI Select 实现完整的下拉选择交互
 */

import * as React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';
import { useScrollFade } from '../../hooks/useScrollFade';

const Select = SelectPrimitive.Root;

const SelectGroup = SelectPrimitive.Group;

const SelectValue = SelectPrimitive.Value;

type SelectTriggerProps = React.ComponentPropsWithoutRef<
  typeof SelectPrimitive.Trigger
> & {
  /** sm 是 32 高的紧凑档，圆角加大一号并用正文字号，设置卡片里的下拉用它 */
  size?: 'default' | 'sm';
};

/** 选择器触发按钮，显示当前选中值并带下拉箭头 */
const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  SelectTriggerProps
>(({ className, children, size = 'default', ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      'flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-content ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1',
      size === 'sm' && 'h-8 rounded-lg text-body',
      className
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="h-4 w-4 opacity-50" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

/** 下拉渐隐区高度，下拉面板比侧边栏列表紧凑，取值低于 hook 默认的 48px */
const SELECT_FADE_SIZE = 32;

/**
 * 选择器下拉视口，滚动条完全隐藏，由上下边缘渐隐提示可滚方向
 * @param position - 定位模式，跟随 SelectContent 的取值
 * @param fade - 是否保留边缘渐隐，行自带次级信息的密集清单关掉它以免遮住内容
 */
const SelectViewport: React.FC<{
  children: React.ReactNode;
  position: 'item-aligned' | 'popper';
  fade: boolean;
}> = ({ children, position, fade }) => {
  const { scrollRef, maskImage } = useScrollFade(SELECT_FADE_SIZE);
  return (
    <SelectPrimitive.Viewport
      ref={fade ? scrollRef : undefined}
      className={cn(
        'scroll-hidden p-1',
        position === 'popper' &&
          'h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]'
      )}
      style={fade ? { maskImage, WebkitMaskImage: maskImage } : undefined}
    >
      {children}
    </SelectPrimitive.Viewport>
  );
};

/**
 * 选择器下拉内容面板，选项列表的滚动方向由边缘渐隐指示
 * @param position - 定位模式，默认 popper
 * @param fade - 下拉视口是否保留边缘渐隐，默认开启，关闭后不挂滚动监听也不加遮罩
 */
const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & {
    /** 下拉视口是否保留边缘渐隐，默认开启 */
    fade?: boolean;
  }
>(
  (
    { className, children, position = 'popper', fade = true, ...props },
    ref
  ) => (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        className={cn(
          'relative z-50 max-h-96 min-w-[8rem] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          position === 'popper' &&
            'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
          className
        )}
        position={position}
        {...props}
      >
        <SelectViewport position={position} fade={fade}>
          {children}
        </SelectViewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
);
SelectContent.displayName = SelectPrimitive.Content.displayName;

/** 选择器分组标签 */
const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label
    ref={ref}
    className={cn('py-1.5 pl-3 pr-2 text-content font-semibold', className)}
    {...props}
  />
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

/**
 * 选择器选项，选中态为整行背景高亮，不使用打钩指示器
 * 文本区填满行宽且可收缩，行内才能放右缘对齐的内容，长文本也会截断而不是撑破行
 * Radix 的 ItemText 不转发 className，文本区的尺寸只能在这里经直接子 span 选择器约束
 */
const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      'relative flex w-full cursor-default select-none items-center rounded-sm py-2 pl-3 pr-3 text-content outline-none focus:bg-accent focus:text-accent-foreground data-[state=checked]:bg-secondary data-[state=checked]:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&>span]:min-w-0 [&>span]:flex-1',
      className
    )}
    {...props}
  >
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

/** 选择器分组分隔线 */
const SelectSeparator = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Separator
    ref={ref}
    className={cn('-mx-1 my-1 h-px bg-muted', className)}
    {...props}
  />
));
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectSeparator,
};
