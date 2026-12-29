import { Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DataSource, EntityManager, IsNull, MoreThan, Not } from 'typeorm';
import { onOutboxCommit } from './commits.js';
import { importExisting, type ImportOptions, type ImportResult } from './importer.js';
import { supportsRowLocks } from './locks.js';
import { AuthzOutbox } from './outbox.entity.js';
import { RelationshipRejectedError, type Relationship, type SpiceDbClient } from './spicedb.client.js';
import { parseObject, parseSubject, tupleKey } from './tuple.js';

export interface SyncOptions {
  /**
   * Pause between retries, also of changes that no commit announced. Defaults to
   * `SPICEDB_SYNC_INTERVAL_MS`, or 10000.
   */
  intervalMs?: number;
  /** Outbox rows per run of the query. SpiceDB accepts at most 1000 by default. Defaults to 500. */
  batchSize?: number;
  /** How often to try a change that SpiceDB rejects before setting it aside. Defaults to 10. */
  maxAttempts?: number;
}

const LOCK_RETRY_MS = 50;

export function rowToRelationship(row: AuthzOutbox): Relationship {
  return {
    resource: parseObject(row.object),
    relation: row.relation,
    subject: parseSubject(row.subject),
    ...(row.caveatName && {
      caveat: { name: row.caveatName, context: row.caveatContext ?? undefined },
    }),
    operation: row.operation,
  };
}

