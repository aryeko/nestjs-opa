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

[`benchmarks`](benchmarks) has its own README. Results from another machine or version replace all of [the published ones](benchmarks/RESULTS.md), so that one page never mixes two setups. Then run `pnpm -F benchmarks charts`.

The code in [the guide](docs/getting-started.md) is the code in `examples/getting-started`, and a test checks that they match. Change both.

## Rules that must hold

- If SpiceDB or OPA can't answer, the request is refused.
- A change to a row and its outbox entry are in the same transaction.
- Changes to one relationship reach SpiceDB in the order they were made.
- A write that can't be tracked throws. It is never skipped silently.

A change that touches one of these needs a test that fails without it.

## Pull requests

If the change affects users, run `pnpm changeset` and describe it in a sentence they would understand. Until 1.0, use `minor` for breaking changes and `patch` for the rest.

## Releasing

For maintainers. The [release workflow](.github/workflows/release.yml) keeps a pull request named "chore: release" open while there are unreleased changesets. To release:

1. Open that pull request and click "Approve workflows to run". GitHub holds back the checks on pull requests that a workflow opens.
2. Merge it once the checks pass.
3. Open the new run of the release workflow and approve the `npm` environment.

The workflow then publishes the packages to npm, with provenance, and creates the GitHub releases. No npm token is stored, because npm trusts the workflow.

If the pull request is missing, run the workflow by hand from the Actions tab. It needs:

- the Actions variable `RELEASES_ENABLED` with the value `true`
- the setting "Allow GitHub Actions to create and approve pull requests" (Actions > General)
- a trusted publisher on npmjs.com for each package: GitHub Actions, user `aryeko`, repository `nestjs-spicedb`, workflow `release.yml`, environment `npm`, with `npm publish` allowed. In the GitHub settings, that environment has a maintainer as required reviewer. npm drops a new one if nothing is published within 2 days.

### A new package

npm can only trust a workflow for a package that exists, so publish the first version by hand from an up-to-date `main`:

```bash
npm login
pnpm install && pnpm build
pnpm changeset publish
git push --tags
```

npm may show only `0.0.0-stage` at first, and installing can fail with a 404 for a few minutes after that. Wait before you try anything else. Then add the trusted publisher.
