import { jwtVerify, SignJWT } from 'jose';
import type { User } from '../user.js';

const secret = new TextEncoder().encode('dev-secret');

export async function signJwt({ id, roles }: User): Promise<string> {
  return new SignJWT({ roles }).setSubject(id).setProtectedHeader({ alg: 'HS256' }).sign(secret);
}

export async function verifyJwt(token: string): Promise<User> {
  const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'], requiredClaims: ['sub'] });
  return { id: payload.sub!, roles: (payload.roles as string[] | undefined) ?? [] };
}
