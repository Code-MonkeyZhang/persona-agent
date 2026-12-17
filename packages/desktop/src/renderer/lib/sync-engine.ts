/**
 * @fileoverview 会话同步引擎。
 * 缓存库与服务端正本之间的单向追平器，冷启动先拉快照整库入库，之后分页拉变更到服务端最新序号，推送模式下按序回放 WS 推来的单条变更。
 * 游标越过服务端头部说明序号流错位，整库作废重拉快照自愈，覆盖库文件被恢复到旧版本的场景，断线重连后重新走一遍追平。
 * 全部操作进同一条串行队列，分页批次与单条变更不会交错，游标始终单调前进。
 */

import type { SessionChange, SyncSnapshot } from '@persona/shared';
import { getErrorMessage } from './utils';

const PAGE_LIMIT = 500;

/** 横条的正在同步以此为准 */
export type SyncState = 'idle' | 'syncing';

/** 全部注入便于单测 */
export interface SyncDeps {
  fetchSnapshot: () => Promise<SyncSnapshot>;
  /** 返回按序变更与服务端最新序号 */
  fetchChanges: (
    since: number,
    limit: number
  ) => Promise<{ changes: SessionChange[]; head: number }>;
  getCursor: () => Promise<number>;
  invalidateMirror: () => Promise<void>;
  applySnapshot: (snapshot: SyncSnapshot) => Promise<void>;
  applyChanges: (changes: SessionChange[]) => Promise<void>;
  /** 追平开始发 syncing，收尾发 idle，单条回放不触发 */
  onStateChange: (state: SyncState) => void;
  log: (message: string) => void;
}

export class SyncEngine {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly deps: SyncDeps) {}

  /** 连接建立与重连时调用 */
  sync(): void {
    this.deps.onStateChange('syncing');
    void this.enqueue(() =>
      this.catchUp().finally(() => this.deps.onStateChange('idle'))
    );
  }

  onChange(change: SessionChange): void {
    void this.enqueue(() => this.deps.applyChanges([change]));
  }

  /**
   * 串行队列，前一项失败不阻断后一项。
   * 队列本身吞掉错误并落日志，调用方无需感知失败。
   */
  private enqueue(work: () => Promise<void>): Promise<void> {
    const run = async (): Promise<void> => {
      try {
        await work();
      } catch (error) {
        this.deps.log(`Sync failed: ${getErrorMessage(error)}`);
      }
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }

  /** 游标为零先镜像，之后分页拉平 */
  private async catchUp(): Promise<void> {
    let cursor = await this.deps.getCursor();

    if (cursor === 0) {
      cursor = await this.mirrorSnapshot();
    }

    for (;;) {
      const { changes, head } = await this.deps.fetchChanges(
        cursor,
        PAGE_LIMIT
      );
      if (cursor > head) {
        this.deps.log(
          `Cursor ${cursor} beyond server head ${head}, re-mirroring`
        );
        await this.deps.invalidateMirror();
        cursor = await this.mirrorSnapshot();
        continue;
      }
      if (changes.length === 0) break;
      await this.deps.applyChanges(changes);
      cursor = changes[changes.length - 1].seq;
      if (head <= cursor) break;
    }
  }

  /** 返回快照时刻的最新序号，冷启动与游标错位共用 */
  private async mirrorSnapshot(): Promise<number> {
    const snapshot = await this.deps.fetchSnapshot();
    await this.deps.applySnapshot(snapshot);
    this.deps.log(
      `Mirrored snapshot: ${snapshot.sessions.length} sessions latestSeq=${snapshot.latestSeq}`
    );
    return snapshot.latestSeq;
  }
}
