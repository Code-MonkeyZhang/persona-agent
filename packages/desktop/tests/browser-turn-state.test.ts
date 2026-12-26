/**
 * @file 标签账本的纯逻辑测试。
 * 懒建账本，编号按打开顺序，当前标签规则，带 tabId 时作用在指定标签，账本空时先建空白标签。
 * 淘汰的三种忙碌与最久没活动，排队的先进先出与截止后的 busy，弹出标签入账。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  LedgerBook,
  OperatorQueue,
  QueueRejected,
  TAB_LIMIT,
  TabLedger,
  neighborAfter,
  pickEviction,
  targetTab,
  type EvictionCandidate,
  type TabBusy,
} from '../src/main/browser/turn-state';

type FakeTab = { title: string };

/** 最小的标签对象，只要能报出标题 */
function tab(title: string): FakeTab {
  return { title };
}

/** 远未到期的截止时刻 */
function far(): number {
  return Date.now() + 60_000;
}

/** 等一段时间，排队测试里用它让先到的请求真的占住队列 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('LedgerBook', () => {
  it('按会话懒建账本，同一个会话拿到同一本，没建过时查不到', () => {
    const book = new LedgerBook<FakeTab>();

    expect(book.get('s1')).toBeUndefined();
    const first = book.forSession('s1');
    expect(book.forSession('s1')).toBe(first);
    expect(book.forSession('s2')).not.toBe(first);
    expect(book.isEmpty).toBe(false);
  });

  it('销毁账本时把名下标签交还，之后这个会话等于没有账本', () => {
    const book = new LedgerBook<FakeTab>();
    const ledger = book.forSession('s1');
    ledger.open(tab('A'));
    ledger.open(tab('B'));

    expect(book.drop('s1').map((entry) => entry.tab.title)).toEqual(['A', 'B']);
    expect(book.get('s1')).toBeUndefined();
    expect(book.drop('s1')).toEqual([]);
    expect(book.isEmpty).toBe(true);
  });

  it('清空时每个会话的名下标签连同会话标识一起交还', () => {
    const book = new LedgerBook<FakeTab>();
    book.forSession('s1').open(tab('A'));
    book.forSession('s2').open(tab('B'));
    book.forSession('s2').open(tab('C'));

    expect(
      book.clear().map(({ sessionId, tabs }) => ({
        sessionId,
        titles: tabs.map((entry) => entry.tab.title),
      }))
    ).toEqual([
      { sessionId: 's1', titles: ['A'] },
      { sessionId: 's2', titles: ['B', 'C'] },
    ]);
    expect(book.isEmpty).toBe(true);
  });

  it('全部账本共用开标签次序，agent 的与用户的混在一起按它排', () => {
    const book = new LedgerBook<FakeTab>();
    book.forSession('s1').open(tab('a1'));
    book.userTabs.open(tab('u1'), { owner: 'user' });
    book.forSession('s2').open(tab('a2'));

    expect(book.all().map((entry) => entry.tab.title)).toEqual([
      'a1',
      'u1',
      'a2',
    ]);
    expect(book.agentEntries().map((entry) => entry.tab.title)).toEqual([
      'a1',
      'a2',
    ]);
  });

  it('按标签对象能找到条目，也能跨账本把它移出', () => {
    const book = new LedgerBook<FakeTab>();
    const page = tab('A');
    const other = tab('B');
    book.forSession('s1').open(page);
    book.userTabs.open(other, { owner: 'user' });

    expect(book.entryOf(page)?.id).toBe('t1');
    expect(book.removeTab(other)?.owner).toBe('user');
    expect(book.entryOf(other)).toBeUndefined();
    expect(book.removeTab(other)).toBeUndefined();
  });
});

describe('TabLedger', () => {
  it('编号按打开顺序递增，形如 t1 t2', () => {
    const ledger = new TabLedger<FakeTab>();

    expect([
      ledger.open(tab('A')),
      ledger.open(tab('B')),
      ledger.open(tab('C')),
    ]).toEqual(['t1', 't2', 't3']);
    expect(ledger.values().map((entry) => entry.tab.title)).toEqual([
      'A',
      'B',
      'C',
    ]);
  });

  it('最后打开的是当前标签，按编号能取到任何一个', () => {
    const ledger = new TabLedger<FakeTab>();
    const first = tab('A');
    const second = tab('B');
    ledger.open(first);
    ledger.open(second);

    expect(ledger.current).toMatchObject({ id: 't2', tab: second });
    expect(ledger.get('t1')?.tab).toBe(first);
    expect(ledger.get('t9')).toBeUndefined();
  });

  it('按标签对象移出条目，移出的是当前标签时当前标签落到最后打开的那个', () => {
    const ledger = new TabLedger<FakeTab>();
    const first = tab('A');
    const second = tab('B');
    ledger.open(first);
    ledger.open(second);

    expect(ledger.remove(second)?.id).toBe('t2');
    expect(ledger.current?.id).toBe('t1');
    expect(ledger.remove(first)?.id).toBe('t1');
    expect(ledger.current).toBeUndefined();
    // 关掉的不减 opened
    expect(ledger.receipt()).toMatchObject({ current: null, opened: 2 });
  });

  it('空账本的回执没有当前标签，有标签后回执列出编号与现在的标题', () => {
    const ledger = new TabLedger<FakeTab>();
    expect(ledger.current).toBeUndefined();
    expect(ledger.receipt()).toEqual({
      current: null,
      opened: 0,
      limit: TAB_LIMIT,
      list: [],
    });

    const page = tab('旧标题');
    ledger.open(page);
    ledger.open(tab('B'));
    // 标题变了回执跟着变
    page.title = '新标题';

    expect(ledger.receipt()).toEqual({
      current: 't2',
      opened: 2,
      limit: 8,
      list: [
        { id: 't1', title: '新标题' },
        { id: 't2', title: 'B' },
      ],
    });
  });
});

describe('targetTab', () => {
  it('带 tabId 时作用在指定标签，不是当前标签', async () => {
    const ledger = new TabLedger<FakeTab>();
    const first = tab('A');
    const second = tab('B');
    ledger.open(first);
    ledger.open(second);

    expect(await targetTab(ledger, 't1', async () => tab('新'))).toMatchObject({
      id: 't1',
      tab: first,
    });
    expect(ledger.current?.tab).toBe(second);
  });

  it('指定的编号不存在时返回 undefined，不去新开标签', async () => {
    const ledger = new TabLedger<FakeTab>();
    ledger.open(tab('A'));
    const blank = vi.fn(async () => tab('新'));

    expect(await targetTab(ledger, 't7', blank)).toBeUndefined();
    expect(blank).not.toHaveBeenCalled();
  });

  it('账本空时先建一个空白标签入账，它成为当前标签', async () => {
    const ledger = new TabLedger<FakeTab>();
    const blank = vi.fn(async () => tab('about:blank'));

    const opened = await targetTab(ledger, undefined, blank);

    expect(opened).toMatchObject({ id: 't1', tab: { title: 'about:blank' } });
    expect(blank).toHaveBeenCalledTimes(1);
    expect(ledger.receipt()).toMatchObject({ current: 't1', opened: 1 });
    // 之后再调用直接用当前标签，不再新开
    expect(await targetTab(ledger, undefined, blank)).toBe(opened);
    expect(blank).toHaveBeenCalledTimes(1);
  });
});

describe('弹出标签入账', () => {
  it('agent 标签弹出时新标签进同一本账拿下一个编号，当前标签不变', () => {
    const book = new LedgerBook<FakeTab>();
    const ledger = book.forSession('s1');
    const opener = ledger.get(ledger.open(tab('A')))!;
    ledger.open(tab('B'));

    const taken = book.takePopup(opener, tab('popup'));

    expect(taken?.viewed).toBe(false);
    expect(ledger.get('t3')).toMatchObject({
      owner: 'agent',
      tab: { title: 'popup' },
    });
    expect(ledger.receipt()).toMatchObject({
      current: 't2',
      opened: 3,
      list: [
        { id: 't1', title: 'A' },
        { id: 't2', title: 'B' },
        { id: 't3', title: 'popup' },
      ],
    });
  });

  it('用户标签弹出时新标签是用户标签，并且成为正在看的那个', () => {
    const book = new LedgerBook<FakeTab>();
    const opener = book.userTabs.get(
      book.userTabs.open(tab('mine'), { owner: 'user' })
    )!;

    const taken = book.takePopup(opener, tab('popup'));

    expect(taken?.viewed).toBe(true);
    expect(taken?.entry.owner).toBe('user');
    expect(book.agentEntries()).toEqual([]);
    expect(book.isEmpty).toBe(false);
  });

  it('打开者已经不在账上时不接这个弹出', () => {
    const book = new LedgerBook<FakeTab>();
    const ledger = book.forSession('s1');
    const opener = ledger.get(ledger.open(tab('A')))!;
    book.drop('s1');

    expect(book.takePopup(opener, tab('popup'))).toBeNull();
  });
});

describe('淘汰', () => {
  const idle = (id: string, lastActivityAt: number): EvictionCandidate => ({
    id,
    lastActivityAt,
    busy: null,
  });

  it('闲着的里面最久没有活动的先关', () => {
    expect(pickEviction([idle('t1', 30), idle('t2', 10), idle('t3', 20)])).toBe(
      't2'
    );
  });

  it.each<TabBusy>(['inFlight', 'loading', 'playing'])(
    '忙于 %s 的标签不参与淘汰',
    (busy) => {
      const busyTab: EvictionCandidate = { id: 't1', lastActivityAt: 1, busy };

      expect(pickEviction([busyTab, idle('t2', 50)])).toBe('t2');
      expect(pickEviction([busyTab])).toBeNull();
    }
  );

  it('没有候选时返回 null', () => {
    expect(pickEviction([])).toBeNull();
  });

  it('关掉正在看的标签时落到右边那个，没有就左边，都没有就是空态', () => {
    const entries = ['a1', 'u1', 'a2'];

    expect(neighborAfter(entries, 'u1')).toBe('a2');
    expect(neighborAfter(entries, 'a2')).toBe('u1');
    expect(neighborAfter(['only'], 'only')).toBeNull();
    expect(neighborAfter(entries, 'gone')).toBeNull();
  });

  it('给了优先落到的标签且它还开着时落到它，它已经关了或者就是被关的那个时照旧', () => {
    const entries = ['a1', 'u1', 'u2'];

    expect(neighborAfter(entries, 'a1', 'u1')).toBe('u1');
    expect(neighborAfter(entries, 'a1', 'u2')).toBe('u2');
    expect(neighborAfter(entries, 'u1', 'u1')).toBe('u2');
    expect(neighborAfter(entries, 'a1', 'closed')).toBe('u1');
    expect(neighborAfter(entries, 'a1', null)).toBe('u1');
  });
});

describe('OperatorQueue', () => {
  it('同一时刻只执行一个，后来者先进先出', async () => {
    const queue = new OperatorQueue();
    const order: string[] = [];
    const first = queue.run({
      deadline: far(),
      key: 's1',
      job: async () => {
        order.push('first');
        await sleep(10);
      },
    });
    const second = queue.run({
      deadline: far(),
      key: 's2',
      job: async () => order.push('second'),
    });
    const third = queue.run({
      deadline: far(),
      key: 's1',
      job: async () => order.push('third'),
    });

    await sleep(3);
    expect(order).toEqual(['first']);
    expect(queue.size).toBe(2);

    await Promise.all([first, second, third]);
    expect(order).toEqual(['first', 'second', 'third']);
    expect(queue.size).toBe(0);
  });

  it('作业的返回值原样交还', async () => {
    const queue = new OperatorQueue();

    await expect(
      queue.run({ deadline: far(), key: 's1', job: async () => 'done' })
    ).resolves.toBe('done');
  });

  it('排到自己时已经过了截止时刻就按 busy 拒绝，作业不执行', async () => {
    const queue = new OperatorQueue();
    const job = vi.fn(async () => 'ran');
    void queue.run({
      deadline: far(),
      key: 'a',
      job: () => sleep(10),
    });

    const late = queue.run({ deadline: Date.now() - 1, key: 'b', job });
    await expect(late).rejects.toBeInstanceOf(QueueRejected);
    await expect(late).rejects.toMatchObject({ reason: 'busy' });
    expect(job).not.toHaveBeenCalled();
  });

  it('按归属作废排队中的请求，正在执行的不受影响', async () => {
    const queue = new OperatorQueue();
    const ran: string[] = [];
    const running = queue.run({
      deadline: far(),
      key: 's1',
      job: async () => {
        await sleep(10);
        ran.push('running');
      },
    });
    const cancelled = queue.run({
      deadline: far(),
      key: 's1',
      job: async () => ran.push('cancelled'),
    });
    const kept = queue.run({
      deadline: far(),
      key: 's2',
      job: async () => ran.push('kept'),
    });

    queue.cancelWhere((key) => key === 's1');
    await expect(cancelled).rejects.toMatchObject({ reason: 'cancelled' });
    await Promise.all([running, kept]);

    expect(ran).toEqual(['running', 'kept']);
    expect(queue.size).toBe(0);
  });

  it('clear 作废全部排队请求', async () => {
    const queue = new OperatorQueue();
    const running = queue.run({
      deadline: far(),
      key: 's1',
      job: () => sleep(10),
    });
    const queued = queue.run({
      deadline: far(),
      key: 's2',
      job: async () => 'b',
    });
    queue.clear();

    await expect(queued).rejects.toMatchObject({ reason: 'cancelled' });
    await expect(running).resolves.toBeUndefined();
  });

  it('作业违背约定抛错时错误交还发起方，后面的请求照常执行', async () => {
    const queue = new OperatorQueue();
    const broken = queue.run({
      deadline: far(),
      key: 's1',
      job: async () => {
        await sleep(5);
        throw new Error('boom');
      },
    });
    const next = queue.run({
      deadline: far(),
      key: 's2',
      job: async () => 'next',
    });

    await expect(broken).rejects.toThrow('boom');
    await expect(next).resolves.toBe('next');
  });
});
