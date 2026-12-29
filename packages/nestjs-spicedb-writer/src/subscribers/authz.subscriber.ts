import {
  EntityManager,
  EntityMetadata,
  EntitySubscriberInterface,
  EventSubscriber,
  InsertEvent,
  QueryRunner,
  RecoverEvent,
  RemoveEvent,
  SoftRemoveEvent,
  UpdateEvent,
} from 'typeorm';
import { AuthzOutbox, AuthzOperation } from '../outbox.entity.js';
import { supportsRowLocks } from '../locks.js';
import { assertValidTuple, tupleKey, type AuthzTuple } from '../tuple.js';

/**
 * Implemented by entities that grant access. Derive tuples from the entity's own
 * columns, such as `homeId`: relations may not be loaded when this runs.
 */
export interface AuthzTuplable {
  authzTuples(): AuthzTuple[];
}

type Change = { tuple: AuthzTuple; operation: AuthzOperation };

/** Records relationship changes in the outbox, in the transaction that makes them. */
@EventSubscriber()
export class AuthzOutboxSubscriber implements EntitySubscriberInterface {
  /** Tuples of the rows being updated, as they were before the update. */
  private readonly previous = new WeakMap<object, AuthzTuple[]>();

  listenTo() {
    return Object;
  }

  async beforeInsert({ queryRunner, metadata }: InsertEvent<object>) {
    if (grantsAccess(metadata)) assertTransaction(queryRunner, metadata, 'insert');
  }

  async afterInsert({ manager, metadata, entity, entityId }: InsertEvent<object>) {
    if (!grantsAccess(metadata)) return;
    // Only save() passes the id. Query builder inserts include upserts and ON CONFLICT DO NOTHING,
    // which look the same here but may have changed an existing row, or nothing.
    if (entityId === undefined) throw unsupported(metadata, 'insert');
    await this.enqueue(manager, diff([], await storedTuples(manager, metadata, entity)));
  }

  async beforeUpdate({ queryRunner, manager, metadata, entity, databaseEntity }: UpdateEvent<object>) {
    if (!grantsAccess(metadata)) return;
    if (!entity || !databaseEntity) throw unsupported(metadata, 'update');
    assertTransaction(queryRunner, metadata, 'update');
    this.previous.set(entity, await storedTuples(manager, metadata, databaseEntity));
  }

  async afterUpdate({ manager, metadata, entity, databaseEntity }: UpdateEvent<object>) {
    if (!grantsAccess(metadata) || !entity) return;
    // TypeORM fills columns missing from a partial entity with null, so only the stored row is reliable.
    const after = await storedTuples(manager, metadata, databaseEntity);
    await this.enqueue(manager, diff(this.previous.get(entity) ?? [], after));
    this.previous.delete(entity);
  }

  async beforeRemove({ queryRunner, manager, metadata, databaseEntity }: RemoveEvent<object>) {
    if (!grantsAccess(metadata)) return;
    if (!databaseEntity) throw unsupported(metadata, 'delete');
    assertTransaction(queryRunner, metadata, 'delete');
    await this.enqueue(manager, diff(await storedTuples(manager, metadata, databaseEntity), []));
  }

  async beforeSoftRemove(event: SoftRemoveEvent<object>) {
    await this.beforeRemove(event);
  }

  async beforeRecover({ queryRunner, metadata, databaseEntity }: RecoverEvent<object>) {
    if (!grantsAccess(metadata)) return;
    if (!databaseEntity) throw unsupported(metadata, 'restore');
    assertTransaction(queryRunner, metadata, 'restore');
  }

  async afterRecover({ manager, metadata, databaseEntity }: RecoverEvent<object>) {
    if (!grantsAccess(metadata)) return;
    await this.enqueue(manager, diff([], await storedTuples(manager, metadata, databaseEntity)));
  }

  private async enqueue(manager: EntityManager, changes: Change[]) {
    if (!changes.length) return;
    const repo = manager.getRepository(AuthzOutbox);
    const rows = changes.map(({ tuple, operation }) =>
      repo.create({
        object: tuple.object,
        relation: tuple.relation,
        subject: tuple.subject,
        caveatName: tuple.caveat?.name ?? null,
        caveatContext: tuple.caveat?.context ?? null,
        operation,
      }),
    );
    await repo.save(rows);
  }
}

const accessEntities = new WeakMap<EntityMetadata, boolean>();

/** Asks an instance, not the prototype, because `authzTuples` may be a class field. */
function grantsAccess(metadata: EntityMetadata): boolean {
  let grants = accessEntities.get(metadata);
  if (grants === undefined) {
    grants = typeof (metadata.create() as Partial<AuthzTuplable>).authzTuples === 'function';
    accessEntities.set(metadata, grants);
  }
  return grants;
}

/** A soft-deleted entity grants nothing. */
function tuplesOf({ deleteDateColumn }: EntityMetadata, entity: object): AuthzTuple[] {
  if (deleteDateColumn?.getEntityValue(entity)) return [];
  const tuples = (entity as AuthzTuplable).authzTuples();
  tuples.forEach(assertValidTuple);
  return tuples;
}

/**
 * Reads the row in the current transaction and locks it. The copy that TypeORM
 * loaded may predate the transaction and miss a concurrent change.
 */
async function storedTuples(
  manager: EntityManager,
  metadata: EntityMetadata,
  entity: object,
): Promise<AuthzTuple[]> {
  const row = await manager.findOne<object>(metadata.target, {
    where: metadata.getEntityIdMap(entity) as object,
    withDeleted: true,
    loadEagerRelations: false,
    ...(supportsRowLocks(manager.connection) && { lock: { mode: 'pessimistic_write' } }),
  });
  return row ? tuplesOf(metadata, row) : [];
}

function diff(before: AuthzTuple[], after: AuthzTuple[]): Change[] {
  const old = new Map(before.map(t => [tupleKey(t), t]));
  const current = new Map(after.map(t => [tupleKey(t), t]));
  const caveat = (t?: AuthzTuple) => JSON.stringify([t?.caveat?.name, t?.caveat?.context]);
  return [
    ...[...old].filter(([key]) => !current.has(key)).map(([, tuple]) => ({ tuple, operation: 'delete' as const })),
    ...[...current]
      .filter(([key, tuple]) => !old.has(key) || caveat(old.get(key)) !== caveat(tuple))
      .map(([, tuple]) => ({ tuple, operation: 'insert' as const })),
  ];
}

/** Without a transaction, the row could be saved and its outbox entry lost. */
function assertTransaction(queryRunner: QueryRunner, metadata: EntityMetadata, method: string): void {
  if (!queryRunner.isTransactionActive) throw unsupported(metadata, method);
}

/** TypeORM does not say which rows these change, so SpiceDB would silently keep stale access. */
function unsupported({ targetName }: EntityMetadata, method: string): Error {
  return new Error(
    `${targetName} grants access, so ${method}() and query builder writes cannot be synced to SpiceDB. ` +
      'Use save(), remove(), softRemove() or recover() on loaded or new entities, in a transaction (the default).',
  );
}
