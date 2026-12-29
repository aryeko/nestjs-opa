import { Can } from '@nestjs/authorization';
import { Controller, type ExecutionContext, Param, Post } from '@nestjs/common';
import { HomePolicy } from './policies/home.policy.js';

const idParam = (context: ExecutionContext): [string] => [context.switchToHttp().getRequest().params.id];

@Controller()
export class DevicesController {
  @Post('cameras/:id/stream')
  @Can(HomePolicy, 'streamCamera', idParam)
  stream(@Param('id') id: string) {
    return { camera: id, streaming: true };
  }

  @Post('lights/:id/toggle')
  @Can(HomePolicy, 'toggleLight', idParam)
  toggle(@Param('id') id: string) {
    return { light: id, toggled: true };
  }
}
