import type { DataSource } from 'typeorm';

const ROW_LOCKS = new Set(['postgres', 'cockroachdb', 'mysql', 'mariadb']);

/** SQLite and similar databases have no row locks, and need none for a single app instance. */
export function supportsRowLocks({ options }: DataSource): boolean {
  return ROW_LOCKS.has(options.type);
}

/** Whether a Postgres `NOWAIT` query found its rows locked. */
export function isLockedElsewhere(err: unknown): boolean {
  return (err as { driverError?: { code?: string } })?.driverError?.code === '55P03';
}
