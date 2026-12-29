import { Logger } from '@nestjs/common';
import { ChildEntity, Column, DataSource, Entity, PrimaryColumn, TableInheritance } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthzOutbox, SpiceDbWriterService, type AuthzTuplable, type AuthzTuple } from '../src/index.js';
import { Badge, Device, Home, Membership, Note } from './entities.js';

@Entity()
class Seat implements AuthzTuplable {
  @PrimaryColumn()
  room!: string;

  @PrimaryColumn()
  number!: number;

  authzTuples(): AuthzTuple[] {
    return [{ object: `room:${this.room}`, relation: 'guest', subject: `user:${this.number}` }];
  }
}

class SlotKey {
  @PrimaryColumn()
  room!: string;

  @PrimaryColumn()
  number!: number;
}

@Entity()
class Slot implements AuthzTuplable {
  @Column(() => SlotKey)
  key!: SlotKey;

  authzTuples(): AuthzTuple[] {
    return [{ object: `slot:${this.key.room}`, relation: 'guest', subject: `user:${this.key.number}` }];
  }
}

@Entity()
class Reading implements AuthzTuplable {
  // Reads 1.5 as 1, as dates do with microseconds.
  @PrimaryColumn({ type: 'real', transformer: { to: (value: unknown) => value, from: Math.floor } })
  at!: number;

  authzTuples(): AuthzTuple[] {
    return [{ object: `reading:${this.at}`, relation: 'guest', subject: 'user:x' }];
  }
}

@Entity()
@TableInheritance({ column: { name: 'kind', type: 'varchar' } })
class Pet implements AuthzTuplable {
  @PrimaryColumn()
  id!: string;

  authzTuples(): AuthzTuple[] {
    return [{ object: `pet:${this.id}`, relation: 'any', subject: 'user:x' }];
  }
}

@ChildEntity()
class Dog extends Pet {
  @Column({ default: 'max' })
  walker!: string;

  override authzTuples(): AuthzTuple[] {
    return [{ object: `pet:${this.id}`, relation: 'walker', subject: `user:${this.walker}` }];
  }
}

// The rows are inserted without the subscriber, as if they predate the writer.
describe('importExisting', () => {
  let db: DataSource;
  let writer: SpiceDbWriterService;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockReset().mockImplementation(() => undefined);
    db = await new DataSource({
      type: 'sqljs',
      entities: [Badge, Device, Home, Membership, Note, Seat, Slot, Reading, Pet, Dog, AuthzOutbox],
      synchronize: true,
    }).initialize();
    writer = new SpiceDbWriterService(db, { writeRelationships: async () => undefined });
  });

  afterEach(() => db.destroy());

  const outbox = async () =>
    (await db.manager.find(AuthzOutbox, { order: { id: 'ASC' } })).map(
      r => `${r.operation} ${r.object}#${r.relation}@${r.subject}`,
    );
  const member = (userId: string, extra = {}) => ({ homeId: 'a', userId, role: 'guest', ...extra });

  it('records what every row grants, with caveats, except soft-deleted rows', async () => {
    await db.manager.insert(Membership, [
      member('bob', { until: '2027' }),
      member('gone', { deletedAt: new Date() }),
    ]);
    await db.manager.insert(Badge, { userId: 'eve' });
    await db.manager.insert(Note, { text: 'x' });
    await expect(writer.importExisting()).resolves.toEqual({ rows: 2, relationships: 2, skipped: 0 });
    expect((await outbox()).sort()).toEqual([
      'insert home:a#guest@user:bob',
      'insert home:a#resident@user:eve',
    ]);
    expect(await db.manager.findOneBy(AuthzOutbox, { subject: 'user:bob' })).toMatchObject({
      caveatName: 'before', caveatContext: { until: '2027' },
    });
  });

  it.each([1, 2, 3, 4, 5, 6])('reads each row once in batches of %i, also with a composite key', async batchSize => {
    const seats = ['a', 'b'].flatMap(room => [1, 2, 10].map(number => ({ room, number })));
    await db.manager.insert(Seat, [...seats].reverse());
    await expect(writer.importExisting({ batchSize })).resolves.toMatchObject({ rows: 6 });
    expect(await outbox()).toEqual(seats.map(s => `insert room:${s.room}#guest@user:${s.number}`));
  });

  it('reads each row once with an embedded composite key', async () => {
    const keys = ['a', 'b'].flatMap(room => [1, 2].map(number => ({ room, number })));
    for (const key of keys) await db.manager.insert(Slot, { key });
    await expect(writer.importExisting({ batchSize: 1 })).resolves.toMatchObject({ rows: 4 });
    expect(await outbox()).toEqual(keys.map(k => `insert slot:${k.room}#guest@user:${k.number}`));
  });

  it('stops instead of reading the same rows forever', async () => {
    await db.manager.insert(Reading, [{ at: 1.5 }, { at: 1.6 }]);
    await expect(writer.importExisting({ batchSize: 1 })).rejects.toThrow('loses precision');
    await expect(writer.importExisting({ batchSize: 3 })).resolves.toMatchObject({ rows: 2 });
  });

  it('imports only the entities asked for', async () => {
    await db.manager.insert(Membership, member('bob'));
    await db.manager.insert(Badge, { userId: 'eve' });
    await writer.importExisting({ entities: [Badge] });
    expect(await outbox()).toEqual(['insert home:a#resident@user:eve']);
    await expect(writer.importExisting({ entities: [Note] })).rejects.toThrow('Note does not implement');
  });

  it('imports inherited entities once, as their own class', async () => {
    await db.manager.insert(Pet, { id: 'cat' });
    await db.manager.insert(Dog, { id: 'rex' });
    await expect(writer.importExisting()).resolves.toMatchObject({ rows: 2 });
    expect(await outbox()).toEqual(['insert pet:cat#any@user:x', 'insert pet:rex#walker@user:max']);
  });

  it('skips and logs a row with invalid relationships', async () => {
    await db.manager.insert(Membership, [member('bob smith'), member('eve')]);
    await expect(writer.importExisting()).resolves.toEqual({ rows: 2, relationships: 1, skipped: 1 });
    expect(await outbox()).toEqual(['insert home:a#guest@user:eve']);
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('Skipped Membership {"id":1}'));
  });
});
