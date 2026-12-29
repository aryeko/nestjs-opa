import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { describeScenarios, login } from './scenarios.js';

async function start(env: NodeJS.ProcessEnv) {
  const app = await NestFactory.create(AppModule.forRoot(env), { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  return { app, url: `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}` };
}

describe('smarthome-api', () => {
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    ({ app, url } = await start({}));
  });

  afterAll(() => app?.close());

  it('serves public routes without a token', async () => {
    const res = await fetch(`${url}/ping`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('pong');
  });

  it('rejects a bad token', async () => {
    const headers = { authorization: 'Bearer nonsense' };
    expect((await fetch(`${url}/secret`, { headers })).status).toBe(401);
  });

  describeScenarios('in process', () => url);
});

it('answers 503, not a decision, while SpiceDB and OPA are down', async () => {
  const { app, url } = await start({
    AUTHZ_BACKEND: 'external',
    OPA_URL: 'http://127.0.0.1:1',
    SPICEDB_ENDPOINT: '127.0.0.1:1',
  });
  try {
    const headers = { authorization: `Bearer ${await login(url, 'dad')}` };
    expect((await fetch(`${url}/cameras/kids_cam/stream`, { method: 'POST', headers })).status).toBe(503);
    expect((await fetch(`${url}/secret`, { headers })).status).toBe(503);
  } finally {
    await app.close();
  }
});
