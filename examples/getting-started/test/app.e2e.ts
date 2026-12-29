import { type ChildProcess, spawn } from 'node:child_process';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// Needs a build and the services in docker-compose.yml.
const url = 'http://localhost:3000/documents';
let app: ChildProcess;

beforeAll(async () => {
  app = spawn('node', ['dist/main.js'], { stdio: 'inherit' });
  await vi.waitFor(() => fetch(url), { timeout: 20_000, interval: 100 });
}, 25_000);

afterAll(() => void app?.kill());

const as = (user: string, path = '', method = 'GET') => fetch(url + path, { method, headers: { 'x-user': user } });

it('shares a document and stops sharing it', async () => {
  const created = await fetch(url, {
    method: 'POST',
    headers: { 'x-user': 'alice', 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Plan' }),
  });
  const { id } = (await created.json()) as { id: string };
  const status = async (user: string) => (await as(user, `/${id}`)).status;

  await expect.poll(() => status('alice')).toBe(200);
  expect(await status('bob')).toBe(403);
  expect((await as('bob', `/${id}/viewers/bob`, 'PUT')).status).toBe(403);

  expect((await as('alice', `/${id}/viewers/bob`, 'PUT')).status).toBe(200);
  await expect.poll(() => status('bob')).toBe(200);

  expect((await as('alice', `/${id}/viewers/bob`, 'DELETE')).status).toBe(200);
  await expect.poll(() => status('bob')).toBe(403);
});

it('refuses requests without a user', async () => {
  expect((await fetch(url, { method: 'POST' })).status).toBe(401);
});
