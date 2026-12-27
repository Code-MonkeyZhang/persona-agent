/**
 * @fileoverview radix dialog 的项目内包装，提供居中弹层、遮罩与进出场动画的通用样式
 * 只导出消费方用到的符号
 */

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { useBrowserOcclusion } from '../../stores/browserStore';

const Dialog = DialogPrimitive.Root;

/**
 * 对话框开着的时候报一次遮盖，退场结束内容卸载时解除。
 * 它必须画在 Radix 的 Content 里面。外层的 DialogContent 随使用它的界面常驻在树上，开关只决定 Radix 的内容挂不挂，
 * 遮盖跟着外层走的话，界面上每个常驻的对话框都永久算一个遮盖来源，浏览器页就永远显示不出来。
 */
function DialogOcclusion() {
  useBrowserOcclusion();
  return null;
}

interface DialogContentProps extends React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  /** 不传时是原来的深色半透明 */
  overlayClassName?: string;
  /** 小窗的叉要和标签同一行，任务表单的底栏已经有取消，这类场景藏掉自带的叉 */
  hideClose?: boolean;
  /** 不传时挂 body。挂进带 transform 的节点时 fixed 定位以它为准并跟着缩放 */
  portalContainer?: HTMLElement | null;
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      className,
      children,
      overlayClassName,
      hideClose,
      portalContainer,
      ...props
    },
    ref
  ) => {
    return (
      <DialogPrimitive.Portal container={portalContainer}>
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            overlayClassName
          )}
        />
        <DialogPrimitive.Content
          ref={ref}
          className={cn(
            'fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border border-border bg-background p-6 shadow-pop duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-xl',
            className
          )}
          {...props}
        >
          <DialogOcclusion />
          {children}
          {!hideClose && (
            <DialogPrimitive.Close className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground">
              <X className="h-4 w-4" />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    );
  }
);
DialogContent.displayName = 'DialogContent';

const DialogTitle = DialogPrimitive.Title;
const DialogClose = DialogPrimitive.Close;

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex flex-col space-y-1.5 text-center sm:text-left',
      className
    )}
    {...props}
  />
);
DialogHeader.displayName = 'DialogHeader';

const DialogDescription = DialogPrimitive.Description;

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex flex-col-reverse gap-2 sm:flex-row sm:justify-end',
      className
    )}
    {...props}
  />
);
DialogFooter.displayName = 'DialogFooter';

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
