import { Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DataSource, EntityManager, IsNull, MoreThan, Not } from 'typeorm';
import { importExisting, type ImportOptions, type ImportResult } from './importer.js';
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

  /**
   * Records the relationships of rows that existed before the writer was added.
   * The outbox then delivers them like any other change. Safe to run while the
   * app is writing, and to run again. Deploy the writer to every app instance
   * first, or changes made by the others are missed.
   */
  importExisting(options: ImportOptions = {}): Promise<ImportResult> {
    return importExisting(this.dataSource, { batchSize: this.batchSize, ...options });
  }

  private async drain(): Promise<void> {
    let after: number | undefined = 0;
    while (!this.stopped && after !== undefined) after = await this.flushBatch(after);
  }

  /** Applies the next rows after the given id. Returns the last id if there may be more. */
  private flushBatch(after: number): Promise<number | undefined> {
    return this.dataSource.transaction(async manager => {
      if (!(await this.lockOutbox(manager))) return undefined;
      const rows = await manager.find(AuthzOutbox, {
        where: { processedAt: IsNull(), failedAt: IsNull(), id: MoreThan(after) },
        order: { id: 'ASC' },
        take: this.batchSize,
      });
      if (!rows.length) return undefined;

      // Only the last change to each relationship counts, and SpiceDB allows only one per request.
      const groups = new Map<string, AuthzOutbox[]>();
      for (const row of rows) {
        const key = tupleKey(row);
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      await this.apply([...groups.values()]);
      await manager.save(rows);
      await this.discardSuperseded(manager, rows);
      return rows.length === this.batchSize ? rows[rows.length - 1].id : undefined;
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
    const applied = new Map(rows.filter(r => r.processedAt).map(r => [tupleKey(r), r]));
    const superseded = rejected.filter(r => r.id < (applied.get(tupleKey(r))?.id ?? 0));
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
