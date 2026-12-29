import type { AddressInfo } from 'net';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';

// Boots the real module graph, importing @arye/nestjs-opa-core through its built entry point.
describe('smarthome-api', () => {
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('serves public routes without a token', async () => {
    const res = await fetch(`${url}/ping`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('pong');
  });

  it('issues a token without prior authentication', async () => {
    const res = await fetch(`${url}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'alice' }),
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ token: expect.any(String) });
  });

  it('rejects protected routes without a token', async () => {
    const res = await fetch(`${url}/secret`);
    expect(res.status).toBe(401);
  });
});