/** Applies outbox rows to SpiceDB in order. */
export class SpiceDbSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SpiceDbSyncService.name);
  private readonly intervalMs: number;
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private timer?: NodeJS.Timeout;
  private stopListening?: () => void;
  /** The run in progress. There is at most one. */
  private running?: Promise<unknown>;
  private queuedFlush?: Promise<void>;
  private delivering?: Promise<void>;
  /** Whether a commit added changes that no run has looked for yet. */
  private woken = false;
  /** Whether the last run failed. Commits then wait for the next interval, so an outage isn't hammered. */
  private failing = false;
  private stopped = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly client: SpiceDbClient,
    options: SyncOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? parseInt(process.env.SPICEDB_SYNC_INTERVAL_MS ?? '10000', 10);
    if (!(this.intervalMs > 0))
      throw new Error('The SpiceDB writer interval must be a positive number of milliseconds');
    this.batchSize = options.batchSize ?? 500;
    this.maxAttempts = options.maxAttempts ?? 10;
  }

  onApplicationBootstrap() {
    // Other databases may share one connection, where this would run into the app's own transactions.
    if (supportsRowLocks(this.dataSource)) {
      this.stopListening = onOutboxCommit(this.dataSource, () => this.wake());
      this.wake(); // for what was left when the app last stopped
    }
    this.schedule();
  }

  async onModuleDestroy() {
    this.stopped = true;
    this.stopListening?.();
    clearTimeout(this.timer);
    await Promise.allSettled([this.running, this.queuedFlush, this.delivering]);
    this.client.close?.();
  }

  private schedule() {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      await this.flush().catch((err) => this.logFailure(err));
      this.schedule();
    }, this.intervalMs);
  }

  /** Applies all pending rows, also those that SpiceDB rejected before. Overlapping calls share one run. */
  flush(): Promise<void> {
    // Not the run in progress: it may be past the rows that the caller just added.
    this.queuedFlush ??= (async () => {
      do await this.running?.catch(() => undefined);
      while (this.running);
      this.queuedFlush = undefined;
      await this.run(true);
    })();
    return this.queuedFlush;
  }

  /** Delivers new changes soon after a commit, without holding it up. */
  private wake() {
    this.woken = true;
    if (this.failing || this.stopped) return;
    this.delivering ??= this.deliver().finally(() => (this.delivering = undefined));
  }

  private async deliver(): Promise<void> {
    while (this.woken && !this.failing && !this.stopped) {
      while (this.running) await this.running.catch(() => undefined);
      try {
        if (!(await this.run(false))) await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      } catch (err) {
        this.logFailure(err);
      }
    }
  }

  private logFailure(err: unknown) {
    this.logger.error(
      'Could not sync relationships to SpiceDB; will retry',
      err instanceof Error ? err.stack : String(err),
    );
  }

  /** Returns false if another app instance is writing. */
  private run(retryRejected: boolean): Promise<boolean> {
    this.woken = false;
    const run = this.drain(retryRejected)
      .then(
        (done) => {
          this.failing = false;
          // Another app instance is writing, and may be past the new rows.
          if (!done) this.woken = true;
          // Also for commits during this run, which didn't wake the writer if it was failing.
          if (this.woken && this.stopListening) this.wake();
          return done;
        },
        (err) => {
          this.failing = true;
          throw err;
        },
      )
      .finally(() => (this.running = undefined));
    this.running = run;
    return run;
  }

  /**
   * Records the relationships of rows that existed before the writer was added.
   * The outbox then delivers them like any other change. Safe to run while the
   * app is writing, and to run again. Deploy the writer to every app instance
   * first, or changes made by the others are missed.
   */
  importExisting(options: ImportOptions = {}): Promise<ImportResult> {
    return importExisting(this.dataSource, { batchSize: this.batchSize, ...options });
  }

  private async drain(retryRejected: boolean): Promise<boolean> {
    let after: number | undefined = 0;
    while (!this.stopped && after !== undefined) {
      const batch = await this.flushBatch(after, retryRejected);
      if (!batch) return false;
      after = batch.next;
    }
    return true;
  }

  /**
   * Applies the next rows after the given id. `next` is set if there may be more.
   * Returns undefined if another app instance is writing.
   */
  private flushBatch(after: number, retryRejected: boolean): Promise<{ next?: number } | undefined> {
    return this.dataSource.transaction(async (manager) => {
      if (!(await this.lockOutbox(manager))) return undefined;
      const rows = await manager.find(AuthzOutbox, {
        where: {
          processedAt: IsNull(),
          failedAt: IsNull(),
          id: MoreThan(after),
          ...(!retryRejected && { retryCount: 0 }),
        },
        order: { id: 'ASC' },
        take: this.batchSize,
      });
      if (!rows.length) return {};

      // Only the last change to each relationship counts, and SpiceDB allows only one per request.
      const groups = new Map<string, AuthzOutbox[]>();
      for (const row of rows) {
        const key = tupleKey(row);
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      await this.apply([...groups.values()]);
      await manager.save(rows);
      await this.discardSuperseded(manager, rows);
      return { next: rows.length === this.batchSize ? rows[rows.length - 1].id : undefined };
    });
  }

  /** Lets one app instance write at a time. Two could apply changes out of order. */
  private async lockOutbox(manager: EntityManager): Promise<boolean> {
    if (this.dataSource.options.type !== 'postgres') return true;
    const { tablePath } = this.dataSource.getMetadata(AuthzOutbox);
    const [{ locked }] = await manager.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS locked', [tablePath]);
    return locked;
  }

  /**
   * Retires rejected rows once a newer change to the same relationship is
   * applied, so that trying them again cannot bring back old access.
   */
  private async discardSuperseded(manager: EntityManager, rows: AuthzOutbox[]) {
    const rejected = await manager.find(AuthzOutbox, {
      where: [
        { processedAt: IsNull(), failedAt: Not(IsNull()) },
        { processedAt: IsNull(), retryCount: MoreThan(0) },
      ],
    });
    if (!rejected.length) return;
    const applied = new Map(rows.filter((r) => r.processedAt).map((r) => [tupleKey(r), r]));
    const superseded = rejected.filter((r) => r.id < (applied.get(tupleKey(r))?.id ?? 0));
    for (const row of superseded) row.processedAt = new Date();
    await manager.save(superseded);
  }

  private async apply(groups: AuthzOutbox[][]): Promise<void> {
    try {
      await this.write(groups);
      return;
    } catch (err) {
      if (!(err instanceof RelationshipRejectedError)) throw err;
    }
    // One bad change fails the whole request, so find it by applying them one at a time.
    for (const group of groups) {
      try {
        await this.write([group]);
      } catch (err) {
        if (!(err instanceof RelationshipRejectedError)) throw err;
        this.reject(group, err);
      }
    }
  }

  private async write(groups: AuthzOutbox[][]) {
    await this.client.writeRelationships(groups.map((group) => rowToRelationship(group[group.length - 1])));
    const now = new Date();
    for (const row of groups.flat()) row.processedAt = now;
  }

  private reject(group: AuthzOutbox[], err: Error) {
    for (const row of group) {
      row.retryCount += 1;
      row.lastError = err.message;
    }
    const last = group[group.length - 1];
    if (last.retryCount < this.maxAttempts) return;
    for (const row of group) row.failedAt = new Date();
    this.logger.error(
      `Gave up on ${last.operation} of ${tupleKey(last)} after ${last.retryCount} attempts, ` +
        `so SpiceDB no longer matches the database: ${err.message}`,
    );
  }
}
