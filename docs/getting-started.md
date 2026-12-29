# Getting started

You will build a small API where people own documents and share them with others. SpiceDB decides who may see a document, and your Postgres rows decide what SpiceDB knows. The finished app is in [`examples/getting-started`](../examples/getting-started).

You need Node 22.13 or later, Docker, and a NestJS 12 app. To create one, run `npx @nestjs/cli@latest new documents`.

## 1. Install

```bash
npm install nestjs-spicedb nestjs-spicedb-sync @nestjs/authorization @nestjs/typeorm typeorm pg
```

## 2. Start SpiceDB and Postgres

The schema says what permissions exist. An owner can view and share a document, and a viewer can only view it.

`spicedb.yaml`:

```yaml
schema: |-
  definition user {}

  definition document {
    relation owner: user
    relation viewer: user
    permission view = viewer + owner
    permission share = owner
  }
```

`docker-compose.yml`:

```yaml
services:
  spicedb:
    image: authzed/spicedb:v1.58.0
    # Keeps relationships in memory, so they are lost when it stops.
    command: ['serve', '--datastore-bootstrap-files=/spicedb.yaml']
    environment:
      SPICEDB_GRPC_PRESHARED_KEY: dev-token
      # Read changes at once. By default, answers may be a few seconds old.
      SPICEDB_DATASTORE_REVISION_QUANTIZATION_INTERVAL: 0s
    volumes:
      - ./spicedb.yaml:/spicedb.yaml:ro
    ports:
      - '127.0.0.1:50051:50051'
    healthcheck:
      test: ['CMD', 'grpc_health_probe', '-addr=localhost:50051']
      interval: 2s
      retries: 30

  postgres:
    image: postgres:17
    environment:
      POSTGRES_PASSWORD: postgres
    ports:
      - '127.0.0.1:5432:5432'
    healthcheck:
      # Over TCP, which only answers once the first-run setup is done.
      test: ['CMD', 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']
      interval: 2s
      retries: 30
```

```bash
docker compose up -d --wait
```

## 3. Say which rows grant access

An entity that grants access returns its relationships from `authzTuples()`. When you save or remove one, the change is recorded in the same transaction and sent to SpiceDB right after it commits.

`src/documents.entity.ts`:

```ts
import type { AuthzTuplable } from 'nestjs-spicedb-sync';
import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

@Entity()
export class Document implements AuthzTuplable {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  title!: string;

  @Column()
  ownerId!: string;

  authzTuples() {
    return [{ object: `document:${this.id}`, relation: 'owner', subject: `user:${this.ownerId}` }];
  }
}

@Entity()
export class DocumentViewer implements AuthzTuplable {
  @PrimaryColumn('uuid')
  documentId!: string;

  @PrimaryColumn()
  userId!: string;

  authzTuples() {
    return [{ object: `document:${this.documentId}`, relation: 'viewer', subject: `user:${this.userId}` }];
  }
}
```

## 4. Write the policy

`src/document.policy.ts`:

```ts
import { Policy } from '@nestjs/authorization';
import { SpiceDbService } from 'nestjs-spicedb';

export interface User {
  id: string;
}

@Policy()
export class DocumentPolicy {
  constructor(private readonly spicedb: SpiceDbService) {}

  create(user: User | null) {
    return !!user;
  }

  view(user: User | null, id: string) {
    return this.can(user, 'view', id);
  }

  share(user: User | null, id: string) {
    return this.can(user, 'share', id);
  }

  private can(user: User | null, permission: string, id: string) {
    if (!user) return false;
    return this.spicedb.check({
      resource: { type: 'document', id },
      permission,
      subject: { type: 'user', id: user.id },
    });
  }
}
```

## 5. Protect the routes

`@Can()` names the policy method that must allow the request. A route without it is denied, so you can't forget one.

`src/documents.controller.ts`:

