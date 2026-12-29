import { ConfigurableModuleBuilder, Module } from '@nestjs/common';
import { SPICEDB_OPTIONS, type SpiceDbOptions } from './spicedb.options.js';
import { SpiceDbService } from './spicedb.service.js';

const { ConfigurableModuleClass } = new ConfigurableModuleBuilder<SpiceDbOptions>({
  optionsInjectionToken: SPICEDB_OPTIONS,
})
  .setClassMethodName('forRoot')
  .setExtras({ isGlobal: false }, (definition, { isGlobal }) => ({ ...definition, global: isGlobal }))
  .build();

/** `SpiceDbModule.forRoot(options)` or `forRootAsync({ imports, inject, useFactory })`. */
@Module({ providers: [SpiceDbService], exports: [SpiceDbService] })
export class SpiceDbModule extends ConfigurableModuleClass {}
