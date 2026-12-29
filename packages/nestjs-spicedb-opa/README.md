# nestjs-spicedb-opa

Decisions from an [OPA](https://www.openpolicyagent.org/) server, for use in `@nestjs/authorization` policy classes. Works with the stock OPA image.

```bash
npm install nestjs-spicedb-opa @nestjs/authorization
```

Needs NestJS 12.

```ts
@Module({
  imports: [OpaModule.forRoot({ url: 'http://opa:8181' })],
  providers: [RefundPolicy],
})
export class PoliciesModule {}

@Policy()
export class RefundPolicy {
  constructor(private readonly opa: OpaService) {}

  create(user: User | null) {
    return !!user && this.opa.allows({ action: 'refund.create', subject: { id: user.id, roles: user.roles } });
  }
}
```

To combine it with SpiceDB, check SpiceDB first and pass the result to OPA in the input, as [`external-home.policy.ts`](../../examples/smarthome-api/src/policies/external-home.policy.ts) does.

| Option       | Default        |                                                     |
| ------------ | -------------- | --------------------------------------------------- |
| `headers`    | none           | Sent with every request, for example a token        |
| `timeoutMs`  | 1000           |                                                     |
| `policyPath` | `authz/result` | The rule to ask. `allows()` also takes one per call |

The rule must return `{ "allow": boolean }`. The sample app has [one to start from](../../examples/smarthome-api/opa/authz.rego). If OPA can't answer or the rule is undefined, it throws and the request gets a 503.
