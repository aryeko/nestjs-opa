# smarthome-api

Sample app for the SpiceDB and OPA adapters, built on [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization). The same routes run on in-process rules or on SpiceDB and OPA, chosen by `AUTHZ_BACKEND` in [`src/policies/policies.module.ts`](src/policies/policies.module.ts).

Run all commands from the repository root.

## Run in process

```bash
pnpm install
pnpm -r build
pnpm -F smarthome-api start
```

## Run with SpiceDB and OPA

This needs Docker. The schema and demo data load on startup.

```bash
pnpm -r build
pnpm -F smarthome-api bundle
docker compose -f examples/smarthome-api/docker-compose.yml up -d --wait
pnpm -F smarthome-api e2e
```

## Try it

```bash
token() { curl -s localhost:3000/auth/login -H 'content-type: application/json' -d "{\"sub\":\"$1\"}" | sed 's/.*:"\(.*\)"}/\1/'; }
curl -X POST localhost:3000/lights/kids_light/toggle -H "authorization: Bearer $(token grandma)"     # allowed
curl -X POST localhost:3000/lights/parents_light/toggle -H "authorization: Bearer $(token grandma)"  # 403
```

The login has no passwords and the signing key is hardcoded, so never deploy this app.

[`test/scenarios.ts`](test/scenarios.ts) lists the expected decisions, and both backends are tested against it.
