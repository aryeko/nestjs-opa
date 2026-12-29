# nestjs-spicedb

Permission checks with [SpiceDB](https://authzed.com/spicedb), for use in `@nestjs/authorization` policy classes.

```bash
npm install nestjs-spicedb @nestjs/authorization
```

Needs NestJS 12. New here? Follow the [getting started guide](../../docs/getting-started.md).

```ts
@Module({
  imports: [SpiceDbModule.forRoot({ endpoint: 'spicedb:50051', token })],
  providers: [DevicePolicy],
})
export class PoliciesModule {}

@Policy()
export class DevicePolicy {
  constructor(private readonly spicedb: SpiceDbService) {}

  unlock(user: User | null, deviceId: string) {
    if (!user) return false;
    return this.spicedb.check({
      resource: { type: 'device', id: deviceId },
      permission: 'unlock',
      subject: { type: 'user', id: user.id },
      context: { now: new Date().toISOString() }, // for caveats
    });
  }
}
```

`checkAll()` runs several checks in one request. `forRootAsync()` takes the options from a factory.

| Option            | Default |                                                                                                                                              |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `insecure`        | `false` | Connect without TLS, for local development                                                                                                   |
| `timeoutMs`       | 1000    |                                                                                                                                              |
| `fullyConsistent` | `false` | Always read the latest relationships. By default SpiceDB may answer from a snapshot a few seconds old, so a revoked grant can linger briefly |

A check is denied if a caveat still lacks a value, or if an id has characters SpiceDB doesn't allow. If SpiceDB can't answer, it throws and the request gets a 503.
