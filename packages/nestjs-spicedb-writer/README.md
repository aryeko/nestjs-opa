# @arye/nestjs-spicedb-writer

Keeps SpiceDB relationships in step with your TypeORM entities. Changes are recorded in an outbox table, in the same transaction as your data, and a background writer applies them to SpiceDB. It works on its own, without the other packages.

## Setup

Add `AuthzOutbox` to your DataSource's entities, create its table with a migration, and import the module:

```ts
@Module({
  imports: [
    TypeOrmModule.forRoot({ /* ... */ entities: [Membership, AuthzOutbox] }),
    SpiceDbWriterModule.forRoot({ spicedb: { endpoint: 'spicedb:50051', token } }),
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
- **Not backfilled:** rows that existed before you added the writer. Import them yourself.

Let only one row grant each relationship. If two rows grant the same one, removing either revokes it.

## The writer

| Option | Default | |
|---|---|---|
| `intervalMs` | `AUTHZ_WRITER_INTERVAL_MS`, or 10000 | Pause between runs, so also roughly how long a revoked grant can last |
| `batchSize` | 500 | Changes per request |
| `maxAttempts` | 10 | Tries before a rejected change is set aside |

- **Order:** changes are applied in the order they were made. With Postgres, several app instances can run the writer safely. With other databases, run it in one instance.
- **Outages:** while SpiceDB is unreachable, everything stays pending.
- **Rejections:** a change that SpiceDB rejects, such as an unknown relation, doesn't block the others. After `maxAttempts` it gets `failedAt` and `lastError`, and an error is logged. A rejected delete means that access is still in place, so alert on rows with `failedAt`. To retry one, clear `failedAt`.
- **Cleanup:** processed rows are kept. Delete old ones on your own schedule.

## Tests

```bash
pnpm -F @arye/nestjs-spicedb-writer test
docker compose -f packages/nestjs-spicedb-writer/docker-compose.yml up -d --wait
pnpm -F @arye/nestjs-spicedb-writer e2e
```
