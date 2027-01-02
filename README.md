# nestjs-spicedb

[![npm](https://img.shields.io/npm/v/nestjs-spicedb.svg)](https://www.npmjs.com/package/nestjs-spicedb)
[![CI](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml)
[![e2e](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Permissions that follow relationships, such as "viewers of this folder can open its files", for NestJS. [SpiceDB](https://authzed.com/spicedb) answers the checks, and your TypeORM entities keep it up to date.

It builds on the official [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization) package. A route names a policy, and the policy asks SpiceDB:

```ts
@Get(':id')
@Can(DocumentPolicy, 'view', idParam)
view(@Param('id') id: string) { /* ... */ }
```

```ts
@Policy()
export class DocumentPolicy {
  constructor(private readonly spicedb: SpiceDbService) {}

  view(user: User | null, id: string) {
    if (!user) return false;
    return this.spicedb.check({
      resource: { type: 'document', id },
      permission: 'view',
      subject: { type: 'user', id: user.id },
    });
  }
}
```

**[Get started](docs/getting-started.md)** with a small app that shares documents.

```bash
npm install nestjs-spicedb @nestjs/authorization
```

## Packages

| Package                                               |                                                                                                             |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [`nestjs-spicedb`](packages/nestjs-spicedb)           | Permission checks with SpiceDB                                                                              |
| [`nestjs-spicedb-sync`](packages/nestjs-spicedb-sync) | Sends relationship changes from your TypeORM entities to SpiceDB, through an outbox in the same transaction |
| [`nestjs-spicedb-opa`](packages/nestjs-spicedb-opa)   | Policy decisions with [OPA](https://www.openpolicyagent.org/), alone or on top of SpiceDB                   |

Each works without the others. They are ESM only.

|                        | Supported                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------- |
| Node                   | 22.13 or later                                                                         |
| NestJS                 | 12                                                                                     |
| TypeORM, for the sync  | 0.3.20 or later, and 1.x                                                               |
| Database, for the sync | Tested with Postgres. Others work with [limits](packages/nestjs-spicedb-sync#delivery) |

## When something fails

- A route without `@Can()` is denied.
- If SpiceDB or OPA can't answer, the request gets a 503. It is never let through.
- If SpiceDB is down when a row changes, the change waits in the outbox and is sent later, in order.
- A write that the sync can't track, such as `update()` on an entity that grants access, throws.

SpiceDB may answer from data that is a few seconds old, so a revoked grant can linger briefly. The [`fullyConsistent`](packages/nestjs-spicedb#readme) option avoids that and makes checks slower.

## Benchmarks

We compared it with other permission servers, OpenFGA and Permify, in the same NestJS app, with 1,000,000 relationships:

- With SpiceDB down or an app killed, `nestjs-spicedb-sync` lost no changes. Writing to SpiceDB after the commit left thousands of wrong permissions.
- A page of 50 checks takes 9.07 ms at p95, less than half the time of OpenFGA or Permify.
- One check takes 3.06 ms at p95, the same as SpiceDB's own client. OpenFGA is slightly faster.
- OpenFGA and Permify handle more requests per second.
- After losing access, a user still got in for up to 5.3 seconds with our defaults, and for 13 ms at most with [`fullyConsistent`](packages/nestjs-spicedb/README.md#freshness). Permify showed no delay, and neither did OpenFGA without its cache.

Plain SQL, Cerbos, CASL and Casbin are in the results too. They need no permission server, and all but CASL are faster. They [work differently](benchmarks/RESULTS.md#three-ways-to-check), so they suit other apps.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="benchmarks/charts/sync-dark.svg">
  <img src="benchmarks/charts/sync-light.svg" alt="Wrong permissions left after 6 runs of each failure. SpiceDB down: 4,830 when written after the commit, 0 with nestjs-spicedb-sync. App killed: 20 and 0.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="benchmarks/charts/page-dark.svg">
  <img src="benchmarks/charts/page-light.svg" alt="p95 for a page of 50 checks, in ms: SQL 3.67, Casbin 4.03, Cerbos 8.04, nestjs-spicedb 9.07, CASL 9.55, SpiceDB client 10.3, OpenFGA 20.7, nestjs-spicedb with OPA 21.7, Permify 23.6 with either cache, OpenFGA cached 27.8.">
</picture>

[All results](benchmarks/RESULTS.md), including where others do better, and [how to run it](benchmarks).

## Is it for you?

SpiceDB is a service you have to run. It pays off when access is inherited through several levels, or when several services share the same permissions. If your rules fit in one app and one database, policy classes in plain TypeScript are simpler. You can move them to SpiceDB later without changing your routes.

## Examples

- [`getting-started`](examples/getting-started): the app from the guide
- [`smarthome-api`](examples/smarthome-api): nested groups, time-limited guests and OPA, on in-process rules or on SpiceDB with the same routes

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities [privately](SECURITY.md).

## License

[MIT](LICENSE)
