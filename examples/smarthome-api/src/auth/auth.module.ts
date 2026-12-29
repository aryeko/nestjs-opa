import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { JwtGuard } from './jwt.guard.js';

@Module({
  controllers: [AuthController],
  providers: [{ provide: APP_GUARD, useClass: JwtGuard }],
})
export class AuthModule {}
