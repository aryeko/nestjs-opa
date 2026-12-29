import { Can } from '@nestjs/authorization';
import { Body, Controller, Post } from '@nestjs/common';
import { demoRoles } from './demo-users.js';
import { signJwt } from './jwt.js';

@Controller('auth')
export class AuthController {
  @Post('login')
  @Can.Anyone()
  async login(@Body('sub') sub: string = 'user') {
    return { token: await signJwt({ id: sub, roles: demoRoles[sub] ?? [] }) };
  }
}
