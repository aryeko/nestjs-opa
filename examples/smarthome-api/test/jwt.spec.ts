import { expect, it } from 'vitest';
import { signJwt, verifyJwt } from '../src/auth/jwt.js';

it('signs and verifies a token', async () => {
  const user = { id: 'alice', roles: ['owner'] };
  await expect(verifyJwt(await signJwt(user))).resolves.toEqual(user);
});
