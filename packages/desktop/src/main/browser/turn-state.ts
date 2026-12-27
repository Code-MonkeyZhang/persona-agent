/**
 * @fileoverview 标签的账本、淘汰的选择、单操作者排队与空闲锁，纯逻辑，不依赖 Electron。
 *
 * 模型第一次调用浏览器工具时按会话懒建一本账，运行结束销毁，名下标签全部关闭。
 * 标签编号按打开顺序排，当前标签是最后打开的那个，编号只在账本里掌握。
 * 用户开的标签另住一本账，不属于任何一次运行，也不参与淘汰。
 * 全部账本共用一个开标签次序，标签栏里的左右关系看它。空闲锁住 agent 正在操作的标签，计时也在这里。
 */

/** 标签的归属。agent 开的归一次运行，运行结束就关。用户开的与运行无关，永远不会被自动关 */
export type TabOwner = 'agent' | 'user';

/**
 * agent 标签忙的三种原因，忙的 agent 标签不参与淘汰。
 * 用户标签不参与淘汰，所以不用报忙闲。下载不算在内，agent 标签的下载一触发就被取消。
 */
export type TabBusy = 'inFlight' | 'loading' | 'playing';

/** 名下同时开着的 agent 标签上限 */
export const TAB_LIMIT = 8;

/** 标签回执，随每个应答带回，说名下标签的账 */
export interface TabReceipt {
  /** 当前标签的编号，一个标签都没有时为 null */
  current: string | null;
  /** 本轮一共开了几个，关掉的不减 */
  opened: number;
  limit: number;
  /** 名下每个标签的编号与标题，按打开顺序 */
  list: Array<{ id: string; title: string }>;
}

/** 开一个标签时的规则，默认是 agent 标签并且成为当前标签 */
export interface OpenOptions {
  owner?: TabOwner;
  current?: boolean;
}

/** 账本里的一个条目 */
export interface LedgerEntry<T> {
  id: string;
  tab: T;
  owner: TabOwner;
  /** 全局的开标签次序 */
  order: number;
}

/** 从一起步的次序来源 */
function sequential(): () => number {
  let count = 0;
  return () => ++count;
}

/**
 * 一个会话的账本，值是标签对象，只要能报出标题就能入账。
 * @param nextOrder - 发全局开标签次序的来源，挂在总簿下的账本用总簿的，单用的账本自己数
 */
export class TabLedger<T extends { readonly title: string }> {
  private seq = 0;
  private currentId: string | null = null;
  private readonly tabs = new Map<string, LedgerEntry<T>>();

  constructor(private readonly nextOrder: () => number = sequential()) {}

  /** 新开一个标签入账，返回按打开顺序排的编号 */
  open(tab: T, options: OpenOptions = {}): string {
    const id = `t${++this.seq}`;
    this.tabs.set(id, {
      id,
      tab,
      owner: options.owner ?? 'agent',
      order: this.nextOrder(),
    });
    if (options.current ?? true) this.currentId = id;
    return id;
  }

  get(id: string): LedgerEntry<T> | undefined {
    return this.tabs.get(id);
  }

  /** 当前标签，编号还记着但标签已经被移出时为 undefined */
  get current(): LedgerEntry<T> | undefined {
    return this.currentId === null ? undefined : this.tabs.get(this.currentId);
  }

  /** 名下全部条目，按打开顺序 */
  values(): LedgerEntry<T>[] {
    return [...this.tabs.values()];
  }

  /**
   * 按标签对象移出条目，被淘汰或崩溃时用。
   * 移出的是当前标签时，当前标签落到名下最后打开的那个，一个不剩时为空。
   * @returns 被移出的条目，不在这本账里时为 undefined
   */
  remove(tab: T): LedgerEntry<T> | undefined {
    for (const [id, entry] of this.tabs) {
      if (entry.tab !== tab) continue;
      this.tabs.delete(id);
      if (this.currentId === id) {
        this.currentId = this.values().at(-1)?.id ?? null;
      }
      return entry;
    }
    return undefined;
  }

  /** 当前这一刻的回执，标题取标签现在的值 */
  receipt(): TabReceipt {
    return {
      current: this.currentId,
      opened: this.seq,
      limit: TAB_LIMIT,
      list: this.values().map(({ id, tab }) => ({ id, title: tab.title })),
    };
  }
}

/**
 * 全部标签的账本总簿。agent 标签按会话各一本，懒建，用户标签共用一本。
 */
export class LedgerBook<T extends { readonly title: string }> {
  private readonly ledgers = new Map<string, TabLedger<T>>();
  /** 用户开的标签，不属于任何一次运行 */
  readonly userTabs: TabLedger<T>;
  private order = 0;

  constructor() {
    this.userTabs = new TabLedger(() => ++this.order);
  }

  /** 取会话的账本，没有就建一本 */
  forSession(sessionId: string): TabLedger<T> {
    let ledger = this.ledgers.get(sessionId);
    if (!ledger) {
      ledger = new TabLedger(() => ++this.order);
      this.ledgers.set(sessionId, ledger);
    }
    return ledger;
  }

