# @arye/nestjs-opa-rego

Generic Rego policy for use with `@arye/nestjs-opa-adapter`, and a CLI that bundles it with your app's data.

A request is allowed when one of the caller's roles grants the action and every relationship check in the input passed. The policy does not call SpiceDB: your policy class does, and passes the results in `input.relationships`.

```json
{
  "subject": { "type": "user", "id": "dad", "roles": ["owner"] },
  "action": "camera.stream",
  "relationships": [{ "allowed": true }]
}
```

## Data

Put your data in a directory, with one `data.json` per subdirectory:

- `roles/data.json`: the actions each role grants, such as `{ "owner": { "actions": ["camera.stream"] } }`
- `actionMaps/data.json`: actions that must have at least one check, such as `{ "scoped_actions": { "camera.stream": true } }`. If a policy class forgets the check for one of these, the request is denied.

## Commands

```bash
pnpm -F @arye/nestjs-opa-rego build-bundle --data <directory>
pnpm -F @arye/nestjs-opa-rego test:policy
```

The bundle goes to `dist/bundle`. The tests need the `opa` CLI, version 1.0 or later.
