# nestjs-opa

SpiceDB and OPA for NestJS's official [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization) package. Its guard and `@Can()` protect the routes, and your policy classes call the adapters. Moving a policy from TypeScript rules to SpiceDB or OPA doesn't change your routes.

## Packages

- [`@arye/nestjs-spicedb-adapter`](packages/nestjs-spicedb-adapter): permission checks with SpiceDB
- [`@arye/nestjs-opa-adapter`](packages/nestjs-opa-adapter): policy decisions with OPA
- [`@arye/nestjs-opa-rego`](packages/nestjs-opa-rego): generic Rego policy and bundle CLI
- [`@arye/nestjs-spicedb-writer`](packages/nestjs-spicedb-writer): keeps SpiceDB in step with your TypeORM entities

All packages are ESM and need NestJS 12.

## Example

[`smarthome-api`](examples/smarthome-api) runs the same routes on in-process rules or on SpiceDB and OPA.

## Development

Needs Node 22.12 or later.

```bash
pnpm i
pnpm -r build
pnpm -r lint
pnpm -r test
```