  /** 会话有没有账本，不建新账 */
  get(sessionId: string): TabLedger<T> | undefined {
    return this.ledgers.get(sessionId);
  }

  /** 一个标签都没有时为真，用户标签也算在内 */
  get isEmpty(): boolean {
    return this.ledgers.size === 0 && this.userTabs.values().length === 0;
  }

  /** 全部标签按全局次序，agent 的与用户的混在一起 */
  all(): LedgerEntry<T>[] {
    const entries = [...this.ledgers.values(), this.userTabs].flatMap(
      (ledger) => ledger.values()
    );
    return entries.sort((a, b) => a.order - b.order);
  }

  /** 全部会话的 agent 标签按全局次序，用户开的不算 */
  agentEntries(): LedgerEntry<T>[] {
    return this.all().filter((entry) => entry.owner === 'agent');
  }

  /** 按标签对象找到它的条目，不在任何账本里时为 undefined */
  entryOf(tab: T): LedgerEntry<T> | undefined {
    return this.all().find((entry) => entry.tab === tab);
  }

  /** 按标签对象移出条目，标签崩溃时用，返回被移出的条目 */
  removeTab(tab: T): LedgerEntry<T> | undefined {
    for (const ledger of this.ledgers.values()) {
      const removed = ledger.remove(tab);
      if (removed) return removed;
    }
    return this.userTabs.remove(tab);
  }

  /** 销毁一个会话的账本，把名下标签交还给调用方去关，没有账本时返回空数组 */
  drop(sessionId: string): LedgerEntry<T>[] {
    const ledger = this.ledgers.get(sessionId);
    if (!ledger) return [];
    this.ledgers.delete(sessionId);
    return ledger.values();
  }

  /** 销毁全部会话账本，连同会话标识一起交还名下标签，用户的账不动 */
  clear(): Array<{ sessionId: string; tabs: LedgerEntry<T>[] }> {
    const dropped = [...this.ledgers].map(([sessionId, ledger]) => ({
      sessionId,
      tabs: ledger.values(),
    }));
    this.ledgers.clear();
    return dropped;
  }

  /**
   * 网页弹出新标签时替它入账。
   * 打开者是 agent 标签时新标签进同一本账拿下一个编号，当前标签不变。
   * 打开者是用户标签时新标签是用户标签，并且成为用户正在看的那个。
   * @param opener - 发起弹出的标签的条目
   * @param tab - 引擎替它新开的标签
   * @returns 新条目与它是否成为正在看的那个，打开者已经不在账上时为 null
   */
  takePopup(
    opener: LedgerEntry<T>,
    tab: T
  ): { entry: LedgerEntry<T>; viewed: boolean } | null {
    const owner = opener.owner;
    const ledger =
      owner === 'user'
        ? this.userTabs
        : [...this.ledgers.values()].find(
            (candidate) => candidate.get(opener.id) === opener
          );
    if (!ledger) return null;
    const id = ledger.open(tab, { owner, current: false });
    return { entry: ledger.get(id)!, viewed: owner === 'user' };
  }
}

/**
 * 取这次调用作用的标签。
 * - 带 tabId 时只认编号，取不到返回 undefined，由调用方按标签已关处理
 * - 不带 tabId 时取当前标签，账本里一个标签都没有时用 blank 新开一个空白标签
 * @param ledger - 这次调用所属会话的账本
 * @param tabId - 模型指定的标签编号，没有就是 undefined
 * @param blank - 新开空白标签的工厂
 * @returns 连编号在内的条目，新开的标签已经入账并成为当前标签
 */
export async function targetTab<T extends { readonly title: string }>(
  ledger: TabLedger<T>,
  tabId: string | undefined,
  blank: () => Promise<T>
): Promise<LedgerEntry<T> | undefined> {
  if (tabId !== undefined) {
    const entry = ledger.get(tabId);
    return entry;
  }
  const current = ledger.current;
  if (current) return current;
  return ledger.get(ledger.open(await blank()));
}

/** 淘汰时的候选，忙的原因为 null 表示闲着 */
export interface EvictionCandidate {
  id: string;
  /** 最近一次被 agent 操作或在页内跳转的时刻 */
  lastActivityAt: number;
  busy: TabBusy | null;
}

/**
 * 从候选里挑一个关掉，闲着的里面最久没有活动的先关。
 * @returns 选中的编号，一个能关的都没有时为 null
 */
export function pickEviction(candidates: EvictionCandidate[]): string | null {
  let picked: EvictionCandidate | undefined;
  for (const candidate of candidates) {
    if (candidate.busy !== null) continue;
    if (!picked || candidate.lastActivityAt < picked.lastActivityAt) {
      picked = candidate;
    }
  }
  return picked?.id ?? null;
}

/**
 * 关掉一个标签后正在看的落到哪里。
 * 先取给定的回落标签，它还开着就用它。否则取右边的，没有就左边的，两边都没有时为 null。
 * @param entries - 关掉之前的全局次序，含目标自己
 * @param target - 被关掉的那个
 * @param preferred - 优先落到的那个，运行结束时是用户最近看过的自己的标签
 */
