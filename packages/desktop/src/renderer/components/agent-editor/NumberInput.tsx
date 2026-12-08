/**
 * @file src/renderer/components/agent-editor/NumberInput.tsx
 * @description Agent 编辑器内统一的数字输入框样式
 */

import React from 'react';
import { Input } from '../ui/Input';

interface NumberInputProps {
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  /** 失焦回调，设置页即时持久化范式借它提交草稿 */
  onBlur?: () => void;
}

/** 受控数字输入框，统一样式与回调签名 */
export const NumberInput: React.FC<NumberInputProps> = ({
  value,
  onChange,
  min,
  max,
  onBlur,
}) => (
  <Input
    type="number"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    min={min}
    max={max}
    onBlur={onBlur}
    className="w-24 text-body tabular-nums"
  />
);
