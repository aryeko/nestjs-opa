/**
 * The sync tests. Each command is one container; run.ts combines them and breaks things.
 *
 *   setup             empties the database and SpiceDB
 *   save <mode>       times saves
 *   visible <mode>    times how long a saved grant takes to work
 *   churn <mode>      grants, revokes and rolls back until UNTIL, then waits to be stopped
 *   compare           waits until SpiceDB matches the database, and counts what doesn't
 *
 * Modes: `outbox` is nestjs-spicedb-sync. `after-commit` writes to SpiceDB once the
 * transaction has committed, with 3 retries, as many apps do. `none` only saves.
 */
import { deadlineInterceptor, v1 } from '@authzed/authzed-node';
import { type DynamicModule, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthzOutbox, SpiceDbSyncModule, type AuthzTuplable } from 'nestjs-spicedb-sync';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Column, DataSource, Entity, PrimaryColumn } from 'typeorm';
import { databaseUrl, POOL_SIZE, spicedb } from './env.js';

/** Keeps these relationships apart from the ones of the request tests. */
const PREFIX = 'sync-';
const WORKERS = 8;

@Entity()
class Share implements AuthzTuplable {
  @PrimaryColumn()
  documentId!: string;

  @PrimaryColumn()
  userId!: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  authzTuples() {
    return [{ object: `document:${PREFIX}${this.documentId}`, relation: 'viewer', subject: `user:${this.userId}` }];
  }
}

type Mode = 'outbox' | 'after-commit' | 'none';

const database = {
  type: 'postgres' as const,
  url: databaseUrl.replace(/\/app$/, '/sync'),
  entities: [Share, AuthzOutbox],
  extra: { max: POOL_SIZE },
};

const client = v1.NewClient(
  spicedb.token,
  spicedb.endpoint,
  v1.ClientSecurity.INSECURE_PLAINTEXT_CREDENTIALS,
  undefined,
  // The package's own default for writes.
  { interceptors: [deadlineInterceptor(5000)] },
);

@Module({})
class SyncTestModule {
  static for(mode: Mode): DynamicModule {
    const imports = [TypeOrmModule.forRoot(database)];
    if (mode === 'outbox') imports.push(SpiceDbSyncModule.forRoot({ spicedb: { ...spicedb, timeoutMs: 5000 } }));
    return { module: SyncTestModule, imports };
  }
}

async function start(mode: Mode) {
  const app = await NestFactory.createApplicationContext(SyncTestModule.for(mode), { logger: ['error'] });
  return { app, db: app.get(DataSource) };
}

/** Unique for each start of each app. The process id is not: it is 1 in every container. */
const writer = randomUUID();
let counter = 0;
const newShare = () => ({
  documentId: `${writer}-${counter++}`,
  userId: `u${counter % 100}`,
});

async function writeToSpiceDb(share: Pick<Share, 'documentId' | 'userId'>, operation: 'grant' | 'revoke') {
  const { TOUCH, DELETE } = v1.RelationshipUpdate_Operation;
  const request = v1.WriteRelationshipsRequest.create({
    updates: [
      {
        operation: operation === 'grant' ? TOUCH : DELETE,
        relationship: {
          resource: { objectType: 'document', objectId: PREFIX + share.documentId },
          relation: 'viewer',
          subject: { object: { objectType: 'user', objectId: share.userId }, optionalRelation: '' },
        },
      },
    ],
  });
  for (let attempt = 0; ; attempt++) {
    try {
      await client.promises.writeRelationships(request);
      return;
    } catch (error) {
      if (attempt === 3) throw error;
      await sleep(100 * 2 ** attempt);
    }
  }
}

/** Saves in a transaction, as an app does that changes more than one row. */
async function grant(db: DataSource, mode: Mode, rollBack = false): Promise<Share> {
  const share = await db.transaction(async (manager) => {
    const saved = await manager.save(manager.create(Share, newShare()));
    if (rollBack) throw new RolledBack();
    return saved;
  });
  if (mode === 'after-commit') await writeToSpiceDb(share, 'grant');
  return share;
}

async function revoke(db: DataSource, mode: Mode, share: Share) {
  const { documentId, userId } = share;
  await db.transaction((manager) => manager.remove(share));
  if (mode === 'after-commit') await writeToSpiceDb({ documentId, userId }, 'revoke');
}

class RolledBack extends Error {}

const quantile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * q) - 1];
const report = (result: object) => console.log(`RESULT ${JSON.stringify(result)}`);
const summary = (values: number[]) => ({
  count: values.length,
  p50: quantile(values, 0.5),
  p95: quantile(values, 0.95),
  p99: quantile(values, 0.99),
});

