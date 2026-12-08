/**
 * @file src/renderer/components/ui/Button.tsx
 * @description 通用按钮组件，基于 class-variance-authority 实现多变体样式
 */

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { Loader2 } from 'lucide-react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

/** 按钮样式变体配置，定义 variant 和 size 两维度的 className 组合 */
const buttonVariants = cva(
  'inline-flex items-center justify-center whitespace-nowrap rounded-md text-content font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90',
        outline:
          'border border-input bg-background hover:bg-accent hover:text-accent-foreground',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-md px-3 text-body',
        lg: 'h-10 rounded-md px-8',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** 行首图标节点，加载时这个位置换成转圈 */
  icon?: React.ReactNode;
  /** 加载中，行首换成转圈并禁用按钮 */
  loading?: boolean;
}

/** 转圈随尺寸档取大小，紧凑档配 14 像素，其余配 16 像素 */
const SPINNER_SIZE = {
  default: 'h-4 w-4',
  sm: 'h-3.5 w-3.5',
  lg: 'h-4 w-4',
  icon: 'h-4 w-4',
};

/**
 * 通用按钮组件
 * 高度四档，调用点按场景选档，不在调用点另写高度
 * - ActionButton 28 像素，设置行与列表行里的行内操作
 * - sm 32 像素，与输入框同高，挨着输入框的按钮与卡片里的紧凑动作用它，字号 text-body
 * - default 36 像素，卡片与弹窗底部的独立动作
 * - lg 40 像素，页面级的主动作
 * - icon 32 乘 32，只放图标
 * 圆角不按档位定，基础件给 rounded-md，调用点按所在容器改
 * @param className - 自定义类名
 * @param variant - 按钮样式变体
 * @param size - 按钮尺寸档
 * @param icon - 行首图标节点，与文字的间距由按钮给
 * @param loading - 加载中，行首换成转圈并禁用按钮，按钮宽度不锁
 * @param asChild - 是否将样式透传给子元素而非渲染 button 标签，透传时行首图标位与加载态不生效
 */
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      icon,
      loading = false,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(
          buttonVariants({ variant, size }),
          !asChild && (icon !== undefined || loading) && 'gap-1.5',
          className
        )}
        ref={ref}
        disabled={disabled || loading}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading ? (
              <Loader2
                className={cn('animate-spin', SPINNER_SIZE[size ?? 'default'])}
              />
            ) : (
              icon
            )}
            {children}
          </>
        )}
      </Comp>
    );
  }
);
Button.displayName = 'Button';

export { Button };
export type { ButtonProps };
