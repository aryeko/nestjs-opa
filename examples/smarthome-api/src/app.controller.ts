import { Can } from '@nestjs/authorization';
import { Controller, Get } from '@nestjs/common';
import { HomePolicy } from './policies/home.policy.js';

@Controller()
export class AppController {
  @Get('ping')
  @Can.Anyone()
  ping() {
    return 'pong';
  }

  @Get('secret')
  @Can(HomePolicy, 'readSecret')
  secret() {
    return 'shh';
  }

  /** Declares no check, so nobody can call it. */
  @Get('forgotten')
  forgotten() {
    return 'unreachable';
  }
}