const commands: Record<string, (mode: Mode) => Promise<void>> = {
  async setup() {
    const db = await new DataSource({ ...database, dropSchema: true, synchronize: true }).initialize();
    await db.destroy();
    const schema = readFileSync(new URL('../schemas/spicedb.zed', import.meta.url), 'utf8');
    await client.promises.writeSchema(v1.WriteSchemaRequest.create({ schema }));
    await client.promises.deleteRelationships(
      v1.DeleteRelationshipsRequest.create({
        relationshipFilter: { resourceType: 'document', optionalResourceIdPrefix: PREFIX },
      }),
    );
  },

  async save(mode) {
    const { db } = await start(mode);
    const times: number[] = [];
    for (let i = 0; i < 2500; i++) {
      const before = performance.now();
      await grant(db, mode);
      if (i >= 500) times.push(performance.now() - before);
    }
    report(summary(times));
  },

  async visible(mode) {
    const { db } = await start(mode);
    const times: number[] = [];
    for (let i = 0; i < 600; i++) {
      const share = await db.transaction((manager) => manager.save(manager.create(Share, newShare())));
      const committed = performance.now();
      const written = mode === 'after-commit' ? writeToSpiceDb(share, 'grant') : undefined;
      while (!(await canView(share)));
      if (i >= 100) times.push(performance.now() - committed);
      await written;
    }
    report(summary(times));
  },

  async churn(mode) {
    const until = Number(process.env.UNTIL);
    const { db } = await start(mode);
    const errors = { spicedb: 0, other: 0 };
    let writes = 0;
    const work = async () => {
      const mine: Share[] = [];
      while (Date.now() < until) {
        const dice = Math.random();
        try {
          if (dice < 0.2)
            await grant(db, mode, true).catch((e) => (e instanceof RolledBack ? undefined : Promise.reject(e)));
          else if (dice < 0.5 && mine.length) await revoke(db, mode, mine.pop()!);
          else mine.push(await grant(db, mode));
          writes++;
        } catch (error) {
          // The app can only log this: the row is already committed.
          if (typeof (error as { code?: unknown }).code === 'number') errors.spicedb++;
          else {
            errors.other++;
            console.error(error);
          }
        }
        await sleep(10);
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, work));
    report({ writes, errors });
    // Stays up, because a real app does too, and the outbox still has to catch up.
    setInterval(() => undefined, 1000);
    await new Promise(() => undefined);
  },

  async compare() {
    const db = await new DataSource(database).initialize();
    const started = Date.now();
    for (;;) {
      const rows = await db.manager.find(Share);
      const expected = new Set(rows.map((row) => `${PREFIX}${row.documentId} ${row.userId}`));
      const actual = await sharesInSpiceDb();
      const missing = [...expected].filter((share) => !actual.has(share)).length;
      const leftOver = [...actual].filter((share) => !expected.has(share)).length;
      const seconds = (Date.now() - started) / 1000;
      if ((!missing && !leftOver) || seconds > Number(process.env.PATIENCE_SECONDS ?? 60)) {
        report({ rows: rows.length, missing, leftOver, seconds });
        return;
      }
      await sleep(500);
    }
  },
};

async function canView(share: Share) {
  const { permissionship } = await client.promises.checkPermission(
    v1.CheckPermissionRequest.create({
      consistency: { requirement: { oneofKind: 'fullyConsistent', fullyConsistent: true } },
      resource: { objectType: 'document', objectId: PREFIX + share.documentId },
      permission: 'view',
      subject: { object: { objectType: 'user', objectId: share.userId }, optionalRelation: '' },
    }),
  );
  return permissionship === v1.CheckPermissionResponse_Permissionship.HAS_PERMISSION;
}

async function sharesInSpiceDb() {
  const responses = await v1
    .NewClient(spicedb.token, spicedb.endpoint, v1.ClientSecurity.INSECURE_PLAINTEXT_CREDENTIALS)
    .promises.readRelationships(
      v1.ReadRelationshipsRequest.create({
        consistency: { requirement: { oneofKind: 'fullyConsistent', fullyConsistent: true } },
        relationshipFilter: { resourceType: 'document', optionalResourceIdPrefix: PREFIX },
      }),
    );
  return new Set(
    responses.map(
      ({ relationship }) => `${relationship!.resource!.objectId} ${relationship!.subject!.object!.objectId}`,
    ),
  );
}

const [command, mode] = process.argv.slice(2);
await commands[command](mode as Mode);
process.exit();
