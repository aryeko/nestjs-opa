# nestjs-spicedb-sync

Keeps SpiceDB relationships in step with your TypeORM entities. Changes are recorded in an outbox table, in the same transaction as your data, and a background writer applies them to SpiceDB. It works on its own, without the other packages.

```bash
npm install nestjs-spicedb-sync
```

Needs NestJS 12, and TypeORM 0.3.20 or later or 1.x. The [getting started guide](../../docs/getting-started.md) shows it in a small app.

## Setup

Add `AuthzOutbox` to your DataSource's entities, create its table with a migration, and import the module:

```ts
@Module({
  imports: [
    TypeOrmModule.forRoot({ /* ... */ entities: [Membership, AuthzOutbox] }),
    SpiceDbSyncModule.forRoot({ spicedb: { endpoint: 'spicedb:50051', token } }),
  ],
})
export class AppModule {}
```

Entities that grant access return their relationships from `authzTuples()`:

```ts
@Entity()
export class Membership implements AuthzTuplable {
  // columns...

  authzTuples() {
    return [
      {
        object: `home:${this.homeId}`,
        relation: this.role,
        subject: `user:${this.userId}`, // or `user_group:${id}#member`
        ...(this.until && { caveat: { name: 'before', context: { until: this.until } } }),
      },
    ];
  }
}
```

Use only the entity's own columns there, because relations may not be loaded. Caveat context must be JSON, so convert dates to strings.

## What is synced

`save()`, `remove()`, `softRemove()` and `recover()` are tracked. When an entity changes, relationships it no longer grants are deleted and new ones are written.

- **Refused:** `insert()`, `upsert()`, `update()`, `delete()`, `softDelete()`, `restore()` and query builder writes throw for these entities, because TypeORM doesn't say which rows they change. So does `save()` with `transaction: false`. If you catch the error inside your own transaction, roll it back.
- **Not seen:** raw SQL, `clear()` and database-level `ON DELETE CASCADE`. Remove those entities through TypeORM.

Let only one row grant each relationship. If two rows grant the same one, removing either revokes it.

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
- `batchSize`: rows per transaction, which stay locked until it ends. Defaults to the option below.
- Rows with invalid relationships are logged and counted in `skipped`.
- Relationships already in SpiceDB that no row grants are not removed.

## Delivery

| Option        | Default                              |                                             |
| ------------- | ------------------------------------ | ------------------------------------------- |
| `intervalMs`  | `SPICEDB_SYNC_INTERVAL_MS`, or 10000 | Pause between retries                       |
| `batchSize`   | 500                                  | Changes per request                         |
| `maxAttempts` | 10                                   | Tries before a rejected change is set aside |

- **Speed:** changes are sent right after the transaction commits, without holding it up. That needs Postgres, MySQL, MariaDB or CockroachDB. With other databases, and for changes that couldn't be delivered, the writer runs every `intervalMs`.
- **Order:** changes to a relationship are applied in the order they were made. With Postgres, several app instances can run the writer safely. With other databases, run it in one instance.
- **Outages:** while SpiceDB is unreachable, everything stays pending and is tried again every `intervalMs`.
- **Rejections:** a change that SpiceDB rejects, such as an unknown relation, doesn't block the others. It is tried again every `intervalMs`, and after `maxAttempts` it gets `failedAt` and `lastError`, and an error is logged. A rejected delete means that access is still in place, so alert on rows with `failedAt`. To retry one, clear `failedAt`.
- **Cleanup:** processed rows are kept. Delete old ones on your own schedule.
