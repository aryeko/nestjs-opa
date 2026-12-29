# smarthome-api

Sample app for the SpiceDB and OPA adapters, built on [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization). The same routes run on in-process rules or on SpiceDB and OPA, chosen by `AUTHZ_BACKEND` in [`src/policies/policies.module.ts`](src/policies/policies.module.ts).

Run all commands from the repository root.

## Run in process

```bash
pnpm install
pnpm -r build
pnpm -F smarthome-api start
```

The demo data is in SQLite, in memory, so changes are lost on restart.

## Run with SpiceDB and OPA

This needs Docker. The stack fills the app's Postgres database, imports those rows into SpiceDB with [`src/import.ts`](src/import.ts), and starts the app. Later changes sync within a second.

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

Share the parents' room, and the second request is allowed too. Send `DELETE` to the same address to undo it.

```bash
curl -X PUT localhost:3000/groups/parents/operator/grandma -H "authorization: Bearer $(token dad)"
```

The login has no passwords and the signing key is hardcoded, so never deploy this app.

[`test/scenarios.ts`](test/scenarios.ts) lists the expected decisions, and both backends are tested against it.
