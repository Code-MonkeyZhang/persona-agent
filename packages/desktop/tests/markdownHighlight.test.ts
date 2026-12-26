// @vitest-environment jsdom
/**
 * @fileoverview Markdown 高亮插件共享的测试。
 * 语法注册表整个应用只建一次，多个实例多次渲染都不重新注册，上色结果照常落地。
 */
import { createElement } from 'react';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

/** 包一层计数再交回真实实现，模块加载时创建插件的那一次也算在内 */
const { highlightFactory } = vi.hoisted(() => ({ highlightFactory: vi.fn() }));

vi.mock('rehype-highlight', async (importOriginal) => {
  const actual = await importOriginal<typeof import('rehype-highlight')>();
  highlightFactory.mockImplementation(actual.default);
  return { default: highlightFactory };
});

import { Markdown } from '../src/renderer/components/common/Markdown';

describe('Markdown 的高亮插件', () => {
  it('多个实例多次渲染只创建一次高亮插件，上色照常生效', async () => {
    const created = highlightFactory.mock.calls.length;
    expect(created).toBe(1);

    const { container, rerender } = render(
      createElement(Markdown, { content: '```js\nconst a = 1;\n```' })
    );
    rerender(
      createElement(Markdown, { content: '```ts\nconst b: number = 2;\n```' })
    );
    render(createElement(Markdown, { content: '正文 `code`' }));

    await waitFor(() =>
      expect(container.querySelector('.hljs-keyword')).toBeTruthy()
    );
    expect(highlightFactory).toHaveBeenCalledTimes(created);
  });
});
