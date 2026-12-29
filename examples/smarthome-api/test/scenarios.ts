import { describe, expect, it } from 'vitest';

export async function login(url: string, sub: string): Promise<string> {
  const res = await fetch(`${url}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sub }),
  });
  return ((await res.json()) as { token: string }).token;
}

/** Expected decisions for the demo data. Every backend must pass the same scenarios. */
export function describeScenarios(name: string, url: () => string) {
  async function post(user: string, path: string): Promise<number> {
    const headers = { authorization: `Bearer ${await login(url(), user)}` };
    return (await fetch(`${url()}${path}`, { method: 'POST', headers })).status;
  }

  describe(name, () => {
    it.each([
      ['owner through the home', 'dad', '/cameras/parents_cam/stream', 201],
      ['owner through nested groups', 'dad', '/cameras/kids_cam/stream', 201],
      ['owner of another home', 'dad', '/cameras/neighbor_cam/stream', 403],
      ['operator through a user group', 'grandma', '/lights/kids_light/toggle', 201],
      ['operator outside the shared group', 'grandma', '/lights/parents_light/toggle', 403],
      ['role without the action', 'grandma', '/cameras/kids_cam/stream', 403],
      ['guest within the time window', 'babysitter', '/cameras/kids_cam/stream', 201],
      ['guest outside the shared group', 'babysitter', '/cameras/parents_cam/stream', 403],
      ['guest after the time window', 'former_babysitter', '/cameras/kids_cam/stream', 403],
      ['user without roles', 'stranger', '/cameras/kids_cam/stream', 403],
      ['wildcard resource id', 'dad', '/cameras/*/stream', 403],
    ])('%s: %s %s returns %i', async (_name, user, path, status) => {
      expect(await post(user, path)).toBe(status);
    });

    it('requires a token', async () => {
      const res = await fetch(`${url()}/cameras/kids_cam/stream`, { method: 'POST' });
      expect(res.status).toBe(401);
    });

    it('denies a route that declares no check', async () => {
      const headers = { authorization: `Bearer ${await login(url(), 'dad')}` };
      expect((await fetch(`${url()}/forgotten`, { headers })).status).toBe(403);
    });

    it('decides unscoped actions by role alone', async () => {
      const get = async (user: string) =>
        (await fetch(`${url()}/secret`, { headers: { authorization: `Bearer ${await login(url(), user)}` } })).status;
      expect(await get('dad')).toBe(200);
      expect(await get('grandma')).toBe(403);
    });
  });
}
