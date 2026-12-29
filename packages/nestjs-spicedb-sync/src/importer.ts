import { Logger } from '@nestjs/common';
import { type DataSource, type EntityMetadata, type FindOptionsOrder, type FindOptionsWhere, MoreThan } from 'typeorm';
import { type Change, enqueue, grantsAccess, tuplesOf } from './grants.js';
import { isLockedElsewhere, supportsRowLocks } from './locks.js';

export interface ImportOptions {
  /** Entity classes to import. Defaults to all that implement `AuthzTuplable`. */
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  entities?: Function[];
  /** Rows per transaction, which stay locked until it ends. Defaults to the writer's `batchSize`. */
  batchSize?: number;
}

export interface ImportResult {
  rows: number;
  relationships: number;
  /** Rows left out because their relationships are invalid. Each one is logged. */
  skipped: number;
}

const LOCK_RETRY_MS = 100;
const LOCK_RETRIES = 100;

export async function importExisting(
  dataSource: DataSource,
  { entities, batchSize = 500 }: ImportOptions,
): Promise<ImportResult> {
  const logger = new Logger('SpiceDbImport');
  const total: ImportResult = { rows: 0, relationships: 0, skipped: 0 };
  for (const metadata of findEntities(dataSource, entities)) {
    let last: object | undefined;
    do {
      const batch = await importBatch(dataSource, metadata, batchSize, last, logger);
      total.rows += batch.rows;
      total.relationships += batch.relationships;
      total.skipped += batch.skipped;
      if (last && batch.last && isSameRow(metadata, last, batch.last)) {
        // For example a timestamp key with microseconds, which JavaScript dates cut off.
        throw new Error(
          `Cannot import ${metadata.targetName}: its key loses precision when read. Try a larger batchSize`,
        );
      }
      last = batch.rows === batchSize ? batch.last : undefined;
    } while (last);
    logger.log(`Imported ${metadata.targetName}; ${total.rows} rows so far`);
  }
  return total;
}

function findEntities(dataSource: DataSource, entities?: ImportOptions['entities']): EntityMetadata[] {
  if (entities) {
    return entities.map((entity) => {
      const metadata = dataSource.getMetadata(entity);
      if (!grantsAccess(metadata)) throw new Error(`${metadata.targetName} does not implement authzTuples()`);
      return metadata;
    });
  }
  return dataSource.entityMetadatas.filter(
    (metadata) =>
      metadata.tableType !== 'view' &&
      grantsAccess(metadata) &&
      // Querying a parent also returns its children.
      !(metadata.tableType === 'entity-child' && grantsAccess(metadata.parentEntityMetadata)),
  );
}

/**
 * Locks the rows, as the subscriber does for updates. So a concurrent change is
 * either already in the rows read here, or its outbox entry comes after ours.
 */
async function importBatch(
  dataSource: DataSource,
  metadata: EntityMetadata,
  batchSize: number,
  after: object | undefined,
  logger: Logger,
): Promise<ImportResult & { last?: object }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await dataSource.transaction(async (manager) => {
        const rows = await manager.find<object>(metadata.target, {
          where: after && rowsAfter(metadata, after),
          order: merge(metadata.primaryColumns.map((c) => c.createValueMap('ASC'))) as FindOptionsOrder<object>,
          take: batchSize,
          loadEagerRelations: false,
          ...(supportsRowLocks(dataSource) && {
            lock: {
              mode: 'pessimistic_write',
              // Waiting for one row while holding others could deadlock with the app.
              ...(dataSource.options.type === 'postgres' && { onLocked: 'nowait' }),
            },
          }),
        });
        const changes: Change[] = [];
        let skipped = 0;
        for (const row of rows) {
          try {
            changes.push(...tuplesOf(metadata, row).map((tuple) => ({ tuple, operation: 'insert' as const })));
          } catch (err) {
            skipped += 1;
            const id = JSON.stringify(metadata.getEntityIdMap(row));
            logger.error(`Skipped ${metadata.targetName} ${id}: ${(err as Error).message}`);
          }
        }
        await enqueue(manager, changes);
        return { rows: rows.length, relationships: changes.length, skipped, last: rows.at(-1) };
      });
    } catch (err) {
      if (!isLockedElsewhere(err) || attempt === LOCK_RETRIES) throw err;
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
  }
}

function isSameRow(metadata: EntityMetadata, a: object, b: object): boolean {
  return JSON.stringify(metadata.getEntityIdMap(a)) === JSON.stringify(metadata.getEntityIdMap(b));
}

/** Primary key greater than the row's: `a > 1 OR (a = 1 AND b > 2)`. */
function rowsAfter({ primaryColumns, targetName }: EntityMetadata, row: object): FindOptionsWhere<object>[] {
  const values = primaryColumns.map((column) => {
    const value: unknown = column.getEntityValue(row);
    if (value === undefined || value === null) {
      throw new Error(`Cannot import ${targetName}: map its key ${column.propertyPath} as a column of its own`);
    }
    return value;
  });
  return primaryColumns.map((column, i) =>
    merge([
      ...primaryColumns.slice(0, i).map((c, j) => c.createValueMap(values[j])),
      column.createValueMap(MoreThan(values[i])),
    ]),
  );
}

type ValueMap = Record<string, unknown>;

/** Combines the maps of several columns. Those of an embedded key share a nested object. */
function merge(maps: ValueMap[]): ValueMap {
  const isMap = (value: unknown): value is ValueMap => !!value && Object.getPrototypeOf(value) === Object.prototype;
  const result: ValueMap = {};
  for (const map of maps) {
    for (const [key, value] of Object.entries(map)) {
      const existing = result[key];
      result[key] = isMap(existing) && isMap(value) ? merge([existing, value]) : value;
    }
  }
  return result;
}
