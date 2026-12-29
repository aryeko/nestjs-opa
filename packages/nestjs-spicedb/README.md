# nestjs-spicedb

[![npm](https://img.shields.io/npm/v/nestjs-spicedb.svg)](https://www.npmjs.com/package/nestjs-spicedb)
[![CI](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml)
[![e2e](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml)
[![License: MIT](https://img.shields.io/npm/l/nestjs-spicedb.svg)](https://github.com/aryeko/nestjs-spicedb/blob/main/LICENSE)

Check permissions with [SpiceDB](https://authzed.com/spicedb) in NestJS. SpiceDB is an open-source database for permissions that follow relationships, such as "viewers of this folder can open its files", inspired by Google's Zanzibar.

This package plugs it into the official [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization). Routes name a policy class, and the policy asks SpiceDB. If SpiceDB can't answer, the request is refused.

**New to SpiceDB?** The [getting started guide](https://github.com/aryeko/nestjs-spicedb/blob/main/docs/getting-started.md) builds a small app that shares documents.

## Install

```bash
npm install nestjs-spicedb @nestjs/authorization
```

Needs NestJS 12 and Node 22.13 or later. The package is ESM only.

## Use

Given this SpiceDB schema:

```zed
definition user {}

definition document {
  relation owner: user
  relation viewer: user
  permission view = viewer + owner
}
```

Write a policy that asks for the permission:

```ts
// document.policy.ts
import { Policy } from '@nestjs/authorization';
import { SpiceDbService } from 'nestjs-spicedb';

@Policy()
export class DocumentPolicy {
  constructor(private readonly spicedb: SpiceDbService) {}

  view(user: { id: string } | null, id: string) {
    if (!user) return false;
    return this.spicedb.check({
      resource: { type: 'document', id },
      permission: 'view',
      subject: { type: 'user', id: user.id },
    });
  }
}
```

Name it on the route:

```ts
// documents.controller.ts
import { Can } from '@nestjs/authorization';
import { Controller, type ExecutionContext, Get, Param } from '@nestjs/common';
import { DocumentPolicy } from './document.policy.js';

const idParam = (context: ExecutionContext): [string] => [context.switchToHttp().getRequest().params.id];

@Controller('documents')
export class DocumentsController {
  @Get(':id')
  @Can(DocumentPolicy, 'view', idParam)
  view(@Param('id') id: string) {
    return { id };
  }
}
```

And register the modules. Your authentication must set `request.user` before the authorization guard runs.

```ts
// app.module.ts
import { AuthorizationModule } from '@nestjs/authorization';
import { Module } from '@nestjs/common';
import { SpiceDbModule } from 'nestjs-spicedb';
import { DocumentPolicy } from './document.policy.js';
import { DocumentsController } from './documents.controller.js';

@Module({
  imports: [
    AuthorizationModule.forRoot(),
    SpiceDbModule.forRoot({ endpoint: 'spicedb.example.com:50051', token: process.env.SPICEDB_TOKEN! }),
  ],
  controllers: [DocumentsController],
  providers: [DocumentPolicy],
})
export class AppModule {}
```

SpiceDB also has to know who owns and views each document. If that is in a database you use through TypeORM, [`nestjs-spicedb-sync`](https://www.npmjs.com/package/nestjs-spicedb-sync) keeps it up to date.

## API

### `SpiceDbModule`

`forRoot(options)` takes the options directly. `forRootAsync({ imports, inject, useFactory })` takes them from a factory:

```ts
SpiceDbModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    endpoint: config.getOrThrow('SPICEDB_ENDPOINT'),
    token: config.getOrThrow('SPICEDB_TOKEN'),
  }),
});
```

| Option            | Default  |                                                                                                     |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------- |
| `endpoint`        | required | Host and port of the gRPC API                                                                       |
| `token`           | required | The preshared key                                                                                   |
| `insecure`        | `false`  | Connect without TLS, for local development                                                          |
| `timeoutMs`       | 1000     | How long a check may take                                                                           |
| `fullyConsistent` | `false`  | Always read the latest relationships. See [freshness](#freshness)                                   |
| `isGlobal`        | `false`  | Make `SpiceDbService` available in every module. With `forRootAsync()`, set it next to `useFactory` |

### `SpiceDbService`

| Method             | Returns                                                          |
| ------------------ | ---------------------------------------------------------------- |
| `check(check)`     | `Promise<boolean>`                                               |
| `checkAll(checks)` | `Promise<boolean[]>`, in the order of `checks`, from one request |

A check has a `resource`, a `permission`, a `subject`, and optionally a `context` with values for [caveats](https://authzed.com/docs/spicedb/concepts/caveats), such as the current time:

```ts
this.spicedb.check({
  resource: { type: 'home', id },
  permission: 'enter',
  subject: { type: 'user', id: user.id },
  context: { now: new Date().toISOString() }, // must be JSON
});
```

## When a check is refused

| Situation                                       | Result                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| SpiceDB says no                                 | `false`, so the request gets a 403                                                    |
| A caveat lacks a value it needs                 | `false`                                                                               |
| An id has characters that SpiceDB doesn't allow | `false`. SpiceDB can't hold a grant for it                                            |
| SpiceDB is down, too slow, or rejects the check | Throws `ServiceUnavailableException`, so the request gets a 503. The reason is logged |

## Freshness

By default, SpiceDB may answer from data that is a few seconds old, which makes checks fast. A new grant can take that long to work, and a revoked one can linger. If that is too long, set `fullyConsistent`, which makes every check slower.

## Testing

Replace the service in unit tests, so they don't need SpiceDB:

```ts
const moduleRef = await Test.createTestingModule({
  providers: [DocumentPolicy, { provide: SpiceDbService, useValue: { check: async () => true } }],
}).compile();
```

To test your schema as well, run SpiceDB in Docker, as [the guide's app](https://github.com/aryeko/nestjs-spicedb/tree/main/examples/getting-started) does.

## Related packages

| Package                                                                    |                                                                  |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [`nestjs-spicedb-sync`](https://www.npmjs.com/package/nestjs-spicedb-sync) | Sends relationship changes from your TypeORM entities to SpiceDB |
| [`nestjs-spicedb-opa`](https://www.npmjs.com/package/nestjs-spicedb-opa)   | Policy decisions with OPA, alone or on top of SpiceDB            |

## Help and contributing

Ask questions and report bugs in the [issues](https://github.com/aryeko/nestjs-spicedb/issues), and report vulnerabilities [privately](https://github.com/aryeko/nestjs-spicedb/blob/main/SECURITY.md). To contribute, start with the [contributing guide](https://github.com/aryeko/nestjs-spicedb/blob/main/CONTRIBUTING.md). Changes are listed in the [changelog](https://github.com/aryeko/nestjs-spicedb/blob/main/packages/nestjs-spicedb/CHANGELOG.md).

## License

[MIT](https://github.com/aryeko/nestjs-spicedb/blob/main/LICENSE)
