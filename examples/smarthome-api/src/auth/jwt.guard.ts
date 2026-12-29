import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { verifyJwt } from './jwt.js';

/**
 * Sets `request.user` from the bearer token. A request without one continues as
 * a guest, and the authorization guard answers 401 unless the route is public.
 */
@Injectable()
export class JwtGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    if (scheme.toLowerCase() !== 'bearer') return true;
    try {
      request.user = await verifyJwt(token);
    } catch {
      throw new UnauthorizedException();
    }
    return true;
  }
}
