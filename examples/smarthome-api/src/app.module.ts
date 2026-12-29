import { type DynamicModule, Module } from '@nestjs/common';
import { AuthorizationModule } from '@nestjs/authorization';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DevicesController } from './devices.controller.js';
import { PoliciesModule } from './policies/policies.module.js';
import { SharingController } from './sharing/sharing.controller.js';

@Module({})
export class AppModule {
  static forRoot(env: NodeJS.ProcessEnv): DynamicModule {
    return {
      module: AppModule,
      // Global guards run in import order, and AuthModule's guard sets the user.
      imports: [AuthModule, AuthorizationModule.forRoot(), DatabaseModule.forRoot(env), PoliciesModule.forRoot(env)],
      controllers: [AppController, DevicesController, SharingController],
    };
  }
}
