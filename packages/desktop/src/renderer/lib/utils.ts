/** @fileoverview 通用工具函数，提供 className 合并与文件读取能力 */

import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * 自定义合并器，把语义字号档位注册进 font-size 分组。
 * tailwind-merge 默认只认识 T 恤尺码命名的字号，陌生的 text- 前缀词会被误判为文字颜色并在合并时删除。
 * 这份名单必须与 tailwind.config.js 的 fontSize 定义同步增删。
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        {
          text: [
            'micro',
            'caption',
            'body',
            'body-strong',
            'content',
            'title-section',
            'title-page',
            'title-display',
          ],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function getErrorMessage(err: unknown, fallback?: string): string {
  if (err instanceof Error) return err.message;
  return fallback ?? String(err);
}

/** 占用显示与压缩对比共用 */
export function formatK(tokens: number): string {
  return `${(tokens / 1000).toFixed(1)}k`;
}

export function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => resolve(ev.target?.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
