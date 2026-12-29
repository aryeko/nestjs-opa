# nestjs-spicedb

Relationship-based access control for NestJS with [SpiceDB](https://authzed.com/spicedb), built on the official [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization) package. Its guard and `@Can()` protect the routes, and your policy classes ask SpiceDB. Moving a policy from TypeScript rules to SpiceDB or OPA doesn't change your routes.

## Packages

- [`nestjs-spicedb`](packages/nestjs-spicedb): permission checks with SpiceDB
- [`nestjs-spicedb-sync`](packages/nestjs-spicedb-sync): keeps SpiceDB in step with your TypeORM entities
- [`nestjs-spicedb-opa`](packages/nestjs-spicedb-opa): policy decisions with OPA, alone or on top of SpiceDB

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