```ts
import { Can } from '@nestjs/authorization';
import { Body, Controller, Delete, type ExecutionContext, Get, Param, Post, Put, Req } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DocumentPolicy, type User } from './document.policy.js';
import { Document, DocumentViewer } from './documents.entity.js';

const idParam = (context: ExecutionContext): [string] => [context.switchToHttp().getRequest().params.id];

@Controller('documents')
export class DocumentsController {
  constructor(private readonly db: DataSource) {}

  @Post()
  @Can(DocumentPolicy, 'create')
  create(@Req() { user }: { user: User }, @Body('title') title: string) {
    return this.db.manager.save(this.db.manager.create(Document, { title, ownerId: user.id }));
  }

  @Get(':id')
  @Can(DocumentPolicy, 'view', idParam)
  view(@Param('id') id: string) {
    return this.db.manager.findOneByOrFail(Document, { id });
  }

  @Put(':id/viewers/:userId')
  @Can(DocumentPolicy, 'share', idParam)
  async share(@Param('id') documentId: string, @Param('userId') userId: string) {
    await this.db.manager.save(this.db.manager.create(DocumentViewer, { documentId, userId }));
  }

  @Delete(':id/viewers/:userId')
  @Can(DocumentPolicy, 'share', idParam)
  async unshare(@Param('id') documentId: string, @Param('userId') userId: string) {
    const viewer = await this.db.manager.findOneBy(DocumentViewer, { documentId, userId });
    if (viewer) await this.db.manager.remove(viewer);
  }
}
```

## 6. Put it together

`src/app.module.ts`:

```ts
import { AuthorizationModule } from '@nestjs/authorization';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SpiceDbModule } from 'nestjs-spicedb';
import { AuthzOutbox, SpiceDbSyncModule } from 'nestjs-spicedb-sync';
import { DocumentPolicy } from './document.policy.js';
import { DocumentsController } from './documents.controller.js';
import { Document, DocumentViewer } from './documents.entity.js';

const spicedb = { endpoint: 'localhost:50051', token: 'dev-token', insecure: true };

@Module({
  imports: [
    AuthorizationModule.forRoot(),
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: 'postgres://postgres:postgres@localhost:5432/postgres',
      entities: [Document, DocumentViewer, AuthzOutbox],
      synchronize: true, // use migrations in a real app
    }),
    SpiceDbModule.forRoot(spicedb),
    SpiceDbSyncModule.forRoot({ spicedb }),
  ],
  controllers: [DocumentsController],
  providers: [DocumentPolicy],
})
export class AppModule {}
```

`src/main.ts`:

```ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule);

// Stands in for your authentication, which must set `request.user`. Never trust such a header in a real app.
app.use((request: { headers: Record<string, string>; user?: { id: string } }, _response: unknown, next: () => void) => {
  const id = request.headers['x-user'];
  if (id) request.user = { id };
  next();
});

app.enableShutdownHooks();
await app.listen(3000);
```

## 7. Try it

Start the app with `npm start`. Then, in another terminal:

```bash
id=$(curl -s localhost:3000/documents -H 'x-user: alice' -H 'content-type: application/json' -d '{"title":"Plan"}' | sed 's/.*"id":"\([^"]*\)".*/\1/')

curl -i localhost:3000/documents/$id -H 'x-user: bob'                       # 403
curl -X PUT localhost:3000/documents/$id/viewers/bob -H 'x-user: alice'
curl -i localhost:3000/documents/$id -H 'x-user: bob'                       # 200
curl -X DELETE localhost:3000/documents/$id/viewers/bob -H 'x-user: alice'
curl -i localhost:3000/documents/$id -H 'x-user: bob'                       # 403
```

## Before production

- **Authentication:** set `request.user` from a verified session or token, not a header.
- **SpiceDB:** use a [datastore that persists](https://authzed.com/docs/spicedb/concepts/datastores), TLS, and a secret token.
- **Freshness:** SpiceDB may answer from data that is a few seconds old, so a revoked grant can linger briefly. This guide turns that off. In production, choose between that setting and [`fullyConsistent`](../packages/nestjs-spicedb#readme), which makes every check slower.
- **Outbox table:** create `authz_outbox` with a migration, delete processed rows on a schedule, and alert on rows with `failedAt`. See [delivery](../packages/nestjs-spicedb-sync#delivery).
- **Existing data:** [import the rows](../packages/nestjs-spicedb-sync#import-existing-rows) you had before.

## Next steps

- [Time-limited access with caveats](../packages/nestjs-spicedb-sync#relationships)
- [Rules that aren't about relationships, with OPA](../packages/nestjs-spicedb-opa#readme)
- [A larger example](../examples/smarthome-api), with nested groups, guests and OPA
