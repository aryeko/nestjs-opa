/**
 * The contenders for the test in which permissions change. Each one can also
 * share a document and take that back, the way an app would do it: the row in
 * the app's database changes first, and then whatever the contender keeps itself.
 */
import { Injectable } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RedisWatcher } from '@casbin/redis-watcher';
// Its Redis client. A direct dependency on one would give us a second copy of TypeORM, which has it as a peer.
import { RedisConnection } from '@casbin/redis-watcher/lib/redis.js';
import { SpiceDbModule, SpiceDbService } from 'nestjs-spicedb';
import { AuthzOutbox, SpiceDbSyncModule, type AuthzTuplable } from 'nestjs-spicedb-sync';
import { DataSource, Entity, PrimaryColumn } from 'typeorm';
import type { ChangingEngine } from '../engine.js';
import { databaseUrl, POOL_SIZE, redisUrl, spicedb } from '../env.js';
import { CasbinEngine } from './casbin.js';
import { Database } from './database.js';
import type { Contender } from './index.js';
import { NestjsSpiceDbEngine } from './nestjs-spicedb.js';
import { OpenFgaEngine } from './openfga.js';
import { PERMIFY_TENANT, PermifyEngine } from './permify.js';
import { SqlEngine } from './sql.js';

const GRANT = 'INSERT INTO document_viewer (document_id, user_id) VALUES ($1, $2)';
const REVOKE = 'DELETE FROM document_viewer WHERE document_id = $1 AND user_id = $2';

/** The app's own table of shares. */
class Shares extends Database {
  async grant(user: string, document: string) {
    await this.rows('grant', GRANT, [document, user]);
  }

  async revoke(user: string, document: string) {
    await this.rows('revoke', REVOKE, [document, user]);
  }
}

class ChangingSql extends SqlEngine implements ChangingEngine {
  async grant(user: string, document: string) {
    await this.rows('grant', GRANT, [document, user]);
  }

  async revoke(user: string, document: string) {
    await this.rows('revoke', REVOKE, [document, user]);
  }
}

/**
 * Casbin with its official Redis watcher, which tells every instance to load
 * everything again. Changes that arrive during a reload share the next one.
 */
class CasbinReload extends CasbinEngine implements ChangingEngine {
  private watcher!: RedisWatcher;
  private reloading?: Promise<void>;
  private again = false;

  override async onModuleInit() {
    this.watcher = await RedisWatcher.newWatcher(redisUrl);
    this.watcher.setUpdateCallback(() => {
      this.again = true;
      this.reloading ??= this.reload().finally(() => (this.reloading = undefined));
    });
    await super.onModuleInit();
  }

  private async reload() {
    while (this.again) {
      this.again = false;
      await this.load();
    }
  }

  async grant(user: string, document: string) {
    await this.rows('grant', GRANT, [document, user]);
    await this.watcher.update();
  }

  async revoke(user: string, document: string) {
    await this.rows('revoke', REVOKE, [document, user]);
    await this.watcher.update();
  }
}

/**
 * Casbin at its best: hand-written messages that carry the change, so that every
 * instance changes only that. An instance that misses a message stays wrong.
 */
class CasbinMessages extends CasbinEngine implements ChangingEngine {
  private readonly publisher = new RedisConnection(redisUrl).getRedisClient();
  private readonly subscriber = new RedisConnection(redisUrl).getRedisClient();

  override async onModuleInit() {
    await super.onModuleInit();
    const subscriber = await this.subscriber;
    subscriber.on('message', (_channel: string, message: string) => {
      const [change, user, document] = message.split(' ');
      void this.apply(change, user, document);
    });
    await subscriber.subscribe('shares');
  }

  private async apply(change: string, user: string, document: string) {
    if (change === 'grant') await this.roles.addLink(`document:${document}`, `user:${user}`);
    else await this.roles.deleteLink(`document:${document}`, `user:${user}`);
  }

  async grant(user: string, document: string) {
    await this.rows('grant', GRANT, [document, user]);
    await (await this.publisher).publish('shares', `grant ${user} ${document}`);
  }

  async revoke(user: string, document: string) {
    await this.rows('revoke', REVOKE, [document, user]);
    await (await this.publisher).publish('shares', `revoke ${user} ${document}`);
  }
}

