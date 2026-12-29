import { Body, Controller, Post } from '@nestjs/common';
import { Public } from '@arye/nestjs-opa-core';
import { signJwt } from './jwt';

@Controller('auth')
export class AuthController {
  @Post('login')
  @Public()
  async login(@Body('sub') sub: string) {
    const token = await signJwt({ sub: sub ?? 'user' });
    return { token };
  }
}
