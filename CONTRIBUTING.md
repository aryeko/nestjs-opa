# Contributing

Thanks for helping. For anything larger than a small fix, please open an issue first, so we can agree on the approach. By taking part you accept the [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities [privately](SECURITY.md).

## Set up

You need Node 22.13 or later and Docker. `corepack enable` gives you the right pnpm version.

```bash
pnpm install
pnpm build
pnpm lint
pnpm test
pnpm format
```

The examples use the built packages, so run `pnpm build` after you change one.

## Tests against real services

Stop each stack with `docker compose -f <file> down -v`.

| What                            | Start                                                                            | Run                               |
| ------------------------------- | -------------------------------------------------------------------------------- | --------------------------------- |
| Sync, with Postgres and SpiceDB | `docker compose -f packages/nestjs-spicedb-sync/docker-compose.yml up -d --wait` | `pnpm -F nestjs-spicedb-sync e2e` |
| Getting started guide           | `docker compose -f examples/getting-started/docker-compose.yml up -d --wait`     | `pnpm -F getting-started e2e`     |
| Sample app, with OPA            | `docker compose -f examples/smarthome-api/docker-compose.yml up -d --wait`       | `pnpm -F smarthome-api e2e`       |

The code in [the guide](docs/getting-started.md) is the code in `examples/getting-started`, and a test checks that they match. Change both.

## Rules that must hold

- If SpiceDB or OPA can't answer, the request is refused.
- A change to a row and its outbox entry are in the same transaction.
- Changes to one relationship reach SpiceDB in the order they were made.
- A write that can't be tracked throws. It is never skipped silently.

A change that touches one of these needs a test that fails without it.

## Pull requests

If the change affects users, run `pnpm changeset` and describe it in a sentence they would understand. Until 1.0, use `minor` for breaking changes and `patch` for the rest.
