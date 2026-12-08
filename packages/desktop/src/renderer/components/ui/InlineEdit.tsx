/**
 * @file src/renderer/components/ui/InlineEdit.tsx
 * @description 行内编辑的输入框，出现时聚焦并全选，Enter 确认 Escape 取消，点击不向外的行冒泡
 * 样式由调用方给。确认之后退不退出编辑由调用方决定，异步保存失败时可以留在编辑态
 */

import { useEffect, useRef, type KeyboardEvent } from 'react';

interface InlineEditProps {
  value: string;
  onChange: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** 失焦等同确认 */
  confirmOnBlur?: boolean;
  placeholder?: string;
  /** 输入框的样式，边框与聚焦环都在这里 */
  className: string;
}

export function InlineEdit({
  value,
  onChange,
  onConfirm,
  onCancel,
  confirmOnBlur,
  placeholder,
  className,
}: InlineEditProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onConfirm();
    } else if (e.key === 'Escape') {
      onCancel();
    }
  };

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={confirmOnBlur ? onConfirm : undefined}
      onClick={(e) => e.stopPropagation()}
      className={className}
    />
  );
}
