import { Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DataSource, EntityManager, IsNull, Not } from 'typeorm';
import { AuthzOutbox } from './outbox.entity.js';
import { RelationshipRejectedError, type Relationship, type SpiceDbClient } from './spicedb.client.js';
import { parseObject, parseSubject, tupleKey } from './tuple.js';

export interface WriterOptions {
  /** Pause between runs. Defaults to `AUTHZ_WRITER_INTERVAL_MS`, or 10000. */
  intervalMs?: number;
  /** Outbox rows per run of the query. SpiceDB accepts at most 1000 by default. Defaults to 500. */
  batchSize?: number;
  /** How often to try a change that SpiceDB rejects before setting it aside. Defaults to 10. */
  maxAttempts?: number;
}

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
export class SpiceDbWriterService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SpiceDbWriterService.name);
  private readonly intervalMs: number;
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly client: SpiceDbClient,
    options: WriterOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? parseInt(process.env.AUTHZ_WRITER_INTERVAL_MS ?? '10000', 10);
    if (!(this.intervalMs > 0)) throw new Error('The SpiceDB writer interval must be a positive number of milliseconds');
    this.batchSize = options.batchSize ?? 500;
    this.maxAttempts = options.maxAttempts ?? 10;
  }

  onApplicationBootstrap() {
    this.schedule();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running?.catch(() => undefined);
    this.client.close?.();
  }

  private schedule() {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      try {
        await this.flush();
      } catch (err) {
        this.logger.error('Could not sync relationships to SpiceDB; will retry', err instanceof Error ? err.stack : String(err));
      }
      this.schedule();
    }, this.intervalMs);
  }

  /** Applies all pending rows. Calls that overlap share one run. */
  flush(): Promise<void> {
    this.running ??= this.drain().finally(() => (this.running = undefined));
    return this.running;
  }

  private async drain(): Promise<void> {
    while (!this.stopped && (await this.flushBatch()));
  }

  /** Returns whether to look for more rows right away. */
  private async flushBatch(): Promise<boolean> {
    try {
      return await this.dataSource.transaction(async manager => {
        const rows = await this.lockPending(manager);
        if (!rows.length) return false;

        // Only the last change to each relationship counts, and SpiceDB allows only one per request.
        const groups = new Map<string, AuthzOutbox[]>();
        for (const row of rows) {
          const key = tupleKey(row);
          groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        const rejected = await this.apply([...groups.values()]);
        await manager.save(rows);
        await this.discardSuperseded(manager, rows);
        return !rejected && rows.length === this.batchSize;
      });
    } catch (err) {
      if (isLockedElsewhere(err)) return false;
      throw err;
    }
  }

  /**
   * Takes the oldest pending rows. If another app instance holds them, this one
   * backs off: skipping to later rows could apply changes out of order.
   */
  private lockPending(manager: EntityManager): Promise<AuthzOutbox[]> {
    return manager.find(AuthzOutbox, {
      where: { processedAt: IsNull(), failedAt: IsNull() },
      order: { id: 'ASC' },
      take: this.batchSize,
      ...(this.dataSource.options.type === 'postgres' && {
        lock: { mode: 'pessimistic_write', onLocked: 'nowait' },
      }),
    });
  }

  /**
   * Retires rows that were set aside once a newer change to the same relationship
   * is applied, so that retrying them by hand cannot bring back old access.
   */
  private async discardSuperseded(manager: EntityManager, rows: AuthzOutbox[]) {
    const failed = await manager.find(AuthzOutbox, {
      where: { processedAt: IsNull(), failedAt: Not(IsNull()) },
    });
    if (!failed.length) return;
    const applied = new Map(rows.filter(r => r.processedAt).map(r => [tupleKey(r), r]));
    const superseded = failed.filter(r => r.id < (applied.get(tupleKey(r))?.id ?? 0));
    for (const row of superseded) row.processedAt = new Date();
    await manager.save(superseded);
  }

  /** Returns whether SpiceDB rejected any change. */
  private async apply(groups: AuthzOutbox[][]): Promise<boolean> {
    try {
      await this.write(groups);
      return false;
    } catch (err) {
      if (!(err instanceof RelationshipRejectedError)) throw err;
    }
    // One bad change fails the whole request, so find it by applying them one at a time.
    let rejected = false;
    for (const group of groups) {
      try {
        await this.write([group]);
      } catch (err) {
        if (!(err instanceof RelationshipRejectedError)) throw err;
        rejected = true;
        this.reject(group, err);
      }
    }
    return rejected;
  }

  private async write(groups: AuthzOutbox[][]) {
    await this.client.writeRelationships(groups.map(group => rowToRelationship(group[group.length - 1])));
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

function isLockedElsewhere(err: unknown): boolean {
  return (err as { driverError?: { code?: string } })?.driverError?.code === '55P03';
}
