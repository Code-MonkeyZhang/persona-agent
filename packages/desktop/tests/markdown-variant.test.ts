// @vitest-environment jsdom
/**
 * @fileoverview Markdown 代码块两种变体的测试。
 * mini 变体是紧凑代码块，不折叠，没有语言名那一栏，有复制钮。默认变体照主窗口原来的样子。
 */
import { createElement } from 'react';
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { Markdown } from '../src/renderer/components/common/Markdown';

const LINES = Array.from({ length: 12 }, (_, i) => `const line${i} = ${i};`);
const LONG_CODE = ['```ts', ...LINES, '```'].join('\n');
const SHORT_CODE = ['```ts', 'const a = 1;', '```'].join('\n');

/** 渲染完等正文落地再交回容器 */
async function renderMarkdown(
  content: string,
  variant?: 'default' | 'mini'
): Promise<HTMLElement> {
  const { container } = render(createElement(Markdown, { content, variant }));
  await waitFor(() =>
    expect(container.querySelector('.msg-content')).toBeTruthy()
  );
  return container;
}

describe('Markdown 的代码块变体', () => {
  it('mini 变体渲染紧凑代码块，没有头部那一栏，没有折叠', async () => {
    const container = await renderMarkdown(LONG_CODE, 'mini');
    expect(container.querySelector('.code-block-plain')).toBeTruthy();
    expect(container.querySelector('.code-block-header')).toBeNull();
    expect(container.querySelector('.code-block-expand-overlay')).toBeNull();
    expect(container.querySelector('.code-block-plain pre')).toBeTruthy();
  });

  it('默认变体有头部和语言名，12 行的代码折叠', async () => {
    const container = await renderMarkdown(LONG_CODE);
    expect(container.querySelector('.code-block-header')).toBeTruthy();
    expect(container.querySelector('.code-block-lang-name')?.textContent).toBe(
      'TypeScript'
    );
    await waitFor(() =>
      expect(container.querySelector('.code-block-collapsed')).toBeTruthy()
    );
  });

  it('mini 变体的代码块里有复制钮', async () => {
    const container = await renderMarkdown(SHORT_CODE, 'mini');
    expect(
      container.querySelector('.code-block-plain .code-block-copy')
    ).toBeTruthy();
  });

  it('行内代码两种变体都是 inline-code', async () => {
    const inline = '文字 `code` 文字';
    const mini = await renderMarkdown(inline, 'mini');
    expect(mini.querySelector('.inline-code')).toBeTruthy();
    const normal = await renderMarkdown(inline);
    expect(normal.querySelector('.inline-code')).toBeTruthy();
  });
});
