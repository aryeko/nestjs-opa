import { ConfigurableModuleBuilder, Module } from '@nestjs/common';
import { OPA_OPTIONS, type OpaOptions } from './opa.options.js';
import { OpaService } from './opa.service.js';

const { ConfigurableModuleClass } = new ConfigurableModuleBuilder<OpaOptions>({
  optionsInjectionToken: OPA_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setExtras({ isGlobal: false }, (definition, { isGlobal }) => ({ ...definition, global: isGlobal }))
  .build();

/** `OpaModule.forRoot(options)` or `forRootAsync({ imports, inject, useFactory })`. */
@Module({ providers: [OpaService], exports: [OpaService] })
export class OpaModule extends ConfigurableModuleClass {}
