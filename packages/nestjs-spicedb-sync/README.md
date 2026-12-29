# nestjs-spicedb-sync

[![npm](https://img.shields.io/npm/v/nestjs-spicedb-sync.svg)](https://www.npmjs.com/package/nestjs-spicedb-sync)
[![CI](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml)
[![e2e](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml)
[![License: MIT](https://img.shields.io/npm/l/nestjs-spicedb-sync.svg)](https://github.com/aryeko/nestjs-spicedb/blob/main/LICENSE)

Keep [SpiceDB](https://authzed.com/spicedb) in step with your database. SpiceDB can only answer permission checks if it knows who is related to what, and most apps already have that in their tables: memberships, owners, shares.

With this package, a [TypeORM](https://typeorm.io) entity says which relationships it grants. When you save or remove one, the change goes to an outbox table **in the same transaction**, and from there to SpiceDB.

- **Nothing gets lost.** If the transaction rolls back, SpiceDB never hears of it. If SpiceDB is down, the change waits.
- **Fast.** With Postgres, changes are sent right after the commit, without holding it up.
- **In order.** A grant and its removal can't overtake each other. With Postgres, that also holds for several app instances.
- **Works with existing data.** One call imports the rows you already have, while the app keeps running.

It works on its own. To check permissions in NestJS, add [`nestjs-spicedb`](https://www.npmjs.com/package/nestjs-spicedb). The [getting started guide](https://github.com/aryeko/nestjs-spicedb/blob/main/docs/getting-started.md) uses both in a small app.

## Install

```bash
npm install nestjs-spicedb-sync @nestjs/typeorm typeorm pg
```

`pg` is the Postgres driver. For another database, install the [driver that TypeORM needs](https://typeorm.io/docs/getting-started#installation) instead.

Needs NestJS 12, Node 22.13 or later, and TypeORM 0.3.20 or later or 1.x. The package is ESM only.

## Use

Entities that grant access return their relationships from `authzTuples()`:

```ts
// membership.entity.ts
import type { AuthzTuplable } from 'nestjs-spicedb-sync';
import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity()
export class Membership implements AuthzTuplable {
  @PrimaryColumn()
  homeId!: string;

  @PrimaryColumn()
  userId!: string;

  @Column()
  role!: string;

  authzTuples() {
    return [{ object: `home:${this.homeId}`, relation: this.role, subject: `user:${this.userId}` }];
  }
}
```

Add `AuthzOutbox` to your entities, and import the module:

```ts
// app.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthzOutbox, SpiceDbSyncModule } from 'nestjs-spicedb-sync';
import { Membership } from './membership.entity.js';

@Module({
  imports: [
    TypeOrmModule.forRoot({ type: 'postgres', url: process.env.DATABASE_URL, entities: [Membership, AuthzOutbox] }),
    SpiceDbSyncModule.forRoot({
      spicedb: { endpoint: 'spicedb.example.com:50051', token: process.env.SPICEDB_TOKEN! },
    }),
  ],
})
export class AppModule {}
```

Create the `authz_outbox` table with a migration, for example with TypeORM's `migration:generate`. That's all. Saving a `Membership` now grants access, changing its `role` replaces the grant, and removing it revokes access.

### Relationships

Each has an `object`, a `relation` and a `subject`, as in your SpiceDB schema:

| Subject          | Meaning                 |
| ---------------- | ----------------------- |
| `user:42`        | One user                |
| `group:7#member` | Every member of a group |
| `user:*`         | Everyone                |

For access with a condition, such as an end date, add a [caveat](https://authzed.com/docs/spicedb/concepts/caveats). Its context must be JSON, so convert dates to strings:

```ts
const guest = {
  object: 'home:1',
  relation: 'guest',
  subject: 'user:42',
  caveat: { name: 'before', context: { until: until.toISOString() } },
};
```

Use only the entity's own columns in `authzTuples()`, because relations may not be loaded. Let only one row grant each relationship. If two rows grant the same one, removing either revokes it.

## What is synced

| Write                                                                                                                                     |                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `save()`, `remove()`, `softRemove()`, `recover()`                                                                                         | Synced. A change deletes relationships that the entity no longer grants, and writes new ones                                                    |
| `insert()`, `upsert()`, `update()`, `delete()`, `softDelete()`, `restore()`, query builder writes, and `save()` with `transaction: false` | **Throw** for entities that grant access, because the change can't be tracked. If you catch the error inside your own transaction, roll it back |
| Raw SQL, `clear()`, and `ON DELETE CASCADE` in the database                                                                               | **Not seen.** Remove these entities through TypeORM instead                                                                                     |

Other entities are not affected.

## Import existing rows

Rows that existed before you added the package need a one-time import. Deploy the package to every app instance first, then run this once, for example from a script:

```ts
const app = await NestFactory.createApplicationContext(AppModule);
const sync = app.get(SpiceDbSyncService, { strict: false });
console.log(await sync.importExisting()); // { rows, relationships, skipped }
await sync.flush();
await app.close();
```

The app can keep running and writing meanwhile. Rows are read in batches and go through the outbox, so a change made during the import always wins. If the import stops halfway, run it again.

- `entities`: the classes to import. By default, all that have `authzTuples()`.
- `batchSize`: rows per transaction, which stay locked until it ends. Defaults to the [option](#options) of the same name.
- Rows with invalid relationships are logged and counted in `skipped`.
- Relationships already in SpiceDB that no row grants are not removed.

## Delivery

- **Speed:** changes are sent right after the transaction commits, without holding it up. That needs Postgres, MySQL, MariaDB or CockroachDB. With other databases, and for changes that couldn't be delivered, the writer runs every `intervalMs`.
- **Order:** changes to a relationship are applied in the order they were made. With Postgres, several app instances can run the writer safely. With other databases, run it in one instance.
- **Outages:** while SpiceDB is unreachable, everything stays pending and is tried again every `intervalMs`.
- **Rejections:** a change that SpiceDB rejects, such as an unknown relation, doesn't block the others. It is tried again every `intervalMs`, and after `maxAttempts` it gets `failedAt` and `lastError`, and an error is logged. A rejected delete means that access is still in place, so alert on rows with `failedAt`. To retry one, clear `failedAt`.
- **Cleanup:** processed rows are kept. Delete old ones on your own schedule.

## Options

`SpiceDbSyncModule.forRoot()` takes:

| Option              | Default                              |                                             |
| ------------------- | ------------------------------------ | ------------------------------------------- |
| `spicedb.endpoint`  | required                             | Host and port of the gRPC API               |
| `spicedb.token`     | required                             | The preshared key                           |
| `spicedb.insecure`  | `false`                              | Connect without TLS, for local development  |
| `spicedb.timeoutMs` | 5000                                 | How long a write may take                   |
| `intervalMs`        | `SPICEDB_SYNC_INTERVAL_MS`, or 10000 | Pause between retries                       |
| `batchSize`         | 500                                  | Changes per request                         |
| `maxAttempts`       | 10                                   | Tries before a rejected change is set aside |

## Testing

In tests without SpiceDB, pass an object that receives the changes instead of the connection, and call `flush()` to deliver them:

```ts
const writeRelationships = vi.fn(async () => {});
SpiceDbSyncModule.forRoot({ spicedb: { writeRelationships } });

// after the code under test
await app.get(SpiceDbSyncService, { strict: false }).flush();
expect(writeRelationships).toHaveBeenCalled();
```

## Related packages

| Package                                                                  |                                                       |
| ------------------------------------------------------------------------ | ----------------------------------------------------- |
| [`nestjs-spicedb`](https://www.npmjs.com/package/nestjs-spicedb)         | Permission checks with SpiceDB                        |
| [`nestjs-spicedb-opa`](https://www.npmjs.com/package/nestjs-spicedb-opa) | Policy decisions with OPA, alone or on top of SpiceDB |

## Help and contributing

Ask questions and report bugs in the [issues](https://github.com/aryeko/nestjs-spicedb/issues), and report vulnerabilities [privately](https://github.com/aryeko/nestjs-spicedb/blob/main/SECURITY.md). To contribute, start with the [contributing guide](https://github.com/aryeko/nestjs-spicedb/blob/main/CONTRIBUTING.md). Changes are listed in the [changelog](https://github.com/aryeko/nestjs-spicedb/blob/main/packages/nestjs-spicedb-sync/CHANGELOG.md).

## License

[MIT](https://github.com/aryeko/nestjs-spicedb/blob/main/LICENSE)
