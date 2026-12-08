/**
 * @file src/renderer/hooks/useValidatedSelection.ts
 * @description 选中项失效自动修正的通用 hook
 * 列表详情类页面共用，卸载选中项、切换数据源、首次进入都由同一处修正覆盖
 */

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { logger } from '../lib/logger';

/**
 * 持有选中值并在失效时自动回退。
 * 失效的值只清不写，回退值每次渲染按当前数据推导，不进状态。
 * 回退值是对象时每次推导都是新引用，写进状态会让下一次校验再写一次，数据为空时就无限重渲染。
 * @param isValid - 判定当前值是否仍有效
 * @param fallback - 失效时给出回退值
 * @returns 与 useState 同形的选中值与 setter
 */
export function useValidatedSelection<T>(
  isValid: (value: T) => boolean,
  fallback: () => T | null
): [T | null, Dispatch<SetStateAction<T | null>>] {
  const [selected, setSelected] = useState<T | null>(null);

  useEffect(() => {
    setSelected((prev) => {
      if (prev === null || isValid(prev)) return prev;
      logger.info(
        '[useValidatedSelection] selection invalidated, falling back'
      );
      return null;
    });
  });

  return [
    selected !== null && isValid(selected) ? selected : fallback(),
    setSelected,
  ];
}
