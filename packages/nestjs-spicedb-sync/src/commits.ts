import type { DataSource, QueryRunner } from 'typeorm';

const pending = new WeakSet<QueryRunner>();
const listeners = new WeakMap<DataSource, Set<() => void>>();

/** Notes that the current transaction added to the outbox. */
export function markPending(queryRunner: QueryRunner | undefined): void {
  if (queryRunner) pending.add(queryRunner);
}

/** Tells the writers if the transaction that just ended added to the outbox. */
export function transactionEnded(queryRunner: QueryRunner, committed: boolean): void {
  // Still active after an inner transaction, whose changes only count once the outer one commits.
  if (queryRunner.isTransactionActive || !pending.delete(queryRunner) || !committed) return;
  listeners.get(queryRunner.connection)?.forEach((listener) => listener());
}

/** Calls the listener after each commit that added to the outbox. Returns how to stop. */
export function onOutboxCommit(dataSource: DataSource, listener: () => void): () => void {
  const set = listeners.get(dataSource) ?? new Set();
  listeners.set(dataSource, set.add(listener));
  return () => void set.delete(listener);
}
