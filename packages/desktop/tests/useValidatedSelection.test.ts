// @vitest-environment jsdom
/**
 * @fileoverview 选中值失效自动回退的 hook
 * 钉住三件事：列表为空时给空值、列表出现首项时回退到首项、选中项被移除后回退。
 * 回退值是对象时不能循环重渲染，这一条曾经出过 bug，列表为空时页面会以最高频率空转。
 */
import { createElement, useState } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { useValidatedSelection } from '@/hooks/useValidatedSelection';

afterEach(cleanup);

/** 数据放在 harness 自己的 state 里，换数据才会触发重渲染 */
function mount<T>(fallback: (items: T[]) => T | null, initial: T[] = []) {
  let setItems: ((items: T[]) => void) | null = null;
  let select: ((value: T) => void) | null = null;
  let renders = 0;
  function Harness({ first }: { first: T[] }) {
    const [items, set] = useState<T[]>(first);
    const [selection, setSelection] = useValidatedSelection<T>(
      (value) => items.includes(value),
      () => fallback(items)
    );
    renders += 1;
    setItems = set;
    select = setSelection;
    return createElement('span', null, JSON.stringify(selection));
  }
  const view = render(createElement(Harness, { first: initial }));
  return {
    view,
    get renders() {
      return renders;
    },
    setItems: (next: T[]) => act(() => setItems?.(next)),
    select: (value: T) => act(() => select?.(value)),
  };
}

const firstOf = <T,>(items: T[]) => items[0] ?? null;

describe('useValidatedSelection', () => {
  it('列表为空时给空值，出现首项后回退到首项', () => {
    const harness = mount(firstOf<string>);
    expect(harness.view.container.textContent).toBe('null');

    harness.setItems(['pdf']);
    expect(harness.view.container.textContent).toBe('"pdf"');
  });

  it('选中项被移除后回退到首项', () => {
    const harness = mount(firstOf<string>, ['pdf', 'docx']);
    expect(harness.view.container.textContent).toBe('"pdf"');

    harness.select('docx');
    expect(harness.view.container.textContent).toBe('"docx"');

    harness.setItems(['pdf']);
    expect(harness.view.container.textContent).toBe('"pdf"');
  });

  it('回退值是对象且列表一直为空时不会循环重渲染', () => {
    const harness = mount<{ id: string }>(() => ({ id: 'first' }));
    expect(harness.view.container.textContent).toBe('{"id":"first"}');
    expect(harness.renders).toBeLessThan(10);
  });
});
