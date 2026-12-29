import type { EntityManager, EntityMetadata } from 'typeorm';
import { markPending } from './commits.js';
import { AuthzOutbox, type AuthzOperation } from './outbox.entity.js';
import { assertValidTuple, type AuthzTuple } from './tuple.js';

/**
 * Implemented by entities that grant access. Derive tuples from the entity's own
 * columns, such as `homeId`: relations may not be loaded when this runs.
 */
export interface AuthzTuplable {
  authzTuples(): AuthzTuple[];
}

export type Change = { tuple: AuthzTuple; operation: AuthzOperation };

const accessEntities = new WeakMap<EntityMetadata, boolean>();

/** Asks an instance, not the prototype, because `authzTuples` may be a class field. */
export function grantsAccess(metadata: EntityMetadata): boolean {
  let grants = accessEntities.get(metadata);
  if (grants === undefined) {
    grants = typeof (metadata.create() as Partial<AuthzTuplable>).authzTuples === 'function';
    accessEntities.set(metadata, grants);
  }
  return grants;
}

/** A soft-deleted entity grants nothing. */
export function tuplesOf({ deleteDateColumn }: EntityMetadata, entity: object): AuthzTuple[] {
  if (deleteDateColumn?.getEntityValue(entity)) return [];
  const tuples = (entity as AuthzTuplable).authzTuples();
  tuples.forEach(assertValidTuple);
  return tuples;
}

/** Records the changes in the outbox, in the manager's transaction. */
export async function enqueue(manager: EntityManager, changes: Change[]): Promise<void> {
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
  markPending(manager.queryRunner);
}