export function neighborAfter<T>(
  entries: T[],
  target: T,
  preferred?: T | null
): T | null {
  if (preferred && preferred !== target && entries.includes(preferred)) {
    return preferred;
  }
  const index = entries.indexOf(target);
  if (index === -1) return null;
  return entries[index + 1] ?? entries[index - 1] ?? null;
}

/** 锁解开的触发。计时到点、运行结束、标签被关、连接断开，或者换去锁别的标签 */
export type LockRelease =
  | 'idle'
  | 'turn_end'
  | 'tab_closed'
  | 'disconnect'
  | 'switched';

/** 多久没有新请求就自动解开 */
export const LOCK_IDLE_MS = 5_000;

/**
 * 一段时间没有新请求就自动解开的锁。
 * 它对外只给一个事实：现在锁的是哪个标签。
 * 计时到点、收到 turn_end、标签被关，三者任一发生就解开。
 * @param onRelease - 锁解开时回调，带上解开的是谁和原因
 * @param idleMs - 多久没有新请求就自动解开
 */
export class IdleLock<T> {
  private held: T | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onRelease: (target: T, reason: LockRelease) => void,
    private readonly idleMs: number = LOCK_IDLE_MS
  ) {}

  /** 现在锁住的对象，没锁时为 null */
  get current(): T | null {
    return this.held;
  }

  /** 有请求落到 target 上，锁到它身上并重新计时。原来锁着别的标签就先解开它 */
  touch(target: T): void {
    if (this.held !== target) this.letGo('switched');
    this.held = target;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.letGo('idle'), this.idleMs);
  }

  /** 立刻解开。给了 target 而锁着的不是它时什么都不做 */
  unlock(reason: LockRelease, target?: T): void {
    if (target !== undefined && this.held !== target) return;
    this.letGo(reason);
  }

  private letGo(reason: LockRelease): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const target = this.held;
    this.held = null;
    if (target !== null) this.onRelease(target, reason);
  }
}

/** 排队中被拒绝的原因，过了截止时刻是 busy，运行结束或断连是 cancelled */
export type QueueRejection = 'busy' | 'cancelled';

/** 排队的请求被拒绝时抛出，调用方按 reason 映射成错误码 */
export class QueueRejected extends Error {
  constructor(readonly reason: QueueRejection) {
    super(`queued request rejected: ${reason}`);
    this.name = 'QueueRejected';
  }
}

interface Waiting {
  deadline: number;
  /** 请求的归属键，运行结束时按它作废这个会话排在后面的请求 */
  key: string;
  job: () => Promise<unknown>;
  reject: (reason: QueueRejection) => void;
  /** 作业违背约定抛错时用它把发起方的 Promise 落定 */
  fail: (error: unknown) => void;
}

/**
 * 单操作者排队。同一时刻只有一个请求在执行，后来者先进先出。
 * 排队的时间算在请求自带的截止时刻里，排到自己时已经过了截止时刻就按 busy 拒绝。
 * 不单独设等待上限，拿到返回之后由模型决定稍后再试还是先回答别的。
 */
export class OperatorQueue {
  private readonly waiting: Waiting[] = [];
  private running = false;

  /** 正在排队的请求数 */
  get size(): number {
    return this.waiting.length;
  }

  /**
   * 排队执行一个请求。
   * @param entry - deadline 是绝对时间戳，key 是请求的归属，job 自己不抛错
   * @returns 作业的返回值，被拒绝时抛 QueueRejected
   */
  run<T>(entry: {
    deadline: number;
    key: string;
    job: () => Promise<T>;
  }): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        deadline: entry.deadline,
        key: entry.key,
        job: async () => resolve(await entry.job()),
        reject: (reason) => reject(new QueueRejected(reason)),
        fail: (error) =>
          reject(error instanceof Error ? error : new Error(String(error))),
      });
      void this.drain();
    });
  }

  /** 作废符合条件的排队请求，正在执行的那个不受影响 */
  cancelWhere(shouldCancel: (key: string) => boolean): void {
    for (let index = this.waiting.length - 1; index >= 0; index--) {
      const waiting = this.waiting[index]!;
      if (!shouldCancel(waiting.key)) continue;
      waiting.reject('cancelled');
      this.waiting.splice(index, 1);
    }
  }

  /** 全部排队请求作废，断连时用 */
  clear(): void {
    this.cancelWhere(() => true);
  }

  /** 逐个执行排队的请求，执行期间新来的排到队尾 */
  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.waiting.length > 0) {
        const next = this.waiting.shift()!;
        // 排队的时间算在预算里，轮到自己时预算已经用完就是忙
        if (Date.now() >= next.deadline) {
          next.reject('busy');
          continue;
        }
        try {
          await next.job();
        } catch (error) {
          // 作业约定自己不抛错，真抛了就把错误交还发起方，后面的请求照常执行
          next.fail(error);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
