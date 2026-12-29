# nestjs-spicedb-opa

[![npm](https://img.shields.io/npm/v/nestjs-spicedb-opa.svg)](https://www.npmjs.com/package/nestjs-spicedb-opa)
[![CI](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/ci.yml)
[![e2e](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml/badge.svg)](https://github.com/aryeko/nestjs-spicedb/actions/workflows/e2e.yml)
[![License: MIT](https://img.shields.io/npm/l/nestjs-spicedb-opa.svg)](https://github.com/aryeko/nestjs-spicedb/blob/main/LICENSE)

Ask [Open Policy Agent](https://www.openpolicyagent.org/) (OPA) for decisions in NestJS. Rules live in Rego, outside your app, so you can test and change them without a deploy. Examples are "refunds over $10,000 need a second approver" and "nothing is allowed during a lockdown".

It plugs into the official [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization) and works with the standard OPA image. You can use it alone or [on top of SpiceDB](#with-spicedb). If OPA can't answer, the request is refused.

## Install

```bash
npm install nestjs-spicedb-opa @nestjs/authorization
```

Needs NestJS 12 and Node 22.13 or later. The package is ESM only.

## Use

Write the rule. It must return an object with `allow`:

```rego
# authz.rego
package authz

default allow := false

allow if {
	input.action == "refund.create"
	"support" in input.subject.roles
	input.amount <= 10000
}

result := {"allow": allow}
```

```bash
docker run -p 8181:8181 -v "$PWD/authz.rego:/authz.rego:ro" openpolicyagent/opa:1.22.4 run --server --addr=0.0.0.0:8181 /authz.rego
```

Ask for it in a policy class:

```ts
// refund.policy.ts
import { Policy } from '@nestjs/authorization';
import { OpaService } from 'nestjs-spicedb-opa';

@Policy()
export class RefundPolicy {
  constructor(private readonly opa: OpaService) {}

  create(user: { id: string; roles: string[] } | null, amount: number) {
    if (!user) return false;
    return this.opa.allows({ action: 'refund.create', subject: { id: user.id, roles: user.roles }, amount });
  }
}
```

Name it on the route:

```ts
// refunds.controller.ts
import { Can } from '@nestjs/authorization';
import { Body, Controller, type ExecutionContext, Post } from '@nestjs/common';
import { RefundPolicy } from './refund.policy.js';

const amount = (context: ExecutionContext): [number] => [context.switchToHttp().getRequest().body?.amount];

@Controller('refunds')
export class RefundsController {
  @Post()
  @Can(RefundPolicy, 'create', amount)
  create(@Body('amount') amount: number) {
    return { refunded: amount };
  }
}
```

And register the modules. Your authentication must set `request.user` before the authorization guard runs.

```ts
// app.module.ts
import { AuthorizationModule } from '@nestjs/authorization';
import { Module } from '@nestjs/common';
import { OpaModule } from 'nestjs-spicedb-opa';
import { RefundPolicy } from './refund.policy.js';
import { RefundsController } from './refunds.controller.js';

@Module({
  imports: [AuthorizationModule.forRoot(), OpaModule.forRoot({ url: 'http://localhost:8181' })],
  controllers: [RefundsController],
  providers: [RefundPolicy],
})
export class AppModule {}
```

## With SpiceDB

SpiceDB knows who is related to what, and OPA decides what that is worth. Check SpiceDB with [`nestjs-spicedb`](https://www.npmjs.com/package/nestjs-spicedb) first, and pass the answer to OPA in the input:

```ts
async stream(user: User | null, id: string) {
  if (!user) return false;
  const related = await this.spicedb.check({
    resource: { type: 'camera', id },
    permission: 'view',
    subject: { type: 'user', id: user.id },
  });
  return this.opa.allows({ action: 'camera.stream', subject: { id: user.id }, related });
}
```

OPA doesn't call SpiceDB itself, so you don't need a custom OPA build. The [smart home example](https://github.com/aryeko/nestjs-spicedb/tree/main/examples/smarthome-api) does this, with a [Rego policy and its tests](https://github.com/aryeko/nestjs-spicedb/tree/main/examples/smarthome-api/opa).

## API

### `OpaModule`

`forRoot(options)` takes the options directly. `forRootAsync({ imports, inject, useFactory })` takes them from a factory.

| Option       | Default        |                                                                                                 |
| ------------ | -------------- | ----------------------------------------------------------------------------------------------- |
| `url`        | required       | Address of the OPA server                                                                       |
| `headers`    | none           | Sent with every request, for example a token                                                    |
| `timeoutMs`  | 1000           | How long a decision may take                                                                    |
| `policyPath` | `authz/result` | The rule to ask: its package, then its name                                                     |
| `isGlobal`   | `false`        | Make `OpaService` available in every module. With `forRootAsync()`, set it next to `useFactory` |

### `OpaService`

`allows(input, policyPath?)` returns `Promise<boolean>`. The input must be JSON.

| Situation                                          | Result                                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The rule returns `{ "allow": true }`               | `true`                                                                                |
| It returns anything else                           | `false`, so the request gets a 403                                                    |
| The rule doesn't exist, or OPA is down or too slow | Throws `ServiceUnavailableException`, so the request gets a 503. The reason is logged |

## Testing

Replace the service in unit tests, and test the rules themselves with [`opa test`](https://www.openpolicyagent.org/docs/policy-testing):

```ts
const moduleRef = await Test.createTestingModule({
  providers: [RefundPolicy, { provide: OpaService, useValue: { allows: async () => true } }],
}).compile();
```

## Related packages

| Package                                                                    |                                                                  |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [`nestjs-spicedb`](https://www.npmjs.com/package/nestjs-spicedb)           | Permission checks with SpiceDB                                   |
| [`nestjs-spicedb-sync`](https://www.npmjs.com/package/nestjs-spicedb-sync) | Sends relationship changes from your TypeORM entities to SpiceDB |

## Help and contributing

Ask questions and report bugs in the [issues](https://github.com/aryeko/nestjs-spicedb/issues), and report vulnerabilities [privately](https://github.com/aryeko/nestjs-spicedb/blob/main/SECURITY.md). To contribute, start with the [contributing guide](https://github.com/aryeko/nestjs-spicedb/blob/main/CONTRIBUTING.md). Changes are listed in the [changelog](https://github.com/aryeko/nestjs-spicedb/blob/main/packages/nestjs-spicedb-opa/CHANGELOG.md).

## License

[MIT](https://github.com/aryeko/nestjs-spicedb/blob/main/LICENSE)
