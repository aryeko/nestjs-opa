import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthzOutbox, RelationshipRejectedError, SpiceDbSyncService, type Relationship } from '../src/index.js';

describe('SpiceDbSyncService', () => {
  let db: DataSource;
  const write = vi.fn<(relationships: Relationship[]) => Promise<void>>();
  const writer = (options = {}) => new SpiceDbSyncService(db, { writeRelationships: write }, options);

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    write.mockReset().mockResolvedValue(undefined);
    db = await new DataSource({ type: 'sqljs', entities: [AuthzOutbox], synchronize: true }).initialize();
  });

  afterEach(() => db.destroy());

  const enqueue = async (operation: 'insert' | 'delete', user: string, extra = {}) =>
    db.manager.save(
      db.manager.create(AuthzOutbox, {
        object: 'home:a',
        relation: 'guest',
        subject: `user:${user}`,
        operation,
        ...extra,
      }),
    );
  const sent = () => write.mock.calls.map(([rels]) => rels.map((r) => `${r.operation} ${r.subject.id}`));
  const pending = async () => (await db.manager.find(AuthzOutbox)).filter((r) => !r.processedAt && !r.failedAt).length;
  const rejectUser = (id: string) =>
    write.mockImplementation(async (rels) => {
      if (rels.some((r) => r.subject.id === id)) throw new RelationshipRejectedError('no such relation');
    });

  it('sends the relationship with its group relation and caveat', async () => {
    await enqueue('insert', 'x', {
      subject: 'user_group:g#member',
      caveatName: 'before',
      caveatContext: { until: '2026' },
    });
    await writer().flush();
    expect(write).toHaveBeenCalledWith([
      {
        resource: { type: 'home', id: 'a' },
        relation: 'guest',
        subject: { type: 'user_group', id: 'g', relation: 'member' },
        caveat: { name: 'before', context: { until: '2026' } },
        operation: 'insert',
      },
    ]);
    expect(await pending()).toBe(0);
  });

  it('sends only the last change to each relationship', async () => {
    await enqueue('insert', 'bob');
    await enqueue('insert', 'eve');
    await enqueue('delete', 'bob');
    await writer().flush();
    expect(sent()).toEqual([['delete bob', 'insert eve']]);
    expect(await pending()).toBe(0);
  });

  it('drains the outbox in batches, oldest first', async () => {
    for (const user of ['a', 'b', 'c', 'd', 'e']) await enqueue('insert', user);
    await writer({ batchSize: 2 }).flush();
    expect(sent()).toEqual([['insert a', 'insert b'], ['insert c', 'insert d'], ['insert e']]);
  });

  it('keeps everything pending, without counting attempts, while SpiceDB is down', async () => {
    await enqueue('insert', 'bob');
    write.mockRejectedValueOnce(new Error('unavailable'));
    const service = writer({ maxAttempts: 1 });
    await expect(service.flush()).rejects.toThrow('unavailable');
    expect(await db.manager.findOneBy(AuthzOutbox, {})).toMatchObject({ retryCount: 0, failedAt: null });
    await service.flush();
    expect(await pending()).toBe(0);
  });

  it('does not let a rejected change block the others, and sets it aside in the end', async () => {
    await enqueue('insert', 'bad');
    await enqueue('insert', 'bob');
    rejectUser('bad');
    const service = writer({ maxAttempts: 2 });
    await service.flush();
    expect(await pending()).toBe(1);
    await service.flush();
    expect(await pending()).toBe(0);
    expect(await db.manager.findOneBy(AuthzOutbox, { subject: 'user:bad' })).toMatchObject({
      retryCount: 2,
      processedAt: null,
      failedAt: expect.any(Date),
      lastError: 'no such relation',
    });
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('Gave up on insert'));
  });

  it('does not hold up later batches, or let the rejected change undo a newer one', async () => {
    const bad = await enqueue('insert', 'bad');
    await enqueue('insert', 'bob');
    await enqueue('delete', 'bad');
    write.mockImplementation(async (rels) => {
      if (rels.some((r) => r.subject.id === 'bad' && r.operation === 'insert'))
        throw new RelationshipRejectedError('no');
    });
    await writer({ batchSize: 1 }).flush();
    expect(sent().slice(-2)).toEqual([['insert bob'], ['delete bad']]);
    expect(await db.manager.findOneBy(AuthzOutbox, { id: bad.id })).toMatchObject({ processedAt: expect.any(Date) });
    expect(await pending()).toBe(0);
  });

  it('retires a set-aside change once a newer one is applied', async () => {
    const old = await enqueue('insert', 'bob', { failedAt: new Date() });
    const other = await enqueue('insert', 'eve', { failedAt: new Date() });
    await enqueue('delete', 'bob');
    await writer().flush();
    expect(await db.manager.findOneBy(AuthzOutbox, { id: old.id })).toMatchObject({ processedAt: expect.any(Date) });
    expect(await db.manager.findOneBy(AuthzOutbox, { id: other.id })).toMatchObject({ processedAt: null });
  });

  it('shares one run between overlapping calls', async () => {
    await enqueue('insert', 'bob');
    const service = writer();
    await Promise.all([service.flush(), service.flush()]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('syncs on its own, survives errors, and stops on shutdown', async () => {
    await enqueue('insert', 'bob');
    write.mockRejectedValueOnce(new Error('unavailable'));
    const service = writer({ intervalMs: 5 });
    service.onApplicationBootstrap();
    while (await pending()) await new Promise((resolve) => setTimeout(resolve, 5));
    await service.onModuleDestroy();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('refuses an interval that would never pause', () => {
    for (const intervalMs of [0, NaN]) expect(() => writer({ intervalMs })).toThrow('positive number');
  });
});
