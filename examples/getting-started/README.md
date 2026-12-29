# getting-started

The finished app from the [getting started guide](../../docs/getting-started.md). From the repository root:

```bash
pnpm install
pnpm build
docker compose -f examples/getting-started/docker-compose.yml up -d --wait
pnpm -F getting-started start
```
