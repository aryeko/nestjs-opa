import { v1 } from '@authzed/authzed-node';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type PermissionCheck, SpiceDbModule, SpiceDbService } from '../src/index.js';

const { HAS_PERMISSION, NO_PERMISSION, CONDITIONAL_PERMISSION } = v1.CheckPermissionResponse_Permissionship;
const options = { endpoint: 'localhost:1', token: 't', insecure: true };
const camera = (id: string): PermissionCheck => ({
  resource: { type: 'device_camera', id },
  permission: 'view_camera',
  subject: { type: 'user', id: 'dad' },
  context: { now: '2026-01-01T00:00:00Z' },
});
const pair = (id: string, response: object, user = 'dad') => ({
  request: {
    resource: { objectType: 'device_camera', objectId: id },
    permission: 'view_camera',
    subject: { object: { objectType: 'user', objectId: user } },
  },
  response,
});
const item = (permissionship: number) => ({ oneofKind: 'item', item: { permissionship } });

function withPairs(...pairs: unknown[]) {
  const checkBulkPermissions = vi.fn().mockResolvedValue({ pairs });
  const client = { promises: { checkBulkPermissions }, close: vi.fn() };
  const spicedb = new SpiceDbService(options);
  Object.assign(spicedb, { client });
  return { spicedb, client, checkBulkPermissions };
}

describe('SpiceDbService', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it.each([
    [HAS_PERMISSION, true],
    [NO_PERMISSION, false],
    [CONDITIONAL_PERMISSION, false],
  ])('maps permissionship %i to %s', async (permissionship, allowed) => {
    const { spicedb } = withPairs(pair('cam1', item(permissionship)));
    await expect(spicedb.check(camera('cam1'))).resolves.toBe(allowed);
  });

  it('denies ids SpiceDB cannot store without sending them, and keeps the order', async () => {
    const { spicedb, checkBulkPermissions } = withPairs(pair('cam1', item(HAS_PERMISSION)));
    const anyone = { ...camera('cam1'), subject: { type: 'user', id: '*' } };
    await expect(spicedb.checkAll([camera('*'), camera('cam1'), anyone])).resolves.toEqual([false, true, false]);
    expect(checkBulkPermissions.mock.calls[0][0].items).toHaveLength(1);
    await expect(spicedb.check(camera(''))).resolves.toBe(false);
    expect(checkBulkPermissions).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a check fails', pair('cam1', { oneofKind: 'error', error: { message: 'unknown permission' } })],
    ['a result is for another resource', pair('cam2', item(HAS_PERMISSION))],
    ['a result is for another subject', pair('cam1', item(HAS_PERMISSION), 'eve')],
    ['a result is missing', undefined],
  ])('throws 503 when %s', async (_name, result) => {
    const { spicedb } = withPairs(result);
    await expect(spicedb.check(camera('cam1'))).rejects.toThrow(ServiceUnavailableException);
  });

  it('throws 503 when SpiceDB is unreachable', async () => {
    const spicedb = new SpiceDbService({ ...options, timeoutMs: 200 });
    await expect(spicedb.check(camera('cam1'))).rejects.toThrow(ServiceUnavailableException);
    spicedb.onModuleDestroy();
  });

  it('is provided by the module, configured either way, and closes its client', async () => {
    for (const imported of [
      SpiceDbModule.forRoot(options),
      SpiceDbModule.forRootAsync({ useFactory: () => options }),
    ]) {
      const app = await NestFactory.createApplicationContext(imported, { logger: false });
      const spicedb = app.get(SpiceDbService);
      const close = vi.fn();
      Object.assign(spicedb, { client: { close } });
      await app.close();
      expect(close).toHaveBeenCalledOnce();
    }
  });
});
