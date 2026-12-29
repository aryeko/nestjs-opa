import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DataSource } from 'typeorm';
import { AuthzOutbox, AuthzOutboxSubscriber } from '../src/index.js';
import { Badge, Device, Home, Membership, Note } from './entities.js';

describe('AuthzOutboxSubscriber', () => {
  let db: DataSource;

  beforeEach(async () => {
    db = await new DataSource({
      type: 'sqljs',
      entities: [Badge, Device, Home, Membership, Note, AuthzOutbox],
      subscribers: [AuthzOutboxSubscriber],
      synchronize: true,
    }).initialize();
  });

  afterEach(() => db.destroy());

  const guest = { homeId: 'a', userId: 'bob', role: 'guest', until: '2026-01-01' };
  const add = (values: object = {}) => db.manager.save(db.manager.create(Membership, { ...guest, ...values }));

  /** Outbox rows since the last call, in short form. */
  let seen = 0;
  beforeEach(() => (seen = 0));
  async function changes() {
    const rows = (await db.manager.find(AuthzOutbox, { order: { id: 'ASC' } })).slice(seen);
    seen += rows.length;
    return rows.map((r) => `${r.operation} ${r.object}#${r.relation}@${r.subject} ${r.caveatContext?.until ?? '-'}`);
  }

  it('records an insert with its caveat', async () => {
    await add();
    expect(await changes()).toEqual(['insert home:a#guest@user:bob 2026-01-01']);
    expect(await db.manager.findOneBy(AuthzOutbox, {})).toMatchObject({ caveatName: 'before' });
  });

  it('supports authzTuples as a class field', async () => {
    const badge = await db.manager.save(db.manager.create(Badge, { userId: 'bob' }));
    await db.manager.remove(badge);
    expect(await changes()).toEqual(['insert home:a#resident@user:bob -', 'delete home:a#resident@user:bob -']);
    await expect(db.manager.delete(Badge, { userId: 'bob' })).rejects.toThrow('cannot be synced');
  });

  it('replaces the relationship when the role changes', async () => {
    const member = await add();
    await changes();
    member.role = 'resident';
    await db.manager.save(member);
    expect(await changes()).toEqual([
      'delete home:a#guest@user:bob 2026-01-01',
      'insert home:a#resident@user:bob 2026-01-01',
    ]);
  });

  it('rewrites the relationship when only the caveat changes or is removed', async () => {
    const member = await add();
    await changes();
    member.until = '2027-01-01';
    await db.manager.save(member);
    member.until = null;
    await db.manager.save(member);
    expect(await changes()).toEqual(['insert home:a#guest@user:bob 2027-01-01', 'insert home:a#guest@user:bob -']);
  });

  it('ignores updates that do not affect access', async () => {
    const member = await add();
    await changes();
    member.note = 'hi';
    await db.manager.save(member);
    expect(await changes()).toEqual([]);
  });

  it('handles partial and plain objects', async () => {
    await db.getRepository(Membership).save({ ...guest });
    expect(await changes()).toEqual(['insert home:a#guest@user:bob 2026-01-01']);
    await db.getRepository(Membership).save({ id: 1, role: 'resident' });
    expect(await changes()).toEqual([
      'delete home:a#guest@user:bob 2026-01-01',
      'insert home:a#resident@user:bob 2026-01-01',
    ]);
  });

  it('removes what is stored, not unsaved edits', async () => {
    const member = await add();
    await changes();
    member.role = 'resident';
    await db.manager.remove(member);
    expect(await changes()).toEqual(['delete home:a#guest@user:bob 2026-01-01']);
  });

  it('follows soft removal and recovery', async () => {
    const member = await add();
    await changes();
    await db.manager.softRemove(member);
    await db.manager.recover(member);
    expect(await changes()).toEqual([
      'delete home:a#guest@user:bob 2026-01-01',
      'insert home:a#guest@user:bob 2026-01-01',
    ]);
  });

  it('grants nothing while soft-deleted', async () => {
    const member = await add();
    await db.manager.softRemove(member);
    await changes();
    await db.getRepository(Membership).save({ id: member.id, role: 'resident' });
    expect(await changes()).toEqual([]);
  });

  it('follows a changed relation', async () => {
    const [a, b] = await db.manager.save([new Home('a'), new Home('b')]);
    const device = await db.manager.save(new Device('d', a));
    expect(await changes()).toEqual(['insert device:d#home@home:a -']);
    device.home = b;
    await db.manager.save(device);
    expect(await changes()).toEqual(['delete device:d#home@home:a -', 'insert device:d#home@home:b -']);
  });

  it('refuses inserts outside save(), which may be upserts', async () => {
    await add({ role: 'owner' });
    await changes();
    const repo = db.getRepository(Membership);
    const eve = { ...guest, userId: 'eve' };
    const ignoring = (manager = db.manager) =>
      manager
        .createQueryBuilder()
        .insert()
        .into(Membership)
        .values({ id: 1, ...eve })
        .orIgnore()
        .execute();
    await expect(repo.insert(eve)).rejects.toThrow('Use save()');
    await expect(repo.upsert({ id: 1, ...guest }, ['id'])).rejects.toThrow('Use save()');
    await expect(ignoring()).rejects.toThrow('Use save()');
    await expect(db.transaction((m) => m.upsert(Membership, { id: 1, ...guest }, ['id']))).rejects.toThrow(
      'Use save()',
    );
    await expect(db.transaction(ignoring)).rejects.toThrow('Use save()');
    await expect(repo.save(eve, { transaction: false })).rejects.toThrow('Use save()');
    expect(await repo.find()).toMatchObject([{ userId: 'bob', role: 'owner' }]);
    expect(await changes()).toEqual([]);
  });

  it('uses the stored row for a child saved through its parent', async () => {
    const home = Object.assign(new Home('a'), { devices: [new Device('d')] });
    await db.manager.save(home);
    expect(await changes()).toEqual(['insert device:d#home@home:a -']);
  });

  it('refuses writes it cannot track', async () => {
    await add();
    await changes();
    const repo = db.getRepository(Membership);
    await expect(repo.update(1, { role: 'owner' })).rejects.toThrow('Use save()');
    await expect(repo.delete(1)).rejects.toThrow('Use save()');
    await expect(repo.softDelete(1)).rejects.toThrow('Use save()');
    expect(await repo.findOneByOrFail({ id: 1 })).toMatchObject({ role: 'guest' });
    expect(await changes()).toEqual([]);
  });

  it('refuses invalid tuples', async () => {
    await expect(add({ userId: 'bob smith' })).rejects.toThrow('Invalid authorization subject');
    expect(await db.manager.count(Membership)).toBe(0);
  });

  it('leaves other entities alone', async () => {
    const repo = db.getRepository(Note);
    await repo.save({ text: 'x' });
    await repo.update(1, { text: 'y' });
    await repo.delete(1);
    expect(await changes()).toEqual([]);
  });
});
