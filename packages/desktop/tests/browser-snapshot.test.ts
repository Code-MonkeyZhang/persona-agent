/**
 * @file 快照文本截断与编号表的纯函数测试。
 * 按行截断不切断一行，省略数量正确，编号集合包含 e12 与 f1e3 两种形态，
 * 跳转后编号表被清空，编号所在行能解析出角色与名字。
 */
import { describe, expect, it } from 'vitest';
import { parseRefLine } from '@persona/shared';
import {
  RefRegistry,
  extractRefs,
  truncateSnapshot,
} from '../src/main/browser/snapshot';

/** 造一份每行长度已知的快照 */
function snapshotOf(lines: string[]): string {
  return lines.join('\n');
}

describe('truncateSnapshot', () => {
  it('不超过上限时原样返回且不截断', () => {
    const snapshot = snapshotOf([
      '- heading "A" [ref=e1]:',
      '  - link "B" [ref=e2]',
    ]);

    expect(truncateSnapshot(snapshot, 100)).toEqual({
      text: snapshot,
      truncated: false,
    });
  });

  it('按行截断不切断一行，保留的是完整的开头几行', () => {
    const lines = [
      '- heading "A" [ref=e1]:',
      '  - link "B" [ref=e2]',
      '- button "C" [ref=e3]',
      '- textbox "D" [ref=e4]',
    ];
    // 上限只容得下前两行，第三行放进去就会超
    const budget = lines[0]!.length + 1 + lines[1]!.length + 3;
    const { text, truncated } = truncateSnapshot(snapshotOf(lines), budget);

    expect(truncated).toBe(true);
    const kept = text.split('\n');
    expect(kept.slice(0, -1)).toEqual(lines.slice(0, 2));
    expect(text.length).toBeLessThanOrEqual(budget + 40);
  });

  it('末尾写明省略了多少行', () => {
    const lines = Array.from(
      { length: 12 },
      (_, i) => `- item ${i} [ref=e${i + 1}]`
    );
    const budget = lines.slice(0, 5).join('\n').length + 3;
    const { text } = truncateSnapshot(snapshotOf(lines), budget);

    expect(text.split('\n').at(-1)).toBe(
      '[已截断：省略了 7 行，正文通读请用 read]'
    );
  });

  it('一行都放不下时硬切首行，模型至少看得到开头', () => {
    const snapshot = `x${'y'.repeat(500)}`;
    const { text, truncated } = truncateSnapshot(snapshot, 20);

    expect(truncated).toBe(true);
    const [first, notice] = text.split('\n');
    expect(first).toBe(snapshot.slice(0, 20));
    expect(notice).toContain('省略了 0 行');
  });
});

describe('extractRefs', () => {
  it('编号集合包含 e12 与 f1e3 两种形态，值是编号所在的那一行', () => {
    const refs = extractRefs(
      [
        '- heading "Title" [ref=e12]:',
        '  - link "Home" [ref=e3]',
        '  - iframe [ref=f1e2]:',
        '      - button "Go" [ref=f1e3]',
        '    - paragraph: 没有编号的文字',
      ].join('\n')
    );

    expect([...refs.keys()].sort()).toEqual(['e12', 'e3', 'f1e2', 'f1e3']);
    expect(refs.get('e12')).toBe('- heading "Title" [ref=e12]:');
    expect(refs.get('f1e3')).toBe('- button "Go" [ref=f1e3]');
  });

  it('一行里出现多个编号时各自入表，没有编号的快照得到空表', () => {
    const refs = extractRefs('- link "A" [ref=e1] followed by [ref=e2]');
    expect([...refs.keys()]).toEqual(['e1', 'e2']);
    expect(extractRefs('- paragraph: plain').size).toBe(0);
  });
});

describe('RefRegistry', () => {
  it('跟着快照更新，换一份快照后旧编号在不在看新快照', () => {
    const refs = new RefRegistry();
    refs.update('- button "Search" [ref=e1]');
    refs.update('- link "Home" [ref=e2]');

    expect(refs.has('e2')).toBe(true);
    expect(refs.has('e1')).toBe(false);
    expect(refs.lineOf('e2')).toBe('- link "Home" [ref=e2]');
  });

  it('主框架跳转后编号表被清空，跳转前的编号一律算失效', () => {
    const refs = new RefRegistry();
    refs.update('- button "Search" [ref=e1]');
    refs.clear();

    expect(refs.has('e1')).toBe(false);
    expect(refs.lineOf('e1')).toBeUndefined();
  });
});

describe('parseRefLine', () => {
  it('取出行里的角色与名字，名字里的转义按 JSON 规则还原', () => {
    expect(parseRefLine('- button "搜索" [ref=e12]:')).toEqual({
      role: 'button',
      name: '搜索',
    });
    expect(parseRefLine('  - textbox "Say \\"hi\\"" [ref=e3]')).toEqual({
      role: 'textbox',
      name: 'Say "hi"',
    });
  });

  it('没有名字的元素名字为空串，认不出的行角色与名字都为空', () => {
    expect(parseRefLine('- img [ref=e5]')).toEqual({ role: 'img', name: '' });
    expect(parseRefLine('- paragraph: 只是文字')).toEqual({
      role: 'paragraph',
      name: '',
    });
    expect(parseRefLine('[已截断：省略了 3 行，正文通读请用 read]')).toEqual({
      role: '',
      name: '',
    });
  });
});
