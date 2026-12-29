import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpaModule, OpaService } from '../src/index.js';

const input = { action: 'read' };

// Uses the real OPA client over HTTP, so an incompatible SDK or zod version fails here.
describe('OpaService', () => {
  let server: Server;
  let url: string;
  let delayMs: number;
  let response: { status: number; body: unknown };
  const requests: { path?: string; auth?: string; body: unknown }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        requests.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
        setTimeout(() => {
          res.writeHead(response.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(response.body));
        }, delayMs).unref();
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    delayMs = 0;
    response = { status: 200, body: { result: { allow: true } } };
    requests.length = 0;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  it('posts the input to the policy path and allows', async () => {
    const opa = new OpaService({ url, headers: { authorization: 'Bearer t' } });
    await expect(opa.allows(input)).resolves.toBe(true);
    await opa.allows(input, 'other/rule');
    expect(requests).toEqual([
      { path: '/v1/data/authz/result', auth: 'Bearer t', body: { input } },
      { path: '/v1/data/other/rule', auth: 'Bearer t', body: { input } },
    ]);
  });

  it.each([{ allow: false }, { allow: 'yes' }, {}, true])('denies on %j', async result => {
    response.body = { result };
    await expect(new OpaService({ url }).allows(input)).resolves.toBe(false);
  });

  it.each([
    ['the rule is undefined', { status: 200, body: {} }],
    ['OPA returns an error', { status: 500, body: { code: 'internal_error', message: 'boom' } }],
  ])('throws 503 when %s', async (_name, value) => {
    response = value;
    await expect(new OpaService({ url }).allows(input)).rejects.toThrow(ServiceUnavailableException);
  });

  it('throws 503 after timeoutMs', async () => {
    delayMs = 2000;
    const started = Date.now();
    await expect(new OpaService({ url, timeoutMs: 50 }).allows(input)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('is provided by the module, configured either way', async () => {
    for (const imported of [OpaModule.forRoot({ url }), OpaModule.forRootAsync({ useFactory: () => ({ url }) })]) {
      const app = await NestFactory.createApplicationContext(imported, { logger: false });
      await expect(app.get(OpaService).allows(input)).resolves.toBe(true);
      await app.close();
    }
  });
});
