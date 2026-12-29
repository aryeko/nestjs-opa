import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { v1 } from '@authzed/authzed-node';
import { type INestApplicationContext, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AuthzedClient, AuthzOutbox, SpiceDbWriterModule, SpiceDbWriterService } from '../src/index.js';
import { Membership } from './entities.js';

// Needs the databases in docker-compose.yml.
const spicedb = {
  endpoint: process.env.SPICEDB_ENDPOINT ?? 'localhost:55051',
  token: 'dev-token',
  insecure: true,
};
const database = {
  type: 'postgres' as const,
  url: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55432/postgres',
  entities: [Membership, AuthzOutbox],
};

const schema = `
caveat before(now timestamp, until timestamp) { now < until }
definition user {}
definition home {
  relation guest: user | user with before
  relation resident: user
  relation owner: user
  permission enter = guest + resident + owner
}`;

describe('outbox sync', () => {
  let app: INestApplicationContext;
  let db: DataSource;
  let writer: SpiceDbWriterService;
  const client = v1.NewClient(spicedb.token, spicedb.endpoint, v1.ClientSecurity.INSECURE_LOCALHOST_ALLOWED);

  beforeAll(async () => {
    await client.promises.writeSchema(v1.WriteSchemaRequest.create({ schema }));
    // Left over from an earlier run.
    await client.promises.deleteRelationships(
      v1.DeleteRelationshipsRequest.create({ relationshipFilter: { resourceType: 'home' } }),
    );

    // As TypeOrmModule does: a global provider for the DataSource class.
    @Module({})
    class AppModule {}
    app = await NestFactory.createApplicationContext(
      {
        module: AppModule,
        global: true,
        imports: [SpiceDbWriterModule.forRoot({ spicedb, intervalMs: 3_600_000, maxAttempts: 2 })],
        providers: [
          {
            provide: DataSource,
            useFactory: () =>
              new DataSource({ ...database, synchronize: true, dropSchema: true }).initialize(),
          },
        ],
        exports: [DataSource],
      },
      { logger: false, abortOnError: false },
    );
    db = app.get(DataSource);
    writer = app.get(SpiceDbWriterService, { strict: false });
  });

  afterAll(async () => {
    await app?.close();
    await db?.destroy();
    client.close();
  });

  /** Relations that the user holds on the home, according to SpiceDB. */
  async function relations(homeId: string, userId: string): Promise<string[]> {
    const results = await client.promises.readRelationships(
      v1.ReadRelationshipsRequest.create({
        consistency: { requirement: { oneofKind: 'fullyConsistent', fullyConsistent: true } },
        relationshipFilter: {
          resourceType: 'home',
          optionalResourceId: homeId,
          optionalSubjectFilter: { subjectType: 'user', optionalSubjectId: userId },
        },
      }),
    );
    return results.map(r => r.relationship!.relation).sort();
  }

  async function canEnter(homeId: string, userId: string, now: string): Promise<boolean> {
    const { permissionship } = await client.promises.checkPermission(
      v1.CheckPermissionRequest.create({
        consistency: { requirement: { oneofKind: 'fullyConsistent', fullyConsistent: true } },
        resource: { objectType: 'home', objectId: homeId },
        permission: 'enter',
        subject: { object: { objectType: 'user', objectId: userId } },
        context: v1.createStructFromObject({ now }),
      }),
    );
    return permissionship === v1.CheckPermissionResponse_Permissionship.HAS_PERMISSION;
  }

  const add = (homeId: string, role = 'guest', until: string | null = null) =>
    db.manager.save(db.manager.create(Membership, { homeId, userId: 'bob', role, until }));

  it('follows a membership through its life', async () => {
    const member = await add('life', 'guest', '2026-06-01T00:00:00Z');
    await writer.flush();
    expect(await canEnter('life', 'bob', '2026-05-01T00:00:00Z')).toBe(true);
    expect(await canEnter('life', 'bob', '2026-07-01T00:00:00Z')).toBe(false);

    member.until = '2026-08-01T00:00:00Z';
    await db.manager.save(member);
    await writer.flush();
    expect(await canEnter('life', 'bob', '2026-07-01T00:00:00Z')).toBe(true);

    member.role = 'resident';
    member.until = null;
    await db.manager.save(member);
    await writer.flush();
    expect(await relations('life', 'bob')).toEqual(['resident']);

    await db.manager.remove(member);
    await writer.flush();
    expect(await relations('life', 'bob')).toEqual([]);
  });

  it('records nothing when the transaction rolls back', async () => {
    await expect(
      db.transaction(async manager => {
        await manager.save(manager.create(Membership, { homeId: 'rollback', userId: 'bob', role: 'owner' }));
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    await writer.flush();
    expect(await relations('rollback', 'bob')).toEqual([]);
  });

  it('leaves no stale access when two requests change the same row at once', async () => {
    for (let i = 0; i < 20; i++) {
      const home = `race${i}`;
      const { id } = await add(home);
      const roles = ['resident', 'owner'];
      const repo = db.getRepository(Membership);
      await Promise.all(roles.map(role => repo.save({ id, role })));
      await writer.flush();
      expect(await relations(home, 'bob')).toEqual([(await repo.findOneByOrFail({ id })).role]);
    }
  });

  it('does not let one app instance overtake another', async () => {
    const connection = await new DataSource(database).initialize();
    const client = new AuthzedClient(spicedb);
    let release!: () => void;
    let started!: () => void;
    const released = new Promise<void>(resolve => (release = resolve));
    const writing = new Promise<void>(resolve => (started = resolve));
    const slow = new SpiceDbWriterService(connection, {
      writeRelationships: async relationships => {
        started();
        await released;
        await client.writeRelationships(relationships);
      },
      close: () => client.close(),
    });

    const member = await add('order', 'guest');
    const slowRun = slow.flush();
    await writing;
    member.role = 'resident';
    await db.manager.save(member);
    await writer.flush(); // must leave the newer change until the older one is applied
    expect(await relations('order', 'bob')).toEqual([]);
    release();
    await slowRun;
    await writer.flush();
    expect(await relations('order', 'bob')).toEqual(['resident']);

    await slow.onModuleDestroy();
    await connection.destroy();
  });

  it('sets aside a change that the schema does not allow and syncs the rest', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await add('bad', 'landlord');
    await add('good', 'owner');
    await writer.flush();
    await writer.flush();
    expect(await relations('good', 'bob')).toEqual(['owner']);
    const row = await db.manager.findOneByOrFail(AuthzOutbox, { object: 'home:bad' });
    expect(row).toMatchObject({ retryCount: 2, failedAt: expect.any(Date) });
    expect(row.lastError).toContain('landlord');
    expect(error).toHaveBeenCalled();
  });

  it('imports existing rows while the app changes them', async () => {
    // Raw SQL, so the subscriber does not see these rows.
    await db.query(
      `INSERT INTO membership ("homeId", "userId", role) SELECT 'import' || n, 'bob', 'guest' FROM generate_series(1, 300) n`,
    );
    const repo = db.getRepository(Membership);
    const rows = (await repo.find()).filter(m => m.homeId.startsWith('import'));
    const changes = async () => {
      for (const [i, row] of rows.entries()) {
        if (i % 3 === 0) await repo.save({ id: row.id, role: 'resident' });
        if (i % 3 === 1) await repo.remove(row);
      }
    };
    const [result] = await Promise.all([writer.importExisting({ batchSize: 7 }), changes()]);
    expect(result.rows).toBeGreaterThan(100);
    await writer.flush();

    const stored = new Map((await repo.find()).map(m => [m.homeId, m.role]));
    expect(rows.filter(r => stored.has(r.homeId))).toHaveLength(200);
    for (const { homeId } of rows) {
      const role = stored.get(homeId);
      expect(await relations(homeId, 'bob'), homeId).toEqual(role ? [role] : []);
    }
  }, 30_000);

  it('waits for a row that the app has locked', async () => {
    const { id } = await add('locked');
    let imported: Promise<unknown>;
    await db.transaction(async manager => {
      await manager.save(Membership, { id, role: 'owner' });
      imported = writer.importExisting({ entities: [Membership] });
      await new Promise(resolve => setTimeout(resolve, 250));
    });
    await imported!;
    await writer.flush();
    expect(await relations('locked', 'bob')).toEqual(['owner']);
  });
});