class ChangingOpenFga extends OpenFgaEngine implements ChangingEngine {
  private readonly shares = new Shares();
  private readonly tuple = (user: string, document: string) => ({
    user: `user:${user}`,
    relation: 'viewer',
    object: `document:${document}`,
  });

  async grant(user: string, document: string) {
    await this.shares.grant(user, document);
    await this.client.writeTuples([this.tuple(user, document)]);
  }

  async revoke(user: string, document: string) {
    await this.shares.revoke(user, document);
    await this.client.deleteTuples([this.tuple(user, document)]);
  }
}

class ChangingPermify extends PermifyEngine implements ChangingEngine {
  private readonly shares = new Shares();

  async grant(user: string, document: string) {
    await this.shares.grant(user, document);
    await this.client.data.write({
      tenantId: PERMIFY_TENANT,
      metadata: { schemaVersion: '' },
      tuples: [
        {
          entity: { type: 'document', id: document },
          relation: 'viewer',
          subject: { type: 'user', id: user, relation: '' },
        },
      ],
      attributes: [],
    });
  }

  async revoke(user: string, document: string) {
    await this.shares.revoke(user, document);
    await this.client.data.delete({
      tenantId: PERMIFY_TENANT,
      tupleFilter: {
        entity: { type: 'document', ids: [document] },
        relation: 'viewer',
        subject: { type: 'user', ids: [user], relation: '' },
      },
      // Required, although there are no attributes.
      attributeFilter: { entity: { type: 'document', ids: [document] }, attributes: [] },
    });
  }
}

@Entity('document_viewer')
export class DocumentViewer implements AuthzTuplable {
  @PrimaryColumn({ name: 'document_id', type: 'int' })
  documentId!: number;

  @PrimaryColumn({ name: 'user_id', type: 'int' })
  userId!: number;

  authzTuples() {
    return [{ object: `document:${this.documentId}`, relation: 'viewer', subject: `user:${this.userId}` }];
  }
}

/** The change goes to SpiceDB through the outbox of nestjs-spicedb-sync. */
@Injectable()
class ChangingNestjsSpiceDb extends NestjsSpiceDbEngine implements ChangingEngine {
  constructor(
    spicedb: SpiceDbService,
    private readonly db: DataSource,
  ) {
    super(spicedb);
  }

  private share(user: string, document: string) {
    return this.db.manager.create(DocumentViewer, { documentId: Number(document), userId: Number(user) });
  }

  async grant(user: string, document: string) {
    await this.db.manager.save(this.share(user, document));
  }

  async revoke(user: string, document: string) {
    await this.db.manager.remove(this.share(user, document));
  }
}

const nestjsSpiceDb = (fullyConsistent: boolean): Contender => ({
  engine: ChangingNestjsSpiceDb,
  // A getter, because TypeORM warns when both contenders register their database.
  get imports() {
    return [
      SpiceDbModule.forRoot({ ...spicedb, fullyConsistent }),
      TypeOrmModule.forRoot({
        type: 'postgres',
        url: databaseUrl,
        entities: [DocumentViewer, AuthzOutbox],
        extra: { max: POOL_SIZE },
      }),
      SpiceDbSyncModule.forRoot({ spicedb }),
    ];
  },
  services: ['spicedb'],
});

export const changingContenders: Record<string, Contender> = {
  sql: { engine: ChangingSql, services: [] },
  'casbin-reload': { engine: CasbinReload, services: ['redis'] },
  'casbin-messages': { engine: CasbinMessages, services: ['redis'] },
  openfga: { engine: ChangingOpenFga, services: ['openfga'] },
  'openfga-cached': { engine: ChangingOpenFga, services: ['openfga-cached'] },
  permify: { engine: ChangingPermify, services: ['permify'] },
  'permify-cached': { engine: ChangingPermify, services: ['permify-cached'] },
  'nestjs-spicedb': nestjsSpiceDb(false),
  'nestjs-spicedb-fresh': nestjsSpiceDb(true),
};

/** Adds the outbox table to the app's database, which the other contenders do without. */
export async function createOutbox() {
  const db = new DataSource({ type: 'postgres', url: databaseUrl, entities: [AuthzOutbox], synchronize: true });
  await db.initialize();
  await db.destroy();
}
